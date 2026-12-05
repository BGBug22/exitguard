// Read-only Solana RPC: list SPL token balances of a wallet. No keys, no signing.
import { fetchJson } from '../http.js';
import { solscan } from '../util.js';

const PROGRAMS = {
  'spl-token': 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'token-2022': 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
};

// The public RPC endpoint is occasionally slow: retry once on a timeout, never on an RPC error.
async function rpcCall(rpcUrl, body, fetchImpl) {
  const opts = { method: 'POST', headers: { 'content-type': 'application/json' }, body, fetchImpl };
  try {
    return await fetchJson(rpcUrl, opts);
  } catch (err) {
    if (!/^Timeout/.test(err.message)) throw err;
    return fetchJson(rpcUrl, opts);
  }
}

export async function walletTokens({ rpcUrl, owner, fetchImpl }) {
  const holdings = new Map();
  const evidence = [];
  for (const [name, programId] of Object.entries(PROGRAMS)) {
    const body = { jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { programId }, { encoding: 'jsonParsed' }] };
    const json = await rpcCall(rpcUrl, body, fetchImpl);
    if (json.error) throw new Error(`Solana RPC error: ${json.error.message || json.error.code}`);
    evidence.push({
      source: 'Solana RPC',
      what: `Wallet token accounts (${name})`,
      endpoint: 'POST getTokenAccountsByOwner',
      api_url: new URL(rpcUrl).origin,
      slot: json.result?.context?.slot ?? null,
      fetched_at: new Date().toISOString(),
      links: { solscan_wallet: solscan.account(owner) },
    });
    for (const acc of json.result?.value || []) {
      const info = acc.account?.data?.parsed?.info;
      const amt = info?.tokenAmount;
      if (!info || !amt || !(Number(amt.uiAmountString) > 0)) continue;
      const prev = holdings.get(info.mint);
      const amount = Number(amt.uiAmountString) + (prev ? prev.amount : 0);
      holdings.set(info.mint, { mint: info.mint, amount, decimals: amt.decimals });
    }
  }
  return { holdings: [...holdings.values()], evidence };
}

// Native SOL balance of a wallet (lamports -> SOL). Read-only.
export async function nativeBalance({ rpcUrl, owner, fetchImpl }) {
  const body = { jsonrpc: '2.0', id: 1, method: 'getBalance', params: [owner] };
  const json = await rpcCall(rpcUrl, body, fetchImpl);
  if (json.error) throw new Error(`Solana RPC error: ${json.error.message || json.error.code}`);
  const lamports = Number(json.result?.value);
  if (!Number.isFinite(lamports)) throw new Error('Solana RPC returned no balance.');
  return {
    lamports,
    sol: lamports / 1e9,
    evidence: {
      source: 'Solana RPC',
      what: 'Native SOL balance',
      endpoint: 'POST getBalance',
      api_url: new URL(rpcUrl).origin,
      slot: json.result?.context?.slot ?? null,
      fetched_at: new Date().toISOString(),
      links: { solscan_wallet: solscan.account(owner) },
    },
  };
}
