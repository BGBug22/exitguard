// ExitGuard CLI.
import { auditToken, auditWallet, discover } from './audit.js';
import { formatAudit, formatWallet, formatDiscover } from './format.js';
import { VERSION, ATTRIBUTION } from './config.js';

const HELP = `ExitGuard ${VERSION} — real exit value for long-tail Solana tokens. ${ATTRIBUTION}.

Usage:
  exitguard audit --mint <MINT> --amount <TOKENS> [--json]   Paper vs realizable, trap score, whale-shock, split-exit
  exitguard audit --wallet <ADDRESS> [--top 5] [--json]      Audit the largest SPL positions of a wallet (read-only)
  exitguard whale-shock --mint <MINT> --amount <TOKENS>      Only the whale-shock stress test (JSON)
  exitguard split-exit  --mint <MINT> --amount <TOKENS>      Only the split-exit plan (JSON)
  exitguard trending [--json]                                Live long-tail picks + ready-to-run examples
  exitguard serve [--port 8787]                              Web dashboard
  exitguard mcp                                              MCP server over stdio (for AI agents)

Environment (.env): COINGECKO_API_KEY (required), COINGECKO_BASE_URL, SOLANA_RPC_URL, JUPITER_QUOTE_URL`;

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const print = (obj, text) => console.log(args.json ? JSON.stringify(obj, null, 2) : text(obj));
  switch (cmd) {
    case 'audit': {
      if (args.wallet) return print(await auditWallet({ wallet: args.wallet, top: args.top }), formatWallet);
      if (!args.mint || !args.amount) throw new Error('audit needs --mint and --amount, or --wallet. See: exitguard help');
      return print(await auditToken({ mint: args.mint, amount: args.amount }), formatAudit);
    }
    case 'whale-shock':
    case 'split-exit': {
      if (!args.mint || !args.amount) throw new Error(`${cmd} needs --mint and --amount`);
      const r = await auditToken({ mint: args.mint, amount: args.amount });
      const section = cmd === 'whale-shock' ? { whale_shock: r.whale_shock } : { split_exit: r.split_exit };
      return console.log(JSON.stringify({ meta: r.meta, token: r.token, ...section, evidence: r.evidence }, null, 2));
    }
    case 'trending': return print(await discover(), formatDiscover);
    case 'serve': {
      const { startServer } = await import('./server.js');
      return startServer({ port: args.port ? Number(args.port) : undefined });
    }
    case 'mcp': {
      const { startMcp } = await import('./mcp.js');
      return startMcp();
    }
    case 'version': return console.log(VERSION);
    default: console.log(HELP);
  }
}
