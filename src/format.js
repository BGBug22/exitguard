// Plain-text report for terminals and agents. Every figure carries its evidence id [E#].
const usd = (v) => (v === null || v === undefined ? 'unavailable' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (v) => (v === null || v === undefined ? 'unavailable' : `${v}%`);
const n = (v, dp = 2) => (v === null || v === undefined ? 'unavailable' : Number(v).toLocaleString('en-US', { maximumFractionDigits: dp }));
const src = (ids) => (ids && ids.length ? ` [${ids.join(',')}]` : '');
const mins = (m) => (m === null || m === undefined ? 'unavailable' : m >= 120 ? `${(m / 60).toFixed(1)} h` : `${m} min`);

export function formatAudit(r) {
  const L = [];
  const t = r.token;
  const e = r.exit;
  L.push(`ExitGuard audit — ${t.name} (${t.symbol})`);
  L.push(`Mint ${t.mint}`);
  L.push(`Price ${t.price_usd === null ? 'unavailable' : '$' + t.price_usd} | FDV ${usd(t.fdv_usd)} | 24h volume ${usd(t.volume_24h_usd)} | holders ${n(t.holders_count, 0)}${src(t.sources)}`);
  L.push('');
  L.push('PAPER vs REALIZABLE');
  L.push(`  Position            ${n(e.amount_tokens, 6)} ${t.symbol}`);
  L.push(`  Paper value         ${usd(e.paper_value_usd)}${src(t.sources.slice(0, 1))}`);
  L.push(`  Realizable exit     ${usd(e.realizable_exit_usd)}  (${e.method === 'jupiter_live_quote' ? 'live Jupiter quote' : 'AMM model fallback'})${src(e.jupiter.available ? e.jupiter.sources : e.amm_model.sources)}`);
  L.push(`  Haircut             ${usd(e.haircut_usd)} (${pct(e.haircut_pct)})`);
  if (e.jupiter.available) L.push(`  Jupiter route       ${e.jupiter.route.join(' > ') || 'n/a'}; price impact ${pct(e.jupiter.price_impact_pct)}`);
  else L.push(`  Jupiter quote       unavailable (${e.jupiter.reason})`);
  L.push(`  AMM cross-check     ${e.amm_model.available ? `${usd(e.amm_model.out_usd)} (impact ${pct(e.amm_model.impact_pct)}; gap vs quote ${pct(e.model_vs_quote_gap_pct)})` : `unavailable (${e.amm_model.reason})`}${src(e.amm_model.sources)}`);
  L.push('');
  const s = r.trap_score;
  L.push(`ILLIQUIDITY TRAP SCORE  ${s.score === null ? 'unavailable' : s.score + '/100'} — ${s.band_label}${s.partial ? ' (partial: some inputs unavailable)' : ''}${src(s.sources)}`);
  for (const c of s.components) L.push(`  ${c.label.padEnd(38)} ${c.available ? `${String(c.points).padStart(5)} / ${c.weight}   (${n(c.value)} ${c.unit})` : 'unavailable'}`);
  L.push('');
  const q = r.liquidity;
  L.push(`EXIT LIQUIDITY  ${usd(q.exit_reserve_usd)} across ${q.exit_grade_pools} pool(s) vs SOL/USDC/USDT (${q.pools_seen} pools seen)${src(q.sources)}`);
  for (const p of q.pools.filter((x) => x.exit_grade).slice(0, 5)) L.push(`  ${String(p.dex).padEnd(18)} ${String(p.name).padEnd(18)} reserve ${usd(p.reserve_usd)}  ${p.links.solscan}`);
  L.push('');
  const w = r.whale_shock;
  L.push(`WHALE-SHOCK STRESS TEST${src(w.sources)}`);
  if (!w.available) L.push(`  unavailable (${w.reason})`);
  else {
    L.push(`  Your exit now (model)                 ${usd(w.user_exit_now_usd)}`);
    for (const sc of w.scenarios) L.push(`  ${sc.label.padEnd(30)} price ${pct(sc.price_drop_pct === null ? null : -sc.price_drop_pct)}  ->  your exit ${usd(sc.user_exit_after_usd)} (${pct(sc.user_loss_vs_now_pct === null ? null : -sc.user_loss_vs_now_pct)})  [${sc.whale_supply_pct}% of supply]`);
    if (w.whales[0]) L.push(`  Largest holder: ${w.whales[0].solscan}`);
  }
  L.push('');
  const p = r.split_exit;
  L.push(`SPLIT-EXIT PLAN${src(p.sources)}`);
  if (!p.available) L.push(`  unavailable (${p.reason})`);
  else if (p.single_exit_is_fine) L.push(`  A single sale stays within ${p.impact_target_pct}% price impact: no split needed. Expected ${usd(p.single_exit_usd)}.`);
  else {
    L.push(`  ${p.chunks} chunks of ${n(p.chunk_tokens)} ${t.symbol} (~${usd(p.chunk_paper_usd)} each), one every ${mins(p.interval_minutes)}, total ${mins(p.total_duration_minutes)}`);
    L.push(`  Sell at once        ${usd(p.single_exit_usd)}  (impact ${pct(p.single_exit_impact_pct)})`);
    L.push(`  Split (best case)   ${usd(p.split_exit_best_case_usd)}  (+${usd(p.expected_saving_usd)}; impact per chunk ${pct(p.chunk_impact_pct)}${p.impact_target_met ? '' : ', target not reachable in 24 chunks'})`);
    L.push(`  Split (worst case)  ${usd(p.split_exit_worst_case_usd)}  (no pool recovery between chunks)`);
    if (p.chunk_live_quote?.available) L.push(`  Live quote, 1 chunk ${usd(p.chunk_live_quote.out_usd)}  -> x${p.chunks} = ${usd(p.chunk_live_quote.all_chunks_at_this_quote_usd)}${src(p.chunk_live_quote.sources)}`);
    if (p.flow) L.push(`  Flow: ${usd(p.pace_usd_per_min)}/min pace; median trade ${usd(p.flow.median_trade_usd)}; sells ${pct(p.flow.sell_share_pct)} of recent volume`);
  }
  if (r.warnings.length) { L.push(''); L.push('WARNINGS'); for (const x of r.warnings) L.push(`  - ${x}`); }
  L.push('');
  L.push('EVIDENCE');
  for (const x of r.evidence) {
    L.push(`  [${x.id}] ${x.source}: ${x.what} — ${x.endpoint} @ ${x.fetched_at}`);
    L.push(`       ${x.api_url}`);
    for (const [k, v] of Object.entries(x.links || {})) L.push(`       ${k}: ${v}`);
  }
  L.push('');
  L.push(`${r.meta.attribution} · ${r.meta.disclaimer}`);
  return L.join('\n');
}

export function formatWallet(r) {
  const L = [];
  L.push(`ExitGuard wallet audit — ${r.wallet.address}`);
  L.push(`${r.wallet.solscan}`);
  L.push(`Token accounts with balance: ${r.wallet.token_accounts_with_balance} | priced: ${r.wallet.priced_tokens} | unpriced: ${r.wallet.unpriced_tokens}`);
  L.push('');
  L.push(`PORTFOLIO (${r.wallet.audited_positions} audited)  paper ${usd(r.portfolio.paper_value_usd)}  ->  realizable ${usd(r.portfolio.realizable_exit_usd)}  (haircut ${pct(r.portfolio.haircut_pct)}; worst trap score ${r.portfolio.worst_trap_score ?? 'unavailable'})`);
  const ns = r.native_sol;
  L.push(ns?.available
    ? `NATIVE SOL  ${ns.sol} SOL x ${ns.price_usd === null ? 'unavailable' : usd(ns.price_usd)} = ${ns.value_usd === null ? 'unavailable' : usd(ns.value_usd)}  [${(ns.sources || []).join(', ')}]`
    : `NATIVE SOL  unavailable (${ns?.reason || 'no data'})`);
  for (const a of r.hard_assets || []) L.push(`${a.symbol.padEnd(11)} ${a.amount} x ${usd(a.price_usd)} = ${usd(a.value_usd)}  (exit asset, no haircut)`);
  L.push(`WALLET TOTAL  paper ${r.portfolio.total_paper_value_usd === null ? 'unavailable' : usd(r.portfolio.total_paper_value_usd)}  ->  after exit ${r.portfolio.total_after_exit_usd === null ? 'unavailable' : usd(r.portfolio.total_after_exit_usd)}`);
  L.push(`  ${r.portfolio.note}`);
  for (const p of r.positions) {
    if (p.error) { L.push(`  ${p.token.symbol || p.token.mint}: audit failed (${p.error})`); continue; }
    L.push(`  ${String(p.token.symbol).padEnd(12)} paper ${usd(p.exit.paper_value_usd).padStart(14)}  exit ${usd(p.exit.realizable_exit_usd).padStart(14)}  haircut ${pct(p.exit.haircut_pct).padStart(8)}  trap ${p.trap_score.score ?? 'n/a'}/100 ${p.trap_score.band_label}`);
  }
  L.push('');
  for (const p of r.positions) if (!p.error) { L.push('—'.repeat(72)); L.push(formatAudit(p)); }
  L.push('');
  L.push('WALLET EVIDENCE');
  for (const x of r.evidence) L.push(`  [${x.id}] ${x.source}: ${x.what} — ${x.endpoint} @ ${x.fetched_at}${x.slot ? ` (slot ${x.slot})` : ''}`);
  return L.join('\n');
}

export function formatDiscover(r) {
  const L = ['ExitGuard — live long-tail Solana tokens', ''];
  for (const [title, list] of [['TRENDING', r.trending], ['THIN LIQUIDITY (megafilter)', r.thin_liquidity]]) {
    L.push(title);
    if (!list.length) L.push('  unavailable');
    for (const t of list) L.push(`  ${String(t.symbol).padEnd(12)} ${t.mint}  price $${Number(t.price_usd).toPrecision(6)}  pool ${usd(t.pool_reserve_usd)}  24h vol ${usd(t.volume_24h_usd)}`);
    L.push('');
  }
  L.push('EXAMPLES');
  for (const e of r.examples) L.push(`  exitguard audit --mint ${e.mint} --amount ${e.amount}    # ${e.label}`);
  L.push('');
  L.push(r.meta.attribution);
  return L.join('\n');
}
