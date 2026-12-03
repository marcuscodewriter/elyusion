# Elyusion deployment guide

From a fresh clone to a live site on Elysium mainnet. Elyusion is a private vault, private swaps, private transfers and stealth addresses, plus an in-site bridge built on Relay.

## 0. What you are deploying

| Part | Folder | Runs on | Needs secrets? |
| --- | --- | --- | --- |
| Smart contracts (pool factory, shielded pools, swap router, stealth registry) | `contracts/` | Elysium, deployed once | `DEPLOYER_PRIVATE_KEY` |
| ZK circuit files (`.wasm`, `.zkey`) | `public/circuits/` | Served with the site | No |
| Frontend (Vite + React) | `src/` | Built into `dist/` | No (every `VITE_*` value is public) |
| Relayer + indexer | `server/` | One Node 20+ process | `RELAYER_PRIVATE_KEY` |

The relayer is what lets people withdraw without their own wallet touching the pool. The indexer serves pool history so the browser does not have to scan the chain. The server is not a public product API: it only has `/api/relay`, `/api/relay/info`, `/api/pools/:pool/commitments`, the `/api/bridge/*` Relay proxy and a bare `/healthz`.

The cleanest setup is **one Node process that serves the built site and `/api`**, so the site and API share an origin and `VITE_API_URL` stays empty (section 6).

## 1. Which chain

Elysium (chain 99901). Facts, all checked on-chain:

| | |
| --- | --- |
| RPC | `https://rpc.elysium.kinetiq.xyz` |
| Gas price | about 0.5 gwei at the time of writing, so gas is very cheap |
| WHYPE | `0xbA876237B0F021A6c6D852d6c26E107997cC5E81` (router `WETH()` returns this) |
| Uniswap V2 router | `0xE783DE89a7F0408687f051e3E6D0BEb62719EbAd` |
| Uniswap V2 factory | `0xBbBcC62853a5fA27b93d6Bab3E6F7ce841E25Df2` (router `factory()` returns this) |
| USDC | `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65` (6 decimals) |

## 2. Environment variables

Everything is in the root `.env` (template `.env.example`).

### Set these

| Variable | Value |
| --- | --- |
| `VITE_CHAIN_ID` | `99901`. |
| `VITE_WALLETCONNECT_PROJECT_ID` | Your Reown / WalletConnect project id. |
| `DEPLOYER_PRIVATE_KEY` | A wallet used only to deploy. Funded on 99901 (section 3). |
| `OWNER_ADDRESS` | The address that will administer the contracts (pause deposits, set fees, set a deposit limit later). A Safe / multisig on mainnet. Blank = the deployer. |
| `TREASURY_ADDRESS` | Receives the 0.25% protocol fee on withdrawals. Blank = the deployer. |
| `RELAYER_PRIVATE_KEY` | A **different** wallet from the deployer. It pays gas for relayed withdrawals and swaps. |
| `CORS_ORIGINS` | Your site origin once live, e.g. `https://elyusion.app`. With one origin you can leave `*`, but a real value is better. |

### Leave these blank

| Variable | Why |
| --- | --- |
| `VITE_API_URL` | Blank means "same origin". Only set it if the API lives on another host. |
| `VITE_STEALTH_ADDRESS`, `VITE_POOL_FACTORY_ADDRESS`, `VITE_SWAP_ROUTER_ADDRESS`, `VITE_HYPE_POOL_ADDRESS`, `VITE_USDC_POOL_ADDRESS` | The deploy script writes every address to `src/config/deployments.json`, which the site and server read. These are only overrides. |
| `VITE_START_BLOCK` | Same: the deploy script records the block it deployed at. Leave `0`. |
| `VITE_USDC_ADDRESS`, `VITE_WHYPE_ADDRESS`, `VITE_UNISWAP_V2_ROUTER`, `VITE_UNISWAP_V2_FACTORY` and `USDC_ADDRESS`, `WHYPE_ADDRESS`, `UNISWAP_V2_ROUTER`, `UNISWAP_V2_FACTORY` | Defaults are the verified mainnet addresses above. Only fill them to point at different infrastructure. |
| `VITE_RPC_URL`, `VITE_EXPLORER_URL` | Optional. Use `VITE_RPC_URL` for a dedicated RPC (it is visible to every visitor). |

### The bridge

The Bridge page is a full in-site bridge built on the Relay API. Users pick any EVM chain and token Relay supports, see their balances, get a live quote and sign each step (approve, deposit) from their own wallet without leaving the site. Progress is tracked until the funds land on the destination chain.

The browser never talks to Relay directly. It calls `/api/bridge/*` on the Elyusion server, which forwards a whitelisted subset of each request to `api.relay.link` and adds your key:

| Variable (server) | What it does |
| --- | --- |
| `RELAY_API_KEY` | Your Relay key. Required: Relay's quote API rejects calls without one, so the bridge can't quote without it. |
| `RELAY_APP_FEE_BPS` | Optional fee on every bridge, in basis points (`50` = 0.5%). `0` turns it off. Requires the key. |
| `RELAY_FEE_RECIPIENT` | Who Relay credits the app fee to. Defaults to `TREASURY_ADDRESS`. App fees accrue on Relay and are claimed from the Relay dashboard, so they are not auto-swapped to HYPE like pool fees. |

Nothing has to be deployed on-chain for the bridge.

### 2a. Every earning settles in HYPE

- **Treasury.** Pools don't pay the 0.25% protocol fee to `TREASURY_ADDRESS` directly. They pay `ElyusionFeeSettler`, which swaps it to HYPE on the Uniswap V2 router and forwards the HYPE to the treasury. If that pool's price is more than `SETTLE_MAX_LOSS_BPS` (5%) below the market price, the fees stay in the settler until liquidity improves. Private-swap surplus with no named recipient also goes to the settler.
- **Relayer.** After each relayed withdrawal or swap that paid it a non-HYPE fee, it swaps that token to HYPE.
- **Who triggers it.** The server's relayer wallet, after each withdrawal it relays and whenever the indexer sees a withdrawal or private swap from anyone else. Only keepers (the relayer) and the owner can trigger the settler, because the caller sets the minimum output. The server sets it from a fresh quote minus `SETTLE_SLIPPAGE_BPS` (3%).
- **Routes tried:** token -> WHYPE, then token -> USDC -> WHYPE. A token with no liquidity stays in the settler (or relayer) and is retried on the next fee. The owner can `sweep` it out.
- The deploy script makes the relayer a keeper automatically (from `RELAYER_ADDRESS`, or the address of `RELAYER_PRIVATE_KEY`). If you rotate the relayer key, the owner calls `setKeeper(newRelayer, true)` on the settler. The server prints `fees: relayer and treasury fees settle to HYPE` at start-up when everything is wired.
- Set `AUTO_SETTLE=false` to turn it off.

### Tokens and limits

Pools are created with **no deposit limit**, and anyone can open the pool for any ERC-20 from the site ("+ Other token"). That costs the user one transaction. The old `HYPE_POOL_DEPOSIT_LIMIT`, `USDC_POOL_DEPOSIT_LIMIT` and `EXTRA_POOL_TOKENS` variables are gone. The owner can still call `setDepositLimit` or `setDepositsPaused` on any pool if something goes wrong.

## 3. How much HYPE you need

Measured on a local chain, then priced at the current gas price of about 0.5 gwei:

| Action | Gas | Cost at 0.5 gwei |
| --- | --- | --- |
| Full deploy (hasher, verifier, fee settler, factory, router, HYPE + USDC pools, stealth) | about 19.7M | about 0.009 HYPE |
| Opening one more token pool | about 3.3M | about 0.002 HYPE |
| One relayed withdrawal | about 1.1M | about 0.0006 HYPE |
| One direct deposit | about 1.4M | about 0.0007 HYPE |

Arbitrum Orbit chains also charge for posting data to the parent chain, and I could not measure that part without sending transactions. Treat the table as a floor and leave headroom:

- **Deployer wallet: 0.1 HYPE.** The script prints the exact amount it spent at the end. Whatever is left can be swept back.
- **Relayer wallet: 0.1 HYPE to start.** That covers a few hundred withdrawals. The server logs the balance at start-up and marks it LOW below 0.01 HYPE.
- The relayer is repaid out of each withdrawal's fee, in the pool's own asset. For USDC and other tokens the server swaps that fee to HYPE right after the withdrawal lands, so the relayer only ever holds HYPE (section 2a). Each settlement adds roughly 150-250k gas, about 0.0001 HYPE.
- Users need a little HYPE of their own for deposits and pool creation.

Keep `DEPLOYER_PRIVATE_KEY` and `RELAYER_PRIVATE_KEY` as two different wallets. The relayer key lives on your web host, so it should never be the key that deploys or owns anything.

## 4. Deploy the contracts

```bash
npm run install:all
npm run contracts:test            # 27 tests, about 1 min
npm run deploy:mainnet
```

The script checks that the router's `WETH()` matches `WHYPE_ADDRESS`, then deploys the Poseidon hasher, the verifier, the fee settler, the pool factory, the swap router, and uses the factory to open the HYPE and USDC pools. Ownership of the factory, router and pools moves to `OWNER_ADDRESS` if it differs from the deployer. It prints the total gas and cost, then writes `contracts/deployments/elysium.json` and `src/config/deployments.json` (addresses and start block).

Then deploy the aggregator swap router. Private swaps route through KyberSwap, which covers every DEX on Elysium (Uniswap V2/V3/V4 and others), so tokens without a deep Uniswap V2 pair can still be swapped. Run it with the key that owns the factory and pools:

```bash
npm --prefix contracts run deploy:swap-router
```

It allow-lists the Kyber router and the Uniswap V2 router as swap targets, lets every pool and future pool use the new router, and records it as `ElyusionAggregatorSwapRouter` in both deployment files. The site and server pick it up over the older V2-only router automatically.

**Commit `src/config/deployments.json`** (it holds only public addresses) so the host build includes it. Without it the site shows "not deployed".

Optional source verification on the explorer:

```bash
cd contracts && npx hardhat run scripts/verify.js --network elysium
```

## 5. Circuits and trusted setup

`public/circuits/` already holds a compiled circuit and proving key that match the on-chain verifier. They must always come from the same build.

**Whoever ran the single-party setup could forge proofs.** There is also no external audit. The pools have no deposit limit by design, so for a first mainnet test use small amounts. Before holding real value, run a multi-party phase-2 ceremony (`snarkjs zkey contribute` by several independent people plus a public beacon), regenerate the Solidity verifier from the final zkey, replace `contracts/contracts/verifiers/TransactionVerifier.sol` and `public/circuits/*`, and redeploy.

## 6. Go live on Railway (one service, one origin)

Vercel is not a good fit for this server: it runs short-lived functions, while the indexer polls continuously and the relayer must send transactions one at a time. On Railway everything runs as **one service**: the Node server serves the built site and `/api/*` from the same origin, so `VITE_API_URL` stays empty.

`railway.json` in the repo root already sets the build command, start command, `/healthz` health check, restart policy and a single replica. Keep it at one replica: two relayers would race on the same wallet nonce. `.nvmrc` pins Node 22.

### 6.1 Before you push

1. Deploy the contracts (section 4). This rewrites `src/config/deployments.json` and creates `contracts/deployments/elysium.json`.
2. Don't rebuild the circuits after deploying. `public/circuits/*` must stay the files the deployed verifier was generated from.
3. Commit and push, including `src/config/deployments.json`, `contracts/deployments/elysium.json` and `public/circuits/*`. `.gitignore` keeps `.env`, keys, `dist/`, `node_modules/`, build output and `server/data/` out.

### 6.2 Create the service

1. railway.com → **New Project → Deploy from GitHub repo** → pick the repo. Root directory: the repo root (where `railway.json` is).
2. Before the first build finishes, open the service → **Variables** and add the variables from 6.3. The `VITE_*` values are baked in at build time, so if you add or change one later, redeploy.
3. Service → **Settings → Networking → Generate Domain** (gives `*.up.railway.app`), or **Custom Domain** and add the CNAME record Railway shows at your DNS provider. HTTPS is automatic.
4. Recommended: **Add Volume** to the service, mount path `/data`, and set `DATA_DIR=/data`. It keeps the indexer cache, the stealth gas-help ledger, and any vault stealth payment notice still waiting to be announced across redeploys. Without it the indexer re-reads pool events on each boot (well under a minute today), and a notice pending at the moment of a redeploy is only resent when the sender's browser next opens the site.

### 6.3 Variables (all on the one service)

Public, compiled into the site's JavaScript (anyone can read them, so no secrets here):

| Variable | Value |
| --- | --- |
| `VITE_CHAIN_ID` | `99901` |
| `VITE_WALLETCONNECT_PROJECT_ID` | your Reown project id |
| `VITE_SITE_URL` | `https://your-domain` |
| `VITE_RPC_URL` | optional. Only a public RPC URL; every visitor sees it |
| `VITE_EXPLORER_URL` | optional, e.g. `https://elysium.kinetiq.xyz/explorer` if plain-domain links 404 |
| `VITE_TWITTER_URL`, `VITE_TELEGRAM_URL` | optional, defaults are `x.com/elyusionx` and `t.me/elyusion` |
| `VITE_TOKEN_ADDRESS` | your token contract. Shows the click-to-copy contract with Explorer and Buy buttons on the home page and footer; empty hides it |
| `VITE_TOKEN_SYMBOL` | optional ticker shown next to it, e.g. `ELY` |

Server only, never sent to the browser:

| Variable | Value |
| --- | --- |
| `RELAYER_PRIVATE_KEY` | relayer wallet key. **Seal it** (variable menu → Seal) |
| `RELAY_API_KEY` | your Relay key. **Seal it** |
| `CHAIN_ID` | `99901` |
| `CORS_ORIGINS` | `https://your-domain` (comma-separate if you have the Railway domain too) |
| `ELYSIUM_RPC_URL` | private RPC for the server (safe here, unlike `VITE_RPC_URL`). **Seal it** |
| `RPC_FALLBACK_URLS` | optional backup RPCs, comma separated, e.g. a second provider then `https://rpc.elysium.kinetiq.xyz` |
| `KYBER_API_KEY` | optional; raises Kyber's rate limit for swap quotes. **Seal it** |
| `COINGECKO_API_KEY` | recommended; a free CoinGecko Demo key keeps Trade charts and holder counts loading quickly (the keyless API allows only a few calls a minute). **Seal it** |
| `COINGECKO_API_PLAN` | `demo` (default) or `pro` for a paid key |
| `SETTLE_MAX_LOSS_BPS` | optional, default `500`: fees wait in the settler while the V2 price is more than 5% below market |
| `TREASURY_ADDRESS` | optional; only used as the default Relay app-fee recipient |
| `RELAY_APP_FEE_BPS` | `0`, or your bridge fee in bps |
| `DATA_DIR` | `/data` with a volume attached (recommended; **required** with the Telegram bot) |
| `TELEGRAM_BOT_TOKEN` | optional; your bot token from @BotFather. **Seal it** |
| `BOT_WALLET_SECRET` | required with the bot: `openssl rand -hex 32`. Encrypts every bot wallet key. **Seal it and back it up offline**; losing or changing it makes the stored keys unrecoverable |
| `TELEGRAM_WEBHOOK_URL` | optional, `https://your-domain` (the domain pointing at this Railway service); empty uses long polling (fine with one replica) |
| `TELEGRAM_WEBHOOK_SECRET` | optional with the webhook: `openssl rand -hex 32`. Telegram sends it with every update and the server rejects anything without it. **Seal it** |
| `BOT_ADMIN_IDS` | optional, your Telegram user id for `/stats` |

Sealed variables are still injected into builds and deploys, but no one can read them back from the dashboard, CLI or API.

**Never** put these on Railway: `DEPLOYER_PRIVATE_KEY`, `OWNER_ADDRESS`, `PTAU_POWER`, `CEREMONY_ENTROPY`, `DEV_API_PROXY`, `PORT` (Railway sets it), `VITE_API_URL` (empty = same origin). Don't set `VITE_START_BLOCK` / `START_BLOCK` / any contract address variables either; `deployments.json` provides them.

Live prices reach the browser over Server-Sent Events at `/api/live` (one long-lived HTTP response per open Trade page). Railway passes streaming responses through as is; nothing to configure. The feed reads DexScreener once per watched token every 2 to 4 seconds no matter how many people watch it, and caps connections at 6 per IP and 2,000 in total.

### 6.3a The Telegram bot

The bot runs inside the same server process when `TELEGRAM_BOT_TOKEN` is set, and `npm run build` bundles it into `server/bot/bot.mjs`. It holds wallet keys for its users, so:

- Attach the volume and set `DATA_DIR=/data` first. The bot's users, encrypted keys and orders live in `/data/bot/`. Without a volume every redeploy wipes them and the funds in those wallets can only be recovered from keys users exported.
- Generate `BOT_WALLET_SECRET` once, seal it, and keep an offline copy. It is the only way to decrypt the stored keys.
- Keep `numReplicas` at 1 (long polling and the JSON store assume one instance).
- The deploy log shows `[bot] @yourbot polling` (or `on webhook`) when it is up.

### 6.4 Check it

```bash
curl https://elyusion.app/healthz              # {"ok":true}
curl https://elyusion.app/api/relay/info              # relayer address, enabled: true
curl https://elyusion.app/api/bridge/info              # keyed: true
curl -I https://elyusion.app/circuits/transaction_final.zkey   # ~12 MB, content-type not text/html
```

The deploy logs should show `Elyusion server on ...`, `[indexer] watching 2 pool(s)`, `fees: relayer and treasury fees settle to HYPE` and the relayer balance.

### Your own server (Nginx)

```nginx
server {
  listen 443 ssl http2;
  server_name your-domain;
  location / { proxy_pass http://127.0.0.1:3004; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; }
  # ssl_certificate / ssl_certificate_key via certbot
}
```

Run `npm run build` once, then keep `npm run server` alive with systemd or `pm2 start server/server.js --name elyusion`.

## 7. First test on the live chain

1. Fund the relayer address (run `curl https://your-domain/api/relay/info`) with 0.1 HYPE.
2. Connect a wallet on Elysium. Unlock the shielded account (a free signature).
3. Shield a small amount of HYPE, then withdraw it to a second address **through the relayer**.
4. Bridge a little USDC with Relay, shield it, and do a private swap USDC -> HYPE.
5. Try "+ Other token": paste any standard ERC-20 address, open its pool, deposit, withdraw.
6. Send a private transfer to a second wallet's `ely1…` address, and a stealth payment.

Troubleshooting:

- **Site says "not deployed"**: `src/config/deployments.json` is missing in the build, or `VITE_CHAIN_ID` doesn't match the chain you deployed to.
- **Explorer links 404**: `VITE_EXPLORER_URL` may need a path. Relay lists Elysium's explorer as `https://elysium.kinetiq.xyz/explorer`; set that if the plain domain fails.
- **Relayer toggle disabled**: `/api/relay/info` does not return `enabled: true`. Check `RELAYER_PRIVATE_KEY` on the host.
- **"Fee too low"**: the user's fee is below `RELAYER_FEE_BPS` (0.3%) or `RELAYER_MIN_FEE_*`. For arbitrary tokens the floor is `RELAYER_MIN_FEE_DEFAULT` (0), so tiny withdrawals of such tokens may cost the relayer more gas than it earns.
- **Proof generation fails in the browser**: `/circuits/*` is being rewritten to `index.html`, or the zkey doesn't match the deployed verifier.
- **"Router WETH() is ..." during deploy**: the router and WHYPE addresses don't belong together. Set all four infrastructure variables.

## 8. Operations

- **Rotate the relayer key:** change `RELAYER_PRIVATE_KEY`, restart, and have the owner call `setKeeper(newAddress, true)` on `ElyusionFeeSettler` (and `false` for the old one).
- **Change the treasury:** the owner calls `setTreasury` on `ElyusionFeeSettler`. Pools keep paying the settler.
- **Pause deposits:** the owner calls `setDepositsPaused(true)` on a pool. Withdrawals and transfers keep working.
- **Add a deposit limit later:** the owner calls `setDepositLimit(x)` on a pool.
- **Protocol fee:** per pool, `setProtocolFee` (max 1%). New pools take the factory's default (`setDefaults`).
- **Redeploy:** every deployment is a fresh state. Update `src/config/deployments.json`, rebuild, restart, and clear the old `DATA_DIR`.
- **A token you don't want listed:** pools are permissionless, so it can't be removed. The site only shows HYPE, USDC and tokens a user added in their own browser.
- **Custom tokens are remembered per browser.** On a new browser, use "+ Other token" and paste the address again to see funds in that pool.
