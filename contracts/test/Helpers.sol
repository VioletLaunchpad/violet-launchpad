// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Violet, VioletToken} from "../src/Violet.sol";

/// Test only: an outside router. Swaps straight on the PoolManager in all four exact-in / exact-out shapes.
contract Swapper is IUnlockCallback {
    IPoolManager public immutable m;

    constructor(IPoolManager m_) {
        m = m_;
    }

    /// amount < 0: exact input, amount > 0: exact output. ethIn: buying the coin.
    function swap(PoolKey memory key, bool ethIn, int256 amount) external payable returns (int256 a0, int256 a1) {
        bytes memory r = m.unlock(abi.encode(msg.sender, key, ethIn, amount));
        (a0, a1) = abi.decode(r, (int256, int256));
        if (address(this).balance > 0) payable(msg.sender).transfer(address(this).balance);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(m));
        (address who, PoolKey memory key, bool z, int256 amt) = abi.decode(data, (address, PoolKey, bool, int256));
        BalanceDelta d = m.swap(key, SwapParams(z, amt, z ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1), "");
        int128 d0 = d.amount0();
        int128 d1 = d.amount1();
        if (d0 < 0) m.settle{value: uint256(uint128(-d0))}();
        if (d1 < 0) {
            m.sync(key.currency1);
            VioletToken(Currency.unwrap(key.currency1)).transferFrom(who, address(m), uint256(uint128(-d1)));
            m.settle();
        }
        if (d0 > 0) m.take(key.currency0, who, uint256(uint128(d0)));
        if (d1 > 0) m.take(key.currency1, who, uint256(uint128(d1)));
        return abi.encode(int256(d0), int256(d1));
    }

    receive() external payable {}
}

/// Test only: tries to open a pool with the Violet hook, and to pull the launchpad's liquidity out.
contract Intruder is IUnlockCallback {
    IPoolManager public m;

    function open(IPoolManager m_, PoolKey memory key) external {
        m_.initialize(key, 1 << 96);
    }

    function pull(IPoolManager m_, PoolKey memory key, int256 liq) external {
        m = m_;
        m_.unlock(abi.encode(key, liq));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, int256 liq) = abi.decode(data, (PoolKey, int256));
        m.modifyLiquidity(key, ModifyLiquidityParams(-887_200, 203_200, -liq, 0), "");
        return "";
    }
}

/// Test only: a trader that tries to re-enter the launchpad when it is paid ETH.
contract Greedy {
    Violet public immutable pad;
    address public token;
    uint256 public tries;

    constructor(Violet p) {
        pad = p;
    }

    function go(address t) external payable {
        token = t;
        pad.buy{value: msg.value}(t, 0);
        VioletToken(t).approve(address(pad), type(uint256).max);
        pad.sell(t, VioletToken(t).balanceOf(address(this)), 0);
    }

    receive() external payable {
        if (tries < 3) {
            tries++;
            try pad.buy{value: msg.value}(token, 0) {} catch {}
        }
    }
}
