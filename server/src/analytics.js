import { decodeFunctionData, formatUnits, parseAbi, parseUnits, zeroAddress } from 'viem';
import { config } from './config.js';
import { publicClient, safeHead } from './chain.js';
import { loadJson, saveJson } from './store.js';
import { discoverPools, knownPools } from './pools.js';
import { getLogsAdaptive } from './indexer.js';
import { bridgeChains, relayFetch } from './bridge.js';
import { usdPrice, usdPrices, whypePair } from './prices.js';
import { holderCount } from './explorer.js';

/*
 * Public, aggregate-only statistics. Everything here is derived from events anyone can read on-chain
 * (deposits, withdrawals, swaps, stealth announcements, treasury payouts) plus the bridge requests tagged
 * with this site's referrer. Private transfer amounts are hidden by the protocol and are only counted.
 */

const FILE = `analytics-${config.chainId}.json`;
const DAY = 86_400;
const lc = (s) => String(s).toLowerCase();
const now = () => Math.floor(Date.now() / 1000);

const EVENTS = parseAbi([
  'event Deposit(address indexed depositor, uint256 amount)',
  'event Withdrawal(address indexed recipient, uint256 amount, uint256 protocolFee, address relayer, uint256 relayerFee)',
  'event NewNullifier(uint256 nullifier)',
  'event PrivateSwap(address indexed poolIn, address indexed poolOut, uint256 amountIn, uint256 amountOut, uint256 deposited)',
  'event PrivateSwap(address indexed poolIn, address indexed poolOut, address indexed target, uint256 amountIn, uint256 amountOut, uint256 deposited)',
  'event Announcement(uint256 indexed schemeId, address indexed stealthAddress, address indexed caller, bytes ephemeralPubKey, bytes metadata)',
  'event KeyRegistered(address indexed registrant, uint256 indexed schemeId, bytes key)',
  'event Forwarded(address indexed treasury, uint256 amount)',
]);
const stealthCallsAbi = parseAbi([
  'function sendNative(address stealthAddress, bytes ephemeralPubKey, bytes metadata) payable',
  'function sendERC20(address token, address stealthAddress, uint256 amount, bytes ephemeralPubKey, bytes metadata)',
]);
const erc20Abi = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
]);

const fresh = () => ({
  version: 1,
  lastBlock: null,
  tokens: {}, // lowercase token -> { symbol, decimals }
  pools: {}, // lowercase pool -> counters
  swaps: { count: 0, byToken: {} },
  stealth: { payments: 0, receivers: 0, byToken: {} },
  treasuryHype: '0',
  depositors: [],
  daily: {}, // YYYY-MM-DD -> { vault: { token: raw }, nullifiers, bridgeUsd, bridgeCount }
  recent: [], // last 24h: { t, token, raw } or { t, usd }
  bridge: { cursor: 0, seen: [], count: 0, volumeUsd: 0, feesUsd: 0, users: [], routes: {} },
  prices: [], // hourly project token price samples: { t, p }
});

const state = { ...fresh(), ...loadJson(FILE, {}) };
const depositors = new Set(state.depositors);
const bridgeUsers = new Set(state.bridge.users);
let running = false;
let lastBridgeScan = 0;
let lastError = null;

const add = (obj, key, amount) => (obj[key] = (BigInt(obj[key] ?? '0') + BigInt(amount)).toString());
const dayOf = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
const bucket = (ts) => (state.daily[dayOf(ts)] ??= { vault: {}, nullifiers: 0, bridgeUsd: 0, bridgeCount: 0 });

function persist() {
  state.depositors = [...depositors];
  state.bridge.users = [...bridgeUsers];
  const cutoff = now() - DAY;
  state.recent = state.recent.filter((r) => r.t >= cutoff);
  saveJson(FILE, state);
}

async function ensureToken(token) {
  const key = lc(token);
  if (state.tokens[key]) return state.tokens[key];
  if (token === zeroAddress) return (state.tokens[key] = { symbol: 'HYPE', decimals: 18 });
  const [symbol, decimals] = await Promise.all([
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }).catch(() => 'TOKEN'),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }).catch(() => 18),
  ]);
  return (state.tokens[key] = { symbol: String(symbol).slice(0, 16), decimals: Number(decimals) });
}

// ---- on-chain events ----------------------------------------------------------------------------
const blockTimes = new Map();
const timeOf = (blockNumber) => {
  const k = blockNumber.toString();
  if (!blockTimes.has(k)) blockTimes.set(k, publicClient.getBlock({ blockNumber }).then((b) => Number(b.timestamp)));
  return blockTimes.get(k);
};

function volume(ts, token, raw) {
  add(bucket(ts).vault, token, raw);
  if (ts >= now() - DAY) state.recent.push({ t: ts, token, raw: raw.toString() });
}

async function stealthAmount(txHash) {
  const tx = await publicClient.getTransaction({ hash: txHash }).catch(() => null);
  if (!tx || !config.contracts.stealth || lc(tx.to ?? '') !== lc(config.contracts.stealth)) return null;
  try {
    const { functionName, args } = decodeFunctionData({ abi: stealthCallsAbi, data: tx.input });
    if (functionName === 'sendNative') return { token: zeroAddress, amount: tx.value };
    return { token: args[0], amount: args[2] };
  } catch {
    return null;
  }
}

async function apply(l, poolByAddr) {
  const at = lc(l.address);
  const ts = await timeOf(l.blockNumber);
  const router = config.contracts.swapRouter && lc(config.contracts.swapRouter);
  const pool = poolByAddr.get(at);

  if (pool) {
    const token = lc(pool.token);
    const st = (state.pools[at] ??= { token, deposits: 0, withdrawals: 0, swapLegs: 0, depositVolume: '0', withdrawVolume: '0', fees: '0', relayed: 0, nullifiers: 0 });
    if (l.eventName === 'Deposit') {
      if (router && lc(l.args.depositor) === router) st.swapLegs++;
      else {
        st.deposits++;
        add(st, 'depositVolume', l.args.amount);
        volume(ts, token, l.args.amount);
        depositors.add(lc(l.args.depositor));
      }
    } else if (l.eventName === 'Withdrawal') {
      const gross = l.args.amount + l.args.protocolFee;
      add(st, 'fees', l.args.protocolFee);
      if (router && lc(l.args.recipient) === router) st.swapLegs++;
      else {
        st.withdrawals++;
        add(st, 'withdrawVolume', gross);
        volume(ts, token, gross);
      }
      if (l.args.relayer !== zeroAddress && l.args.relayerFee > 0n) st.relayed++;
    } else if (l.eventName === 'NewNullifier') {
      st.nullifiers++;
      bucket(ts).nullifiers++;
    }
    return;
  }

  if (router && at === router && l.eventName === 'PrivateSwap') {
    const p = poolByAddr.get(lc(l.args.poolIn));
    if (!p) return;
    state.swaps.count++;
    add(state.swaps.byToken, lc(p.token), l.args.amountIn);
    volume(ts, lc(p.token), l.args.amountIn);
    return;
  }

  if (config.contracts.stealth && at === lc(config.contracts.stealth)) {
    // scheme 1 is the one-time-address key, 0x656c7931 ("ely1") the vault receiving key
    if (l.eventName === 'KeyRegistered' && (l.args.schemeId === 1n || l.args.schemeId === 0x656c7931n)) state.stealth.receivers++;
    if (l.eventName === 'Announcement' && l.args.schemeId === 1n) {
      state.stealth.payments++;
      const sent = await stealthAmount(l.transactionHash);
      if (sent && sent.amount > 0n) {
        await ensureToken(sent.token);
        add(state.stealth.byToken, lc(sent.token), sent.amount);
        volume(ts, lc(sent.token), sent.amount);
      }
    }
    return;
  }

  if (config.contracts.feeSettler && at === lc(config.contracts.feeSettler) && l.eventName === 'Forwarded') {
    state.treasuryHype = (BigInt(state.treasuryHype) + l.args.amount).toString();
  }
}

async function scanChain() {
  const head = await safeHead();
  await discoverPools();
  const pools = knownPools();
  const { swapRouter, stealth, feeSettler } = config.contracts;
  const addresses = [...pools.map((p) => p.pool), swapRouter, stealth, feeSettler].filter(Boolean);
  if (!addresses.length) return;
  for (const p of pools) await ensureToken(p.token);
  const poolByAddr = new Map(pools.map((p) => [lc(p.pool), p]));
  let start = state.lastBlock === null ? BigInt(Math.max(0, config.startBlock)) : BigInt(state.lastBlock + 1);
  const WINDOW = 250_000n;
  while (start <= head) {
    const end = start + WINDOW - 1n > head ? head : start + WINDOW - 1n;
    const logs = await getLogsAdaptive({ address: addresses, events: EVENTS }, start, end);
    for (const l of logs) await apply(l, poolByAddr);
    state.lastBlock = Number(end);
    blockTimes.clear();
    persist();
    start = end + 1n;
  }
}

// ---- bridge ---------------------------------------------------------------------------------------
async function scanBridge() {
  if (!config.bridge.enabled || !config.bridge.apiKey) return;
  const b = state.bridge;
  const seen = new Set(b.seen);
  let newest = b.cursor;
  let continuation;
  let pages = 0;
  do {
    const data = await relayFetch('/requests/v3', {
      query: { referrer: config.bridge.referrer, status: 'success', sortBy: 'createdAt', sortDirection: 'asc', startTimestamp: b.cursor || undefined, limit: 50, continuation },
    });
    for (const r of data.requests ?? []) {
      if (!r.id || seen.has(r.id)) continue;
      seen.add(r.id);
      const d = r.data ?? {};
      const route = d.route?.actual?.origin ? d.route.actual : d.route?.quoted ?? {};
      const usd = Number(route.origin?.inputCurrency?.amountUsd ?? 0) || 0;
      const fee = Math.abs(Number((d.fees?.actual ?? d.fees?.quoted)?.app?.usd ?? 0)) || 0;
      const ts = Math.floor(Date.parse(r.createdAt) / 1000) || now();
      b.count++;
      b.volumeUsd += usd;
      b.feesUsd += fee;
      if (r.user) bridgeUsers.add(lc(r.user));
      const from = route.origin?.inputCurrency?.currency?.chainId;
      const to = route.destination?.outputCurrency?.currency?.chainId;
      if (from && to) {
        const k = `${from}>${to}`;
        const rt = (b.routes[k] ??= { count: 0, usd: 0 });
        rt.count++;
        rt.usd += usd;
      }
      const day = bucket(ts);
      day.bridgeUsd += usd;
      day.bridgeCount++;
      if (ts >= now() - DAY) state.recent.push({ t: ts, usd });
      newest = Math.max(newest, ts);
    }
    continuation = data.continuation;
    pages++;
  } while (continuation && pages < 40);
  b.cursor = newest;
  b.seen = [...seen].slice(-500);
}

// ---- project token --------------------------------------------------------------------------------
async function samplePrice() {
  const t = config.token.address;
  if (!t) return;
  const last = state.prices[state.prices.length - 1];
  if (last && now() - last.t < 3600) return;
  const p = await usdPrice(t);
  if (p) state.prices = [...state.prices, { t: now(), p }].slice(-24 * 30);
}

async function tokenStats() {
  const t = config.token.address;
  if (!t) return { configured: false };
  const read = (functionName, args) => publicClient.readContract({ address: t, abi: erc20Abi, functionName, args });
  const meta = await ensureToken(t);
  const [totalSupply, deadBalances, lockedBalances, price, holders, hype, pair] = await Promise.all([
    read('totalSupply'),
    Promise.all(config.token.burnAddresses.map((a) => read('balanceOf', [a]).catch(() => 0n))),
    Promise.all(config.token.lockedAddresses.map((a) => read('balanceOf', [a]).catch(() => 0n))),
    usdPrice(t),
    holderCount(t).catch(() => null),
    usdPrice(zeroAddress),
    whypePair(t).catch(() => null),
  ]);
  const sum = (xs) => xs.reduce((a, b) => a + b, 0n);
  const dead = sum(deadBalances);
  const initial = config.token.initialSupply ? parseUnits(config.token.initialSupply, meta.decimals) : null;
  const burned = dead + (initial && initial > totalSupply ? initial - totalSupply : 0n);
  const circulating = totalSupply - dead - sum(lockedBalances);
  const n = (raw) => Number(formatUnits(raw, meta.decimals));
  const dayAgo = [...state.prices].reverse().find((s) => s.t <= now() - DAY + 1800);
  return {
    configured: true,
    address: t,
    symbol: meta.symbol,
    priceUsd: price,
    change24h: price && dayAgo ? ((price - dayAgo.p) / dayAgo.p) * 100 : null,
    marketCapUsd: price ? n(circulating) * price : null,
    fdvUsd: price ? n(totalSupply - dead) * price : null,
    totalSupply: n(totalSupply),
    circulatingSupply: n(circulating),
    burned: n(burned),
    burnedPct: n(initial ?? totalSupply) > 0 ? (n(burned) / n(initial ?? totalSupply)) * 100 : 0,
    holders,
    liquidityUsd: pair && hype ? 2 * Number(formatUnits(pair.whypeReserve, 18)) * hype : null,
    priceHistory: state.prices.filter((s) => s.t >= now() - 7 * DAY),
  };
}

// ---- summary --------------------------------------------------------------------------------------
let summaryCache = { at: 0, value: null };

async function chainNames() {
  try {
    return new Map((await bridgeChains()).map((c) => [c.id, c.name]));
  } catch {
    return new Map();
  }
}

async function build() {
  const pools = knownPools();
  const tokenSet = new Set([zeroAddress, ...pools.map((p) => lc(p.token)), ...Object.keys(state.swaps.byToken), ...Object.keys(state.stealth.byToken)]);
  for (const d of Object.values(state.daily)) for (const k of Object.keys(d.vault)) tokenSet.add(k);
  for (const k of tokenSet) await ensureToken(k).catch(() => undefined);
  const prices = await usdPrices([...tokenSet]);
  const usd = (token, raw) => {
    const meta = state.tokens[lc(token)];
    const p = prices[lc(token)];
    return meta && p ? Number(formatUnits(BigInt(raw), meta.decimals)) * p : 0;
  };

  const tvl = await Promise.all(
    pools.map(async (p) => {
      const raw = p.token === zeroAddress
        ? await publicClient.getBalance({ address: p.pool }).catch(() => 0n)
        : await publicClient.readContract({ address: p.token, abi: erc20Abi, functionName: 'balanceOf', args: [p.pool] }).catch(() => 0n);
      return { token: lc(p.token), raw };
    }),
  );

  const ps = Object.values(state.pools);
  const sumPools = (k) => ps.reduce((a, p) => a + p[k], 0);
  const depositUsd = ps.reduce((a, p) => a + usd(p.token, p.depositVolume), 0);
  const withdrawUsd = ps.reduce((a, p) => a + usd(p.token, p.withdrawVolume), 0);
  const swapUsd = Object.entries(state.swaps.byToken).reduce((a, [t, raw]) => a + usd(t, raw), 0);
  const stealthUsd = Object.entries(state.stealth.byToken).reduce((a, [t, raw]) => a + usd(t, raw), 0);
  const privateTxs = Math.floor(sumPools('nullifiers') / 2);
  const deposits = sumPools('deposits');
  const withdrawals = sumPools('withdrawals');
  const transfers = Math.max(0, privateTxs - deposits - withdrawals - sumPools('swapLegs'));

  const byToken = new Map();
  const row = (t) => {
    if (!byToken.has(t)) byToken.set(t, { symbol: state.tokens[t]?.symbol ?? 'TOKEN', address: t, tvl: 0, tvlUsd: 0, volumeUsd: 0 });
    return byToken.get(t);
  };
  for (const { token, raw } of tvl) {
    const r = row(token);
    r.tvl += Number(formatUnits(raw, state.tokens[token]?.decimals ?? 18));
    r.tvlUsd += usd(token, raw);
  }
  for (const p of ps) row(p.token).volumeUsd += usd(p.token, p.depositVolume) + usd(p.token, p.withdrawVolume);
  for (const [t, raw] of Object.entries(state.swaps.byToken)) row(t).volumeUsd += usd(t, raw);
  for (const [t, raw] of Object.entries(state.stealth.byToken)) row(t).volumeUsd += usd(t, raw);

  const cutoff = now() - DAY;
  const recent = state.recent.filter((r) => r.t >= cutoff);
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const date = dayOf(now() - i * DAY);
    const d = state.daily[date];
    days.push({
      date,
      privacyUsd: d ? Object.entries(d.vault).reduce((a, [t, raw]) => a + usd(t, raw), 0) : 0,
      bridgeUsd: d?.bridgeUsd ?? 0,
      privateTxs: d ? Math.floor(d.nullifiers / 2) : 0,
      bridges: d?.bridgeCount ?? 0,
    });
  }

  const names = await chainNames();
  const name = (id) => names.get(Number(id)) ?? `Chain ${id}`;
  const hype = prices[zeroAddress] ?? null;
  const treasuryHype = Number(formatUnits(BigInt(state.treasuryHype), 18));

  return {
    updatedAt: new Date().toISOString(),
    token: await tokenStats().catch(() => ({ configured: true, error: true })),
    privacy: {
      live: pools.length > 0,
      tvlUsd: tvl.reduce((a, { token, raw }) => a + usd(token, raw), 0),
      volumeUsd: depositUsd + withdrawUsd + swapUsd + stealthUsd,
      volume24hUsd: recent.filter((r) => r.token).reduce((a, r) => a + usd(r.token, r.raw), 0),
      depositVolumeUsd: depositUsd,
      withdrawVolumeUsd: withdrawUsd,
      swapVolumeUsd: swapUsd,
      stealthVolumeUsd: stealthUsd,
      deposits,
      withdrawals,
      swaps: state.swaps.count,
      transfers,
      privateTxs,
      deliveredPrivately: sumPools('relayed'),
      stealthPayments: state.stealth.payments,
      stealthReceivers: state.stealth.receivers,
      tokensSupported: pools.length,
      uniqueDepositors: depositors.size,
      protocolFeesUsd: ps.reduce((a, p) => a + usd(p.token, p.fees), 0),
      byToken: [...byToken.values()].sort((a, b) => b.tvlUsd + b.volumeUsd - (a.tvlUsd + a.volumeUsd)).slice(0, 12),
    },
    bridge: {
      live: Boolean(config.bridge.enabled && config.bridge.apiKey),
      volumeUsd: state.bridge.volumeUsd,
      volume24hUsd: recent.filter((r) => r.usd !== undefined).reduce((a, r) => a + r.usd, 0),
      transfers: state.bridge.count,
      uniqueWallets: bridgeUsers.size,
      feesUsd: state.bridge.feesUsd,
      topRoutes: Object.entries(state.bridge.routes)
        .map(([k, v]) => {
          const [from, to] = k.split('>');
          return { from: name(from), to: name(to), count: v.count, usd: v.usd };
        })
        .sort((a, b) => b.usd - a.usd)
        .slice(0, 5),
    },
    treasury: { hype: treasuryHype, usd: hype ? treasuryHype * hype : null },
    hypePriceUsd: hype,
    daily: days,
    syncedBlock: state.lastBlock,
    stale: Boolean(lastError),
  };
}

export async function analyticsSummary() {
  if (summaryCache.value && Date.now() - summaryCache.at < 30_000) return summaryCache.value;
  const value = await build();
  summaryCache = { at: Date.now(), value };
  return value;
}

async function tick() {
  if (running) return;
  running = true;
  try {
    await scanChain();
    if (Date.now() - lastBridgeScan > 5 * 60_000) {
      await scanBridge();
      lastBridgeScan = Date.now();
    }
    await samplePrice();
    persist();
    lastError = null;
  } catch (e) {
    lastError = e.shortMessage || e.message;
    console.error('[analytics]', lastError);
  } finally {
    running = false;
  }
}

export function startAnalytics() {
  if (!config.analytics.enabled) return;
  console.log('[analytics] collecting public totals');
  tick();
  setInterval(tick, config.analytics.pollMs);
}
