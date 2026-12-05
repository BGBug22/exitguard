// Constant-product AMM math on a "virtual pool" aggregated from exit-grade pools.
//
// For each exit-grade pool CoinGecko reports reserve_in_usd (both sides). We assume a
// balanced 50/50 pool, so the hard-asset side is reserve/2 (in USD) and the token side is
// (reserve/2)/price tokens. Pools at the same price can be summed into one virtual pool
// (X tokens, Y USD) with X*Y = k. This is an ESTIMATE: concentrated-liquidity pools
// (CLMM/DLMM) can be deeper or shallower near the current price.

export function buildVirtualPool(pools, priceUsd) {
  let y = 0;
  for (const p of pools) if (p.reserveUsd > 0) y += p.reserveUsd / 2;
  const x = priceUsd > 0 ? y / priceUsd : 0;
  return { x, y, price: priceUsd };
}

// Sell `amount` tokens into pool {x, y}. feeBps is charged on the input.
export function sell(pool, amount, feeBps = 30) {
  const { x, y } = pool;
  if (!(amount > 0) || !(x > 0) || !(y > 0)) {
    return { outUsd: 0, impactPct: amount > 0 ? 100 : 0, avgPrice: 0, after: { x, y, price: x > 0 ? y / x : 0 } };
  }
  const eff = amount * (1 - feeBps / 10000);
  const outUsd = (y * eff) / (x + eff);
  const spot = y / x;
  const after = { x: x + eff, y: y - outUsd };
  after.price = after.y / after.x;
  return {
    outUsd,
    avgPrice: outUsd / amount,
    impactPct: (1 - outUsd / (amount * spot)) * 100, // total cost vs spot, fee included
    after,
  };
}

// Largest sell (in tokens) whose pure price impact stays <= targetImpact (fraction, e.g. 0.01).
export function maxSellForImpact(pool, targetImpact, feeBps = 30) {
  if (!(pool.x > 0) || !(targetImpact > 0) || targetImpact >= 1) return 0;
  const eff = (pool.x * targetImpact) / (1 - targetImpact);
  return eff / (1 - feeBps / 10000);
}
