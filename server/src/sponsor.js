import { encodeFunctionData, erc20Abi, formatEther, getAddress, isAddress, isHash, isHex, parseEther, parseEventLogs } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { poolEventsAbi } from './abi.js';
import { findPool } from './pools.js';
import { account, broadcast, broadcastContract, serial } from './wallet.js';
import { loadJson, saveJson } from './store.js';
import { HttpError } from './errors.js';

const announcementAbi = [
  {
    type: 'event',
    name: 'Announcement',
    inputs: [
      { name: 'schemeId', type: 'uint256', indexed: true },
      { name: 'stealthAddress', type: 'address', indexed: true },
      { name: 'caller', type: 'address', indexed: true },
      { name: 'ephemeralPubKey', type: 'bytes', indexed: false },
      { name: 'metadata', type: 'bytes', indexed: false },
    ],
  },
  {
    type: 'function',
    name: 'announce',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'schemeId', type: 'uint256' },
      { name: 'stealthAddress', type: 'address' },
      { name: 'ephemeralPubKey', type: 'bytes' },
      { name: 'metadata', type: 'bytes' },
    ],
    outputs: [],
  },
];

const FILE = `sponsor-${config.chainId}.json`;
const ANNOUNCED_FILE = `announced-${config.chainId}.json`;
const announcedFile = loadJson(ANNOUNCED_FILE, {});
const lc = (s) => String(s).toLowerCase();
const today = () => new Date().toISOString().slice(0, 10);
let ledger = loadJson(FILE, { day: today(), spent: '0', perAddress: {} });

function rollDay() {
  if (ledger.day !== today()) ledger = { day: today(), spent: '0', perAddress: {} };
}

export const sponsorEnabled = () => Boolean(config.sponsor.enabled && account && config.contracts.stealth);

export function sponsorInfo() {
  return { enabled: sponsorEnabled(), address: account?.address ?? null };
}

/**
 * Tops up a stealth address with exactly enough HYPE to move its tokens out. Only addresses that received a
 * stealth payment through the Elyusion contract qualify, and only when they hold the tokens being collected.
 */
export async function sponsorCollect(body = {}) {
  if (!sponsorEnabled()) throw new HttpError(503, 'Gas help for collecting is unavailable right now');
  const { stealthAddress, announcementTx, to } = body;
  const tokens = Array.isArray(body.tokens) ? [...new Set(body.tokens.filter((t) => isAddress(t)).map(lc))].slice(0, 10) : [];
  if (!isAddress(String(stealthAddress ?? ''))) throw new HttpError(400, 'Invalid payment address');
  if (!isAddress(String(to ?? ''))) throw new HttpError(400, 'Enter where the funds should go');
  if (!isHash(String(announcementTx ?? ''))) throw new HttpError(400, 'Missing payment reference');
  if (!tokens.length) throw new HttpError(400, 'Nothing to collect');

  const receipt = await publicClient.getTransactionReceipt({ hash: announcementTx }).catch(() => null);
  const announced = receipt
    ? parseEventLogs({ abi: announcementAbi, logs: receipt.logs.filter((l) => lc(l.address) === lc(config.contracts.stealth)) }).some((l) => lc(l.args.stealthAddress) === lc(stealthAddress))
    : false;
  if (!announced) throw new HttpError(400, 'That is not a private payment address');

  const held = [];
  for (const token of tokens) {
    const balance = await publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [stealthAddress] }).catch(() => 0n);
    if (balance > 0n) held.push({ token, balance });
  }
  if (!held.length) throw new HttpError(400, 'Nothing to collect');

  let gas = 0n;
  for (const { token, balance } of held) {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, balance] });
    gas += await publicClient.estimateGas({ account: stealthAddress, to: token, data }).catch(() => {
      throw new HttpError(400, 'One of these tokens cannot be moved right now');
    });
  }
  // Elysium only charges the base fee; 10% headroom on price and gas keeps what is left over to a few millionths of a HYPE.
  const block = await publicClient.getBlock();
  const gasPrice = ((block.baseFeePerGas ?? (await publicClient.getGasPrice())) * 110n) / 100n;
  const needed = ((gas * 110n) / 100n) * gasPrice;
  const key = lc(stealthAddress);
  // Checks and the send share the relayer queue, so parallel requests cannot both pass the limits.
  const result = await serial(async () => {
    const have = await publicClient.getBalance({ address: stealthAddress });
    if (have >= needed) return null;
    const topUp = needed - have;
    rollDay();
    if (topUp > parseEther(config.sponsor.maxPerRequestHype)) throw new HttpError(400, 'The network is too busy to cover this right now. Please try again later.');
    if (BigInt(ledger.spent) + topUp > parseEther(config.sponsor.dailyCapHype)) throw new HttpError(503, 'Gas help is used up for today. Please try again tomorrow.');
    if ((ledger.perAddress[key] ?? 0) >= config.sponsor.perAddressPerDay) throw new HttpError(429, 'This payment already had gas help today. Please try again tomorrow.');
    const hash = await broadcast({ to: stealthAddress, value: topUp });
    ledger.spent = (BigInt(ledger.spent) + topUp).toString();
    ledger.perAddress[key] = (ledger.perAddress[key] ?? 0) + 1;
    saveJson(FILE, ledger);
    await publicClient.waitForTransactionReceipt({ hash });
    return { hash, topUp };
  });
  if (!result) return { sponsored: false, gasPrice: gasPrice.toString() };
  const { hash, topUp } = result;
  console.log(`[sponsor] ${formatEther(topUp)} HYPE to a stealth address (${held.length} token(s))`);
  return { sponsored: true, txHash: hash, amount: topUp.toString(), gasPrice: gasPrice.toString(), from: account.address };
}

// ---- announcing vault payments ----------------------------------------------------------------------
// A stealth payment paid out of the vault is a relayed withdrawal to the one-time address; the relayer then
// announces it so the sender's wallet never appears on-chain. Until that announcement lands the recipient cannot
// find the payment, so it is queued on disk the moment the withdrawal is sent and retried until it confirms.

/** Validated announcement payload, or an HttpError. */
export function parseAnnouncement(a, recipient) {
  if (!a || typeof a !== 'object') throw new HttpError(400, 'Invalid payment notice');
  const { stealthAddress, ephemeralPubKey, metadata } = a;
  if (!isAddress(String(stealthAddress ?? ''))) throw new HttpError(400, 'Invalid payment address');
  if (recipient && lc(stealthAddress) !== lc(recipient)) throw new HttpError(400, 'The payment notice does not match the recipient');
  if (!isHex(ephemeralPubKey) || ephemeralPubKey.length !== 68) throw new HttpError(400, 'Invalid payment key');
  if (!isHex(metadata) || metadata.length > 2 + 128) throw new HttpError(400, 'Invalid payment data');
  return { stealthAddress: getAddress(lc(stealthAddress)), ephemeralPubKey: lc(ephemeralPubKey), metadata: lc(metadata) };
}

const PENDING_FILE = `announce-pending-${config.chainId}.json`;
/** withdrawTx -> { stealthAddress, ephemeralPubKey, metadata, attempts } */
const pending = loadJson(PENDING_FILE, {});
/** withdrawTx -> { ephemeralPubKey, hash } of the announcement that landed. Older files stored only the keys. */
const done = new Map((Array.isArray(announcedFile) ? announcedFile.map((k) => [k, null]) : Object.entries(announcedFile)));
const inFlight = new Map();
const persistPending = () => saveJson(PENDING_FILE, pending);
const persistDone = () => saveJson(ANNOUNCED_FILE, Object.fromEntries(done));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function announceOnce(key) {
  const a = pending[key];
  const receipt = await publicClient.waitForTransactionReceipt({ hash: key, timeout: 120_000 });
  if (receipt.status !== 'success') {
    // The withdrawal reverted, so nothing was paid and there is nothing to announce.
    delete pending[key];
    persistPending();
    return null;
  }
  return serial(async () => {
    if (done.has(key)) return done.get(key)?.hash ?? null;
    const { request } = await publicClient.simulateContract({
      account,
      address: config.contracts.stealth,
      abi: announcementAbi,
      functionName: 'announce',
      args: [1n, getAddress(lc(a.stealthAddress)), a.ephemeralPubKey, a.metadata],
    });
    const hash = await broadcastContract(request);
    const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (r.status !== 'success') throw new Error(`announcement ${hash} reverted`);
    done.set(key, { ephemeralPubKey: a.ephemeralPubKey, hash });
    persistDone();
    delete pending[key];
    persistPending();
    console.log(`[stealth] announced vault payment ${key} (${hash})`);
    return hash;
  });
}

/** Runs (or joins) the announcement for `key`, retrying with backoff until it lands. */
function processAnnouncement(key) {
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (async () => {
    for (;;) {
      if (!pending[key]) return done.get(key)?.hash ?? null;
      try {
        return await announceOnce(key);
      } catch (e) {
        pending[key].attempts = (pending[key].attempts ?? 0) + 1;
        persistPending();
        const wait = Math.min(5 * 60_000, 2_000 * 2 ** Math.min(pending[key].attempts, 8));
        console.warn(`[stealth] announcing ${key} failed (attempt ${pending[key].attempts}): ${(e.shortMessage || e.message).split('\n')[0]}; retrying in ${Math.round(wait / 1000)}s`);
        await sleep(wait);
      }
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

/** Called by the relayer right after it sends a withdrawal that pays a stealth address. */
export function queueAnnouncement(withdrawTx, a) {
  const key = lc(withdrawTx);
  if (done.has(key) || pending[key]) return;
  pending[key] = { ...a, attempts: 0 };
  persistPending();
  processAnnouncement(key).catch(() => undefined);
}

/** Resume announcements that were still pending when the server stopped. */
export function resumeAnnouncements() {
  if (!account || !config.contracts.stealth) return;
  const keys = Object.keys(pending);
  if (keys.length) console.log(`[stealth] resuming ${keys.length} pending announcement(s)`);
  for (const key of keys) processAnnouncement(key).catch(() => undefined);
}

/**
 * Announces (or confirms the announcement of) a stealth payment paid out of the vault. Payments relayed with their
 * notice attached are announced by the server on its own; this endpoint lets the sender wait for that, and covers
 * withdrawals relayed without one. Only relayed withdrawals to that exact address qualify, and only one notice each.
 */
export async function announceFromVault(body = {}) {
  if (!account || !config.contracts.stealth) throw new HttpError(503, 'Private sending from the vault is unavailable right now');
  const { withdrawTx } = body;
  if (!isHash(String(withdrawTx ?? ''))) throw new HttpError(400, 'Missing payment reference');
  const a = parseAnnouncement(body);
  const key = lc(withdrawTx);

  const prior = done.get(key) ?? (pending[key] ? { ephemeralPubKey: pending[key].ephemeralPubKey } : undefined);
  if (prior && prior.ephemeralPubKey && prior.ephemeralPubKey !== a.ephemeralPubKey) throw new HttpError(409, 'This payment was already announced');
  if (done.has(key)) return { txHash: done.get(key)?.hash ?? null };

  if (!pending[key]) {
    const receipt = await publicClient.getTransactionReceipt({ hash: withdrawTx }).catch(() => null);
    if (!receipt || receipt.status !== 'success') throw new HttpError(400, 'That payment has not landed yet');
    let ok = false;
    for (const log of receipt.logs) {
      const [ev] = parseEventLogs({ abi: poolEventsAbi, eventName: 'Withdrawal', logs: [log] });
      if (!ev || lc(ev.args.recipient) !== lc(a.stealthAddress) || lc(ev.args.relayer) !== lc(account.address)) continue;
      if (await findPool(log.address)) ok = true;
    }
    if (!ok) throw new HttpError(400, 'That is not a private payment from the vault');
    if (!pending[key] && !done.has(key)) {
      pending[key] = { ...a, attempts: 0 };
      persistPending();
    }
  }
  const hash = await Promise.race([processAnnouncement(key), sleep(45_000).then(() => undefined)]);
  if (hash === undefined) return { pending: true };
  return { txHash: hash };
}
