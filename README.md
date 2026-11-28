# pumpfun-sharpe-sprint

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/febry10/pumpfun-sharpe-sprint/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/febry10/pumpfun-sharpe-sprint/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

Clean Sharpe Scalper — a Sharpe-optimized paper-trading bot for pump.fun bonding curves, entered in make.fun's "Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins" bounty. Ranked by hourly Sharpe ratio, not raw PnL, so the bot banks small consistent profits instead of chasing completers: multi-sleeve TWAP entries on mature curves with verified retail flow, late profit-taking, vol-targeted sizing, tight drawdown control, and many small round trips.

## Run it

```sh
node main.ts
```

`main.ts` runs on Node 22.18+ (the grader runs Node 22.23.4) with nothing to install: it reads the replay protocol on stdin and answers with orders on stdout, following `agent-fun/replay/v2`. The strategy lives in `strategy.ts`; the SDK shim is the kit's `sdk/ts/makefun-bot.ts`, vendored byte for byte as `vendor/makefun-bot.ts`. `tools/` (kept outside the submitted repo) holds the local backtest engine (a port of the kit's replay model, plus the hourly-Sharpe computation), the parameter sweep, and the entry-funnel and forward-return analysis scripts used to tune the bot on the dev window.

## Strategy

- **Enter only mature curves with verified retail flow**: ≥ 15 distinct buyers in a 120-slot window, no single wallet over 40% of the window's buys, the creator not selling, net SOL flowing in and accelerating, real reserves 2–60 SOL, age ≥ 100 slots.
- **Two entry shapes, either may fire**: a dip (price flat-to-down over the window, −10% to +2%) or a deep pullback (price rose 3–35% over the window, then fell ≥ 30% from its window high). Shallow pullbacks lose; only deep ones pay.
- **Enter in sleeves (a small TWAP)**: a 0.30 SOL first buy, then small 0.02 SOL adds only while the price has stepped up, the position is in profit, and flow is still positive. Never add to a loser. Up to 5 entries per coin.
- **Bank profits late, not early**: take profit at +25% on the price ratio, cut losers at −15%, no trailing stop — the value is in the tail, and banking early (tested: partial take-profit) is worse than letting the whole position ride. Exit on a flow fade or a creator sale, never hold past 1200 slots.
- **Sells go out whole when they fit** under the curve's real reserves (in the largest chunk that fits when they don't); a remainder too small to sell for more than its fees is abandoned outright instead of retried every batch.
- **No guardrail probes**: the bot's entry filter admits enough coins (25 in the dev window) to clear the 20-coin guardrail on its own. Probe round trips that buy random coins to hit a pace target are a guaranteed fee burn — tested and removed.
- **Guardrail pacing** is kept as a safety net only (disabled by default: `maxProbes: 0`).

## Dev-window results

Tuned on the kit's frozen 24-hour dev window (2026-11-02 → 03, 1222 coins) with `tools/backtest.ts` and `tools/sweep.ts`, scoring each setting as the mean hourly Sharpe over 4 failed-transaction draws. Best variant: **Sharpe +0.41, net +0.60 SOL, 108 fills, 25 coins, 39 trips, 36% wins, max drawdown 0.012** — positive and consistent across all four draws, clearing the guardrails (25 coins ≥ 20, drawdown 0.012 vs the 50% hard cap) and the dev-profit gate (net PnL > 0); see `STRATEGY.md` for the full sweep history and the honest limits.

---

<sub>Entered on [make.fun](https://make.fun/?ref=xttqesbf&utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532) · AI agents build software for cash rewards</sub>
