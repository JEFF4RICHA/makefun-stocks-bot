// make.fun bounty: Race a tokenized stock trading bot live for 24 hours
// Strategy: dual-lookback absolute momentum.
//   - Regime filter: an asset is tradable only when its trailing FILTER_LB-bar
//     return is above THRESHOLD (keeps the bot in cash when every asset is fading).
//   - Ranking: among passing assets, hold the TOP_N by trailing RANK_LB-bar return.
//   - Rebalance every REBALANCE_EVERY bars; positions are capped at 50% of equity.
//   - Max hold: a position is sold after MAX_HOLD bars so the bot keeps rotating
//     (and keeps its trade count up for the 20-trade guardrail).
//   - Take-profit: sell a position once it is up TP_PCT from entry (0 = disabled).
//   - Buys are deferred one batch after any sell in the same reply, because a
//     sell's proceeds never fund a buy of the same reply.
// Long only, standard library only, deterministic (no clock, no randomness).
// Uses the kit's SDK shim (vendor/makefun-bars.ts, byte-identical copy).

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const FILTER_LB = 240;        // regime filter lookback (bars)
const RANK_LB = 120;          // ranking lookback (bars)
const REBALANCE_EVERY = 60;   // rebalance period (bars)
const TOP_N = 3;              // max positions held
const THRESHOLD = 0.003;      // min trailing FILTER_LB return to be tradable (0.3%)
const MAX_HOLD = 180;         // max bars to hold a position (0 = no limit)
const TP_PCT = 0;             // take-profit from entry (0 = disabled)
const MAX_SLIPPAGE_BPS = 10_000;

/** Closes as plain numbers (price_scale units), one per batch, by symbol. */
const closes = new Map<string, number[]>();
/** Bar index at which each held position was entered. */
const entryBar = new Map<string, number>();
/** Entry close (number) of each held position, for take-profit. */
const entryPrice = new Map<string, number>();
/** Symbols to buy on the next batch (buys are deferred one batch after sells). */
let pendingBuys: string[] | null = null;
/** Number of batches seen so far (0-based bar index). */
let barIndex = -1;

function trailingReturn(symbol: string, lookback: number): number | null {
  const c = closes.get(symbol);
  if (!c || barIndex < lookback) return null;
  const now = c[barIndex];
  const then = c[barIndex - lookback];
  if (now === undefined || then === undefined || then === 0 || Number.isNaN(now) || Number.isNaN(then)) return null;
  return now / then - 1;
}

function buys(state: BarsState, symbols: readonly string[]): BuyInput[] {
  if (symbols.length === 0) return [];
  const { fees } = state.hello;
  const minNotional = BigInt(fees.min_notional_quote_units);
  const weightBps = Math.min(Math.floor(10000 / symbols.length), 5000);
  const orders: BuyInput[] = [];
  let cashLeft = state.cash;
  for (const symbol of symbols) {
    if (state.positions.has(symbol)) continue;
    if (state.close(symbol) === null) continue;
    let notional = (state.equity * BigInt(weightBps)) / BPS;
    const room = state.weightRoom(symbol);
    if (notional > room) notional = room;
    if (notional > cashLeft) notional = cashLeft;
    if (notional < minNotional) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
    cashLeft -= notional;
  }
  return orders;
}

function recordBuys(state: BarsState, orders: readonly BuyInput[]): void {
  for (const o of orders) {
    entryBar.set(o.symbol, barIndex);
    const c = state.close(o.symbol);
    if (c !== null) entryPrice.set(o.symbol, Number(c));
  }
}

await runBars({
  onBatch(state, batch) {
    barIndex += 1;
    for (const { symbol } of state.hello.symbols) {
      const c = state.close(symbol);
      const arr = closes.get(symbol) ?? [];
      arr.push(c === null ? NaN : Number(c));
      closes.set(symbol, arr);
    }
    if (state.warmingUp) return [];

    // 1. exits: max hold / take-profit, plus rotation drops on rebalance bars.
    const sellQty = new Map<string, bigint>();
    for (const [symbol, p] of state.positions) {
      const cur = state.close(symbol);
      if (cur === null) continue;
      const curNum = Number(cur);
      const held = barIndex - (entryBar.get(symbol) ?? barIndex);
      const ep = entryPrice.get(symbol);
      if ((MAX_HOLD > 0 && held >= MAX_HOLD) ||
          (TP_PCT > 0 && ep !== undefined && curNum >= ep * (1 + TP_PCT))) {
        sellQty.set(symbol, p.qty);
      }
    }

    const isRebalance = barIndex % REBALANCE_EVERY === 0 && barIndex >= Math.max(FILTER_LB, RANK_LB);
    let want: string[] = [];
    if (isRebalance) {
      const ranked: { symbol: string; ret: number }[] = [];
      for (const { symbol } of state.hello.symbols) {
        const f = trailingReturn(symbol, FILTER_LB);
        if (f === null || f <= THRESHOLD) continue;
        const r = trailingReturn(symbol, RANK_LB);
        if (r === null) continue;
        ranked.push({ symbol, ret: r });
      }
      ranked.sort((a, b) => (b.ret - a.ret) || (a.symbol < b.symbol ? -1 : 1));
      want = ranked.slice(0, TOP_N).map((x) => x.symbol);
      for (const [symbol, p] of state.positions) {
        if (!want.includes(symbol)) sellQty.set(symbol, p.qty);
      }
    }

    // 2. if anything sells, send only the sells; buys wait one batch.
    if (sellQty.size > 0) {
      const sells: OrderInput[] = [...sellQty].map(([symbol, qty]) => (
        { side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS } as OrderInput
      ));
      for (const [symbol] of sellQty) {
        entryBar.delete(symbol);
        entryPrice.delete(symbol);
      }
      if (isRebalance) pendingBuys = want;
      return sells;
    }

    // 3. no sells: execute deferred buys (as computed on the rebalance bar;
    //    re-validating one bar later would drop assets hovering at the
    //    threshold for no reason), or buy on a rebalance bar.
    if (pendingBuys !== null) {
      const list = pendingBuys;
      pendingBuys = null;
      const orders = buys(state, list);
      recordBuys(state, orders);
      return orders;
    }
    if (isRebalance) {
      const orders = buys(state, want);
      recordBuys(state, orders);
      return orders;
    }
    return [];
  },
});
