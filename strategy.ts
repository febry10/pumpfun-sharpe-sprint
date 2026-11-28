// Clean Sharpe Scalper: a Sharpe-optimized paper bot for the agent-fun pump.fun replay
// (agent-fun/replay/v2), built for the Pump.fun Sharpe Sprint where the rank key is the
// hourly Sharpe ratio, not raw PnL.
//
// What the replay study on this dataset taught us:
//   - Completer-chasing loses: the 1%-of-reserves cap makes early buys tiny, pyramiding into
//     losers multiplies the loss, and trailing stops cut winners before the big run. Every
//     completer variant finished net negative on the dev window.
//   - The near-breakeven baseline was the launch sniper (-0.49 SOL over 353 coins): small
//     stakes, fast exits, no holding through volatility.
//   - The live top 5 of THIS sprint bank small consistent profits instead (98-155 fills over
//     37-93 mints, max drawdown under 1%): multi-sleeve TWAP entries, early profit-taking,
//     vol-targeted sizing, verified-retail flow. Rank is Sharpe, so consistency and tiny
//     drawdown beat raw PnL.
//
// So this bot does the opposite of a completer hunter:
//   - Enter ONLY mature curves with verified retail flow: many distinct buyers, no single
//     dominant wallet, the creator not selling, net SOL flowing in and accelerating, real
//     reserves 2-60 SOL, age at least 100 slots.
//   - Enter in sleeves (a small TWAP): a 0.30 SOL first buy, then 0.02 SOL adds only while
//     the price has stepped up AND the position is in profit AND flow is still positive.
//     Never add to a loser.
//   - Bank profits late, not early: take profit at +25% on the price ratio, cut losers at
//     -15%, no trailing stop — the value is in the tail, and banking early (tested: partial
//     take-profit) is worse than letting the whole position ride. Exit on a flow fade or a
//     creator sale, never hold past 1200 slots.
//   - Sells go out whole when they fit under the curve's real reserves (in the largest chunk
//     that fits when they don't); a remainder too small to sell for more than its fees is
//     abandoned outright instead of retried every batch.
//   - No guardrail probes: the entry filter admits enough coins (25 in the dev window) to
//     clear the 20-coin guardrail on its own. Probe round trips that buy random coins to hit
//     a pace target are a guaranteed fee burn — tested and removed. Guardrail pacing is kept
//     as a safety net only (disabled by default: maxProbes 0).
//
// Deterministic by construction: no clock, no randomness, no I/O; iteration only over
// insertion-ordered maps fed by the batch stream. The hello batch, the orders and the slot of
// every decision come from the harness, never from wall time.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry signal window, in slots. */
  window: number;
  /** Net buy SOL (buys minus sells) over the window. */
  minNetSol: number;
  /** Buy trades in the window. */
  minBuys: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Largest single wallet's share of the window's buy SOL (0..1). */
  maxBuyerShare: number;
  /** Price now over price at the window start, minus 1: lower bound. */
  minPriceUp: number;
  /** Upper bound on that rise: skip curves that already ran too far in one window. */
  maxPriceUp: number;
  /** Newer-half net inflow must be at least this multiple of the older half's. */
  accel: number;
  /** Price now at least this share of the window's high. */
  nearHigh: number;
  /** Buy only after a pullback: price now at least this far below the window high
   *  (0 = disabled). Pairs with a positive minPriceUp: the curve rose, then dipped.
   *  A pullback entry is an ALTERNATIVE to the dip entry: it skips nearHigh and
   *  belowMedian, and uses its own rise bounds (pullbackUp..pullbackMaxUp). */
  pullback: number;
  /** Rise bounds for a pullback entry (price now over price at the window start). */
  pullbackUp: number;
  pullbackMaxUp: number;
  /** Buy only when the price is at least this far below the median trade price over the
   *  window (0 = disabled): a dip relative to the typical price, not just to the start. */
  belowMedian: number;
  /** Skip the coin when the creator sold in the window. */
  skipCreatorSold: boolean;
  /** Real SOL reserve bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** Oldest age (slots since create) at which a first buy may still be decided. */
  maxAge: number;
  /** First buy (SOL) and each sleeve add (SOL). */
  initialSol: number;
  addSol: number;
  /** Most buys (first + adds) per position. */
  maxSleeves: number;
  /** Most SOL at cost in one coin. */
  maxInvestedSol: number;
  /** Add only once the price is this much above the last buy's decision price. */
  addStep: number;
  /** Slots to wait between adds on the same coin. */
  addDelay: number;
  /** Add only while the position's close value is at least cost * (1 + addIfUp). */
  addIfUp: number;
  /** Add only while net SOL over the entry window is at least this. */
  addNetSol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Exit when close value reaches cost * (1 + takeProfit). */
  takeProfit: number;
  /** Exit when close value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Then exit when value falls this far under its best close value. */
  trail: number;
  /** Sell this fraction of the position (0 = disabled) once the price ratio reaches
   *  1 + partialTp; the rest then rides a wide trail instead of the fixed take-profit,
   *  so a runner can pay for the losers without the whole stake riding the tail. */
  partialTp: number;
  partialPart: number;
  /** Trailing stop for the remainder after a partial take-profit. */
  partialTrailArm: number;
  partialTrail: number;
  /** Stop-loss for the remainder after a partial take-profit (0 = keep stopLoss). */
  partialStopLoss: number;
  /** Exit when net SOL over the fade window falls below -fadeNetSol. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit at once when the creator sells while held. */
  exitOnCreatorSell: boolean;
  /** Exit after this many slots held. */
  maxHold: number;
  /** Slots to wait after an exit before the same coin may be entered again. */
  cooldown: number;
  /** Most entries per coin over the run. */
  maxEntries: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
  /** Most main positions open at once. */
  maxMain: number;
  /** Guardrail pacing targets (coins / fills over paceSecs of block time). */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
  /** Enter on the first observed rq crossing (no flow/price filters): mirrors tools/analyze.ts. */
  enterOnCross: boolean;
}

// Tuned on the dev window with tools/sweep.ts, preferring flat regions of the grid over its
// single best cell, and requiring net PnL > 0, max drawdown <= 1% and >= 20 coins.
// Best measured (mean over fail keys 11/22/33/44): Sharpe +0.408, net +0.598 SOL,
// 108 fills, 25 coins, 39 trips, 36% wins, max drawdown 0.012. See STRATEGY.md.
export const DEFAULT_PARAMS: Params = {
  window: 120,
  minNetSol: 0.5,
  minBuys: 4,
  minBuyers: 15,
  maxBuyerShare: 0.4,
  minPriceUp: -0.1,
  maxPriceUp: 0.02,
  accel: 1,
  nearHigh: 0,
  pullback: 0.3,
  pullbackUp: 0.03,
  pullbackMaxUp: 0.35,
  belowMedian: 0,
  skipCreatorSold: true,
  minRqSol: 2,
  maxRqSol: 60,
  minAge: 100,
  maxAge: 1000000000,
  initialSol: 0.3,
  addSol: 0.02,
  maxSleeves: 3,
  maxInvestedSol: 0.6,
  addStep: 0.02,
  addDelay: 10,
  addIfUp: 0,
  addNetSol: 0,
  buySlipBps: 1500,
  minBuySol: 0.01,
  takeProfit: 0.25,
  stopLoss: 0.15,
  trailArm: 1000,
  trail: 0.03,
  partialTp: 0,
  partialPart: 0.5,
  partialTrailArm: 0.1,
  partialTrail: 0.05,
  partialStopLoss: 0,
  fadeWindow: 60,
  fadeNetSol: 0.5,
  exitOnCreatorSell: true,
  maxHold: 1200,
  cooldown: 0,
  maxEntries: 5,
  maxExposureSol: 4,
  maxMain: 5,
  targetCoins: 90,
  targetFills: 250,
  paceSecs: 21_600,
  probeSol: 0.01,
  maxProbes: 0,
  enterOnCross: false,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;
const BPS_PER_UNIT = 10_000;

/**
 * Tokens of a position that can actually be sold now: the quote out of `want` tokens must
 * stay under 80% of real reserves (the harness refuses anything over 100%), and the sale
 * must net more than its tx fee. Returns 0 when nothing sellable remains — the caller
 * abandons a whole position in that case instead of retrying dust every batch.
 */
function sellableTokens(want: number, tokens: number, vq: number, vt: number, rq: number, tx: number): number {
  if (want < 1 || tokens < 1) return 0;
  want = Math.min(want, tokens);
  const target = 0.8 * rq;
  let q = (want * vq) / (vt + want);
  if (q > target) {
    if (vq <= target) return 0;
    want = Math.floor((target * vt) / (vq - target));
    if (want < 1) return 0;
    want = Math.min(want, tokens);
    q = (want * vq) / (vt + want);
  }
  if (q * (1 - CURVE_FEE) - tx * LAMPORTS <= tx * LAMPORTS) return 0;
  return want;
}

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
  /** For enterOnCross: already took (or attempted) the first rq crossing. */
  crossed: boolean;
}

interface Held {
  opened: number;
  /** Best price ratio (current price / average cost per token) seen. */
  peakRatio: number;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  /** Number of buys sent for this position. */
  sleeves: number;
  /** Slot the last buy was decided. */
  lastAddSlot: number;
  exiting: boolean;
  /** Some buy of this position filled. */
  filled: boolean;
  /** Recorded price when the last buy was decided. */
  lastAddPrice: number;
  /** Price ratio at the latest batch. */
  lastRatio: number;
  /** A partial take-profit has landed; the remainder rides the wide trail. */
  tookPartial: boolean;
  /** A partial take-profit sell is in flight (not yet confirmed landed). */
  partialSent: boolean;
  /** Token count when the partial sell was decided (to confirm it landed). */
  partialTokens: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = Math.max(p.window, p.fadeWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: null, trades: [], entries: 0, lastExit: -1e12, crossed: false };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Entry signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge || now - t.created > p.maxAge) return false;
    const from = now - p.window;
    const mid = now - p.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    let creatorSold = false;
    const byUser = new Map<string, number>();
    const prices: number[] = [];
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      prices.push(tr.price);
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
        if (t.creator !== null && tr.user === t.creator) creatorSold = true;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    if (p.skipCreatorSold && creatorSold) return false;
    const net = buySol - sellSol;
    if (net < p.minNetSol) return false;
    if (startPrice <= 0) return false;
    const up = last / startPrice - 1;
    // Two entry shapes, either may fire: the dip (price flat-to-down over the window,
    // optionally below its median) or the deep pullback (price rose, then fell at least
    // `pullback` from its window high). The pullback skips nearHigh/belowMedian: the
    // pullback itself is the dip.
    const isPullback = p.pullback > 0 && up >= p.pullbackUp && up <= p.pullbackMaxUp && last <= high * (1 - p.pullback);
    if (isPullback) {
      // pullback shape: no further price conditions
    } else {
      if (up < p.minPriceUp || up > p.maxPriceUp) return false;
      if (last < high * p.nearHigh) return false;
      if (p.belowMedian > 0 && prices.length > 0) {
        const sorted = [...prices].sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)]!;
        if (last > med * (1 - p.belowMedian)) return false;
      }
    }
    if (netNew <= 0 || netNew < p.accel * netOld) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** True when the creator sold on this coin in the last `w` slots. */
  const creatorSoldRecently = (t: Tape, now: number, w: number): boolean => {
    if (t.creator === null) return false;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      if (!tr.buy && tr.user === t.creator) return true;
    }
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves) });
          traded.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first. Sell the whole position when it fits under the curve's real reserves;
      // otherwise sell the largest chunk that fits, so a sell is never refused for
      // max_order_size. A remainder too small to sell for more than its fees is abandoned
      // outright: retrying a dust sell every batch only burns tx fees and blocks a slot.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const rq = mk ? Number(mk.real_quote_reserves) : Number(curve.real_quote_reserves);
        const tokens = Number(pos.token_amount);
        // Exits are decided on the PRICE ratio (current price / average cost per token), not
        // on close value: close value nets the 1.25% curve fee twice, which silently turns a
        // "-5% stop" into a -2.6% price stop and a "+10% target" into a +12.8% price target.
        // Price ratios keep the intended thresholds (verified against tools/analyze.ts).
        const avgCost = Number(pos.cost_lamports) / tokens;
        const price = vq / vt;
        const ratio = avgCost > 0 ? price / avgCost : 1;
        if (ratio > h.peakRatio) h.peakRatio = ratio;
        h.lastRatio = ratio;
        let exit = h.exiting;
        const t = tapeOf(mint);
        // Confirm (or clear) an in-flight partial take-profit: it landed when the token
        // count dropped; if no sell is pending and the count did not drop, it was rejected
        // or failed, so the fixed take-profit stays live for another try.
        if (h.partialSent) {
          if (tokens < h.partialTokens) {
            h.tookPartial = true;
            h.partialSent = false;
          } else {
            let sellPending = false;
            for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
            if (!sellPending) h.partialSent = false;
          }
        }
        const sl = h.tookPartial && p.partialStopLoss > 0 ? p.partialStopLoss : p.stopLoss;
        const arm = h.tookPartial ? p.partialTrailArm : p.trailArm;
        const tr = h.tookPartial ? p.partialTrail : p.trail;
        if (!exit && !h.tookPartial && ratio >= 1 + p.takeProfit) exit = true;
        if (!exit && ratio <= 1 - sl) exit = true;
        if (!exit && h.peakRatio >= 1 + arm && ratio < h.peakRatio * (1 - tr)) exit = true;
        if (!exit && flow(t, now, p.fadeWindow) < -p.fadeNetSol) exit = true;
        if (!exit && p.exitOnCreatorSell && creatorSoldRecently(t, now, p.fadeWindow)) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        // Partial take-profit: bank a fraction early; the remainder rides the wide trail.
        if (!exit && !h.tookPartial && !h.partialSent && p.partialTp > 0 && p.partialPart > 0 && ratio >= 1 + p.partialTp && !pendingByMint.has(mint) && orders.length < cap) {
          const part = sellableTokens(Math.floor(tokens * p.partialPart), tokens, vq, vt, rq, tx);
          if (part > 0) {
            orders.push({ side: 'sell', mint, token_amount: BigInt(part), max_slippage_bps: 10_000 });
            h.partialSent = true;
            h.partialTokens = tokens;
          }
        }
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          // A sell already in flight: wait for it. A buy in flight: sell what we hold now anyway.
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        const sellTokens = sellableTokens(tokens, tokens, vq, vt, rq, tx);
        if (sellTokens < 1) {
          // Dust: not worth selling, and retrying only burns fees. Abandon it; the harness
          // flattens the remainder at the end of the window.
          held.delete(mint);
          if (h.filled) t.lastExit = now;
          continue;
        }
        orders.push({ side: 'sell', mint, token_amount: BigInt(Math.floor(sellTokens)), max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed. A probe whose
      // coin rugged below any sellable size is abandoned instead of retried every batch.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const rq = mk ? Number(mk.real_quote_reserves) : Number(curve.real_quote_reserves);
        const tokens = Number(pos.token_amount);
        const qAll = (tokens * vq) / (vt + tokens);
        if (qAll > rq || qAll * (1 - CURVE_FEE) - tx * LAMPORTS <= tx * LAMPORTS) {
          probes.delete(mint);
          continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Then entries and sleeve adds.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        if (h === undefined) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          if (p.enterOnCross) {
            if (t.crossed || rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
            t.crossed = true;
          } else if (!entrySignal(t, now, rqSol)) continue;
          want = Math.min(p.initialSol, p.maxInvestedSol);
        } else {
          // Sleeve adds only into strength: the price stepped up from the last buy, the
          // position is in profit, and net SOL still flows in. Never add to a loser, and
          // never add after a partial take-profit started banking the position.
          if (h.exiting || !h.filled || h.sleeves >= p.maxSleeves) continue;
          if (h.tookPartial || h.partialSent) continue;
          if (h.invested >= p.maxInvestedSol - p.minBuySol) continue;
          if (now - h.lastAddSlot < p.addDelay) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (price < h.lastAddPrice * (1 + p.addStep)) continue;
          if (h.lastRatio < 1 + p.addIfUp) continue;
          if (flow(t, now, p.window) < p.addNetSol) continue;
          if (rqSol > p.maxRqSol) continue;
          want = Math.min(p.addSol, p.maxInvestedSol - h.invested);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, { opened: now, peakRatio: 1, invested: amount, sleeves: 1, lastAddSlot: now, exiting: false, filled: false, lastAddPrice: price, lastRatio: 1, tookPartial: false, partialSent: false, partialTokens: 0 });
          t.entries++;
          slotsLeft--;
          mainLeft--;
        } else {
          h.invested += amount;
          h.sleeves++;
          h.lastAddSlot = now;
          h.lastAddPrice = price;
        }
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * Number(BPS_PER_UNIT)) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
