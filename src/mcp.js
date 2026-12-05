// Minimal MCP server (JSON-RPC 2.0 over stdio, newline-delimited). No dependencies.
// Lets other AI agents call ExitGuard autonomously.
import { createInterface } from 'node:readline';
import { auditToken, auditWallet, discover } from './audit.js';
import { VERSION, ATTRIBUTION } from './config.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const position = {
  type: 'object',
  properties: {
    mint: { type: 'string', description: 'Solana token mint address' },
    amount: { type: 'number', description: 'Position size in whole tokens (UI units, not raw)' },
  },
  required: ['mint', 'amount'],
};

export const TOOLS = [
  {
    name: 'exitguard_audit',
    description: `Full exit audit of a Solana token position: Paper Value vs Realizable Exit Value (live Jupiter quote, AMM fallback), Illiquidity Trap Score 0-100, whale-shock stress test and split-exit plan. Every figure cites its source endpoint. ${ATTRIBUTION}.`,
    inputSchema: position,
    run: (a) => auditToken(a),
  },
  {
    name: 'exitguard_whale_shock',
    description: `Whale-shock stress test: what the position is worth if the top 1/3/10 holders sell first. Uses CoinGecko top holders + DEX pool reserves. ${ATTRIBUTION}.`,
    inputSchema: position,
    run: async (a) => { const r = await auditToken(a); return { meta: r.meta, token: r.token, exit: r.exit, whale_shock: r.whale_shock, evidence: r.evidence }; },
  },
  {
    name: 'exitguard_split_exit',
    description: `Split-exit plan: number of chunks, wait between chunks and expected proceeds versus selling at once, from pool depth, 24h volume and recent trades. ${ATTRIBUTION}.`,
    inputSchema: position,
    run: async (a) => { const r = await auditToken(a); return { meta: r.meta, token: r.token, exit: r.exit, split_exit: r.split_exit, evidence: r.evidence }; },
  },
  {
    name: 'exitguard_wallet_audit',
    description: `Read-only audit of a Solana wallet: lists SPL balances via Solana RPC and runs the exit audit on the largest positions. Never needs keys or signatures. ${ATTRIBUTION}.`,
    inputSchema: {
      type: 'object',
      properties: { wallet: { type: 'string', description: 'Solana wallet address' }, top: { type: 'number', description: 'How many of the largest positions to audit (1-10, default 5)' } },
      required: ['wallet'],
    },
    run: (a) => auditWallet(a),
  },
  {
    name: 'exitguard_trending',
    description: `Live long-tail Solana tokens (CoinGecko trending pools + megafilter thin-liquidity screen) with ready-to-audit example positions. ${ATTRIBUTION}.`,
    inputSchema: { type: 'object', properties: {} },
    run: () => discover(),
  },
];

export async function handle(msg) {
  const { id, method, params } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined) return null; // notification
  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'exitguard', version: VERSION },
        instructions: `ExitGuard audits the real exit value of Solana token positions. All tools are read-only. ${ATTRIBUTION}.`,
      });
    case 'ping': return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${params?.name}`);
      try {
        const result = await tool.run(params.arguments || {});
        return ok({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false });
      } catch (err) {
        return ok({ content: [{ type: 'text', text: `ExitGuard error: ${err.message}` }], isError: true });
      }
    }
    default: return fail(-32601, `Method not found: ${method}`);
  }
}

export function startMcp({ input = process.stdin, output = process.stdout } = {}) {
  const rl = createInterface({ input, crlfDelay: Infinity });
  let pending = Promise.resolve();
  rl.on('line', (line) => {
    if (!line.trim()) return;
    pending = pending.then(async () => {
      let msg;
      try { msg = JSON.parse(line); } catch {
        output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
        return;
      }
      const res = await handle(msg);
      if (res) output.write(`${JSON.stringify(res)}\n`);
    });
  });
  return new Promise((resolve) => rl.on('close', () => pending.then(resolve)));
}
