// Split-Exit Plan: cut the position into chunks sized to pool depth, paced by real trading flow.
import { sell, maxSellForImpact } from './amm.js';
import { round, median } from '../util.js';

export const IMPACT_TARGETS = [0.01, 0.02, 0.05];
export const MAX_CHUNKS = 24;
export const REFILL_MULTIPLE = 5; // wait until organic flow >= 5x the chunk before the next chunk

// trades: [{ts (ms), usd, kind}] most recent first or any order.
export function tradeFlow(trades) {
  const t = trades.filter((x) => Number.isFinite(x.ts) && Number.isFinite(x.usd));
  if (t.length < 2) return { count: t.length, usd_per_min: null, median_trade_usd: median(t.map((x) => x.usd)), window_min: null, sell_share_pct: null };
  const tsMin = Math.min(...t.map((x) => x.ts));
  const tsMax = Math.max(...t.map((x) => x.ts));
  const windowMin = Math.max((tsMax - tsMin) / 60000, 1 / 60);
  const usd = t.reduce((s, x) => s + x.usd, 0);
  const sells = t.filter((x) => x.kind === 'sell').reduce((s, x) => s + x.usd, 0);
  return {
    count: t.length,
    window_min: round(windowMin, 2),
    usd_per_min: usd / windowMin,
    median_trade_usd: median(t.map((x) => x.usd)),
    sell_share_pct: usd > 0 ? round((sells / usd) * 100, 1) : null,
  };
}

export function splitExitPlan({ pool, amount, priceUsd, volume24hUsd, flow, feeBps = 30 }) {
  const single = sell(pool, amount, feeBps);
  if (!(pool.x > 0) || !(amount > 0)) {
    return { available: false, reason: 'no exit-grade pool liquidity', single_exit_usd: round(single.outUsd, 2) };
  }
  let chunks = MAX_CHUNKS;
  let target = null;
  for (const t of IMPACT_TARGETS) {
    const n = Math.ceil(amount / maxSellForImpact(pool, t, feeBps));
    if (n <= MAX_CHUNKS) { chunks = Math.max(1, n); target = t; break; }
  }
  const chunkTokens = amount / chunks;
  const one = sell(pool, chunkTokens, feeBps);
  const chunkPaperUsd = chunkTokens * priceUsd;

  // Pace: the slower of the 24h average flow and the most recent observed flow.
  const flows = [];
  if (volume24hUsd > 0) flows.push(volume24hUsd / 1440);
  if (flow && flow.usd_per_min > 0) flows.push(flow.usd_per_min);
  const usdPerMin = flows.length ? Math.min(...flows) : null;
  const intervalMin = usdPerMin ? Math.max(1, Math.ceil((REFILL_MULTIPLE * chunkPaperUsd) / usdPerMin)) : null;

  const best = one.outUsd * chunks; // pool fully re-balanced by organic flow between chunks
  const worst = single.outUsd; // no re-balancing at all == selling at once
  const schedule = [];
  for (let i = 0; i < chunks; i++) {
    schedule.push({
      chunk: i + 1,
      at_minute: intervalMin === null ? null : i * intervalMin,
      tokens: round(chunkTokens, 6),
      expected_usd: round(one.outUsd, 2),
      impact_pct: round(one.impactPct, 3),
    });
  }
  return {
    available: true,
    chunks,
    single_exit_is_fine: chunks === 1,
    impact_target_pct: target === null ? null : target * 100,
    impact_target_met: target !== null,
    chunk_tokens: round(chunkTokens, 6),
    chunk_paper_usd: round(chunkPaperUsd, 2),
    chunk_impact_pct: round(one.impactPct, 3),
    chunk_vs_median_trade: flow?.median_trade_usd > 0 ? round(chunkPaperUsd / flow.median_trade_usd, 2) : null,
    interval_minutes: intervalMin,
    total_duration_minutes: intervalMin === null ? null : (chunks - 1) * intervalMin,
    pace_usd_per_min: usdPerMin === null ? null : round(usdPerMin, 2),
    single_exit_usd: round(single.outUsd, 2),
    single_exit_impact_pct: round(single.impactPct, 3),
    split_exit_best_case_usd: round(best, 2),
    split_exit_worst_case_usd: round(worst, 2),
    expected_saving_usd: round(best - single.outUsd, 2),
    expected_saving_pct_of_paper: amount * priceUsd > 0 ? round(((best - single.outUsd) / (amount * priceUsd)) * 100, 2) : null,
    position_pct_of_24h_volume: volume24hUsd > 0 ? round(((amount * priceUsd) / volume24hUsd) * 100, 2) : null,
    schedule,
    assumptions: [
      `Each chunk is sized so its modelled price impact is <= ${target === null ? 'n/a (even 24 chunks exceed 5%)' : target * 100 + '%'} on the virtual constant-product pool.`,
      `Wait between chunks = time for observed trading flow to reach ${REFILL_MULTIPLE}x the chunk size (slower of 24h average and recent trades).`,
      'Best case assumes arbitrage/organic flow restores the pool price between chunks; worst case assumes none (equals a single sale).',
    ],
  };
}
