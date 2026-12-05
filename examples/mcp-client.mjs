#!/usr/bin/env node
// Minimal MCP client: shows how another AI agent calls ExitGuard autonomously over stdio.
// Usage: node examples/mcp-client.mjs <MINT> <AMOUNT>
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const [mint, amount] = process.argv.slice(2);
if (!mint || !amount) { console.error('Usage: node examples/mcp-client.mjs <MINT> <AMOUNT>'); process.exit(2); }

const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'exitguard.js');
const server = spawn(process.execPath, [bin, 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'] });
const pending = new Map();
createInterface({ input: server.stdout }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const done = pending.get(msg.id); if (done) { pending.delete(msg.id); done(msg); }
});
let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  const req = { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) };
  console.log(`→ ${method}${params?.name ? ` ${params.name} ${JSON.stringify(params.arguments)}` : ''}`);
  server.stdin.write(JSON.stringify(req) + '\n');
  return new Promise((resolve, reject) => {
    pending.set(id, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
    setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 120000).unref();
  });
}
const usd = (v) => (v === null || v === undefined ? 'unavailable' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

try {
  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'example-agent', version: '1.0.0' } });
  console.log(`← server ${init.serverInfo.name} ${init.serverInfo.version} (protocol ${init.protocolVersion})`);
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  const { tools } = await rpc('tools/list');
  console.log(`← ${tools.length} tools: ${tools.map((t) => t.name).join(', ')}`);

  const res = await rpc('tools/call', { name: 'exitguard_audit', arguments: { mint, amount: Number(amount) } });
  if (res.isError) throw new Error(res.content?.[0]?.text || 'tool error');
  const a = JSON.parse(res.content[0].text);
  console.log(`← audit of ${a.exit.amount_tokens.toLocaleString('en-US')} ${a.token.symbol}`);
  console.log(`   paper value        ${usd(a.exit.paper_value_usd)}`);
  console.log(`   realizable exit    ${usd(a.exit.realizable_exit_usd)}  (${a.exit.method}, haircut ${a.exit.haircut_pct ?? 'unavailable'}%)`);
  console.log(`   trap score         ${a.trap_score.score ?? 'unavailable'}/100  ${a.trap_score.band_label || ''}`);
  for (const s of a.whale_shock.available ? a.whale_shock.scenarios : []) console.log(`   whale-shock        ${s.label}: exit ${usd(s.user_exit_after_usd)}`);
  if (a.split_exit.available) console.log(`   split-exit plan    ${a.split_exit.chunks} chunk(s), best case ${usd(a.split_exit.split_exit_best_case_usd)} vs at once ${usd(a.split_exit.single_exit_usd)}`);
  console.log(`   evidence           ${a.evidence.length} source calls, e.g. ${a.evidence[0].endpoint}`);
  console.log(`   ${a.meta.attribution}`);
} catch (err) {
  console.error('error:', err.message); process.exitCode = 1;
} finally {
  server.stdin.end();
}
