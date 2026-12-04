# HemiSwap

HemiSwap is a single-page DEX aggregator for [Hemi](https://hemi.xyz) mainnet (chain id `43111`). It asks [Nordstern Finance](https://api.nordstern.finance) for a quote and swap calldata, then sends that transaction to the Nordstern Guard from your wallet.

The interface follows the approved full-bleed orange mockup: ink and cream cards, hard offset shadows, Bricolage Grotesque and Space Grotesk (self-hosted), and a dark route panel.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # tsc --noEmit && vite build
npm run preview  # production build on http://localhost:4173
```

Injected wallets (MetaMask, Rabby, and other EIP-6963 wallets) work with no configuration. WalletConnect is optional.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_WALLETCONNECT_PROJECT_ID` | No | WalletConnect Cloud project id. Vite inlines it at build time. Leave it unset and the connect dialog only lists injected wallets. |
| `SWAP_LOG_WEBHOOK_URL` | No | Server-only. Apps Script web app URL that appends a verified swap to a Google Sheet. |
| `SWAP_LOG_SECRET` | No | Server-only. Shared secret sent with each log row. The Apps Script rejects posts when it does not match. |

Copy `.env.example` to `.env.local` if you set it. Do not commit `.env` files.

## Deploy on Vercel

Import the GitHub repo. The included `vercel.json` selects the Vite framework, builds with `npm run build`, and publishes `dist`. The SPA rewrite sends every non-API path to `index.html`.

`api/quote.ts`, `api/prices.ts`, `api/pools.ts`, and `api/swaps.ts` are Node functions. Quote and price exports return JSON for every outcome, including a Nordstern outage, a plain-text rate limit, or a bad query. They forward only chain `43111` and always send a `Referer` (the browser `Origin` or `Referer` when it is an http(s) URL, otherwise `https://hemiswap.xyz`).

`npm run dev` and `npm run preview` do not execute the quote, price, or swap-log files. Vite proxies `/api/quote` and `/api/prices` straight to Nordstern. `npm run dev` does run `/api/pools` in-process, because that route aggregates several upstreams rather than proxying one of them. The functions are what production runs.

## Swap log

After a swap receipt succeeds, the app posts `{ hash, chainId: 43111 }` to `POST /api/swaps` and does not wait on it. A network error, a 4xx, or a missing sheet never changes the confirmed-swap screen.

`/api/swaps` accepts that hash only. It loads the transaction and receipt from `https://rpc.hemi.network/rpc` and keeps the row when all of these are true:

- chain id is `43111`
- `tx.to` is the Nordstern Guard `0xC87De04e2EC1F4282dFF2933A2D58199f688fC3d`
- the calldata is `IceCreamSwap` (`0x3f0bde25`), which is the call HemiSwap signs
- the receipt status is success
- the Guard emitted exactly one `AggregatedTrade`

That event is the swap record: token in, token out, amount in, and the amount the recipient actually received. Native ETH is the sentinel `0xEeee…eEeE`, not a `Transfer` log. ETH in is `tx.value`. ETH out is the recipient's balance increase, which the Guard measures before it emits the event, so an ERC-20 `Transfer` to the wallet is not required. The wallet column is `tx.from`. The block timestamp is stored as UTC and US Eastern. The USD figure uses Nordstern `/prices/43111` on the sold token when that price exists, otherwise the bought token. A missing price leaves the cell blank. Listed tokens use their known symbols and decimals. Any other token is labeled from `symbol()` and `decimals()`, or by address when those calls fail.

The same hash is posted to the sheet once per warm function instance. The sheet also refuses a hash it already has, which is what holds across cold starts. Each IP is limited to 30 requests a minute. The on-chain check is the real filter: a hash that is not a successful Guard swap is rejected and nothing is written.

If `SWAP_LOG_WEBHOOK_URL` or `SWAP_LOG_SECRET` is unset, or the URL is not https, the function returns `200` with `{ "logged": false }` and does not call the RPC. Set both on the Vercel project (Preview, to try a branch deploy; Production only when you want main to log). They are server env vars. Vite does not inline them.

### Google Sheet

1. Create a spreadsheet. From that sheet open **Extensions > Apps Script** and replace the default file with `scripts/swap-log-apps-script.gs`. The script has to be bound to the sheet.
2. **Project Settings > Script properties.** Add `SWAP_LOG_SECRET` with a long random string.
3. **Deploy > New deployment > Web app.** Execute as **Me**. Who has access: **Anyone**. Copy the web app URL (`…/exec`). Anyone is what lets Vercel POST without a Google account. The secret is what rejects everyone else. Opening the URL in a browser should show `{"ok":true,"service":"hemiswap-swap-log"}`.
4. In the Vercel project, set `SWAP_LOG_WEBHOOK_URL` to that URL and `SWAP_LOG_SECRET` to the same string. Redeploy the preview after saving them so the function picks them up. A later edit of the same deployment keeps the URL. A new deployment changes it.

The columns are Timestamp (ISO and US Eastern), Tx Hash, Explorer Link (`https://explorer.hemi.xyz/tx/<hash>`), Wallet, Token In, Amount In, Token Out, Amount Out, and USD Value.

## Pools

`/pools` lists the largest Hemi liquidity pools and links out to the DEX that holds each one. Swap stays at `/`. Refreshing `/pools` or opening a deep link such as `/pools?sort=dex&pool=1` serves `index.html` (see the rewrites in `vercel.json`) and the app reads the path and query. `/api/pools` is a function, so those rewrites do not swallow it. HemiSwap does not take deposits. The page reads `GET /api/pools`, which is cached for about five minutes (`s-maxage=300, stale-while-revalidate=600`).

| Number | Source |
| --- | --- |
| Pool list | GeckoTerminal `/networks/hemi/pools` pages, plus a curated address set so a pool that Gecko reports at $0 is still refreshed. The table is the top 20 by resolved TVL across BrownFi, SushiSwap, iZiSwap, and Oku. |
| TVL | GeckoTerminal `reserve_in_usd` from one `/pools/multi/<addresses>` call. `$0` is treated as missing. Fallback order: the single-pool endpoint, on-chain token balances priced with GeckoTerminal's token prices (stables fall back to $1), DefiLlama yields matched by token addresses and fee, then the last good value. |
| 24h volume | GeckoTerminal `volume_usd.h24` for every DEX, including BrownFi. A real `$0` stays `$0` (iZiSwap hemiBTC/WETH). BrownFi's own volume is not used. |
| Fee | On-chain `fee()` via `https://rpc.hemi.network/rpc` with `User-Agent: hemiswap-pools/1.0` (the default Python agent is rejected with 403). For BrownFi this is the current dynamic fee. `globalState()`'s fee word is the 0.05% base fee and is not used. Set server env `GRAPH_API_KEY` to prefer BrownFi subgraph `overrideFee / 10000` from `D1UwhrB45geUZTNQ2QwrXwGEhk69iBESApJJzz378ZeS`. |
| Fee APR | `24h volume × fee% ÷ TVL × 365`, rounded to 2 decimals. Missing volume, fee, or TVL is shown as `—`, not zero. |
| Rewards APR | Merkl `https://api.merkl.xyz/v4/opportunities?chainId=43111&status=LIVE`, summed by pool address. No campaign means 0%. If Merkl fails, the cell says rewards pending. |
| Total APY | Fee APR + rewards APR. No compounding. Impermanent loss is excluded. |

The footnote shows the snapshot time in US Eastern. If a refresh fails, the route serves the last good payload instead of an empty crash.

The first deploy crashed both routes with `FUNCTION_INVOCATION_FAILED` before the handler ran. `package.json` is `"type": "module"`, so Vercel loads the compiled function with Node's native ESM resolver. The handlers imported `../src/lib/address` with no file extension, and that module also imports `viem`. Node threw `ERR_MODULE_NOT_FOUND` while evaluating the module. The handlers now import only extensioned local files (`./nordstern.js`, `../src/lib/slippage.js`) and do not import `viem`.

Set `VITE_WALLETCONNECT_PROJECT_ID` in the Vercel project only if you want WalletConnect. Nordstern does not use an API key. `SWAP_LOG_WEBHOOK_URL` and `SWAP_LOG_SECRET` are optional and only used by `/api/swaps`. `GRAPH_API_KEY` is optional and only used by `/api/pools`.

## How a swap works

1. The wallet must be on Hemi. If it is on another chain, the app asks it to switch or add chain `43111` (`https://rpc.hemi.network/rpc`).
2. Quotes are `GET /api/quote?src&dst&amount&from&slippage`. `amount` is raw base units. `slippage` is a percent, clamped to `0.01`–`50` (default `0.5`). A warning appears above 5%.
3. Nordstern requires `from`. Before a wallet connects, quotes use a fixed indicative address and the button stays **Connect Wallet**.
4. The response includes `toAmount`, `minToAmount`, `gasEstimate`, `swaps` (split routes), and `tx`.
5. The app refuses to sign unless `tx.to` is the Nordstern Guard `0xC87De04e2EC1F4282dFF2933A2D58199f688fC3d`, the calldata is present, native swaps send exactly the entered ETH value, and ERC-20 swaps send zero ETH.
6. ERC-20s use a plain `approve(Guard, amount)`. The default is the exact sell amount. An optional toggle approves unlimited. There is no Permit2.
7. Quotes go stale in about 12 seconds. A ring counts that down and refreshes. Immediately before signing, the app quotes again. If the output moves by more than 0.5%, a confirmation shows the new amount instead of swapping silently.
8. Pending and success states link to `https://explorer.hemi.xyz/tx/<hash>`.
9. On receipt success the app posts the hash to `/api/swaps` in the background. See [Swap log](#swap-log). That request cannot block or undo the swap.

Native ETH uses the sentinel `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`. Wrapped ETH is `0x4200000000000000000000000000000000000006`.

Default tokens: ETH, WETH, USDC.e (`0xad11…5afA`, 6 decimals), USDT (`0xbB0D…1C2e`, 6), hemiBTC (`0xAA40…ef28`, 8), WBTC (`0x03C7…Cfa3`, 8), HEMI (`0x99e3…591D`, 18), VUSD (`0xD359…345B`, 18, Vetro USD). Any other Hemi ERC-20 can be imported by address. Symbol, name, and decimals are read on-chain. Imported tokens stay in `localStorage` and are shown with a warning.

## Nordstern quirks

- Calls with no `Referer` can be rate-limited with a plain-text body. The proxy always sends one, and non-JSON bodies are shown as a retryable error instead of crashing.
- `from` is required. A missing or invalid address is HTTP 400. `src == dst` is HTTP 403. An unknown token is HTTP 422 (`no known liquidity` is shown as no route). An unknown chain id is an HTML 404.
- `gasEstimate` from the API is about half of a real `eth_estimateGas`. The displayed fee and the gas limit use an on-chain estimate when the wallet is connected, otherwise `gasEstimate * 2`, then add 20%. If estimation fails (for example before the token is approved), the app falls back to that scaled figure. A gas limit of 0 is omitted so the wallet estimates it.
- The API labels every pool `uniswap_v3`, including Algebra pools such as BrownFi that hold most VUSD liquidity. Those labels are not shown. Pool chips use the on-chain `fee()` when it returns a normal fee tier (`v3 · 0.3%`, `v3 · 0.01%`, …). Anything else is `Pool` or `Pool · x%`. A native wrap is labeled `wrap`.
- Price impact is `(usd in − usd out) / usd in` from Nordstern's `/prices/43111` feed. If either price is missing, the row is left blank. At 3% or more the swap stays disabled until the warning is acknowledged.
- Nordstern documents no protocol fee, so the row says 0%. If execution is better than the quote, Nordstern keeps the surplus above the quoted output. That is described in the Risks dialog, not as a fee.
- There is no deadline parameter. The mockup's deadline control is not in the app.
- Slippage above 50 is still accepted by the API, so the client and the serverless function clamp it.

## Tests

`npm test` covers amount parsing, slippage clamping, the Guard address check, the material re-quote threshold, gas scaling, route mapping (including the native wrap hop and the ban on venue names), Nordstern error mapping, the swap button state machine, the Guard swap decoder, and the `/api/quote`, `/api/prices`, and `/api/swaps` handlers (JSON errors, Referer, upstream failures, and the swap-log webhook). `HEMI_LIVE=1 npm test` also decodes three real Guard swaps from `https://rpc.hemi.network/rpc`.
