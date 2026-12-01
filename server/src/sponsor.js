import { encodeFunctionData, erc20Abi, formatEther, isAddress, isHash, parseEther, parseEventLogs } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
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
];

const FILE = `sponsor-${config.chainId}.json`;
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
  const gasPrice = await publicClient.getGasPrice();
  const needed = (gas * gasPrice * 2n);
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
  return { sponsored: true, txHash: hash, amount: topUp.toString(), gasPrice: gasPrice.toString() };
}
