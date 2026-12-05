#!/usr/bin/env node
// Scans every tracked/untracked (non-ignored) file AND the full git history for API-key patterns.
// Exit code 1 if anything is found. Never prints the matched value, only where it was found.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const C = 'C', G = 'G';
const PATTERNS = [
  ['CoinGecko key', new RegExp(`\\b${C}${G}-[A-Za-z0-9]{16,}`)],
  ['non-empty COINGECKO_API_KEY assignment', /COINGECKO_API_KEY\s*[=:]\s*["']?[A-Za-z0-9_-]{8,}/],
  ['key passed in URL', /x_cg_pro_api_key=[A-Za-z0-9_-]{6,}/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['generic secret token', /\b(sk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{20,}/],
];
// Optional extra patterns (e.g. private hostnames you never want published): SCAN_EXTRA='regex1;;regex2'
for (const src of (process.env.SCAN_EXTRA || '').split(';;').filter(Boolean)) PATTERNS.push(['extra pattern', new RegExp(src, 'i')]);
const findings = [];
function check(where, text) {
  text.split('\n').forEach((line, i) => {
    for (const [name, re] of PATTERNS) if (re.test(line)) findings.push(`${where}:${i + 1}  ${name}`);
  });
}
const files = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean);
for (const f of files) {
  if (f === 'scripts/scan-secrets.mjs') continue;
  let text; try { text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
  check(f, text);
}
let commits = [];
try { commits = git('rev-list', '--all').split('\n').filter(Boolean); } catch { /* no commits yet */ }
for (const c of commits) {
  const patch = git('show', '--format=%an <%ae>%n%B', '--unified=0', c, '--', '.', ':(exclude)scripts/scan-secrets.mjs');
  check(`commit ${c.slice(0, 8)}`, patch.split('\n').filter((l) => !l.startsWith('-')).join('\n'));
}
let tracked = [];
try { tracked = git('log', '--all', '--name-only', '--format=').split('\n').filter(Boolean); } catch { /* none */ }
for (const f of new Set([...tracked, ...git('ls-files').split('\n')])) if (/(^|\/)\.env($|\.(?!example$))/.test(f)) findings.push(`${f}  .env file is tracked in git`);

console.log(`scanned ${files.length} files and ${commits.length} commit(s)`);
if (findings.length) { console.error(`FOUND ${findings.length} potential secret(s):\n` + [...new Set(findings)].join('\n')); process.exit(1); }
console.log('OK: no key patterns found in the working tree or git history');
