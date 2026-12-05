// CoinGecko API client (on-chain / GeckoTerminal endpoints, Solana network).
// Every call is recorded as evidence: endpoint + timestamp, so each number in a report is traceable.
import { fetchJson } from '../http.js';
import { CG_PUBLIC_BASE } from '../config.js';

const NET = 'solana';

export class CoinGecko {
  constructor({ cgKey, cgBase, fetchImpl } = {}) {
    this.key = cgKey || '';
    this.base = cgBase || CG_PUBLIC_BASE;
    this.fetchImpl = fetchImpl;
    if (!this.key && this.base === CG_PUBLIC_BASE) {
      throw new Error('COINGECKO_API_KEY is not set. Copy .env.example to .env and add your CoinGecko API key (see README).');
    }
  }

  // Returns { json, evidence }.
  async get(path, params = {}, what = path) {
    const qs = new URLSearchParams(params).toString();
    const suffix = `${path}${qs ? `?${qs}` : ''}`;
    const headers = {};
    if (this.key) headers[this.base.includes('pro-api.') ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = this.key;
    const json = await fetchJson(`${this.base}${suffix}`, { headers, fetchImpl: this.fetchImpl });
    return {
      json,
      evidence: {
        source: 'CoinGecko API',
        what,
        endpoint: `GET ${path}`,
        // Canonical public URL of the endpoint (your API key is never included).
        api_url: `${CG_PUBLIC_BASE}${suffix}`,
        fetched_at: new Date().toISOString(),
      },
    };
  }

  token(mint) { return this.get(`/onchain/networks/${NET}/tokens/${mint}`, {}, 'Token price, FDV, 24h volume'); }
  tokenInfo(mint) { return this.get(`/onchain/networks/${NET}/tokens/${mint}/info`, {}, 'Token metadata, holder count, authorities'); }
  tokenPools(mint) { return this.get(`/onchain/networks/${NET}/tokens/${mint}/pools`, { include: 'base_token,quote_token,dex' }, 'DEX pools and reserves for the token'); }
  topHolders(mint, holders = 40) { return this.get(`/onchain/networks/${NET}/tokens/${mint}/top_holders`, { holders: String(holders) }, 'Top holders'); }
  tokenTrades(mint) { return this.get(`/onchain/networks/${NET}/tokens/${mint}/trades`, {}, 'Recent trades (last 24h, up to 300)'); }
  tokensMulti(mints) { return this.get(`/onchain/networks/${NET}/tokens/multi/${mints.join(',')}`, {}, 'Prices for wallet holdings'); }
  trendingPools() { return this.get(`/onchain/networks/${NET}/trending_pools`, { include: 'base_token,quote_token,dex' }, 'Trending Solana pools'); }
  megafilter(params = {}) {
    return this.get('/onchain/pools/megafilter', { networks: NET, include: 'base_token,quote_token,dex', ...params }, 'Pool megafilter (long-tail screen)');
  }
}
