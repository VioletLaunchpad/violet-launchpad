<p align="center"><img src="docs/img/banner.png" alt="Violet Launchpad" width="100%"></p>

# Violet Launchpad

A token launchpad built for [Ink](https://inkonchain.com). One transaction creates the token, opens its Uniswap v4 pool and locks the whole supply as liquidity. The first ten seconds of every launch are published on the coin page.

**Site:** https://violetlaunchpad.xyz  ·  **X:** [@violetlaunchpad](https://x.com/violetlaunchpad)

## Status

| | |
|---|---|
| Site and Ink market board | live |
| Launch contracts (launchpad, pool hook, staking vault) | built, 107 checks pass on a local chain, **not deployed to Ink** |
| Outside review | not started |
| VIOLET token | not launched, no contract address |

Nothing here is an offer or financial advice. Until the contracts are on Ink, the site runs in pre-launch mode and every launch button is off.

## How a launch works

1. **One transaction.** The token is created, its v4 pool opens, and the whole supply goes in as one-sided liquidity. There is no curve to graduate from.
2. **The bloom window.** For the first ten seconds, buys carry a tax that starts at 90% and falls to zero in a straight line. Everything it collects buys that coin back and burns it. None of it goes to the creator or to the protocol.
3. **The open ledger.** The coin page prints the launch report: who bought inside the window, how much supply each wallet took, what tax each buy paid, and what the creator bought.

![Home](docs/img/hero.jpg)

## The engine

Each swap pays a 1% fee in ETH, never in the coin. The fee is split four ways:

| Share | Goes to |
|---|---|
| 50% | the creator, claimable by the wallet that launched |
| 25% | VIOLET stakers, paid in ETH by share of the stake |
| 15% | buying VIOLET on the open market and burning it |
| 10% | the protocol: keepers, indexer and the site |

Other rules the contract enforces:

- The creator can buy at most 2.5% of supply, inside the launch transaction, with an optional lock.
- The liquidity position has no function to remove it, for the creator or for the protocol.
- Fee, split and window length are constants. Nobody can change them for a coin after it launches, or before.

These are the planned parameters. The final values are the ones in the deployed contract.

![Engine](docs/img/engine.jpg)

## What is in this repository

```
contracts/        Solidity 0.8.26 on Uniswap v4-core
  src/Violet.sol    VioletToken, VioletHook, VioletVault and the Violet launchpad
  test/             107 checks, run against v4 in an in-process chain
  build.cjs         compiles with solc and writes the ABI the site uses
site/             the static site: home, Ink board, launch composer, coin page
server.mjs        small Node server: serves the site, the Ink board data and the chain config
panel/            owner panel: post the contract address, buy back and burn, dev buy, dev burn
docs/img/         images for this page
```

## Run it locally

Node 20 or newer.

```bash
cd contracts
npm install
npm run build        # compile, check contract sizes, write site/abi.json
npm test             # 107 checks
cd ..

VIOLET_DEV=1 PORT=5560 node server.mjs
```

Open http://127.0.0.1:5560. With `VIOLET_DEV=1` the server starts a test chain inside the process, deploys the contracts to it and gives the site a few test wallets, so you can launch a coin from the composer, trade it and read its launch report. Nothing in this mode touches Ink.

Without `VIOLET_DEV` the site runs in pre-launch mode. To point it at a real deployment, put a `chain.json` next to `server.mjs` with the chain id, RPC URL and contract addresses.

| Launch composer | Coin page |
|---|---|
| ![Launch](docs/img/launch.jpg) | ![Coin](docs/img/coin.jpg) |

## Owner panel

The panel is off unless `OWNER_PATH` is set to `/owner-` followed by 16 to 64 hex characters. It is served only at that path.

- Sign-in is a wallet signature. The first wallet to sign claims the panel, or set `OWNER_WALLET` to fix the owner in advance.
- The server never holds a key. It prepares a transaction, the wallet signs it, and the server records only what the receipt shows.
- Recorded actions (buyback, dev buy, dev burn) are listed on the home page with their transaction hashes.

```bash
node panel/test-panel.mjs http://127.0.0.1:5560 /owner-<your hex>   # against a VIOLET_DEV server with a fresh DATA_DIR
```

## Tests

`npm test` in `contracts/` covers, among others:

- a launch in one transaction, and that neither the launchpad nor the creator is left holding coins
- the bloom tax from 90% down to zero, and that it only applies to buys
- the 1% fee and its four-way split, for every fee route
- the creator cap and lock
- staking: deposits, ETH payouts by share, unstaking
- the buyback, including `buyFor` sending coins straight to the dead address
- that the pool price can never fall below its starting price

The checks pass on a local chain. That is not an audit.

## License

MIT
