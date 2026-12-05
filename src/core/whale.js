// Whale-Shock stress test: what is the user's exit worth if the largest holders sell first?
import { sell } from './amm.js';
import { round } from '../util.js';

const NON_SELLER_LABEL = /\b(lp|pool|amm|burn|burnt|lock|locked|locker|bonding|curve|vesting)\b/i;

// holders: [{rank, address, label, amount, percentage}] ; poolAddresses: Set ; exclude: Set of addresses (e.g. the user's own wallet)
export function classifyHolders(holders, poolAddresses = new Set(), exclude = new Set()) {
  const whales = [];
  const excluded = [];
  for (const h of holders) {
    let reason = null;
    if (poolAddresses.has(h.address)) reason = 'liquidity pool account';
    else if (h.label && NON_SELLER_LABEL.test(h.label)) reason = `labelled "${h.label}"`;
    else if (exclude.has(h.address)) reason = 'audited wallet itself';
    (reason ? excluded : whales).push(reason ? { ...h, reason } : h);
  }
  return { whales, excluded };
}

export function whaleShock({ pool, whales, userAmount, feeBps = 30 }) {
  const now = sell(pool, userAmount, feeBps);
  const scenarios = [];
  for (const n of [1, 3, 10]) {
    const group = whales.slice(0, n);
    if (group.length < Math.min(n, 1)) continue;
    if (n > 1 && group.length <= scenarios.at(-1)?.holders_count) continue; // not enough holders for a distinct scenario
    const tokens = group.reduce((s, h) => s + h.amount, 0);
    const dump = sell(pool, tokens, feeBps);
    const after = sell(dump.after, userAmount, feeBps);
    scenarios.push({
      id: `top${n}`,
      label: n === 1 ? 'Largest holder sells first' : `Top ${group.length} holders sell first`,
      holders_count: group.length,
      whale_tokens: round(tokens, 4),
      whale_supply_pct: round(group.reduce((s, h) => s + (h.percentage ?? 0), 0), 4),
      whale_proceeds_usd: round(dump.outUsd, 2),
      price_drop_pct: pool.price > 0 ? round((1 - dump.after.price / pool.price) * 100, 2) : null,
      user_exit_after_usd: round(after.outUsd, 2),
      user_loss_vs_now_pct: now.outUsd > 0 ? round((1 - after.outUsd / now.outUsd) * 100, 2) : null,
    });
  }
  return { user_exit_now_usd: round(now.outUsd, 2), scenarios };
}

// Fractional price drop if the top-10 non-LP holders dump (used by the trap score).
export function top10Drop(pool, whales, feeBps = 30) {
  if (!whales.length || !(pool.x > 0)) return null;
  const tokens = whales.slice(0, 10).reduce((s, h) => s + h.amount, 0);
  const dump = sell(pool, tokens, feeBps);
  return pool.price > 0 ? 1 - dump.after.price / pool.price : null;
}
