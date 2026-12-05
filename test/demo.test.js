// The hosted snapshot demo (docs/index.html) must stay in sync with its data and carry the required labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const html = readFileSync(join(DOCS, 'index.html'), 'utf8');

test('demo page: snapshot banner, attribution and every captured audit are present', () => {
  assert.match(html, /Snapshot data<\/b>, captured \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  assert.ok(html.includes('run locally for live data'));
  assert.ok(html.includes('Powered by CoinGecko API') && html.includes('Data by CoinGecko API'));
  const audits = readdirSync(join(DOCS, 'demo-data')).filter((f) => f.startsWith('audit-'));
  assert.ok(audits.length >= 3);
  for (const f of audits) {
    const a = JSON.parse(readFileSync(join(DOCS, 'demo-data', f), 'utf8'));
    assert.ok(html.includes(a.token.mint), `${f} is not embedded; run node scripts/build-demo.mjs`);
    assert.ok(a.evidence.some((e) => e.source === 'CoinGecko API' && e.fetched_at), `${f} lacks CoinGecko evidence`);
    assert.ok(JSON.stringify(a).includes('https://solscan.io/'), `${f} lacks Solscan links`);
  }
});

test('demo page: makes no API calls of its own and embeds no credential-like header', () => {
  assert.ok(html.includes('window.EXITGUARD_DEMO'));
  assert.ok(!/x-cg-(pro|demo)-api-key/i.test(html));
});
