// ExitGuard engine: orchestrates live data -> deterministic exit audit.
import { CoinGecko } from './sources/coingecko.js';
import { jupiterQuote } from './sources/jupiter.js';
import { walletTokens, nativeBalance } from './sources/solana.js';
import { isCleanToken } from './core/cleanname.js';
import { buildVirtualPool, sell } from './core/amm.js';
import { trapScore } from './core/score.js';
import { classifyHolders, whaleShock, top10Drop } from './core/whale.js';
import { splitExitPlan, tradeFlow } from './core/split.js';
import { ATTRIBUTION, VERSION, getConfig } from './config.js';
import { HARD_ASSETS, SOL_MINT, isAddress, num, round, toRawAmount, solscan, gecko } from './util.js';

export const DISCLAIMER = 'Estimates from live market data and a constant-product model. Not financial advice. ExitGuard is read-only and never asks for keys or signatures.';

function meta() {
  return { tool: 'ExitGuard', version: VERSION, generated_at: new Date().toISOString(), attribution: ATTRIBUTION, powered_by: 'Powered by CoinGecko API', disclaimer: DISCLAIMER };
}

class Evidence {
  constructor() { this.items = []; }
  add(ev, links = {}) {
    if (!ev) return null;
    const id = `E${this.items.length + 1}`;
    this.items.push({ id, ...ev, links: { ...(ev.links || {}), ...links } });
    return id;
  }
}

// A step that may fail without killing the audit: the section becomes "unavailable" with the reason.
async function optional(fn) {
  try { return { ok: true, ...(await fn()) }; } catch (err) {
    if (err.rateLimited) throw err; // 429 is a hard stop for the whole audit
    return { ok: false, error: err.message };
  }
}

const idAddr = (id) => (id || '').replace(/^solana_/, '');

export function parsePools(json, mint) {
  const dexNames = Object.fromEntries((json.included || []).filter((i) => i.type === 'dex').map((i) => [i.id, i.attributes?.name]));
  return (json.data || []).map((p) => {
    const a = p.attributes || {};
    const base = idAddr(p.relationships?.base_token?.data?.id);
    const quote = idAddr(p.relationships?.quote_token?.data?.id);
    const counter = base === mint ? quote : base;
    const dexId = p.relationships?.dex?.data?.id || null;
    return {
      address: a.address,
      name: a.name,
      dex: dexNames[dexId] || dexId,
      reserveUsd: num(a.reserve_in_usd) ?? 0,
      volume24hUsd: num(a.volume_usd?.h24),
      counter_asset: HARD_ASSETS[counter] || null,
      exit_grade: Boolean(HARD_ASSETS[counter]) && !HARD_ASSETS[mint],
      links: { solscan: solscan.account(a.address), geckoterminal: gecko.pool(a.address) },
    };
  });
}

export function parseHolders(json) {
  const a = json.data?.attributes || {};
  return {
    last_updated_at: a.last_updated_at || null,
    holders: (a.holders || []).map((h) => ({
      rank: h.rank, address: h.address, label: h.label || null,
      amount: num(h.amount) ?? 0, percentage: num(h.percentage), value_usd: num(h.value),
    })),
  };
}

export function parseTrades(json) {
  return (json.data || []).map((t) => {
    const a = t.attributes || {};
    return { ts: Date.parse(a.block_timestamp), usd: num(a.volume_in_usd), kind: a.kind, tx: a.tx_hash };
  });
}

// ---- main: audit one token position -------------------------------------------------
export async function auditToken({ mint, amount, excludeHolders = [], deps = {} }) {
  if (!isAddress(mint)) throw new Error('Invalid Solana mint address.');
  const amt = Number(amount);
  if (!(amt > 0)) throw new Error('Amount must be a positive number of tokens.');
  const cfg = deps.config || getConfig();
  const cg = deps.coingecko || new CoinGecko({ ...cfg, fetchImpl: deps.fetchImpl });
  const feeBps = cfg.feeBps ?? 30;
  const ev = new Evidence();
  const warnings = [];

  // 1. Token + pools are mandatory; the rest degrade to "unavailable".
  const [tok, poolsRes] = await Promise.all([cg.token(mint), cg.tokenPools(mint)]);
  const ta = tok.json.data?.attributes;
  if (!ta) throw new Error('Token not found on CoinGecko (Solana network).');
  const eToken = ev.add(tok.evidence, { solscan_mint: solscan.token(mint), geckoterminal: gecko.token(mint) });
  const ePools = ev.add(poolsRes.evidence, { geckoterminal: gecko.token(mint) });
  const [info, holdersRes, tradesRes] = await Promise.all([
    optional(() => cg.tokenInfo(mint)),
    optional(() => cg.topHolders(mint)),
    optional(() => cg.tokenTrades(mint)),
  ]);

  const price = num(ta.price_usd);
  const decimals = ta.decimals;
  const volume24h = num(ta.volume_usd?.h24);
  const ia = info.ok ? info.json.data?.attributes : null;
  const eInfo = info.ok ? ev.add(info.evidence, { solscan_mint: solscan.token(mint) }) : null;
  if (!info.ok) warnings.push(`Token info unavailable: ${info.error}`);

  const token = {
    mint, name: ta.name, symbol: ta.symbol, decimals,
    price_usd: price,
    fdv_usd: num(ta.fdv_usd),
    market_cap_usd: num(ta.market_cap_usd),
    volume_24h_usd: volume24h,
    total_reserve_usd_reported: num(ta.total_reserve_in_usd),
    holders_count: ia?.holders?.count ?? null,
    top10_holders_pct: num(ia?.holders?.distribution_percentage?.top_10),
    mint_authority: ia?.mint_authority ?? null,
    freeze_authority: ia?.freeze_authority ?? null,
    gt_score: ia?.gt_score !== undefined && ia?.gt_score !== null ? round(ia.gt_score, 1) : null,
    image_url: ta.image_url && /^https:\/\//.test(ta.image_url) ? ta.image_url : null,
    links: { solscan: solscan.token(mint), geckoterminal: gecko.token(mint) },
    sources: [eToken, eInfo].filter(Boolean),
  };
  if (price === null) warnings.push('CoinGecko has no USD price for this token: paper value unavailable.');

  // 2. Liquidity: only pools against SOL/USDC/USDT count as exit liquidity.
  const pools = parsePools(poolsRes.json, mint);
  const exitPools = pools.filter((p) => p.exit_grade && p.reserveUsd > 0);
  const exitReserve = exitPools.reduce((s, p) => s + p.reserveUsd, 0);
  const vpool = buildVirtualPool(exitPools, price ?? 0);
  if (!exitPools.length) warnings.push('No pool against SOL/USDC/USDT found: the constant-product model has no exit liquidity.');
  const liquidity = {
    exit_grade_pools: exitPools.length,
    pools_seen: pools.length,
    exit_reserve_usd: round(exitReserve, 2),
    hard_asset_side_usd: round(vpool.y, 2),
    token_side_tokens: round(vpool.x, 2),
    model: `Virtual constant-product pool from ${exitPools.length} pool(s) paired with SOL/USDC/USDT; 50/50 reserves assumed; swap fee ${feeBps / 100}% assumed.`,
    pools: pools.slice(0, 12).map((p) => ({ ...p, reserveUsd: undefined, reserve_usd: round(p.reserveUsd, 2), volume24hUsd: undefined, volume_24h_usd: round(p.volume24hUsd, 2) })),
    sources: [ePools],
  };

  // 3. Paper vs realizable.
  const paper = price === null ? null : amt * price;
  const amm = sell(vpool, amt, feeBps);
  let jup = { available: false, reason: 'not requested', evidence: null };
  if (deps.jupiter !== false) {
    jup = await (deps.jupiter || jupiterQuote)({ url: cfg.jupiterUrl, inputMint: mint, rawAmount: toRawAmount(amt, decimals), fetchImpl: deps.fetchImpl });
  }
  const eJup = jup.evidence ? ev.add(jup.evidence) : null;
  if (!jup.available) warnings.push(`Jupiter quote unavailable (${jup.reason}); using the AMM model as fallback.`);
  const realizable = jup.available ? jup.outUsd : (exitPools.length && price !== null ? amm.outUsd : (price === null ? null : 0));
  const exit = {
    amount_tokens: amt,
    paper_value_usd: round(paper, 2),
    realizable_exit_usd: round(realizable, 2),
    method: jup.available ? 'jupiter_live_quote' : 'amm_model_fallback',
    haircut_usd: paper === null || realizable === null ? null : round(paper - realizable, 2),
    haircut_pct: paper > 0 && realizable !== null ? round((1 - realizable / paper) * 100, 2) : null,
    jupiter: jup.available
      ? { available: true, out_usd: round(jup.outUsd, 2), price_impact_pct: round(jup.priceImpactPct, 3), route: jup.route, sources: [eJup] }
      : { available: false, reason: jup.reason, sources: [eJup].filter(Boolean) },
    amm_model: exitPools.length && price !== null
      ? { available: true, out_usd: round(amm.outUsd, 2), impact_pct: round(amm.impactPct, 3), sources: [ePools, eToken] }
      : { available: false, reason: 'no exit-grade pool or no price' },
    model_vs_quote_gap_pct: jup.available && amm.outUsd > 0 ? round((amm.outUsd / jup.outUsd - 1) * 100, 2) : null,
    sources: [eToken, ePools, eJup].filter(Boolean),
  };

  // 4. Whale-shock.
  let whale;
  let dropFrac = null;
  if (holdersRes.ok && exitPools.length && price !== null) {
    const parsed = parseHolders(holdersRes.json);
    const eHold = ev.add(holdersRes.evidence, { solscan_holders: `${solscan.token(mint)}#holders` });
    const { whales, excluded } = classifyHolders(parsed.holders, new Set(pools.map((p) => p.address)), new Set(excludeHolders));
    dropFrac = top10Drop(vpool, whales, feeBps);
    const sim = whaleShock({ pool: vpool, whales, userAmount: amt, feeBps });
    whale = {
      available: true,
      holders_last_updated_at: parsed.last_updated_at,
      ...sim,
      whales: whales.slice(0, 10).map((h) => ({ rank: h.rank, address: h.address, label: h.label, amount: round(h.amount, 2), supply_pct: h.percentage, value_usd: h.value_usd, solscan: solscan.account(h.address) })),
      excluded_holders: excluded.slice(0, 10).map((h) => ({ rank: h.rank, address: h.address, reason: h.reason, supply_pct: h.percentage, solscan: solscan.account(h.address) })),
      note: 'Holders that are pools, burn or lock accounts are excluded. Scenario values use the AMM model for both "now" and "after" so they are comparable.',
      sources: [eHold, ePools],
    };
  } else {
    const reason = !holdersRes.ok ? `top holders unavailable: ${holdersRes.error}` : 'no exit-grade pool or no price';
    whale = { available: false, reason };
    warnings.push(`Whale-shock unavailable (${reason}).`);
  }

  // 5. Split-exit plan.
  let split;
  let eTrades = null;
  let flow = null;
  if (tradesRes.ok) {
    const trades = parseTrades(tradesRes.json);
    eTrades = ev.add(tradesRes.evidence, { geckoterminal: gecko.token(mint) });
    flow = tradeFlow(trades);
  } else warnings.push(`Recent trades unavailable: ${tradesRes.error}`);
  if (price !== null && exitPools.length) {
    split = splitExitPlan({ pool: vpool, amount: amt, priceUsd: price, volume24hUsd: volume24h, flow, feeBps });
    split.flow = flow ? { trades_sampled: flow.count, window_minutes: flow.window_min, recent_usd_per_min: round(flow.usd_per_min, 2), median_trade_usd: round(flow.median_trade_usd, 2), sell_share_pct: flow.sell_share_pct } : null;
    split.sources = [ePools, eToken, eTrades].filter(Boolean);
    // One live Jupiter quote for a single chunk grounds the plan in a real routable price.
    if (split.available && split.chunks > 1 && deps.jupiter !== false) {
      const cq = await (deps.jupiter || jupiterQuote)({ url: cfg.jupiterUrl, inputMint: mint, rawAmount: toRawAmount(round(split.chunk_tokens, Math.min(decimals, 6)), decimals), fetchImpl: deps.fetchImpl });
      const eCq = cq.evidence ? ev.add({ ...cq.evidence, what: 'Live swap quote for ONE chunk of the split plan' }) : null;
      split.chunk_live_quote = cq.available
        ? { available: true, out_usd: round(cq.outUsd, 2), price_impact_pct: round(cq.priceImpactPct, 3), all_chunks_at_this_quote_usd: round(cq.outUsd * split.chunks, 2), sources: [eCq] }
        : { available: false, reason: cq.reason };
    }
  } else {
    split = { available: false, reason: 'no exit-grade pool or no price' };
  }

  // 6. Score.
  const trap = trapScore({
    paperUsd: paper,
    realizableUsd: realizable,
    volume24hUsd: volume24h,
    whaleTop10DropFrac: dropFrac,
    exitReserveUsd: exitReserve,
  });
  trap.sources = exit.sources.concat(whale.sources || []).filter((v, i, a) => a.indexOf(v) === i);

  return { meta: meta(), token, exit, trap_score: trap, liquidity, whale_shock: whale, split_exit: split, warnings, evidence: ev.items };
}

// ---- wallet mode --------------------------------------------------------------------
export async function auditWallet({ wallet, top = 5, deps = {} }) {
  if (!isAddress(wallet)) throw new Error('Invalid Solana wallet address.');
  const cfg = deps.config || getConfig();
  const cg = deps.coingecko || new CoinGecko({ ...cfg, fetchImpl: deps.fetchImpl });
  const limit = Math.min(Math.max(1, Number(top) || 5), 10);
  const { holdings, evidence: rpcEv } = await (deps.walletTokens || walletTokens)({ rpcUrl: cfg.rpcUrl, owner: wallet, fetchImpl: deps.fetchImpl });
  const evidence = rpcEv.map((e, i) => ({ id: `W${i + 1}`, ...e }));

  // Native SOL: balance from Solana RPC (getBalance), USD price from CoinGecko. Degrades to "unavailable".
  let nativeSol;
  const bal = await optional(() => (deps.nativeBalance || nativeBalance)({ rpcUrl: cfg.rpcUrl, owner: wallet, fetchImpl: deps.fetchImpl }));
  if (bal.ok) {
    const eBal = `W${evidence.length + 1}`;
    evidence.push({ id: eBal, ...bal.evidence });
    const sp = await optional(() => cg.token(SOL_MINT));
    const solPrice = sp.ok ? num(sp.json.data?.attributes?.price_usd) : null;
    let ePrice = null;
    if (sp.ok) {
      ePrice = `W${evidence.length + 1}`;
      evidence.push({ id: ePrice, ...sp.evidence, what: 'SOL price in USD', links: { solscan_mint: solscan.token(SOL_MINT), geckoterminal: gecko.token(SOL_MINT) } });
    }
    nativeSol = {
      available: true,
      lamports: bal.lamports,
      sol: round(bal.sol, 9),
      price_usd: solPrice,
      value_usd: solPrice === null ? null : round(bal.sol * solPrice, 2),
      note: 'SOL is the exit asset itself, so it is counted at its CoinGecko price with no liquidity haircut (network fees and rent are not deducted).',
      sources: [eBal, ePrice].filter(Boolean),
    };
  } else {
    nativeSol = { available: false, reason: bal.error };
  }

  const priced = [];
  const unpriced = [];
  const hard = []; // wSOL / USDC / USDT held as SPL tokens: already exit assets, counted at price
  const considered = holdings.slice(0, 90);
  for (let i = 0; i < considered.length; i += 30) {
    const batch = considered.slice(i, i + 30);
    const res = await cg.tokensMulti(batch.map((h) => h.mint));
    evidence.push({ id: `W${evidence.length + 1}`, ...res.evidence });
    const byMint = Object.fromEntries((res.json.data || []).map((d) => [d.attributes.address, d.attributes]));
    for (const h of batch) {
      const a = byMint[h.mint];
      const p = a ? num(a.price_usd) : null;
      if (p === null) unpriced.push({ mint: h.mint, amount: h.amount, solscan: solscan.token(h.mint) });
      else if (HARD_ASSETS[h.mint]) hard.push({ mint: h.mint, symbol: h.mint === SOL_MINT ? 'wSOL' : HARD_ASSETS[h.mint], amount: h.amount, price_usd: p, value_usd: round(h.amount * p, 2), solscan: solscan.token(h.mint) });
      else priced.push({ ...h, symbol: a.symbol, name: a.name, price_usd: p, paper_value_usd: h.amount * p });
    }
  }
  priced.sort((a, b) => b.paper_value_usd - a.paper_value_usd);

  const positions = [];
  for (const h of priced.slice(0, limit)) {
    try {
      positions.push(await auditToken({ mint: h.mint, amount: h.amount, excludeHolders: [wallet], deps: { ...deps, config: cfg, coingecko: cg } }));
    } catch (err) {
      if (err.rateLimited) throw err;
      positions.push({ token: { mint: h.mint, symbol: h.symbol, name: h.name }, error: err.message });
    }
  }
  const ok = positions.filter((p) => !p.error && p.exit.paper_value_usd !== null && p.exit.realizable_exit_usd !== null);
  const paper = ok.reduce((s, p) => s + p.exit.paper_value_usd, 0);
  const realizable = ok.reduce((s, p) => s + p.exit.realizable_exit_usd, 0);
  const solUsd = nativeSol.available ? nativeSol.value_usd : null;
  const auditedMints = new Set(positions.map((p) => p.token.mint));
  const otherPaper = priced.filter((h) => !auditedMints.has(h.mint)).reduce((s, h) => s + h.paper_value_usd, 0);
  const hardUsd = hard.reduce((s, h) => s + h.value_usd, 0);
  return {
    meta: meta(),
    wallet: { address: wallet, solscan: solscan.account(wallet), token_accounts_with_balance: holdings.length, priced_tokens: priced.length + hard.length, unpriced_tokens: unpriced.length, audited_positions: positions.length },
    portfolio: {
      paper_value_usd: round(paper, 2),
      realizable_exit_usd: round(realizable, 2),
      haircut_pct: paper > 0 ? round((1 - realizable / paper) * 100, 2) : null,
      worst_trap_score: ok.length ? Math.max(...ok.map((p) => p.trap_score.score ?? 0)) : null,
      native_sol_usd: solUsd,
      other_priced_paper_usd: round(otherPaper, 2),
      hard_assets_usd: round(hardUsd, 2),
      total_paper_value_usd: solUsd === null ? null : round(paper + otherPaper + hardUsd + solUsd, 2),
      total_after_exit_usd: solUsd === null ? null : round(realizable + otherPaper + hardUsd + solUsd, 2),
      note: `Deep audit covers the ${positions.length} largest priced long-tail SPL position(s) by paper value. Wallet total (paper) = native SOL + wSOL/USDC/USDT + all priced SPL tokens; wallet total (after exit) = the same, with the audited positions at their realizable exit value (smaller positions are not exit-tested and stay at paper value).`,
    },
    hard_assets: hard,
    native_sol: nativeSol,
    positions,
    other_priced: priced.slice(limit, limit + 20).map((h) => ({ mint: h.mint, symbol: h.symbol, amount: h.amount, paper_value_usd: round(h.paper_value_usd, 2) })),
    unpriced: unpriced.slice(0, 20),
    evidence,
  };
}

// ---- discovery: live long-tail picks --------------------------------------------------
export function parsePoolList(json) {
  const tokens = Object.fromEntries((json.included || []).filter((i) => i.type === 'token').map((i) => [i.id, i.attributes]));
  const seen = new Set();
  const out = [];
  for (const p of json.data || []) {
    const a = p.attributes || {};
    const baseId = p.relationships?.base_token?.data?.id;
    const quote = idAddr(p.relationships?.quote_token?.data?.id);
    const mint = idAddr(baseId);
    const t = tokens[baseId];
    const price = num(a.base_token_price_usd);
    if (!t || !mint || seen.has(mint) || HARD_ASSETS[mint] || !HARD_ASSETS[quote] || price === null || !(price > 0)) continue;
    seen.add(mint);
    out.push({
      mint, symbol: t.symbol, name: t.name, decimals: t.decimals,
      price_usd: price, fdv_usd: num(a.fdv_usd), pool_reserve_usd: num(a.reserve_in_usd), volume_24h_usd: num(a.volume_usd?.h24),
      pool: a.address, pool_name: a.name,
      links: { solscan: solscan.token(mint), geckoterminal: gecko.pool(a.address) },
    });
  }
  return out;
}

const LONG_TAIL_MAX_FDV = 50_000_000;

export async function discover({ deps = {} } = {}) {
  const cfg = deps.config || getConfig();
  const cg = deps.coingecko || new CoinGecko({ ...cfg, fetchImpl: deps.fetchImpl });
  const evidence = [];
  const lists = {};
  const tr = await cg.trendingPools();
  evidence.push({ id: 'D1', ...tr.evidence, links: { geckoterminal: 'https://www.geckoterminal.com/solana/pools' } });
  const longTail = (t) => (t.fdv_usd === null || t.fdv_usd <= LONG_TAIL_MAX_FDV) && isCleanToken(t);
  lists.trending = parsePoolList(tr.json).filter(longTail).slice(0, 12);
  const mf = await optional(() => cg.megafilter({ reserve_in_usd_min: '5000', reserve_in_usd_max: '150000', h24_volume_usd_min: '20000', sort: 'h24_volume_usd_desc', page: '1' }));
  if (mf.ok) {
    evidence.push({ id: 'D2', ...mf.evidence });
    lists.thin_liquidity = parsePoolList(mf.json).filter(longTail).slice(0, 12);
  } else lists.thin_liquidity = [];
  // 1-click real examples: a $10,000 paper position in live long-tail tokens (amount derived from the live price).
  // Duplicate tickers are skipped so every example button is unambiguous.
  const pick = [...lists.trending, ...lists.thin_liquidity].filter((t, i, a) => a.findIndex((u) => u.mint === t.mint || u.symbol.toLowerCase() === t.symbol.toLowerCase()) === i);
  const examples = pick.slice(0, 3).map((t) => ({
    label: `$10,000 of ${t.symbol}`,
    mint: t.mint, symbol: t.symbol,
    amount: Number((10000 / t.price_usd).toPrecision(6)),
    basis: `10000 USD / live price ${t.price_usd} USD`,
  }));
  return { meta: meta(), ...lists, megafilter_available: mf.ok, examples, filter_note: 'Suggestion lists hide tickers with profane, sexual, hateful or religious names. Any mint can still be audited by address.', evidence };
}
