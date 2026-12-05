# ExitGuard — dev notes

## 2026-12-05 — Stage 2 (local build, nothing pushed or submitted)
- Stack: Node (ESM), zero dependencies. Engine is deterministic; no LLM anywhere in the numbers.
- API findings: pools list has no fee field (fee is an assumption, 30 bps); pools list includes pools where the token is paired with
  other long-tail tokens, so only SOL/USDC/USDT pairs count as exit liquidity; public Solana RPC rejects getTokenLargestAccounts (429),
  so holders come from CoinGecko only; megafilter returns majors too, filtered to FDV <= $50M.
- Local testing used a key supplied through COINGECKO_BASE_URL in the git-ignored .env; the app itself only knows
  COINGECKO_API_KEY + COINGECKO_BASE_URL.
- Test log (2026-12-05 ~12:24 UTC): `npm test` 25/25 pass; `npm run smoke` 8/8 pass (two live long-tail tokens, holder wallet FtWj7M…,
  CLI, MCP stdio, web server); headless Chromium 390x844: no horizontal overflow, example click renders all 5 sections, wallet tab renders.
- AMM model vs live Jupiter quote on the test token: gap 0.06%–1.5% across runs.

## 2026-12-05 — Stage 3 (polish, demo, public repo)
- Wallet mode: native SOL via RPC `getBalance`, valued with the CoinGecko SOL price (own evidence ids W*); wSOL/USDC/USDT counted as
  hard assets; wallet totals (paper / after exit). Degrades to "unavailable" if the RPC call fails.
- Safe-name filter (`src/core/cleanname.js`): offensive / NSFW / religious tickers and names are hidden from Quick pick and the
  1-click examples (word list + leet normalisation). It only affects suggestions; any mint can still be audited by pasting it.
- Test fixture re-captured from live CoinGecko data for STONK (`test/fixtures/stonk.json`).
- Test log (2026-12-05 14:03 UTC): `npm test` 30/30 pass; `npm run smoke` 8/8 pass (tokens Pois + BB84, a holder wallet with native SOL,
  CLI, MCP stdio, web server). One earlier smoke run failed on a 20 s public-RPC timeout in wallet mode; RPC calls now retry once on timeout.
- Screenshots in `docs/screenshots/` are real audits taken with headless Chromium (1280x720 and 390x844 @2x): BB84 token audit,
  whale-shock + split-exit, and a wallet audit incl. native SOL.
- `examples/mcp-client.mjs`: minimal MCP stdio client used in the demo.
- Demo video (2:09, 1280x720, H.264, no audio, on-screen captions) is kept outside the repo.
- Public repo: https://github.com/BGBug22/exitguard

## 2026-12-06 — Stage 4 (direct pro-api test, hosted snapshot demo)
- Direct test against `https://pro-api.coingecko.com/api/v3` (no local relay; the app itself sent the `x-cg-pro-api-key` header), 2026-12-05 18:15 UTC:
  `npm test` 30/30; `npm run smoke` 8/8 (trending, 2 token audits, text output, whale-shock + split-exit, wallet incl. native SOL, MCP, web server);
  all 5 MCP tools called one by one: 5/5; `/ping` and `/key` 200. No code change was needed.
- Hosted demo: `scripts/build-demo.mjs` builds `docs/index.html` from `web/index.html` + `docs/demo-data/*.json`
  (audits of BB84, QI, ACT, STONK and one wallet, captured 2026-12-05 18:16 UTC through the running web server). The dashboard got one hook
  (`window.EXITGUARD_DEMO`) so the static page replays snapshots; the hosted page makes no API calls and holds no key.
- Headless check of the demo (1280x720 and 390x844): 4 examples + quick picks + wallet render, no horizontal overflow, unknown mint shows a
  "run locally" message.
- Pages enabled from `main` / `docs`: https://bgbug22.github.io/exitguard/ returns 200 and is byte-identical to `docs/index.html`.
- Narrated demo video (English voice-over, 2:44, 1280x720) re-recorded against live data with the app calling pro-api directly; kept outside the repo.
- LICENSE is now the plain MIT text so GitHub detects it.

## Not done / to decide
- Superteam Earn submission (deadline 15 Dec 23:59 UTC); video upload to a public host.
- Not tested on a real phone; not yet run by a third party with their own key.
- Ideas: per-DEX fee table, CLMM-aware depth from OHLCV/trades, holder-change trend from holders_chart, alerts.
