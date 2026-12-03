import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { isAddress } from 'viem';
import { config } from './src/config.js';
import { startIndexer, getCommitments } from './src/indexer.js';
import { HttpError, relay, relayerBalance, relayerInfo } from './src/relayer.js';
import { settleStatus } from './src/settle.js';
import { startAnalytics, analyticsSummary } from './src/analytics.js';
import { walletTokens } from './src/explorer.js';
import { announceFromVault, resumeAnnouncements, sponsorCollect, sponsorInfo } from './src/sponsor.js';
import { swapBuild, swapInfo, swapQuote } from './src/swap.js';
import { tokenCandles, tokenInfo, trendingTokens, warmMarketData } from './src/tokens.js';
import { maybeStartBot } from './src/bot.js';
import { liveStream } from './src/live.js';
import { resolveFeeRecipient, bridgeChains, bridgeCurrencies, bridgeDeposits, bridgeInfo, bridgeHistory, bridgeQuote, bridgeRequest, bridgeStatus, bridgeSubmitSignature } from './src/bridge.js';

const app = express();
app.set('trust proxy', 1); // behind nginx / a PaaS load balancer
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    // wallet popups (Coinbase, WalletConnect) need to talk back to the opener
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        // proofs compile WebAssembly; no inline or eval'd script is allowed
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        // the prover's worker threads are started from data: URLs
        workerSrc: ["'self'", 'blob:', 'data:'],
        // Chakra and the wallet modal inject styles at runtime
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        // RPCs, Relay, wallet relays and token logos live on many hosts, all over TLS
        connectSrc: ["'self'", 'https:', 'wss:'],
        frameSrc: ['https://verify.walletconnect.com', 'https://verify.walletconnect.org'],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        manifestSrc: ["'self'"],
      },
    },
  }),
);
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  next();
});
app.use(cors({ origin: config.corsOrigins.includes('*') ? true : config.corsOrigins }));
app.use(express.json({ limit: '200kb' }));

// The Telegram bot runs in this process and calls the API over loopback for all of its users at once; it proves who it is
// with a per-process token instead of sharing one IP's rate limits.
const INTERNAL_TOKEN = randomBytes(32).toString('hex');
const isInternal = (req) => {
  const got = Buffer.from(String(req.get('x-ely-internal') ?? ''));
  const want = Buffer.from(INTERNAL_TOKEN);
  return got.length === want.length && timingSafeEqual(got, want);
};
const limiter = (max, windowMs = 60_000) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, skip: isInternal });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Liveness probe for the hosting platform. Reveals nothing about the relayer or indexer.
app.get('/healthz', (_req, res) => res.json({ ok: true }));

// ---- relayer ----------------------------------------------------------------------------------
app.get('/api/relay/info', (_req, res) => res.json(relayerInfo()));
app.post('/api/relay', limiter(20), wrap(async (req, res) => res.json(await relay(req.body))));

// ---- indexer ----------------------------------------------------------------------------------
app.get('/api/pools/:pool/commitments', limiter(240), (req, res) => {
  if (!isAddress(req.params.pool)) return res.status(400).json({ error: 'Invalid pool address' });
  const from = Math.max(0, Number.parseInt(String(req.query.from ?? '0'), 10) || 0);
  const out = getCommitments(req.params.pool, from);
  if (!out) return res.status(404).json({ error: 'Pool is not indexed' });
  res.json(out);
});

// ---- public analytics (aggregate totals only) ---------------------------------------------------
app.get('/api/analytics', limiter(120), wrap(async (_req, res) => res.set('Cache-Control', 'public, max-age=30').json(await analyticsSummary())));

// ---- tokens held by a wallet (for the token pickers); nothing is stored ---------------------------
app.get('/api/wallet/tokens', limiter(60), wrap(async (req, res) => {
  const address = String(req.query.address ?? '');
  if (!isAddress(address)) return res.status(400).json({ error: 'Invalid address' });
  res.set('Cache-Control', 'private, no-store').json({ tokens: await walletTokens(address) });
}));

// ---- gas help for collecting tokens from stealth addresses ----------------------------------------
app.get('/api/stealth/sponsor', (_req, res) => res.json(sponsorInfo()));
app.post('/api/stealth/sponsor', limiter(6), wrap(async (req, res) => res.json(await sponsorCollect(req.body))));
app.post('/api/stealth/announce', limiter(10), wrap(async (req, res) => res.json(await announceFromVault(req.body))));

// ---- private swap routing (KyberSwap aggregator proxy) -------------------------------------------
app.get('/api/swap/info', (_req, res) => res.json(swapInfo()));
app.get('/api/swap/quote', limiter(120), wrap(async (req, res) => res.set('Cache-Control', 'no-store').json(await swapQuote(req.query))));
app.post('/api/swap/build', limiter(30), wrap(async (req, res) => res.json(await swapBuild(req.body))));

// ---- token market data (Trade page and bot) --------------------------------------------------------
app.get('/api/token/trending', limiter(60), wrap(async (_req, res) => res.set('Cache-Control', 'public, max-age=120').json(await trendingTokens())));
app.get('/api/token/:token', limiter(120), wrap(async (req, res) => res.set('Cache-Control', 'public, max-age=10').json(await tokenInfo(req.params.token))));
app.get('/api/token/:token/candles', limiter(120), wrap(async (req, res) => res.set('Cache-Control', 'public, max-age=5').json(await tokenCandles(req.params.token, req.query.frame))));
app.get('/api/live', limiter(30), liveStream);

// ---- bridge (Relay proxy) ----------------------------------------------------------------------
if (config.bridge.enabled) {
  app.get('/api/bridge/info', (_req, res) => res.json(bridgeInfo()));
  app.get('/api/bridge/chains', limiter(60), wrap(async (_req, res) => res.set('Cache-Control', 'public, max-age=300').json(await bridgeChains())));
  app.post('/api/bridge/currencies', limiter(120), wrap(async (req, res) => res.json(await bridgeCurrencies(req.body))));
  app.post('/api/bridge/quote', limiter(90), wrap(async (req, res) => res.json(await bridgeQuote(req.body))));
  app.get('/api/bridge/status', limiter(240), wrap(async (req, res) => res.json(await bridgeStatus(req.query.requestId))));
  app.get('/api/bridge/request', limiter(120), wrap(async (req, res) => res.json(await bridgeRequest(req.query))));
  app.get('/api/bridge/deposit', limiter(120), wrap(async (req, res) => res.json(await bridgeDeposits(req.query))));
  app.post('/api/bridge/history', limiter(60), wrap(async (req, res) => res.json(await bridgeHistory(req.body))));
  app.post('/api/bridge/signature', limiter(30), wrap(async (req, res) => res.json(await bridgeSubmitSignature(req.body))));
}

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---- optional: serve the built frontend from this process -------------------------------------
if (config.serveStatic && fs.existsSync(config.staticDir)) {
  // hashed build assets never change; everything else (index.html, circuits, icons) is revalidated
  app.use(
    express.static(config.staticDir, {
      index: false,
      setHeaders: (res, file) => res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate'),
    }),
  );
  app.get('*', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(config.staticDir, 'index.html')));
  console.log(`[static] serving ${config.staticDir}`);
}

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  const expose = err instanceof HttpError || status < 500;
  if (!expose) console.error(err);
  res.status(status).json({ error: expose ? err.message : 'Internal error' });
});

app.listen(config.port, config.host, () => {
  console.log(`Elyusion server on http://${config.host}:${config.port}  (chain ${config.chainId}, ${config.chain.name})`);
  const info = relayerInfo();
  console.log(`  relayer ${info.enabled ? info.address : 'disabled'}`);
  if (info.enabled) {
    relayerBalance()
      .then((b) => console.log(`  relayer balance ${b.hype} HYPE${b.low ? '  (LOW: top it up so withdrawals keep working)' : ''}`))
      .catch((e) => console.warn(`  could not read relayer balance: ${e.shortMessage || e.message}`));
  }
  settleStatus().then((s) => console.log(`  fees: ${s}`));
  if (config.bridge.enabled && config.bridge.appFeeBps > 0) {
    if (!config.bridge.apiKey) console.warn('  bridge fee: OFF (RELAY_API_KEY is required for app fees)');
    else
      resolveFeeRecipient().then((r) =>
        r ? console.log(`  bridge fee ${config.bridge.appFeeBps / 100}% -> ${r}`) : console.warn('  bridge fee: OFF (set RELAY_FEE_RECIPIENT or TREASURY_ADDRESS)'),
      );
  }
  startIndexer();
  startAnalytics();
  warmMarketData([config.token.address, 'native']);
  resumeAnnouncements();
  maybeStartBot(app, INTERNAL_TOKEN);
});
