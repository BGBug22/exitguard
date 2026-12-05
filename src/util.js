export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
// Assets a seller can actually exit into. Pools against other long-tail tokens are NOT counted as exit liquidity.
export const HARD_ASSETS = { [SOL_MINT]: 'SOL', [USDC_MINT]: 'USDC', [USDT_MINT]: 'USDT' };

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isAddress = (s) => typeof s === 'string' && B58.test(s);

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const round = (x, dp = 2) => (x === null || x === undefined || !Number.isFinite(x) ? null : Number(x.toFixed(dp)));

// Exact decimal-string -> raw integer string (no float rounding), e.g. ("1.5", 6) -> "1500000".
export function toRawAmount(amount, decimals) {
  const s = typeof amount === 'number' ? amount.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : String(amount).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid amount: ${amount}`);
  const [int, frac = ''] = s.split('.');
  const raw = BigInt(int + frac.slice(0, decimals).padEnd(decimals, '0'));
  return raw.toString();
}

export const solscan = {
  token: (mint) => `https://solscan.io/token/${mint}`,
  account: (addr) => `https://solscan.io/account/${addr}`,
  tx: (sig) => `https://solscan.io/tx/${sig}`,
};
export const gecko = {
  token: (mint) => `https://www.geckoterminal.com/solana/tokens/${mint}`,
  pool: (addr) => `https://www.geckoterminal.com/solana/pools/${addr}`,
};

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
