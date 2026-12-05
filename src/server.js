// Web dashboard server. Zero dependencies. The CoinGecko key stays on the server; the browser only talks to /api/*.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auditToken, auditWallet, discover } from './audit.js';
import { ROOT, VERSION, ATTRIBUTION, getConfig } from './config.js';

const CACHE_MS = 20_000;
const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return value;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; img-src 'self' https://assets.geckoterminal.com https://coin-images.coingecko.com data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

export async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
  const q = url.searchParams;
  try {
    switch (url.pathname) {
      case '/':
      case '/index.html':
        return send(res, 200, await readFile(join(ROOT, 'web', 'index.html')), 'text/html; charset=utf-8');
      case '/api/health':
        return send(res, 200, { ok: true, tool: 'ExitGuard', version: VERSION, attribution: ATTRIBUTION });
      case '/api/trending':
        return send(res, 200, await cached('trending', () => discover()));
      case '/api/audit': {
        const mint = q.get('mint') || '';
        const amount = q.get('amount') || '';
        return send(res, 200, await cached(`a:${mint}:${amount}`, () => auditToken({ mint, amount })));
      }
      case '/api/wallet': {
        const wallet = q.get('address') || '';
        const top = q.get('top') || 5;
        return send(res, 200, await cached(`w:${wallet}:${top}`, () => auditWallet({ wallet, top })));
      }
      default:
        return send(res, 404, { error: 'Not found' });
    }
  } catch (err) {
    const status = err.rateLimited ? 429 : /Invalid|must be|not found/i.test(err.message) ? 400 : 502;
    return send(res, status, { error: err.message });
  }
}

export function startServer({ port, host } = {}) {
  const cfg = getConfig();
  const server = createServer((req, res) => { route(req, res); });
  const p = port ?? cfg.port;
  const h = host ?? cfg.host;
  return new Promise((resolve) => {
    server.listen(p, h, () => {
      console.log(`ExitGuard dashboard: http://${h}:${server.address().port}  (${ATTRIBUTION})`);
      resolve(server);
    });
  });
}
