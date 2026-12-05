#!/usr/bin/env node
// Live smoke test: real CoinGecko / Jupiter / Solana RPC calls. Needs COINGECKO_API_KEY in .env.
// Usage: npm run smoke            (auto-picks 2 trending long-tail tokens + a holder wallet)
//        npm run smoke -- --mint <MINT> --mint2 <MINT> --wallet <ADDRESS>
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseArgs } from '../src/cli.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin', 'exitguard.js');
const args = parseArgs(process.argv.slice(2));
const results = [];
let passed = 0, failed = 0;
async function step(name, fn) {
  const t = Date.now();
  try { const note = await fn(); passed++; console.log(`PASS  ${name}  (${Date.now() - t} ms)${note ? '  ' + note : ''}`); }
  catch (e) { failed++; console.log(`FAIL  ${name}  ${e.message}`); }
}
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
function run(argv, { input, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [BIN, ...argv], { cwd: ROOT });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => { p.kill(); reject(new Error('timeout')); }, timeout);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    if (input !== undefined) { p.stdin.write(input); p.stdin.end(); }
  });
}
function checkAudit(r, label) {
  ok(r.token && r.token.symbol, `${label}: no token`);
  ok(r.exit.paper_value_usd > 0, `${label}: paper value missing`);
  ok(r.exit.realizable_exit_usd > 0 && r.exit.realizable_exit_usd <= r.exit.paper_value_usd * 1.05, `${label}: realizable out of range`);
  ok(Number.isInteger(r.trap_score.score) && r.trap_score.score >= 0 && r.trap_score.score <= 100, `${label}: score out of range`);
  ok(r.evidence.length >= 3 && r.evidence.every((e) => e.fetched_at && e.api_url.startsWith('https://')), `${label}: evidence incomplete`);
  ok(r.evidence.some((e) => e.source === 'CoinGecko API'), `${label}: no CoinGecko evidence`);
  ok(JSON.stringify(r).includes('https://solscan.io/'), `${label}: no Solscan link`);
  ok(r.meta.attribution === 'Data by CoinGecko API', `${label}: attribution missing`);
  return `${r.token.symbol}: paper $${r.exit.paper_value_usd} -> exit $${r.exit.realizable_exit_usd} (${r.exit.method}), haircut ${r.exit.haircut_pct}%, score ${r.trap_score.score}`;
}

let mints = [args.mint, args.mint2].filter((m) => typeof m === 'string');
let amounts = {}; let wallet = typeof args.wallet === 'string' ? args.wallet : null; let first;

await step('CLI trending (CoinGecko trending_pools + megafilter)', async () => {
  const { code, out, err } = await run(['trending', '--json']);
  ok(code === 0, `exit ${code}: ${err.slice(0, 200)}`);
  const d = JSON.parse(out);
  ok(d.trending.length > 0 && d.examples.length >= 2, 'no trending long-tail tokens returned');
  const { isCleanToken } = await import('../src/core/cleanname.js');
  ok([...d.trending, ...d.thin_liquidity].every(isCleanToken), 'an unsafe ticker reached the suggestion lists');
  for (const e of d.examples) amounts[e.mint] = e.amount;
  if (mints.length < 2) mints = [...new Set([...mints, ...d.examples.map((e) => e.mint)])].slice(0, 2);
  return `${d.trending.length} trending, ${d.thin_liquidity.length} thin-liquidity, ${d.examples.length} examples`;
});
for (const [i, mint] of mints.entries()) {
  await step(`CLI audit --json token ${i + 1} (${mint.slice(0, 6)}…)`, async () => {
    const { code, out, err } = await run(['audit', '--mint', mint, '--amount', String(amounts[mint] || 1000000), '--json']);
    ok(code === 0, `exit ${code}: ${err.slice(0, 200)}`);
    const r = JSON.parse(out); if (i === 0) first = r;
    return checkAudit(r, 'audit');
  });
}
await step('CLI audit text output', async () => {
  const { code, out } = await run(['audit', '--mint', mints[0], '--amount', String(amounts[mints[0]] || 1000000)]);
  ok(code === 0, `exit ${code}`);
  for (const s of ['Paper value', 'Realizable', 'TRAP SCORE', 'WHALE-SHOCK', 'SPLIT-EXIT', 'EVIDENCE', 'Data by CoinGecko API', 'solscan.io']) ok(out.includes(s), `text output lacks "${s}"`);
});
await step('CLI whale-shock + split-exit', async () => {
  const a = String(amounts[mints[0]] || 1000000);
  const w = JSON.parse((await run(['whale-shock', '--mint', mints[0], '--amount', a])).out);
  const s = JSON.parse((await run(['split-exit', '--mint', mints[0], '--amount', a])).out);
  ok(w.whale_shock && s.split_exit && w.evidence.length && s.evidence.length, 'missing sections');
  return `whale-shock ${w.whale_shock.available ? w.whale_shock.scenarios.length + ' scenarios' : 'unavailable'}, split ${s.split_exit.available ? s.split_exit.chunks + ' chunk(s)' : 'unavailable'}`;
});
await step('CLI audit --wallet (Solana RPC, read-only)', async () => {
  if (!wallet) wallet = first?.whale_shock?.whales?.[0]?.address;
  ok(wallet, 'no wallet to test (pass --wallet)');
  const { code, out, err } = await run(['audit', '--wallet', wallet, '--top', '2', '--json'], { timeout: 180000 });
  ok(code === 0, `exit ${code}: ${err.slice(0, 200)}`);
  const r = JSON.parse(out);
  ok(r.wallet.token_accounts_with_balance > 0 && r.positions.length > 0, 'wallet has no priced positions');
  ok(r.native_sol && r.native_sol.available && r.native_sol.lamports >= 0 && r.native_sol.price_usd > 0, 'native SOL balance/price missing');
  ok(r.evidence.some((e) => e.endpoint === 'POST getBalance'), 'no getBalance evidence');
  ok(r.portfolio.total_paper_value_usd >= r.portfolio.paper_value_usd, 'wallet total is inconsistent');
  ok(r.evidence.some((e) => e.source === 'Solana RPC'), 'no RPC evidence');
  return `${wallet.slice(0, 6)}…: ${r.wallet.token_accounts_with_balance} balances, ${r.positions.length} audited, paper $${r.portfolio.paper_value_usd} -> exit $${r.portfolio.realizable_exit_usd}, native ${r.native_sol.sol} SOL = $${r.native_sol.value_usd}, wallet total $${r.portfolio.total_paper_value_usd}`;
});
await step('MCP stdio: initialize, tools/list, tools/call', async () => {
  const msgs = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'exitguard_audit', arguments: { mint: mints[0], amount: amounts[mints[0]] || 1000000 } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'exitguard_whale_shock', arguments: { mint: mints[0], amount: amounts[mints[0]] || 1000000 } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'exitguard_split_exit', arguments: { mint: mints[0], amount: amounts[mints[0]] || 1000000 } } },
  ];
  const { out } = await run(['mcp'], { input: msgs.map((m) => JSON.stringify(m)).join('\n') + '\n' });
  const res = Object.fromEntries(out.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m]));
  ok(res[1]?.result?.serverInfo?.name === 'exitguard', 'initialize failed');
  const names = res[2]?.result?.tools?.map((t) => t.name) || [];
  for (const n of ['exitguard_audit', 'exitguard_whale_shock', 'exitguard_split_exit']) ok(names.includes(n), `tool ${n} missing`);
  for (const id of [3, 4, 5]) ok(res[id]?.result && !res[id].result.isError, `tools/call id ${id} failed: ${res[id]?.result?.content?.[0]?.text?.slice(0, 120)}`);
  checkAudit(res[3].result.structuredContent || JSON.parse(res[3].result.content.at(-1).text), 'mcp audit');
  return `${names.length} tools, 3 calls ok`;
});
await step('Web server: page + API', async () => {
  const port = 8700 + Math.floor(Math.random() * 90);
  const p = spawn(process.execPath, [BIN, 'serve', '--port', String(port)], { cwd: ROOT, stdio: 'ignore' });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 40; i++) { try { await fetch(base + '/api/health'); break; } catch { await new Promise((r) => setTimeout(r, 150)); } }
    const html = await (await fetch(base + '/')).text();
    ok(html.includes('Powered by CoinGecko API') && html.includes('Data by CoinGecko API'), 'attribution missing in page');
    ok(html.includes('width=device-width'), 'no mobile viewport');
    const tr = await (await fetch(base + '/api/trending')).json(); ok(tr.examples.length > 0, 'no examples');
    const res = await fetch(`${base}/api/audit?mint=${mints[0]}&amount=${amounts[mints[0]] || 1000000}`);
    ok(res.status === 200, `audit status ${res.status}`); checkAudit(await res.json(), 'web audit');
    ok((await fetch(base + '/api/audit?mint=bad&amount=1')).status === 400, 'bad input not rejected');
    ok((await fetch(base + '/../.env')).status !== 200 && (await fetch(base + '/.env')).status === 404, '.env reachable');
    return `port ${port}`;
  } finally { p.kill(); }
});
console.log(`\nSMOKE: ${passed} passed, ${failed} failed  (${new Date().toISOString()})`);
process.exit(failed ? 1 : 0);
