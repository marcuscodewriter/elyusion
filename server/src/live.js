import { isAddress } from 'viem';
import { liveFigures, refreshDex, refreshDexBatch, trendingList, trendingTokens } from './tokens.js';

// Live market feed over Server-Sent Events. Browsers keep one connection open and the server pushes a tick
// whenever a token they watch changes. Every viewer of a token shares the same upstream read, so DexScreener
// is called once per token per tick however many people are watching.

const MAX_STREAMS = 2_000;
const MAX_STREAMS_PER_IP = 6;
const MAX_TOKENS_PER_STREAM = 6;
const MAX_WATCHED = 40;
const MIN_TICK_MS = 2_000;
// DexScreener allows ~300 calls a minute; the feed stays well under half of that
const CALL_SPACING_MS = 400;
const TRENDING_EVERY_MS = 6_000;
const HEARTBEAT_MS = 20_000;

const streams = new Set(); // { res, tokens: Set<string>, trending: boolean, ip }
const perIp = new Map();
const last = new Map(); // token key -> JSON of the last figures sent
let lastTrending = '';
let trendingAt = 0;
let timer;

const watchedTokens = () => {
  const out = new Set();
  for (const s of streams) for (const t of s.tokens) if (out.size < MAX_WATCHED) out.add(t);
  return [...out];
};
const anyTrending = () => [...streams].some((s) => s.trending);

const marketKey = (t) => (t === 'native' ? 'native' : t.toLowerCase());
const send = (s, event, data) => {
  try {
    s.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // a closed socket is cleaned up by its close handler
  }
};

/** The moving numbers only; a tick that changes nothing is not sent. */
const tickOf = (token, f) => ({
  token,
  priceUsd: f.priceUsd,
  priceChange24h: f.priceChange24h,
  marketCapUsd: f.marketCapUsd,
  fdvUsd: f.fdvUsd,
  liquidityUsd: f.liquidityUsd,
  volume24hUsd: f.volume24hUsd,
  circulatingSupply: f.circulatingSupply,
  pricePool: f.pricePool,
  updatedAt: f.updatedAt,
});
const sameNumbers = (a, b) => {
  const { updatedAt: _a, ...x } = a;
  const { updatedAt: _b, ...y } = b;
  return JSON.stringify(x) === JSON.stringify(y);
};

async function tick() {
  timer = undefined;
  if (!streams.size) return;
  const tokens = watchedTokens();
  const started = Date.now();
  try {
    if (tokens.length) {
      await refreshDex(tokens);
      await Promise.all(
        tokens.map(async (t) => {
          const f = await liveFigures(t).catch(() => null);
          if (!f || f.priceUsd === null) return;
          const msg = tickOf(t, f);
          const prev = last.get(t);
          if (prev && sameNumbers(JSON.parse(prev), msg)) return;
          last.set(t, JSON.stringify(msg));
          for (const s of streams) if (s.tokens.has(t)) send(s, 'tick', msg);
        }),
      );
    }
    if (anyTrending() && Date.now() - trendingAt >= TRENDING_EVERY_MS) {
      trendingAt = Date.now();
      const ranked = await trendingList().catch(() => []);
      await refreshDexBatch(ranked.map((r) => r.address));
      const list = await trendingTokens();
      const json = JSON.stringify(list);
      if (json !== lastTrending) {
        lastTrending = json;
        for (const s of streams) if (s.trending) send(s, 'trending', list);
      }
    }
  } catch (e) {
    console.warn(`[live] tick failed: ${e.message}`);
  }
  schedule(Math.max(MIN_TICK_MS, tokens.length * CALL_SPACING_MS) - (Date.now() - started));
}

function schedule(ms = 0) {
  if (timer || !streams.size) return;
  timer = setTimeout(tick, Math.max(0, ms));
}

/** GET /api/live?tokens=0x…,native&trending=1 — a text/event-stream of `tick` and `trending` events. */
export function liveStream(req, res) {
  const tokens = [
    ...new Set(
      String(req.query.tokens ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t === 'native' || isAddress(t, { strict: false }))
        .map(marketKey),
    ),
  ].slice(0, MAX_TOKENS_PER_STREAM);
  const trending = req.query.trending === '1';
  if (!tokens.length && !trending) return res.status(400).json({ error: 'Nothing to watch' });
  const ip = req.ip ?? 'unknown';
  if (streams.size >= MAX_STREAMS) return res.status(503).json({ error: 'Live updates are busy. The page still refreshes on its own.' });
  if ((perIp.get(ip) ?? 0) >= MAX_STREAMS_PER_IP) return res.status(429).json({ error: 'Too many live connections' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.socket?.setNoDelay(true);
  res.write('retry: 3000\n\n');

  const s = { res, tokens: new Set(tokens), trending, ip };
  streams.add(s);
  perIp.set(ip, (perIp.get(ip) ?? 0) + 1);

  // the newest known numbers right away, so the page is current before the first tick lands
  for (const t of tokens) {
    const prev = last.get(t);
    if (prev) send(s, 'tick', JSON.parse(prev));
    else
      void liveFigures(t)
        .then((f) => {
          if (f.priceUsd === null) return;
          const msg = tickOf(t, f);
          if (!last.has(t)) last.set(t, JSON.stringify(msg));
          send(s, 'tick', msg);
        })
        .catch(() => undefined);
  }
  if (trending && lastTrending) send(s, 'trending', JSON.parse(lastTrending));

  const beat = setInterval(() => {
    try {
      res.write(': keep-alive\n\n');
    } catch {
      // closed
    }
  }, HEARTBEAT_MS);
  req.on('close', () => {
    clearInterval(beat);
    streams.delete(s);
    const n = (perIp.get(ip) ?? 1) - 1;
    if (n <= 0) perIp.delete(ip);
    else perIp.set(ip, n);
    // forget tokens nobody watches any more, so a returning viewer gets a fresh first tick
    const still = new Set(watchedTokens());
    for (const k of last.keys()) if (!still.has(k)) last.delete(k);
  });
  schedule();
}

export const liveStats = () => ({ streams: streams.size, watched: watchedTokens().length });
