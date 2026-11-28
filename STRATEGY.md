# Strategy notes — Clean Sharpe Scalper

Tuned on the kit's frozen 24-hour dev window (2026-11-02 → 03, 1222 coins, 35
completions) with `tools/backtest.ts` and `tools/sweep.ts`. Every setting below is
scored as the **mean hourly Sharpe over 4 failed-transaction draws** (fail keys
11/22/33/44 — the final window's draw is secret, so no setting is ever picked on
one lucky draw), and a setting only counts if net PnL > 0.

## What the morning replay study taught us (same dataset, same harness)

- Completer-chasing loses: the 1%-of-reserves cap makes early buys tiny,
  pyramiding into losers multiplies the loss, and trailing stops cut winners
  before the 14.7x run. Every completer variant finished net negative.
- Only 7 of the 35 completers are tradeable at all: 28 complete via a single
  giant whale trade (rq jumps from <2 to 85 in one trade).
- With realistic 2-slot latency, every simple price rule is negative in
  forward-return analysis (spikes do not persist for 2 slots — you cannot
  transact at printed spike prices).
- The launch sniper was the near-breakeven baseline (-0.49 SOL over 353 coins).

## The big finding: the guardrail probes were the loss

The first sweeps ran with the guardrail-pacing probes on (target 90 coins /
250 fills over 6h). They looked like the strategy was losing ~-0.05 SOL.
With probes off (`maxProbes: 0`) the same strict-filter main strategy is
**positive** — the probes were buying random coins to hit a pace target the
strict filter could not meet, losing ~3% per round trip, occupying position
slots, and inflating the fill/coin/trip counts (235 of 288 fills were probes).
Lesson: pace targets must match what the entry filter can actually admit;
a probe that buys a random coin is a guaranteed fee burn. Probes are now
disabled by default; the main strategy clears the 20-coin guardrail on its own.

## What actually works (all measured, 4-key means)

| Step | Change | Sharpe | Net (SOL) | Coins | Trips |
| ---- | ------ | ------ | --------- | ----- | ----- |
| H2 dip-buy baseline (probes on) | minPriceUp -0.10, TP 0.07/SL 0.05 | -0.44 | -0.072 | 107 | 148 |
| Wider exits, trail off | TP 0.25 / SL 0.15, trailArm 1000 | -0.26 | -0.055 | 108 | 146 |
| Partial take-profit | bank 50-70% at +10-15% | -0.44 | -0.068 | 108 | 146 |
| Probes off | same exits, maxProbes 0 | +0.16 | +0.022 | 16 | 18 |
| Stricter retail filter | minBuyers 15, maxBuyerShare 0.25 | +0.19 | +0.040 | 16 | 18 |
| Re-entries | maxEntries 5, cooldown 0 | +0.19 | +0.032 | 19 | 31 |
| Younger coins | minAge 400 → 100 | +0.26 | +0.043 | 23 | 38 |
| Deep pullback shape | pullback ≥ 0.20 off the high | +0.17 | +0.072 | 11 | 14 |
| **Combined: dip + deep pullback** | pullback 0.30 | **+0.29** | **+0.12** | **25** | **40** |
| **Bigger stakes** | initial 0.03 → 0.30 SOL | **+0.41** | **+0.60** | **25** | **39** |

Notes:

- **Wider exits win, tight exits lose.** TP 0.25 / SL 0.15 with the trailing
  stop disabled beats TP 0.07 / SL 0.05 by a wide margin, and banking profits
  early (partial TP) is worse than letting the whole position ride: the value
  is in the tail, not in the first +10%.
- **Dispersion is the edge.** minBuyers 15+ distinct wallets and no single
  wallet over 25-40% of the window's buys. Looser filters admit more coins
  but dilute the edge to zero; stricter filters admit too few coins to clear
  the 20-coin guardrail.
- **Two entry shapes, OR-ed.** (1) Dip: price flat-to-down over a 120-slot
  window (up in [-10%, +2%]) with net inflow ≥ 0.5 SOL, ≥ 15 buyers, no
  dominant wallet, creator not selling, flow accelerating, rq in [2, 60],
  age ≥ 100 slots. (2) Deep pullback: price rose 3-35% over the window and
  has since fallen ≥ 30% from its window high, same flow/dispersion filters.
  Shallow pullbacks (5-10%) are losers; only ≥ 20% pullbacks are positive.
- **Sleeve adds only into strength** (price stepped up, position in profit,
  flow still positive). Never add to a loser. Bigger adds (0.10-0.30 SOL)
  raise net PnL but lower Sharpe and raise drawdown — the small 0.02 SOL
  sleeve is the Sharpe-optimal size.
- **Stake size matters because the tx fee is fixed.** The 105k-lamport fee is
  0.7% of a 0.03 SOL stake per round trip but only 0.07% of a 0.30 SOL stake,
  so bigger stakes raise both net PnL and Sharpe (0.03 → +0.29/+0.12 SOL;
  0.30 → +0.41/+0.60 SOL). It saturates at 0.30-0.50 SOL (Sharpe +0.408) and
  reverses at 0.80 (fewer fills — the 1% reserve cap and exposure bind).
- **belowMedian is a dead filter.** Requiring the price to sit 3-6% below the
  median trade price admits almost nothing (2 coins in 24h) — the price
  rarely sits that far below its own window median. Left in the code,
  disabled (0).
- **Sells go out whole when they fit** under real reserves (largest fitting
  chunk otherwise); a remainder too small to sell for more than its fees is
  abandoned outright instead of retried every batch.

## Mock-judge vs the live top 5 (dev board, 2026-11-28)

- #1 "Multi-Horizon Retail Velocity & 6h-Equalized Sharpe Engine v8": Sharpe
  53.9, net +0.313 SOL, 250 fills, 93 mints, DD 0.0034 — an extreme outlier.
- #2–#5: Sharpe 3.0–5.5, net +0.34–1.06 SOL, 98–155 fills, 37–73 mints,
  DD 0.0025–0.0068. Shared pattern: multi-sleeve TWAP, verified-retail flow,
  partial profit locks, vol-targeted sizing, 24/24 positive hours.
- Our bot matches that pattern on structure (sleeves, retail dispersion,
  flow acceleration, whole sells) but scores Sharpe +0.41 / net +0.60 SOL /
  108 fills / 25 coins / DD 0.012: fewer coins and a higher drawdown than the
  top 5, and no partial-profit lock (the sweep showed partial TP hurts this
  strategy on this window). Honest verdict: competitive on PnL, not on Sharpe.

## Honest limits

- The best variant found here is **+0.41 Sharpe** — positive, consistent
  across all four fail draws (worst key +0.405, worst net +0.596), and
  clearing the guardrails (25 coins ≥ 20, drawdown 0.012 vs the 50% hard cap)
  and the dev-profit gate (net PnL > 0, so it races the final). The dev
  leaderboard's top 5 (Sharpe 3.0-53.9) are extreme outliers over 2,337
  entries; no rule tested here (momentum, reversion, sniper, dip-buy,
  pullback, completer ride, partial TP, holder dispersion) comes close on this
  window, and the forward-return analysis shows the 2-slot latency makes most
  price signals untradeable.
- The final window is a fresh 6 hours, so dev-window numbers will not carry
  over exactly. The bot is tuned on generic flow/dispersion filters rather
  than coin-specific thresholds, and the chosen settings sit in a flat region
  of the sweep (neighbouring cells perform similarly), which is the best
  defence available against that shift.
