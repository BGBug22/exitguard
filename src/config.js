// Configuration: environment variables, optionally loaded from a local .env file.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = '0.1.0';
export const ATTRIBUTION = 'Data by CoinGecko API';
export const CG_PUBLIC_BASE = 'https://pro-api.coingecko.com/api/v3';

export function loadDotEnv(path = join(ROOT, '.env')) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

export function getConfig() {
  loadDotEnv();
  const env = process.env;
  return {
    cgKey: (env.COINGECKO_API_KEY || '').trim(),
    cgBase: (env.COINGECKO_BASE_URL || CG_PUBLIC_BASE).replace(/\/+$/, ''),
    rpcUrl: env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
    jupiterUrl: env.JUPITER_QUOTE_URL || 'https://lite-api.jup.ag/swap/v1/quote',
    port: Number(env.PORT || 8787),
    host: env.HOST || '127.0.0.1',
    // Model assumptions (documented in README). Override via env if you know the pool fee.
    feeBps: Number(env.EXITGUARD_FEE_BPS || 30),
  };
}
