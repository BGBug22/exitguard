// Jupiter public quote API: a live, routable quote for selling the exact position into USDC.
import { fetchJson } from '../http.js';
import { USDC_MINT } from '../util.js';

export async function jupiterQuote({ url, inputMint, rawAmount, fetchImpl }) {
  const qs = new URLSearchParams({ inputMint, outputMint: USDC_MINT, amount: rawAmount, slippageBps: '50' });
  const fetched_at = new Date().toISOString();
  const evidence = {
    source: 'Jupiter quote API',
    what: 'Live swap quote: token -> USDC for the exact amount',
    endpoint: 'GET /swap/v1/quote',
    api_url: `${url}?${qs}`,
    fetched_at,
  };
  if (inputMint === USDC_MINT) return { available: false, reason: 'token is USDC itself', evidence: null };
  try {
    const q = await fetchJson(`${url}?${qs}`, { timeoutMs: 15000, fetchImpl });
    if (!q || !q.outAmount) return { available: false, reason: 'no route returned', evidence };
    return {
      available: true,
      outUsd: Number(q.outAmount) / 1e6, // USDC has 6 decimals; counted as 1 USD
      priceImpactPct: q.priceImpactPct !== undefined ? Number(q.priceImpactPct) * 100 : null,
      route: (q.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean),
      evidence,
    };
  } catch (err) {
    return { available: false, reason: err.rateLimited ? 'rate limited (429)' : err.message, evidence };
  }
}
