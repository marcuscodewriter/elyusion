import { erc20Abi, getAddress, isAddress, zeroAddress } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { HttpError } from './errors.js';

// Two market sources are merged. DexScreener is fast and allows ~300 calls a minute, so it carries price,
// liquidity, volume, market cap, links and descriptions. GeckoTerminal is the only one with candles and holders,
// but its keyless API allows only a handful of calls a minute, so its calls go through a token bucket and never
// hold up a token response. A CoinGecko API key (free demo or paid) lifts that limit.
const DS = 'https://api.dexscreener.com';
const CG_KEY = process.env.COINGECKO_API_KEY?.trim() || '';
const CG_PRO = CG_KEY && process.env.COINGECKO_API_PLAN?.trim().toLowerCase() === 'pro';
const GT = CG_KEY ? `https://${CG_PRO ? 'pro-api' : 'api'}.coingecko.com/api/v3/onchain` : 'https://api.geckoterminal.com/api/v2';
const GT_HEADERS = { accept: 'application/json', ...(CG_KEY ? { [CG_PRO ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key']: CG_KEY } : {}) };
const NETWORK = 'elysium';
const RATE_LIMITED = Symbol('rate limited');

const pos = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Resolves to `fallback` after `ms` without cancelling the work, which still lands in the cache for the next call. */
const within = (p, ms, fallback = null) => Promise.race([p.catch(() => fallback), sleep(ms).then(() => fallback)]);

// ---- cache: fresh for ttl, then served stale while one refresh runs in the background ----
const cache = new Map(); // key -> { at, value }
const inflight = new Map(); // key -> Promise

function remember(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 3_000) cache.delete(cache.keys().next().value);
}

/** Cached call. Concurrent callers share one request; a stale copy is returned at once and refreshed behind it. */
function cached(key, ttlMs, load, { maxStaleMs = 30 * 60_000 } = {}) {
  const hit = cache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < ttlMs) return Promise.resolve(hit.value);
  let run = inflight.get(key);
  if (!run) {
    run = load()
      .then((value) => (remember(key, value), value))
      .finally(() => inflight.delete(key));
    inflight.set(key, run);
  }
  if (hit && age < maxStaleMs) {
    run.catch(() => undefined);
    return Promise.resolve(hit.value);
  }
  return run.catch((e) => {
    if (hit) return hit.value;
    throw e;
  });
}

// ---- GeckoTerminal: a short burst, then a steady pace that stays under the plan's limit ----
const BUCKET_MAX = CG_PRO ? 20 : CG_KEY ? 6 : 4;
const REFILL_MS = CG_PRO ? 150 : CG_KEY ? 2_100 : 12_000;
let tokens = BUCKET_MAX;
let refilledAt = Date.now();
let gate = Promise.resolve();

function takeToken() {
  const next = gate.then(async () => {
    for (;;) {
      const now = Date.now();
      tokens = Math.min(BUCKET_MAX, tokens + (now - refilledAt) / REFILL_MS);
      refilledAt = now;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      await sleep((1 - tokens) * REFILL_MS);
    }
  });
  gate = next.catch(() => undefined);
  return next;
}

async function geckoFetch(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await takeToken();
    const res = await fetch(`${GT}${path}`, { headers: GT_HEADERS, signal: AbortSignal.timeout(12_000) });
    if (res.status === 404) return null;
    if (res.status === 429) {
      tokens = 0;
      await sleep(4_000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`GeckoTerminal ${res.status}`);
    return res.json();
  }
  return RATE_LIMITED;
}

function gecko(path, ttlMs) {
  return cached(`gt:${path}`, ttlMs, async () => {
    const v = await geckoFetch(path);
    if (v === RATE_LIMITED) throw new HttpError(503, 'Market data is busy right now. Try again in a few seconds.');
    return v;
  });
}

// ---- DexScreener ----
async function dexFetch(path) {
  const res = await fetch(`${DS}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`DexScreener ${res.status}`);
  return res.json();
}

/** Every Elysium pair DexScreener lists for a token (as base or quote). */
function dexPairs(market) {
  return cached(`ds:${market}`, 20_000, () => loadDexPairs(market));
}

async function loadDexPairs(market) {
  const whype = config.contracts.whype?.toLowerCase();
  const usdc = config.contracts.usdc?.toLowerCase();
  // WHYPE is the quote side of most pairs and DexScreener caps the list, so its deepest pairs come from the USDC side
  const extra = market === whype && usdc ? `,${usdc}` : '';
  const list = await dexFetch(`/tokens/v1/${NETWORK}/${market}${extra}`);
  const has = (p) => p.baseToken?.address?.toLowerCase() === market || p.quoteToken?.address?.toLowerCase() === market;
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((p) => p.chainId === NETWORK && has(p) && !seen.has(p.pairAddress) && seen.add(p.pairAddress));
}

/**
 * The token profile behind a DexScreener pair page (description and links). The public API leaves the
 * description out, so this uses the endpoint dexscreener.com itself reads; it is unofficial, so failures are ignored.
 */
function dexDetails(pairAddress) {
  return cached(`dsd:${pairAddress.toLowerCase()}`, 30 * 60_000, async () => {
    const res = await fetch(`https://io.dexscreener.com/dex/pair-details/v4/${NETWORK}/${pairAddress}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return null;
    const j = await res.json();
    const description = [j.cms?.description, j.ti?.description, j.cg?.description].find((d) => typeof d === 'string' && d.trim());
    return { description: description?.trim() ?? null };
  });
}

/** Warms the DexScreener cache for up to 30 tokens in one call (used for the trending list). */
async function warmDexPairs(addresses) {
  const want = addresses.map((a) => a.toLowerCase()).filter((a) => !cache.has(`ds:${a}`)).slice(0, 30);
  if (!want.length) return;
  const list = await dexFetch(`/tokens/v1/${NETWORK}/${want.join(',')}`).catch(() => null);
  if (!Array.isArray(list)) return;
  for (const a of want) {
    remember(
      `ds:${a}`,
      list.filter((p) => p.chainId === NETWORK && (p.baseToken?.address?.toLowerCase() === a || p.quoteToken?.address?.toLowerCase() === a)),
    );
  }
}

// ---- helpers ----
/** Address the markets know the token by (native HYPE trades as WHYPE). */
function marketAddress(token) {
  if (!isAddress(token, { strict: false }) && token !== 'native') throw new HttpError(400, 'Enter a valid token address');
  if (token === 'native' || token.toLowerCase() === zeroAddress) {
    if (!config.contracts.whype) throw new HttpError(400, 'HYPE prices are not available');
    return config.contracts.whype.toLowerCase();
  }
  return token.toLowerCase();
}

function onChainMeta(address) {
  return cached(`meta:${address.toLowerCase()}`, 5 * 60_000, async () => {
    const read = (functionName) => publicClient.readContract({ address, abi: erc20Abi, functionName });
    const [name, symbol, decimals, totalSupply] = await Promise.all([read('name').catch(() => null), read('symbol').catch(() => null), read('decimals'), read('totalSupply').catch(() => null)]);
    return { name, symbol, decimals: Number(decimals), totalSupply: totalSupply?.toString() ?? null };
  });
}

function dexPool(p, market) {
  const base = p.baseToken?.address?.toLowerCase() === market;
  // priceNative is the base token priced in the quote token, so the quote side is priceUsd / priceNative
  const quoteUsd = pos(p.priceUsd) && pos(p.priceNative) ? pos(p.priceUsd) / pos(p.priceNative) : null;
  return {
    address: p.pairAddress,
    name: `${p.baseToken?.symbol ?? '?'} / ${p.quoteToken?.symbol ?? '?'}`,
    dex: p.dexId ?? null,
    liquidityUsd: pos(p.liquidity?.usd),
    volume24hUsd: num(p.volume?.h24),
    priceChange24h: base ? num(p.priceChange?.h24) : null,
    baseToken: p.baseToken?.address?.toLowerCase() ?? null,
    txns24h: p.txns?.h24 ?? null,
    priceUsd: base ? pos(p.priceUsd) : quoteUsd,
    fdv: base ? pos(p.fdv) : null,
    marketCap: base ? pos(p.marketCap) : null,
  };
}

function geckoPool(p) {
  const a = p.attributes ?? {};
  return {
    address: a.address,
    name: a.name,
    dex: p.relationships?.dex?.data?.id ?? null,
    liquidityUsd: pos(a.reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    priceChange24h: num(a.price_change_percentage?.h24),
    baseToken: p.relationships?.base_token?.data?.id?.split('_')[1] ?? null,
    txns24h: a.transactions?.h24 ?? null,
  };
}

/** DexScreener serves 800 px logos by default; the app never shows them larger than 64 px. */
function smallImage(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.endsWith('dexscreener.com')) {
      u.searchParams.set('width', '128');
      u.searchParams.set('height', '128');
    }
    return u.toString();
  } catch {
    return null;
  }
}

// eslint-disable-next-line no-unused-vars
const publicPool = ({ priceUsd, fdv, marketCap, ...rest }) => rest;
const byLiquidity = (a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0);
const sum = (list, f) => {
  const vals = list.map(f).filter((v) => v !== null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
};

const DEAD = '0x000000000000000000000000000000000000dEaD';

/** Raw amount held by the burn addresses (0x…dEaD and 0x0); circulating supply is total minus this. */
function burnedSupply(address) {
  return cached(`burn:${address.toLowerCase()}`, 60_000, async () => {
    const read = (who) => publicClient.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [who] }).catch(() => 0n);
    const [dead, zero] = await Promise.all([read(DEAD), read(zeroAddress)]);
    return (dead + zero).toString();
  });
}

/** The pool every number comes from: the deepest DexScreener pool with a price. The chart reads the same pool. */
const primaryPool = (dsPools) => dsPools.find((p) => p.priceUsd !== null) ?? null;

/**
 * Price, market cap, FDV, liquidity and volume from one moment of one source. Market cap and FDV are always
 * price × supply, computed here rather than taken from a market site, so the chart (price × the same supply)
 * and every figure on the page agree exactly.
 */
function marketFigures({ market, native, pairs, meta, burned, gtToken = {}, gtPools = null }) {
  const t = gtToken ?? {};
  const dsPools = (pairs ?? []).map((p) => dexPool(p, market)).sort(byLiquidity);
  const gtPoolList = (gtPools?.data ?? []).map(geckoPool).sort(byLiquidity);
  const primary = primaryPool(dsPools);
  const topBase = dsPools.find((p) => p.baseToken === market && p.priceUsd !== null) ?? null;
  const priceUsd = primary?.priceUsd ?? pos(t.price_usd);

  const scale = 10 ** (meta.decimals ?? 18);
  const totalSupply = meta.totalSupply ? Number(meta.totalSupply) / scale : pos(t.normalized_total_supply);
  const burnedAmount = burned ? Number(burned) / scale : 0;
  const circulatingSupply = totalSupply !== null ? Math.max(0, totalSupply - burnedAmount) : null;

  let marketCapUsd;
  let fdvUsd;
  if (native) {
    // WHYPE's on-chain supply is only what is wrapped, so HYPE's own figures come from the market
    marketCapUsd = topBase?.marketCap ?? null;
    fdvUsd = topBase?.fdv ?? null;
  } else {
    marketCapUsd = priceUsd && circulatingSupply ? priceUsd * circulatingSupply : null;
    fdvUsd = priceUsd && totalSupply ? priceUsd * totalSupply : null;
  }

  // DexScreener leaves liquidity out for some pool types, so the larger of the two totals is the closer one
  const dsLiquidity = sum(dsPools, (p) => p.liquidityUsd);
  const gtLiquidity = pos(t.total_reserve_in_usd);
  const liquidityUsd = dsLiquidity !== null || gtLiquidity !== null ? Math.max(dsLiquidity ?? 0, gtLiquidity ?? 0) : (gtPoolList[0]?.liquidityUsd ?? null);
  // the 24h change belongs to the base token of a pair, so it is read from a pool where this token is the base
  const priceChange24h = (primary?.baseToken === market ? primary.priceChange24h : null) ?? topBase?.priceChange24h ?? gtPoolList[0]?.priceChange24h ?? null;

  return {
    priceUsd,
    priceChange24h,
    marketCapUsd,
    marketCapKind: 'market cap',
    fdvUsd,
    liquidityUsd,
    volume24hUsd: sum(dsPools, (p) => p.volume24hUsd) ?? num(t.volume_usd?.h24),
    totalSupply,
    circulatingSupply: native ? null : circulatingSupply,
    pricePool: primary?.address ?? gtPoolList[0]?.address ?? null,
    updatedAt: Date.now(),
  };
}

/** Just the moving numbers for a token, from caches the live feed keeps warm. */
export async function liveFigures(tokenInput) {
  const market = marketAddress(String(tokenInput ?? ''));
  const native = market === config.contracts.whype?.toLowerCase() && String(tokenInput).toLowerCase() !== market;
  const address = getAddress(market);
  const [pairs, meta, burned] = await Promise.all([dexPairs(market).catch(() => null), onChainMeta(address), native ? null : burnedSupply(address).catch(() => null)]);
  const gtToken = cache.get(`gt:/networks/${NETWORK}/tokens/${market}`)?.value?.data?.attributes ?? {};
  return marketFigures({ market, native, pairs, meta, burned, gtToken });
}

/** Re-reads DexScreener for these tokens now (one call each; 'native' reads WHYPE), replacing the cached pairs. */
export async function refreshDex(tokenInputs) {
  const markets = [...new Set(tokenInputs.map((t) => marketAddress(t)))];
  await Promise.all(
    markets.map(async (m) => {
      // a failed read keeps the previous pairs rather than blanking the token
      const pairs = await loadDexPairs(m).catch(() => null);
      if (pairs) remember(`ds:${m}`, pairs);
    }),
  );
}

/** Re-reads DexScreener for up to 30 tokens in one call; used for the trending list's live numbers. */
export async function refreshDexBatch(addresses) {
  const want = addresses.map((a) => a.toLowerCase()).slice(0, 30);
  if (!want.length) return;
  const list = await dexFetch(`/tokens/v1/${NETWORK}/${want.join(',')}`).catch(() => null);
  if (!Array.isArray(list)) return;
  for (const a of want) {
    const own = list.filter((p) => p.chainId === NETWORK && (p.baseToken?.address?.toLowerCase() === a || p.quoteToken?.address?.toLowerCase() === a));
    if (own.length) remember(`ds:${a}`, own);
  }
}

/** Live price, change, volume and liquidity for a trending token, from the cached DexScreener pairs. */
function trendingFigures(row) {
  const market = row.address.toLowerCase();
  const pairs = cache.get(`ds:${market}`)?.value;
  if (!pairs?.length) return row;
  const dsPools = pairs.map((p) => dexPool(p, market)).sort(byLiquidity);
  const primary = primaryPool(dsPools);
  const topBase = dsPools.find((p) => p.baseToken === market && p.priceUsd !== null) ?? null;
  return {
    ...row,
    priceUsd: primary?.priceUsd ?? row.priceUsd ?? null,
    priceChange24h: topBase?.priceChange24h ?? row.priceChange24h,
    volume24hUsd: sum(dsPools, (p) => p.volume24hUsd) ?? row.volume24hUsd,
    liquidityUsd: sum(dsPools, (p) => p.liquidityUsd) ?? row.liquidityUsd,
  };
}

/** Everything the Trade page and the bot show about a token. Works for brand-new tokens no market site has seen yet. */
export async function tokenInfo(tokenInput) {
  const market = marketAddress(String(tokenInput ?? ''));
  return cached(`info:${market}:${String(tokenInput).toLowerCase() === market ? 't' : 'n'}`, 15_000, () => buildTokenInfo(tokenInput, market), { maxStaleMs: 10 * 60_000 });
}

async function buildTokenInfo(tokenInput, market) {
  const native = market === config.contracts.whype?.toLowerCase() && String(tokenInput).toLowerCase() !== market;
  const address = getAddress(market);

  const gtTokenPath = `/networks/${NETWORK}/tokens/${market}`;
  const gtPoolsPath = `/networks/${NETWORK}/tokens/${market}/pools?page=1`;
  const gtInfo = gecko(`/networks/${NETWORK}/tokens/${market}/info`, 30 * 60_000).catch(() => null);
  const ds = dexPairs(market).catch(() => null);

  let meta;
  try {
    meta = await onChainMeta(address);
  } catch {
    throw new HttpError(404, 'That address is not a token on Elysium');
  }

  const pairs = await ds;
  const haveDex = !!pairs?.length;
  let tok;
  let pools = null;
  if (haveDex) {
    // GeckoTerminal's quota is kept for candles; its totals are only used when an earlier call left them cached
    tok = cache.get(`gt:${gtTokenPath}`)?.value ?? null;
    if (CG_KEY) void gecko(gtTokenPath, 5 * 60_000).catch(() => null);
  } else {
    [tok, pools] = await Promise.all([within(gecko(gtTokenPath, 60_000), 9_000), within(gecko(gtPoolsPath, 2 * 60_000), 9_000)]);
  }
  // the profile belongs to the pair's base token, so only a pair where this token is the base can describe it
  const profilePair = (pairs ?? []).filter((p) => p.baseToken?.address?.toLowerCase() === market).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  const dsDetails = profilePair ? within(dexDetails(profilePair.pairAddress), 1_500) : Promise.resolve(null);
  // holders and the description change slowly; if they are not cached yet they show up on the next refresh
  const [info, details] = await Promise.all([within(gtInfo, haveDex ? 400 : 3_000), dsDetails]);

  const t = tok?.data?.attributes ?? {};
  const i = info?.data?.attributes ?? {};
  const burned = native ? null : await within(burnedSupply(address), 1_500);
  const figures = marketFigures({ market, native, pairs, meta, burned, gtToken: t, gtPools: pools });
  const dsPools = (pairs ?? []).map((p) => dexPool(p, market)).sort(byLiquidity);
  const poolList = dsPools.length ? dsPools : (pools?.data ?? []).map(geckoPool).sort(byLiquidity);
  const top = poolList[0] ?? null;

  const dsInfo = pairs?.find((p) => p.info)?.info ?? {};
  const social = (type) => dsInfo.socials?.find((s) => s.type === type)?.url ?? null;
  const websites = [...new Set([...(dsInfo.websites ?? []).map((w) => w.url), ...(i.websites ?? [])].filter(Boolean))];

  return {
    address: native ? zeroAddress : address,
    marketAddress: address,
    native,
    name: native ? 'HYPE' : (meta.name ?? t.name ?? 'Unknown token'),
    symbol: native ? 'HYPE' : (meta.symbol ?? t.symbol ?? '???'),
    decimals: native ? 18 : meta.decimals,
    image: smallImage(dsInfo.imageUrl) ?? i.image?.large ?? i.image_url ?? t.image_url ?? null,
    ...figures,
    holders: pos(i.holders?.count),
    topHoldersPct: num(i.holders?.distribution_percentage?.top_10),
    description: details?.description || i.description || null,
    socials: {
      websites,
      twitter: social('twitter') ?? (i.twitter_handle ? `https://x.com/${i.twitter_handle}` : null),
      telegram: social('telegram') ?? (i.telegram_handle ? `https://t.me/${i.telegram_handle}` : null),
      discord: social('discord') ?? i.discord_url ?? null,
    },
    verified: !!i.gt_verified,
    pools: poolList.slice(0, 5).map(publicPool),
    topPool: top ? publicPool(top) : null,
    tracked: haveDex || !!tok,
    /** holders and description are still on their way; ask again shortly */
    partial: info === null && !cache.has(`gt:/networks/${NETWORK}/tokens/${market}/info`),
  };
}

const FRAMES = {
  '1m': ['minute', 1],
  '5m': ['minute', 5],
  '15m': ['minute', 15],
  '1h': ['hour', 1],
  '4h': ['hour', 4],
  '1d': ['day', 1],
};

const FRAME_SECONDS = { minute: 60, hour: 3_600, day: 86_400 };

/**
 * Brings the newest candle up to the live price: market sites publish candles a minute or more late, while the
 * page's price is seconds old. Without this the chart's last value and the price above it disagree.
 */
function withLivePrice(list, price, bucket) {
  if (!price || !list.length) return list;
  const out = list.slice();
  const now = Math.floor(Date.now() / 1000);
  const start = now - (now % bucket);
  const last = out.at(-1);
  if (last[0] === start) out[out.length - 1] = [last[0], last[1], Math.max(last[2], price), Math.min(last[3], price), price, last[5]];
  else if (last[0] < start) out.push([start, last[4], Math.max(last[4], price), Math.min(last[4], price), price, 0]);
  return out;
}

/** The pool behind the token's price: DexScreener first (fast), GeckoTerminal if DexScreener does not list it. */
async function chartPool(market) {
  const pairs = await dexPairs(market).catch(() => null);
  const ds = (pairs ?? []).map((p) => dexPool(p, market)).sort(byLiquidity);
  // v4 pools are keyed by a 32-byte id that GeckoTerminal also uses, so any listed pair works
  const primary = primaryPool(ds) ?? ds[0];
  if (primary?.address) return primary.address;
  const pools = await gecko(`/networks/${NETWORK}/tokens/${market}/pools?page=1`, 5 * 60_000).catch(() => null);
  return (pools?.data ?? []).map(geckoPool).sort(byLiquidity)[0]?.address ?? null;
}

/** OHLCV candles in USD for the token's deepest pool, oldest first: [time, open, high, low, close, volume]. */
export async function tokenCandles(tokenInput, frameInput) {
  const market = marketAddress(String(tokenInput ?? ''));
  const frame = FRAMES[frameInput] ? frameInput : '15m';
  const [unit, agg] = FRAMES[frame];
  const pool = await chartPool(market);
  if (!pool) return { frame, pool: null, candles: [] };
  const ttl = (unit === 'minute' ? 30_000 : 120_000) * (CG_KEY ? 1 : 2.5);
  const data = await gecko(`/networks/${NETWORK}/pools/${pool.toLowerCase()}/ohlcv/${unit}?aggregate=${agg}&limit=500&currency=usd&token=${market}`, ttl);
  const list = [...(data?.data?.attributes?.ohlcv_list ?? [])].reverse();
  const live = await within(liveFigures(tokenInput), 2_000);
  const price = live && live.pricePool?.toLowerCase() === pool.toLowerCase() ? live.priceUsd : null;
  return { frame, pool, bucket: FRAME_SECONDS[unit] * agg, candles: withLivePrice(list, price, FRAME_SECONDS[unit] * agg) };
}

/** Most active Elysium tokens right now, with live numbers from DexScreener where it lists them. */
export async function trendingTokens() {
  return (await trendingList()).map(trendingFigures);
}

/** The trending ranking itself (GeckoTerminal), refreshed every few minutes. */
export async function trendingList() {
  return cached(
    'trending',
    3 * 60_000,
    async () => {
      const data = await gecko(`/networks/${NETWORK}/trending_pools?page=1`, 3 * 60_000);
      const seen = new Set();
      const quoteSkip = new Set([config.contracts.whype, config.contracts.usdc].filter(Boolean).map((a) => a.toLowerCase()));
      const out = [];
      for (const p of data?.data ?? []) {
        const s = geckoPool(p);
        const name = String(s.name ?? '').split(' / ')[0];
        const base = s.baseToken?.toLowerCase();
        if (!base || seen.has(base) || quoteSkip.has(base)) continue;
        seen.add(base);
        out.push({ address: getAddress(base), symbol: name, liquidityUsd: s.liquidityUsd, volume24hUsd: s.volume24hUsd, priceChange24h: s.priceChange24h });
        if (out.length >= 12) break;
      }
      // one DexScreener call covers all of them, so opening any trending token is instant
      void warmDexPairs(out.map((o) => o.address));
      return out;
    },
    { maxStaleMs: 60 * 60_000 },
  );
}

/** Fills the caches for the site's own token and the trending list right after start-up. */
export function warmMarketData(tokens = []) {
  void trendingList().catch(() => undefined);
  for (const t of tokens.filter(Boolean)) void tokenInfo(t).catch(() => undefined);
}
