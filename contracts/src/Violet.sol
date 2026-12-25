// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary, toBeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";

/// @title Violet coin
/// @notice A plain fixed-supply ERC-20. Nothing can mint, pause, tax or block it.
contract VioletToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public immutable totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint256 supply) {
        name = name_;
        symbol = symbol_;
        totalSupply = supply;
        balanceOf[msg.sender] = supply;
        emit Transfer(address(0), msg.sender, supply);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= value, "Violet: allowance");
            unchecked {
                allowance[from][msg.sender] = a - value;
            }
        }
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) internal {
        uint256 b = balanceOf[from];
        require(b >= value, "Violet: balance");
        unchecked {
            balanceOf[from] = b - value;
        }
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}

/// @title Violet pool hook
/// @notice Sits on every Violet pool. It lets only the launchpad open a pool, and takes the swap fee and
/// the opening-window tax in ETH on every swap, whichever router the swap comes through.
/// The charge is booked as a claim on the pool manager's ETH (id 0), because on a buy the trader's ETH
/// has not reached the manager yet when the hook runs.
contract VioletHook {
    IPoolManager public immutable manager;
    Violet public immutable pad;

    constructor(IPoolManager manager_, Violet pad_) {
        manager = manager_;
        pad = pad_;
    }

    function beforeInitialize(address sender, PoolKey calldata, uint160) external view returns (bytes4) {
        require(sender == address(pad), "Violet: pools open only at launch");
        return IHooks.beforeInitialize.selector;
    }

    /// ETH is the specified side on an exact-in buy and an exact-out sell: the charge is taken here.
    function beforeSwap(address, PoolKey calldata key, SwapParams calldata p, bytes calldata)
        external
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        require(msg.sender == address(manager), "Violet: manager only");
        if (pad.exempt() || p.zeroForOne != (p.amountSpecified < 0)) {
            return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
        }
        uint256 amount = p.amountSpecified < 0 ? uint256(-p.amountSpecified) : uint256(p.amountSpecified);
        (uint256 fee, uint256 tax) = pad.quote(Currency.unwrap(key.currency1), amount, p.zeroForOne);
        uint256 total = fee + tax;
        assembly ("memory-safe") {
            tstore(0, fee)
            tstore(1, tax)
        }
        if (total > 0) manager.mint(address(pad), 0, total); // a claim on the pool manager's ETH; the launchpad cashes it later
        return (IHooks.beforeSwap.selector, toBeforeSwapDelta(int128(uint128(total)), 0), 0);
    }

    /// ETH is the unspecified side on an exact-out buy and an exact-in sell: the charge is taken here.
    function afterSwap(address, PoolKey calldata key, SwapParams calldata p, BalanceDelta d, bytes calldata)
        external
        returns (bytes4, int128)
    {
        require(msg.sender == address(manager), "Violet: manager only");
        if (pad.exempt()) return (IHooks.afterSwap.selector, 0);
        address token = Currency.unwrap(key.currency1);
        uint256 eth = _abs(d.amount0());
        uint256 coins = _abs(d.amount1());
        uint256 fee;
        uint256 tax;
        int128 mine;
        if (p.zeroForOne == (p.amountSpecified < 0)) {
            assembly ("memory-safe") {
                fee := tload(0)
                tax := tload(1)
                tstore(0, 0)
                tstore(1, 0)
            }
        } else {
            (fee, tax) = pad.quote(token, eth, p.zeroForOne);
            uint256 total = fee + tax;
            if (total > 0) manager.mint(address(pad), 0, total); // a claim on the pool manager's ETH; the launchpad cashes it later
            mine = int128(uint128(total));
        }
        pad.collect(token, p.zeroForOne, eth, coins, fee, tax);
        return (IHooks.afterSwap.selector, mine);
    }

    function _abs(int128 x) internal pure returns (uint256) {
        return x < 0 ? uint256(uint128(-x)) : uint256(uint128(x));
    }
}

/// @title Violet staking vault
/// @notice Stake VIOLET, earn the holders' share of every swap fee on the launchpad, paid in ETH.
contract VioletVault {
    VioletToken public immutable violet;
    uint256 public total;
    uint256 public queued; // ETH that arrived while nobody was staked; joins the next payment
    uint256 public acc; // ETH per staked token, scaled by 1e36

    mapping(address => uint256) public staked;
    mapping(address => uint256) internal paid;
    mapping(address => uint256) internal banked;
    uint256 private _lock = 1;

    event Stake(address indexed wallet, uint256 amount);
    event Unstake(address indexed wallet, uint256 amount);
    event Claim(address indexed wallet, uint256 eth);
    event Reward(uint256 eth);

    modifier guard() {
        require(_lock == 1, "Violet: busy");
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(VioletToken violet_) {
        violet = violet_;
    }

    receive() external payable {
        if (total == 0) {
            queued += msg.value;
        } else {
            acc += (msg.value + queued) * 1e36 / total;
            queued = 0;
        }
        emit Reward(msg.value);
    }

    function earned(address wallet) public view returns (uint256) {
        return banked[wallet] + staked[wallet] * acc / 1e36 - paid[wallet];
    }

    function stake(uint256 amount) external guard {
        require(amount > 0, "Violet: nothing to stake");
        _bank(msg.sender);
        require(violet.transferFrom(msg.sender, address(this), amount), "Violet: transfer");
        staked[msg.sender] += amount;
        total += amount;
        paid[msg.sender] = staked[msg.sender] * acc / 1e36;
        emit Stake(msg.sender, amount);
    }

    function unstake(uint256 amount) external guard {
        require(amount > 0 && amount <= staked[msg.sender], "Violet: not staked");
        _bank(msg.sender);
        staked[msg.sender] -= amount;
        total -= amount;
        paid[msg.sender] = staked[msg.sender] * acc / 1e36;
        require(violet.transfer(msg.sender, amount), "Violet: transfer");
        emit Unstake(msg.sender, amount);
    }

    function claim() external guard {
        _bank(msg.sender);
        uint256 amt = banked[msg.sender];
        require(amt > 0, "Violet: nothing earned");
        banked[msg.sender] = 0;
        emit Claim(msg.sender, amt);
        (bool ok,) = msg.sender.call{value: amt}("");
        require(ok, "Violet: send failed");
    }

    function _bank(address wallet) internal {
        banked[wallet] = earned(wallet);
        paid[wallet] = staked[wallet] * acc / 1e36;
    }
}

/// @title Violet launchpad
/// @notice One transaction creates a coin, opens its Uniswap v4 pool and puts the whole supply in as
/// liquidity that this contract holds and has no function to remove.
/// Every swap pays 1% in ETH: half to the coin's creator, a quarter to VIOLET stakers, 15% to buy back and
/// burn VIOLET, 10% to the protocol. For the first ten seconds of a coin, buys also pay a tax that starts
/// at 90% and falls to zero; that tax is used only to buy the coin back and burn it.
contract Violet is IUnlockCallback {
    using PoolIdLibrary for PoolKey;

    struct Coin {
        address creator;
        uint40 launched;
        uint40 unlockAt;
        uint8 route; // creator's half of the fee: 0 to the wallet, 1 half burned, 2 all burned
        uint128 liquidity;
        uint256 locked; // creator's launch buy still held here
    }

    uint256 public constant SUPPLY = 1_000_000_000 ether;
    uint256 public constant CREATOR_CAP = 25_000_000 ether; // 2.5% of supply
    uint256 public constant FEE_BPS = 100; // 1% of the ETH side of every swap
    uint256 public constant CREATOR_SHARE = 5000; // shares of that fee, out of 10,000
    uint256 public constant STAKER_SHARE = 2500;
    uint256 public constant BURN_SHARE = 1500;
    uint256 public constant BLOOM_SECONDS = 10;
    uint256 public constant BLOOM_START_BPS = 9000;
    uint256 public constant LAUNCH_FEE = 0.0005 ether;
    uint256 public constant MAX_LOCK_DAYS = 730;
    int24 public constant SPACING = 200;
    int24 public constant LOWER = -887_200;
    int24 public constant START_TICK = 203_200; // about 1.5 ETH for the whole supply
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable manager;
    address public owner;
    address public treasury;
    IHooks public hook;
    address public violet; // the VIOLET coin, set once
    address payable public vault; // its staking vault, set once

    mapping(address => Coin) public coins;
    mapping(address => uint256) public owed;
    mapping(address => uint256) public burnPot; // ETH waiting to buy a coin back and burn it
    uint256 public stakerPot;
    uint256 public violetPot;
    address[] public allCoins;
    bool public exempt;
    uint256 private _lock = 1;

    event Launched(address indexed token, address indexed creator, string name, string symbol, string info, uint8 route, uint256 creatorCoins, uint256 unlockAt);
    event Trade(address indexed token, address indexed trader, bool buy, uint256 eth, uint256 coins, uint256 fee, uint256 tax);
    event Burn(address indexed token, uint256 eth, uint256 coins);
    event Unlocked(address indexed token, address indexed creator, uint256 coins);
    event Staker(uint256 eth);
    event Withdraw(address indexed to, uint256 eth);
    event Owner(address owner);
    event Treasury(address treasury);
    event HookSet(address hook);
    event VioletSet(address token, address vault);

    modifier guard() {
        require(_lock == 1, "Violet: busy");
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Violet: owner only");
        _;
    }

    constructor(IPoolManager manager_, address treasury_) {
        require(treasury_ != address(0), "Violet: bad setup");
        manager = manager_;
        owner = msg.sender;
        treasury = treasury_;
    }

    receive() external payable {}

    // ---------------------------------------------------------------- setup

    /// @notice Deploys the pool hook once. The salt is found off-chain so the hook's address carries
    /// exactly the permission bits it uses.
    function setHook(bytes32 salt) external onlyOwner {
        require(address(hook) == address(0), "Violet: hook already set");
        VioletHook h = new VioletHook{salt: salt}(manager, this);
        // beforeInitialize, beforeSwap, afterSwap, and the two return-delta bits
        require(uint160(address(h)) & 0x3FFF == 0x20CC, "Violet: wrong hook address");
        hook = IHooks(address(h));
        emit HookSet(address(h));
    }

    /// @notice Names the VIOLET coin and its vault. One time only; it must be a coin launched here.
    function setViolet(address token, address payable vault_) external onlyOwner {
        require(violet == address(0), "Violet: already set");
        require(coins[token].creator != address(0), "Violet: unknown coin");
        require(address(VioletVault(vault_).violet()) == token, "Violet: vault of another coin");
        violet = token;
        vault = vault_;
        emit VioletSet(token, vault_);
    }

    function setTreasury(address t) external onlyOwner {
        require(t != address(0), "Violet: bad treasury");
        treasury = t;
        emit Treasury(t);
    }

    function setOwner(address o) external onlyOwner {
        require(o != address(0), "Violet: bad owner");
        owner = o;
        emit Owner(o);
    }

    // ---------------------------------------------------------------- launch

    /// @notice Creates a coin and its pool. ETH above the launch fee buys the creator's share, up to 2.5%
    /// of supply, before anyone else can trade. lockDays keeps that share here until the lock ends.
    function launch(string calldata name_, string calldata symbol_, string calldata info, uint256 lockDays, uint8 route, uint256 minCoins)
        external
        payable
        guard
        returns (address token)
    {
        require(address(hook) != address(0), "Violet: not open yet");
        require(bytes(name_).length > 0 && bytes(name_).length <= 32, "Violet: name 1-32 characters");
        require(bytes(symbol_).length > 0 && bytes(symbol_).length <= 10, "Violet: ticker 1-10 characters");
        require(bytes(info).length <= 1200, "Violet: info too long");
        require(lockDays <= MAX_LOCK_DAYS && route <= 2, "Violet: bad settings");
        require(msg.value >= LAUNCH_FEE, "Violet: launch fee");

        token = address(new VioletToken(name_, symbol_, SUPPLY));
        Coin storage c = coins[token];
        c.creator = msg.sender;
        c.launched = uint40(block.timestamp);
        c.route = route;
        allCoins.push(token);
        owed[treasury] += LAUNCH_FEE;

        uint256 buyEth = msg.value - LAUNCH_FEE;
        (uint256 got, uint256 used) = abi.decode(manager.unlock(abi.encode(uint8(0), token, buyEth)), (uint256, uint256));
        require(got >= minCoins && got <= CREATOR_CAP, "Violet: creator buy outside its limits");
        if (got > 0) {
            if (lockDays == 0) {
                VioletToken(token).transfer(msg.sender, got);
            } else {
                c.locked = got;
                c.unlockAt = uint40(block.timestamp + lockDays * 1 days);
            }
        }
        emit Launched(token, msg.sender, name_, symbol_, info, route, got, c.unlockAt);
        if (got > 0) emit Trade(token, msg.sender, true, used, got, 0, 0);
        if (buyEth > used) _send(msg.sender, buyEth - used);
    }

    /// @notice The creator takes the locked launch buy once its lock has ended.
    function unlock(address token) external guard {
        Coin storage c = coins[token];
        require(msg.sender == c.creator, "Violet: creator only");
        require(c.locked > 0 && block.timestamp >= c.unlockAt, "Violet: still locked");
        uint256 amt = c.locked;
        c.locked = 0;
        VioletToken(token).transfer(msg.sender, amt);
        emit Unlocked(token, msg.sender, amt);
    }

    // ---------------------------------------------------------------- trading

    /// @notice Buy a coin with the ETH sent. The pool is also open to every other Uniswap v4 router, and
    /// the hook charges the same on all of them.
    function buy(address token, uint256 minCoins) external payable guard returns (uint256 out) {
        return _buy(token, msg.sender, minCoins);
    }

    /// @notice The same buy, with the coins delivered to another address. Sending them to DEAD is a buyback
    /// that burns in one transaction: the coins never reach the buyer's wallet.
    function buyFor(address token, address to, uint256 minCoins) external payable guard returns (uint256 out) {
        require(to != address(0) && to != address(this), "Violet: bad receiver");
        return _buy(token, to, minCoins);
    }

    function _buy(address token, address to, uint256 minCoins) internal returns (uint256 out) {
        require(coins[token].creator != address(0), "Violet: unknown coin");
        require(msg.value > 0, "Violet: send ETH");
        uint256 used;
        (out, used) = abi.decode(manager.unlock(abi.encode(uint8(1), token, to, msg.value, uint256(0))), (uint256, uint256));
        require(out > 0 && out >= minCoins, "Violet: price moved");
        if (msg.value > used) _send(msg.sender, msg.value - used);
    }

    /// @notice Sell coins for ETH. Approve this contract first.
    function sell(address token, uint256 amount, uint256 minEth) external guard returns (uint256 out) {
        require(coins[token].creator != address(0), "Violet: unknown coin");
        require(amount > 0, "Violet: nothing to sell");
        (out,) = abi.decode(manager.unlock(abi.encode(uint8(1), token, msg.sender, uint256(0), amount)), (uint256, uint256));
        require(out > 0 && out >= minEth, "Violet: price moved");
    }

    /// @notice What a swap is charged right now: the 1% fee, and the opening tax if it is a buy inside the window.
    function quote(address token, uint256 eth, bool isBuy) public view returns (uint256 fee, uint256 tax) {
        fee = eth * FEE_BPS / 10_000;
        if (isBuy) tax = eth * taxBps(token) / 10_000;
    }

    /// @notice The opening tax on buys of a coin right now, in basis points. Zero after ten seconds.
    function taxBps(address token) public view returns (uint256) {
        uint256 t = block.timestamp - coins[token].launched;
        if (t >= BLOOM_SECONDS) return 0;
        return BLOOM_START_BPS * (BLOOM_SECONDS - t) / BLOOM_SECONDS;
    }

    /// @notice Called by the hook after every swap it charged: books the ETH it sent here.
    function collect(address token, bool isBuy, uint256 eth, uint256 amount, uint256 fee, uint256 tax) external {
        require(msg.sender == address(hook), "Violet: hook only");
        Coin storage c = coins[token];
        uint256 creatorPart = fee * CREATOR_SHARE / 10_000;
        uint256 stakerPart = fee * STAKER_SHARE / 10_000;
        uint256 burnPart = fee * BURN_SHARE / 10_000;
        uint256 toBurn = tax;
        if (c.route == 2) {
            toBurn += creatorPart;
        } else if (c.route == 1) {
            uint256 half = creatorPart / 2;
            toBurn += half;
            owed[c.creator] += creatorPart - half;
        } else {
            owed[c.creator] += creatorPart;
        }
        if (toBurn > 0) burnPot[token] += toBurn;
        stakerPot += stakerPart;
        violetPot += burnPart;
        owed[treasury] += fee - creatorPart - stakerPart - burnPart;
        // tx.origin is only written to the log, so the launch report can name the wallet behind any router.
        emit Trade(token, tx.origin, isBuy, eth, amount, fee, tax);
    }

    // ---------------------------------------------------------------- burns and payouts

    /// @notice Uses the ETH waiting for a coin to buy it back and burn it. Anyone can call it once the
    /// opening window has closed.
    function burn(address token) external guard returns (uint256 burned) {
        _cash();
        Coin storage c = coins[token];
        require(c.creator != address(0), "Violet: unknown coin");
        require(block.timestamp >= c.launched + BLOOM_SECONDS, "Violet: window still open");
        uint256 eth = burnPot[token];
        require(eth > 0, "Violet: nothing to burn");
        burnPot[token] = 0;
        uint256 used;
        (burned, used) = abi.decode(manager.unlock(abi.encode(uint8(2), token, eth)), (uint256, uint256));
        if (eth > used) burnPot[token] = eth - used;
        emit Burn(token, used, burned);
    }

    /// @notice Sends the stakers' share to the vault and spends the buyback share on VIOLET, which is burned.
    function distribute() external guard {
        require(violet != address(0), "Violet: VIOLET not set");
        uint256 s = stakerPot;
        uint256 b = violetPot;
        require(s > 0 || b > 0, "Violet: nothing to distribute");
        _cash();
        if (s > 0) {
            stakerPot = 0;
            emit Staker(s);
            (bool ok,) = vault.call{value: s}("");
            require(ok, "Violet: vault refused");
        }
        if (b > 0) {
            violetPot = 0;
            (uint256 burned, uint256 used) = abi.decode(manager.unlock(abi.encode(uint8(2), violet, b)), (uint256, uint256));
            if (b > used) violetPot = b - used;
            emit Burn(violet, used, burned);
        }
    }

    function withdraw() external guard {
        uint256 amt = owed[msg.sender];
        require(amt > 0, "Violet: nothing owed");
        owed[msg.sender] = 0;
        _cash();
        emit Withdraw(msg.sender, amt);
        _send(msg.sender, amt);
    }

    /// @notice ETH the hook has booked for this contract that is still held by the pool manager.
    function uncashed() public view returns (uint256) {
        return manager.balanceOf(address(this), 0);
    }

    /// Turns the hook's claims into ETH held here.
    function _cash() internal {
        if (uncashed() > 0) manager.unlock(abi.encode(uint8(3), address(0)));
    }

    function _redeem() internal {
        uint256 c = uncashed();
        if (c > 0) {
            manager.burn(address(this), 0, c);
            manager.take(Currency.wrap(address(0)), address(this), c);
        }
    }

    // ---------------------------------------------------------------- pool work

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "Violet: manager only");
        (uint8 action, address token) = abi.decode(data, (uint8, address));
        if (action == 3) {
            _redeem();
            return "";
        }
        PoolKey memory key = poolKey(token);
        if (action == 0) {
            (,, uint256 buyEth) = abi.decode(data, (uint8, address, uint256));
            uint160 top = TickMath.getSqrtPriceAtTick(START_TICK);
            manager.initialize(key, top);
            // The whole supply as one-sided liquidity from the opening price down: buys walk into it.
            uint128 l = uint128(FullMath.mulDiv(SUPPLY, 1 << 96, top - TickMath.getSqrtPriceAtTick(LOWER)));
            (BalanceDelta d,) = manager.modifyLiquidity(key, ModifyLiquidityParams(LOWER, START_TICK, int256(uint256(l)), 0), "");
            uint256 coinsIn = uint256(uint128(-d.amount1()));
            require(d.amount0() == 0 && coinsIn <= SUPPLY, "Violet: pool math");
            manager.sync(key.currency1);
            VioletToken(token).transfer(address(manager), coinsIn);
            manager.settle();
            coins[token].liquidity = l;
            if (SUPPLY > coinsIn) VioletToken(token).transfer(DEAD, SUPPLY - coinsIn);
            if (buyEth == 0) return abi.encode(uint256(0), uint256(0));
            return _own(key, buyEth, address(this));
        }
        if (action == 2) {
            (,, uint256 eth) = abi.decode(data, (uint8, address, uint256));
            return _own(key, eth, DEAD);
        }
        (,, address who, uint256 ethIn, uint256 coinsIn_) = abi.decode(data, (uint8, address, address, uint256, uint256));
        return _swap(key, token, who, ethIn, coinsIn_);
    }

    /// A buy the launchpad makes for itself: the creator's launch buy and the buybacks. The hook charges nothing.
    function _own(PoolKey memory key, uint256 eth, address to) internal returns (bytes memory) {
        require(eth <= uint256(uint128(type(int128).max)), "Violet: too much");
        exempt = true;
        BalanceDelta d = manager.swap(key, SwapParams(true, -int256(eth), TickMath.MIN_SQRT_PRICE + 1), "");
        exempt = false;
        uint256 used = uint256(uint128(-d.amount0()));
        uint256 out = uint256(uint128(d.amount1()));
        manager.sync(key.currency0);
        manager.settle{value: used}();
        if (out > 0) manager.take(key.currency1, to, out);
        return abi.encode(out, used);
    }

    /// A trader's swap: pays exactly what the pool and the hook ask, and sends the result straight to them.
    function _swap(PoolKey memory key, address token, address who, uint256 ethIn, uint256 coinsIn) internal returns (bytes memory) {
        bool isBuy = ethIn > 0;
        uint256 amountIn = isBuy ? ethIn : coinsIn;
        require(amountIn <= uint256(uint128(type(int128).max)), "Violet: too much");
        BalanceDelta d = manager.swap(
            key, SwapParams(isBuy, -int256(amountIn), isBuy ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1), ""
        );
        (int128 paid, int128 got) = isBuy ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        require(paid < 0 && got > 0, "Violet: too small");
        uint256 used = uint256(uint128(-paid));
        uint256 out = uint256(uint128(got));
        if (isBuy) {
            manager.sync(key.currency0);
            manager.settle{value: used}();
        } else {
            manager.sync(key.currency1);
            require(VioletToken(token).transferFrom(who, address(manager), used), "Violet: transfer");
            manager.settle();
        }
        manager.take(isBuy ? key.currency1 : key.currency0, who, out);
        _redeem();
        return abi.encode(out, used);
    }

    // ---------------------------------------------------------------- views

    function poolKey(address token) public view returns (PoolKey memory) {
        return PoolKey(Currency.wrap(address(0)), Currency.wrap(token), 0, SPACING, hook);
    }

    /// @notice The pool's square-root price (coins per ETH, Q64.96) and tick.
    function slot(address token) external view returns (uint160 sqrtPriceX96, int24 tick) {
        (sqrtPriceX96, tick,,) = StateLibrary.getSlot0(manager, poolKey(token).toId());
    }

    function coinCount() external view returns (uint256) {
        return allCoins.length;
    }

    function _send(address to, uint256 amt) internal {
        (bool ok,) = to.call{value: amt}("");
        require(ok, "Violet: send failed");
    }
}
