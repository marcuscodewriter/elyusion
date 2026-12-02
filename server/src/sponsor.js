import { encodeFunctionData, erc20Abi, formatEther, isAddress, isHash, isHex, parseEther, parseEventLogs } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { poolEventsAbi } from './abi.js';
import { findPool } from './pools.js';
import { account, serial, wallet } from './wallet.js';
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
const announced = new Set(loadJson(ANNOUNCED_FILE, []));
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
    const hash = await wallet.sendTransaction({ to: stealthAddress, value: topUp });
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

/**
 * Announces a stealth payment that was paid out of the vault (a relayed pool withdrawal to the stealth address),
 * so the sender's wallet never appears on-chain. Only relayed withdrawals to that exact address qualify, once each.
 */
export async function announceFromVault(body = {}) {
  if (!account || !config.contracts.stealth) throw new HttpError(503, 'Private sending from the vault is unavailable right now');
  const { withdrawTx, stealthAddress, ephemeralPubKey, metadata } = body;
  if (!isHash(String(withdrawTx ?? ''))) throw new HttpError(400, 'Missing payment reference');
  if (!isAddress(String(stealthAddress ?? ''))) throw new HttpError(400, 'Invalid payment address');
  if (!isHex(ephemeralPubKey) || ephemeralPubKey.length !== 68) throw new HttpError(400, 'Invalid payment key');
  if (!isHex(metadata) || metadata.length > 2 + 128) throw new HttpError(400, 'Invalid payment data');
  const key = lc(withdrawTx);
  if (announced.has(key)) throw new HttpError(409, 'This payment was already announced');

  const receipt = await publicClient.getTransactionReceipt({ hash: withdrawTx }).catch(() => null);
  if (!receipt || receipt.status !== 'success') throw new HttpError(400, 'That payment has not landed yet');
  let ok = false;
  for (const log of receipt.logs) {
    const [ev] = parseEventLogs({ abi: poolEventsAbi, eventName: 'Withdrawal', logs: [log] });
    if (!ev || lc(ev.args.recipient) !== lc(stealthAddress) || lc(ev.args.relayer) !== lc(account.address)) continue;
    if (await findPool(log.address)) ok = true;
  }
  if (!ok) throw new HttpError(400, 'That is not a private payment from the vault');

  const hash = await serial(async () => {
    if (announced.has(key)) throw new HttpError(409, 'This payment was already announced');
    const h = await wallet.writeContract({ address: config.contracts.stealth, abi: announcementAbi, functionName: 'announce', args: [1n, stealthAddress, ephemeralPubKey, metadata] });
    announced.add(key);
    saveJson(ANNOUNCED_FILE, [...announced]);
    return h;
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return { txHash: hash };
}
