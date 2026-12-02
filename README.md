# stocks-race-bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/JEFF4RICHA/makefun-stocks-bot/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/JEFF4RICHA/makefun-stocks-bot/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A tokenized-stock trading bot for make.fun's "Race a tokenized stock trading bot live for 24 hours" bounty, $100 in USDC.

## Strategy

Dual-lookback absolute momentum, long only:

- **Regime filter:** an asset is tradable only when its trailing 240-bar (4h) return is above +0.3%. When every asset is fading, the bot holds cash instead of riding losses down.
- **Ranking:** among passing assets, hold the top 3 by trailing 120-bar (2h) return, rebalanced every 60 bars.
- **Positioning:** each position is at most 50% of equity; cash is split evenly across the held assets.
- **Max hold:** a position is sold after 180 bars so the bot keeps rotating (and keeps its trade count up for the 20-trade guardrail).
- **Buys are deferred one batch after any sell** in the same reply, because a sell's proceeds never fund a buy of the same reply.

Local grade on the frozen 24h dev window: **+$13.57 net PnL, 22 trades, 1.39% max drawdown** (official `grade-local`, deterministic across runs).

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout (see `vendor/makefun-bars.ts`, a byte-identical copy of the kit's SDK shim). Standard library only, no network, no clock, fully deterministic.

## Local grade

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=4bv4gnr8&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
