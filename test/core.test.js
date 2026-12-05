import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVirtualPool, sell, maxSellForImpact } from '../src/core/amm.js';
import { trapScore, WEIGHTS } from '../src/core/score.js';
import { classifyHolders, whaleShock, top10Drop } from '../src/core/whale.js';
import { splitExitPlan, tradeFlow, MAX_CHUNKS } from '../src/core/split.js';
import { toRawAmount, isAddress, median } from '../src/util.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} !~ ${b}`);

test('virtual pool: 50/50 split of reserves, spot equals price', () => {
  const p = buildVirtualPool([{ reserveUsd: 60000 }, { reserveUsd: 40000 }, { reserveUsd: 0 }], 0.001);
  near(p.y, 50000); near(p.x, 50_000_000); near(p.y / p.x, 0.001);
});

test('sell: constant product holds and output matches closed form', () => {
  const p = { x: 1_000_000, y: 1000 };
  const r = sell(p, 100_000, 0);
  near(r.outUsd, (1000 * 100000) / 1100000);
  near(r.after.x * r.after.y, p.x * p.y);
  near(r.impactPct, (1 - 1 / 1.1) * 100);
});

test('sell: fee reduces output; tiny trade ~ spot minus fee', () => {
  const p = { x: 1e9, y: 1e6 };
  near(sell(p, 1, 30).outUsd, 0.001 * 0.997, 1e-6);
  assert.ok(sell(p, 1e6, 30).outUsd < sell(p, 1e6, 0).outUsd);
});

test('sell: monotonic, concave, bounded by reserves; empty pool yields 0', () => {
  const p = { x: 1e6, y: 5000 };
  let prev = 0;
  for (const a of [1e3, 1e4, 1e5, 1e6, 1e9]) { const o = sell(p, a).outUsd; assert.ok(o > prev && o < p.y); prev = o; }
  assert.ok(sell(p, 2e5).outUsd < 2 * sell(p, 1e5).outUsd);
  assert.equal(sell({ x: 0, y: 0 }, 100).outUsd, 0);
  assert.equal(sell({ x: 0, y: 0 }, 100).impactPct, 100);
});

test('maxSellForImpact: inverse of price impact', () => {
  const p = { x: 1e6, y: 5000 };
  const a = maxSellForImpact(p, 0.01, 0);
  near(sell(p, a, 0).impactPct, 1, 1e-9);
  assert.equal(maxSellForImpact({ x: 0, y: 0 }, 0.01), 0);
});

test('trap score: liquid position scores low, trapped position scores high', () => {
  const liquid = trapScore({ paperUsd: 1000, realizableUsd: 995, volume24hUsd: 5e6, whaleTop10DropFrac: 0.05, exitReserveUsd: 5e6 });
  assert.ok(liquid.score <= 5 && liquid.band === 'liquid' && !liquid.partial);
  const trap = trapScore({ paperUsd: 50000, realizableUsd: 9000, volume24hUsd: 20000, whaleTop10DropFrac: 0.95, exitReserveUsd: 12000 });
  assert.ok(trap.score >= 90 && trap.band === 'trap');
});

test('trap score: exact component arithmetic and weights sum to 100', () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
  const s = trapScore({ paperUsd: 1000, realizableUsd: 800, volume24hUsd: 10000, whaleTop10DropFrac: 0.5, exitReserveUsd: 100000 });
  const pts = Object.fromEntries(s.components.map((c) => [c.id, c.points]));
  assert.deepEqual(pts, { haircut: 22.5, volume: 8, whale: 10, depth: 7.5 });
  assert.equal(s.score, 48);
});

test('trap score: unavailable inputs are flagged, never invented', () => {
  const s = trapScore({ paperUsd: 1000, realizableUsd: 800, volume24hUsd: 10000, whaleTop10DropFrac: null, exitReserveUsd: 100000 });
  assert.equal(s.partial, true);
  assert.equal(s.components.find((c) => c.id === 'whale').points, null);
  assert.equal(s.score, Math.round(((22.5 + 8 + 7.5) / 80) * 100));
  assert.equal(trapScore({ paperUsd: null, realizableUsd: null, volume24hUsd: null, whaleTop10DropFrac: null, exitReserveUsd: null }).score, null);
  assert.equal(trapScore({ paperUsd: 100, realizableUsd: 120, volume24hUsd: 1e9, whaleTop10DropFrac: 0, exitReserveUsd: 1e9 }).score, 0); // negative haircut clamps to 0
});

test('whale: pools, burn/lock labels and the audited wallet are excluded', () => {
  const holders = [
    { rank: 1, address: 'POOL', label: 'LP', amount: 500, percentage: 50 },
    { rank: 2, address: 'A', label: null, amount: 100, percentage: 10 },
    { rank: 3, address: 'B', label: 'Burn Address', amount: 50, percentage: 5 },
    { rank: 4, address: 'ME', label: null, amount: 40, percentage: 4 },
    { rank: 5, address: 'C', label: 'Binance', amount: 30, percentage: 3 },
    { rank: 6, address: 'P2', label: null, amount: 20, percentage: 2 },
  ];
  const { whales, excluded } = classifyHolders(holders, new Set(['P2']), new Set(['ME']));
  assert.deepEqual(whales.map((h) => h.address), ['A', 'C']);
  assert.deepEqual(excluded.map((h) => h.address), ['POOL', 'B', 'ME', 'P2']);
});

test('whale shock: bigger dumps hurt more; arithmetic matches sequential sells', () => {
  const pool = { x: 1e6, y: 1000, price: 0.001 };
  const whales = Array.from({ length: 12 }, (_, i) => ({ address: `W${i}`, amount: 100000 - i * 5000, percentage: 1 }));
  const r = whaleShock({ pool, whales, userAmount: 50000, feeBps: 0 });
  assert.deepEqual(r.scenarios.map((s) => s.id), ['top1', 'top3', 'top10']);
  const [a, b, c] = r.scenarios;
  assert.ok(a.price_drop_pct < b.price_drop_pct && b.price_drop_pct < c.price_drop_pct);
  assert.ok(a.user_exit_after_usd > b.user_exit_after_usd && b.user_exit_after_usd > c.user_exit_after_usd);
  const d = sell(pool, 100000, 0); const after = sell(d.after, 50000, 0);
  near(a.user_exit_after_usd, after.outUsd, 1e-3);
  near(a.price_drop_pct, (1 - (1 / 1.1) ** 2) * 100, 1e-3);
  near(top10Drop(pool, whales, 0), 1 - (1e6 / (1e6 + whales.slice(0, 10).reduce((s, h) => s + h.amount, 0))) ** 2);
  assert.equal(top10Drop(pool, [], 0), null);
  assert.deepEqual(whaleShock({ pool, whales: whales.slice(0, 2), userAmount: 1, feeBps: 0 }).scenarios.map((s) => s.holders_count), [1, 2]);
});

test('trade flow: usd per minute, median and sell share', () => {
  const t0 = Date.parse('2026-12-05T12:00:00Z');
  const f = tradeFlow([{ ts: t0, usd: 100, kind: 'buy' }, { ts: t0 + 60000, usd: 300, kind: 'sell' }, { ts: t0 + 120000, usd: 200, kind: 'sell' }]);
  near(f.usd_per_min, 300); assert.equal(f.median_trade_usd, 200); near(f.sell_share_pct, 83.3);
  assert.equal(tradeFlow([]).usd_per_min, null);
});

test('split plan: small position needs no split', () => {
  const p = splitExitPlan({ pool: { x: 1e9, y: 1e6, price: 0.001 }, amount: 1000, priceUsd: 0.001, volume24hUsd: 1e6, flow: null });
  assert.equal(p.chunks, 1); assert.equal(p.single_exit_is_fine, true); assert.equal(p.expected_saving_usd, 0);
});

test('split plan: chunks sized to impact target, paced by the slower flow, best >= single', () => {
  const pool = { x: 1e6, y: 1000, price: 0.001 };
  const p = splitExitPlan({ pool, amount: 100000, priceUsd: 0.001, volume24hUsd: 14400, flow: { usd_per_min: 5, median_trade_usd: 2 }, feeBps: 0 });
  // 1% target: max chunk = x * 0.01/0.99 = 10101 tokens -> ceil(100000/10101) = 10 chunks
  assert.equal(p.chunks, 10); assert.equal(p.impact_target_pct, 1);
  assert.ok(p.chunk_impact_pct <= 1.0001);
  // pace = min(14400/1440 = 10, 5) = 5 USD/min; chunk paper = 10 USD; wait = 5 * 10 / 5 = 10 min
  assert.equal(p.interval_minutes, 10); assert.equal(p.total_duration_minutes, 90);
  near(p.split_exit_best_case_usd, 10 * sell(pool, 10000, 0).outUsd, 1e-3);
  assert.ok(p.split_exit_best_case_usd > p.single_exit_usd);
  assert.equal(p.split_exit_worst_case_usd, p.single_exit_usd);
  assert.equal(p.schedule.length, 10); assert.equal(p.schedule[9].at_minute, 90);
  assert.equal(p.chunk_vs_median_trade, 5);
});

test('split plan: escalates the impact target, caps chunks, and reports missing data honestly', () => {
  const pool = { x: 1e6, y: 1000, price: 0.001 };
  assert.equal(splitExitPlan({ pool, amount: 400000, priceUsd: 0.001, volume24hUsd: 1e5, flow: null, feeBps: 0 }).impact_target_pct, 2);
  const huge = splitExitPlan({ pool, amount: 5e7, priceUsd: 0.001, volume24hUsd: 0, flow: null, feeBps: 0 });
  assert.equal(huge.chunks, MAX_CHUNKS); assert.equal(huge.impact_target_met, false);
  assert.equal(huge.interval_minutes, null); assert.equal(huge.total_duration_minutes, null);
  assert.equal(splitExitPlan({ pool: { x: 0, y: 0, price: 0 }, amount: 10, priceUsd: 1, volume24hUsd: 1, flow: null }).available, false);
});

test('util: exact raw amounts, address validation, median', () => {
  assert.equal(toRawAmount('1.5', 6), '1500000');
  assert.equal(toRawAmount('17000000', 6), '17000000000000');
  assert.equal(toRawAmount('0.1234567891', 9), '123456789');
  assert.equal(toRawAmount(708333.333333, 6), '708333333333');
  assert.throws(() => toRawAmount('-1', 6)); assert.throws(() => toRawAmount('1e6', 6));
  assert.ok(isAddress('So11111111111111111111111111111111111111112'));
  assert.ok(!isAddress('0x1234') && !isAddress('') && !isAddress('bad address with spaces 11111111111111'));
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([]), null);
});
