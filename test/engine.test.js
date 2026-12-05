// Engine tests on REAL captured CoinGecko responses (test/fixtures/stonk.json) with the network mocked out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditToken, auditWallet, discover, parsePools, parseHolders, parseTrades, parsePoolList } from '../src/audit.js';
import { CoinGecko } from '../src/sources/coingecko.js';
import { formatAudit, formatWallet } from '../src/format.js';
import { handle, TOOLS } from '../src/mcp.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/stonk.json', import.meta.url)));
const MINT = '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx';
const SOL = 'So11111111111111111111111111111111111111112';
const config = { cgKey: 'test-key-not-real', cgBase: 'https://pro-api.coingecko.com/api/v3', rpcUrl: 'https://rpc.invalid', jupiterUrl: 'https://jup.invalid/quote', feeBps: 30 };

function mockFetch({ fail = [], calls = [] } = {}) {
  return async (url, opts = {}) => {
    calls.push({ url, headers: opts.headers });
    const u = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (fail.some((f) => u.pathname.endsWith(f))) return json({ error: 'forbidden for this plan' }, 403);
    if (u.pathname.endsWith('/top_holders')) return json(fx.holders);
    if (u.pathname.endsWith('/trades')) return json(fx.trades);
    if (u.pathname.endsWith('/info')) return json(fx.info);
    if (u.pathname.endsWith('/pools')) return json(fx.pools);
    if (u.pathname.endsWith('/trending_pools')) return json(fx.trending);
    if (u.pathname.endsWith('/megafilter')) return json(fx.trending);
    if (u.pathname.includes('/tokens/multi/')) return json({ data: [fx.token.data] });
    if (u.pathname.endsWith(`/tokens/${MINT}`)) return json(fx.token);
    if (u.pathname.endsWith(`/tokens/${SOL}`)) return json(fx.sol);
    return json({ error: 'not found' }, 404);
  };
}
const jupOk = async ({ rawAmount }) => ({ available: true, outUsd: 123.45, priceImpactPct: 1.5, route: ['TestAMM'], evidence: { source: 'Jupiter quote API', what: 'q', endpoint: 'GET /swap/v1/quote', api_url: `https://jup.invalid/quote?amount=${rawAmount}`, fetched_at: new Date().toISOString() } });
const jupDown = async () => ({ available: false, reason: 'no route returned', evidence: null });

test('parsers: only SOL/USDC/USDT pairs are exit-grade', () => {
  const pools = parsePools(fx.pools, MINT);
  assert.equal(pools.length, fx.pools.data.length);
  const grade = pools.filter((p) => p.exit_grade);
  assert.ok(grade.length >= 1 && grade.length < pools.length);
  assert.ok(grade.every((p) => ['SOL', 'USDC', 'USDT'].includes(p.counter_asset)));
  assert.ok(pools.filter((p) => !p.exit_grade).every((p) => p.counter_asset === null));
  assert.ok(parseHolders(fx.holders).holders.length > 10);
  assert.ok(parseTrades(fx.trades).every((t) => Number.isFinite(t.ts) && t.usd >= 0));
  assert.ok(parsePoolList(fx.trending).every((t) => t.price_usd > 0 && t.mint && t.symbol));
});

test('audit: numbers are derived from the fixture and every section cites evidence', async () => {
  const calls = [];
  const r = await auditToken({ mint: MINT, amount: 1_000_000, deps: { config, fetchImpl: mockFetch({ calls }), jupiter: jupOk } });
  const price = Number(fx.token.data.attributes.price_usd);
  assert.equal(r.exit.paper_value_usd, Number((1e6 * price).toFixed(2)));
  assert.equal(r.exit.realizable_exit_usd, 123.45);
  assert.equal(r.exit.method, 'jupiter_live_quote');
  const reserve = parsePools(fx.pools, MINT).filter((p) => p.exit_grade).reduce((s, p) => s + p.reserveUsd, 0);
  assert.equal(r.liquidity.exit_reserve_usd, Number(reserve.toFixed(2)));
  assert.ok(r.exit.amm_model.out_usd > 0 && r.exit.amm_model.out_usd < r.exit.paper_value_usd);
  assert.equal(r.whale_shock.available, true);
  assert.ok(r.whale_shock.excluded_holders.some((h) => h.reason === 'liquidity pool account'));
  assert.ok(r.whale_shock.whales.every((w) => w.solscan.startsWith('https://solscan.io/account/')));
  assert.ok(r.trap_score.score >= 0 && r.trap_score.score <= 100 && !r.trap_score.partial);
  const ids = new Set(r.evidence.map((e) => e.id));
  for (const sec of [r.token, r.exit, r.trap_score, r.liquidity, r.whale_shock, r.split_exit]) {
    assert.ok(sec.sources.length > 0); assert.ok(sec.sources.every((s) => ids.has(s)));
  }
  for (const e of r.evidence) { assert.ok(e.endpoint && e.fetched_at && /^https:\/\//.test(e.api_url)); }
  assert.equal(r.meta.attribution, 'Data by CoinGecko API');
  // the key travels only in the request header, never in a URL or in the report
  assert.ok(calls.every((c) => !c.url.includes('test-key-not-real')));
  assert.ok(calls.some((c) => c.headers['x-cg-pro-api-key'] === 'test-key-not-real'));
  assert.ok(!JSON.stringify(r).includes('test-key-not-real'));
  const text = formatAudit(r);
  assert.ok(text.includes('Data by CoinGecko API') && text.includes('[E1]') && text.includes('https://solscan.io/token/' + MINT));
});

test('audit: deterministic for identical inputs', async () => {
  const run = () => auditToken({ mint: MINT, amount: 2_500_000, deps: { config, fetchImpl: mockFetch(), jupiter: jupOk } });
  const strip = (r) => JSON.stringify(r, (k, v) => (k === 'fetched_at' || k === 'generated_at' ? undefined : v));
  assert.equal(strip(await run()), strip(await run()));
});

test('audit: Jupiter down -> AMM fallback, flagged in warnings', async () => {
  const r = await auditToken({ mint: MINT, amount: 1_000_000, deps: { config, fetchImpl: mockFetch(), jupiter: jupDown } });
  assert.equal(r.exit.method, 'amm_model_fallback');
  assert.equal(r.exit.realizable_exit_usd, r.exit.amm_model.out_usd);
  assert.ok(r.warnings.some((w) => /Jupiter quote unavailable/.test(w)));
});

test('audit: missing data becomes "unavailable", never a made-up number', async () => {
  const r = await auditToken({ mint: MINT, amount: 1_000_000, deps: { config, fetchImpl: mockFetch({ fail: ['/top_holders', '/trades', '/info'] }), jupiter: jupOk } });
  assert.equal(r.whale_shock.available, false);
  assert.equal(r.trap_score.partial, true);
  assert.equal(r.trap_score.components.find((c) => c.id === 'whale').points, null);
  assert.equal(r.token.holders_count, null);
  assert.equal(r.split_exit.flow, null);
  assert.ok(r.warnings.length >= 3);
  assert.ok(formatAudit(r).includes('unavailable'));
});

test('audit: input validation and missing key', async () => {
  await assert.rejects(() => auditToken({ mint: 'nope', amount: 1, deps: { config } }), /Invalid Solana mint/);
  await assert.rejects(() => auditToken({ mint: MINT, amount: -5, deps: { config } }), /positive/);
  assert.throws(() => new CoinGecko({ cgKey: '', cgBase: 'https://pro-api.coingecko.com/api/v3' }), /COINGECKO_API_KEY/);
});

test('audit: 429 is a hard stop (no retry, no fallback)', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return new Response('{"error":"rate"}', { status: 429 }); };
  await assert.rejects(() => auditToken({ mint: MINT, amount: 1, deps: { config, fetchImpl, jupiter: jupOk } }), (e) => e.rateLimited === true);
  assert.ok(n <= 2);
});

test('wallet audit: reads balances, prices them, excludes the wallet from its own whale list', async () => {
  const me = parseHolders(fx.holders).holders.find((h) => !h.label).address;
  const walletTokens = async () => ({ holdings: [{ mint: MINT, amount: 5_000, decimals: 9 }, { mint: 'Unpriced1111111111111111111111111111111111', amount: 1, decimals: 9 }], evidence: [{ source: 'Solana RPC', what: 'x', endpoint: 'POST getTokenAccountsByOwner', api_url: 'https://rpc.invalid', fetched_at: 'now' }] });
  const nativeBalance = async () => ({ lamports: 2_500_000_000, sol: 2.5, evidence: { source: 'Solana RPC', what: 'Native SOL balance', endpoint: 'POST getBalance', api_url: 'https://rpc.invalid', slot: 1, fetched_at: 'now' } });
  const r = await auditWallet({ wallet: me, deps: { config, fetchImpl: mockFetch(), jupiter: jupOk, walletTokens, nativeBalance } });
  assert.equal(r.positions.length, 1);
  assert.equal(r.wallet.unpriced_tokens, 1);
  assert.ok(!r.positions[0].whale_shock.whales.some((w) => w.address === me));
  assert.ok(r.positions[0].whale_shock.excluded_holders.some((h) => h.reason === 'audited wallet itself'));
  assert.equal(r.portfolio.paper_value_usd, r.positions[0].exit.paper_value_usd);
  // Native SOL: balance from RPC x SOL price from the CoinGecko fixture, each with its own evidence id.
  const solPrice = Number(fx.sol.data.attributes.price_usd);
  assert.equal(r.native_sol.available, true);
  assert.equal(r.native_sol.sol, 2.5);
  assert.equal(r.native_sol.value_usd, Number((2.5 * solPrice).toFixed(2)));
  const ids = new Set(r.evidence.map((e) => e.id));
  assert.equal(r.native_sol.sources.length, 2);
  assert.ok(r.native_sol.sources.every((id) => ids.has(id)));
  assert.ok(r.evidence.some((e) => e.endpoint === 'POST getBalance') && r.evidence.some((e) => e.what === 'SOL price in USD' && e.source === 'CoinGecko API'));
  assert.equal(r.portfolio.total_paper_value_usd, Number((r.portfolio.paper_value_usd + r.native_sol.value_usd).toFixed(2)));
  assert.equal(r.portfolio.total_after_exit_usd, Number((r.portfolio.realizable_exit_usd + r.native_sol.value_usd).toFixed(2)));
  assert.ok(formatWallet(r).includes('NATIVE SOL  2.5 SOL'));
});

test('wallet audit: native SOL degrades to unavailable when getBalance fails; wSOL/USDC count as exit assets', async () => {
  const me = parseHolders(fx.holders).holders.find((h) => !h.label).address;
  const walletTokens = async () => ({ holdings: [{ mint: MINT, amount: 5_000, decimals: 9 }, { mint: SOL, amount: 1, decimals: 9 }], evidence: [] });
  const nativeBalance = async () => { throw new Error('HTTP 503 from RPC'); };
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    if (u.pathname.includes('/tokens/multi/')) return new Response(JSON.stringify({ data: [fx.token.data, fx.sol.data] }), { status: 200 });
    return mockFetch()(url, opts);
  };
  const r = await auditWallet({ wallet: me, deps: { config, fetchImpl, jupiter: jupOk, walletTokens, nativeBalance } });
  assert.equal(r.native_sol.available, false);
  assert.match(r.native_sol.reason, /503/);
  assert.equal(r.portfolio.total_paper_value_usd, null);
  assert.equal(r.positions.length, 1); // wSOL is not deep-audited as a long-tail position
  assert.equal(r.hard_assets.length, 1);
  assert.equal(r.hard_assets[0].symbol, 'wSOL');
  assert.equal(r.portfolio.hard_assets_usd, Number(Number(fx.sol.data.attributes.price_usd).toFixed(2)));
  assert.ok(formatWallet(r).includes('NATIVE SOL  unavailable'));
});

test('discover: long-tail picks and examples derive from live price', async () => {
  const d = await discover({ deps: { config, fetchImpl: mockFetch() } });
  assert.ok(d.trending.length > 0 && d.examples.length > 0);
  for (const e of d.examples) {
    const t = d.trending.find((x) => x.mint === e.mint);
    assert.ok(Math.abs(e.amount * t.price_usd - 10000) < 1);
  }
  assert.equal(new Set(d.examples.map((e) => e.symbol.toLowerCase())).size, d.examples.length);
});

test('discover: unsafe tickers never reach Quick pick or the 1-click examples', async () => {
  // Take the real trending fixture and rename its first tokens to unsafe names.
  const dirty = JSON.parse(JSON.stringify(fx.trending));
  const toks = dirty.included.filter((i) => i.type === 'token' && !['SOL', 'USDC', 'USDT'].includes(i.attributes.symbol));
  const bad = [['Jesus', 'So Did Jesus'], ['P=NIS', 'P=NIS'], ['HANUKKOIN', 'Hanukkoin'], ['OK', 'Totally F.u.c.k Coin']];
  bad.forEach(([symbol, name], k) => { if (toks[k]) Object.assign(toks[k].attributes, { symbol, name }); });
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/trending_pools') || u.pathname.endsWith('/megafilter')) return new Response(JSON.stringify(dirty), { status: 200 });
    return mockFetch()(url, opts);
  };
  const before = parsePoolList(dirty);
  const d = await discover({ deps: { config, fetchImpl } });
  const shown = [...d.trending, ...d.thin_liquidity, ...d.examples];
  assert.ok(before.some((t) => t.symbol === 'Jesus'), 'fixture should contain the renamed token before filtering');
  for (const t of shown) {
    assert.ok(!bad.some(([symbol]) => symbol === t.symbol), `unsafe ticker leaked: ${t.symbol}`);
    assert.ok(!/jesus|hanuk|f\.u\.c\.k/i.test(`${t.symbol} ${t.name || ''} ${t.label || ''}`));
  }
  assert.ok(d.trending.length > 0, 'clean tokens must still be listed');
  assert.match(d.filter_note, /hide/);
});

test('MCP: initialize, tools/list, unknown tool, notifications', async () => {
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  assert.equal(init.result.protocolVersion, '2024-11-05'); assert.equal(init.result.serverInfo.name, 'exitguard');
  const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
  assert.ok(list.result.tools.every((t) => t.inputSchema.type === 'object' && t.description.includes('CoinGecko')));
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } })).error.code, -32602);
  assert.equal((await handle({ jsonrpc: '2.0', id: 4, method: 'bogus' })).error.code, -32601);
  const bad = await handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'exitguard_audit', arguments: { mint: 'x', amount: 1 } } });
  assert.equal(bad.result.isError, true);
});
