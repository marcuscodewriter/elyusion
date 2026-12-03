import { formatEther, isAddress } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { poolAbi } from './abi.js';
import { findPool, knownPools } from './pools.js';
import { account, broadcastContract, serial } from './wallet.js';
import { afterRelay } from './settle.js';
import { HttpError } from './errors.js';
import { parseAnnouncement, queueAnnouncement } from './sponsor.js';

export { HttpError };

const minFeeFor = (pool) => BigInt(config.relayer.minFee[pool.symbol] ?? config.relayer.minFee.default ?? '0');

export function relayerInfo() {
  if (!account) return { enabled: false };
  return {
    enabled: true,
    chainId: config.chainId,
    address: account.address,
    // Pools opened later through the factory are accepted too, using the default fee schedule below.
    feeBps: config.relayer.feeBps,
    defaultMinFee: config.relayer.minFee.default,
    pools: knownPools().map((p) => ({ pool: p.pool, symbol: p.symbol, minFee: minFeeFor(p).toString(), feeBps: config.relayer.feeBps })),
  };
}

export async function relayerBalance() {
  if (!account) return null;
  const wei = await publicClient.getBalance({ address: account.address });
  return { address: account.address, hype: formatEther(wei), low: wei < 10n ** 16n };
}

const big = (v, name) => {
  try {
    return BigInt(v);
  } catch {
    throw new HttpError(400, `Invalid ${name}`);
  }
};

async function parseRequest(body) {
  const { pool, proof, extData } = body ?? {};
  if (!pool || !proof || !extData) throw new HttpError(400, 'pool, proof and extData are required');
  const p = await findPool(pool);
  if (!p) throw new HttpError(400, 'Unknown pool');
  const a = proof.a?.map((x) => big(x, 'proof.a'));
  const b = proof.b?.map((r) => r.map((x) => big(x, 'proof.b')));
  const c = proof.c?.map((x) => big(x, 'proof.c'));
  if (a?.length !== 2 || b?.length !== 2 || b[0]?.length !== 2 || b[1]?.length !== 2 || c?.length !== 2) throw new HttpError(400, 'Malformed proof');
  if (proof.inputNullifiers?.length !== 2 || proof.outputCommitments?.length !== 2) throw new HttpError(400, 'Malformed proof');
  const args = {
    a,
    b,
    c,
    root: big(proof.root, 'root'),
    publicAmount: big(proof.publicAmount, 'publicAmount'),
    extDataHash: big(proof.extDataHash, 'extDataHash'),
    inputNullifiers: proof.inputNullifiers.map((x) => big(x, 'nullifier')),
    outputCommitments: proof.outputCommitments.map((x) => big(x, 'commitment')),
  };
  const ext = {
    recipient: extData.recipient,
    extAmount: big(extData.extAmount, 'extAmount'),
    relayer: extData.relayer,
    fee: big(extData.fee, 'fee'),
    data: extData.data ?? '0x',
    encryptedOutput1: extData.encryptedOutput1 ?? '0x',
    encryptedOutput2: extData.encryptedOutput2 ?? '0x',
  };
  if (!isAddress(ext.recipient) || !isAddress(ext.relayer)) throw new HttpError(400, 'Malformed addresses');
  for (const k of ['data', 'encryptedOutput1', 'encryptedOutput2']) {
    if (!/^0x([0-9a-fA-F]{2})*$/.test(ext[k])) throw new HttpError(400, `Malformed ${k}`);
  }
  // `data` carries a private swap's whole aggregator route plus the output deposit proof; multi-hop routes run past 10 KB.
  if (ext.data.length > 2 + 2 * 48 * 1024 || ext.encryptedOutput1.length > 2 + 2 * 1024 || ext.encryptedOutput2.length > 2 + 2 * 1024) throw new HttpError(400, 'Payload too large');
  return { pool: p, args, ext };
}

export async function relay(body) {
  if (!account) throw new HttpError(503, 'Relayer is not enabled on this server');
  const { pool, args, ext } = await parseRequest(body);
  if (ext.relayer.toLowerCase() !== account.address.toLowerCase()) throw new HttpError(400, 'extData.relayer must be the relayer address');
  // Relayers only submit withdrawals / transfers. Deposits must come from the depositor's own wallet.
  if (ext.extAmount > 0n) throw new HttpError(400, 'Deposits cannot be relayed');
  const moved = ext.extAmount < 0n ? -ext.extAmount : 0n;
  const pct = (moved * BigInt(config.relayer.feeBps)) / 10_000n;
  const required = pct > minFeeFor(pool) ? pct : minFeeFor(pool);
  if (ext.fee < required) throw new HttpError(400, `Fee too low: need at least ${required} (smallest units)`);
  // A stealth payment out of the vault: the notice that lets the recipient find it is sent once this lands.
  let notice;
  if (body.announce) {
    if (!config.contracts.stealth) throw new HttpError(503, 'Private sending from the vault is unavailable right now');
    if (ext.extAmount >= 0n || ext.data !== '0x') throw new HttpError(400, 'Only a plain withdrawal can carry a payment notice');
    notice = parseAnnouncement(body.announce, ext.recipient);
  }

  return serial(async () => {
    try {
      // Simulate first: invalid proofs, spent notes or stale roots are rejected without spending gas.
      const { request } = await publicClient.simulateContract({ account, address: pool.pool, abi: poolAbi, functionName: 'transact', args: [args, ext], value: 0n });
      const txHash = await broadcastContract(request);
      console.log(`[relayer] ${pool.symbol} tx ${txHash} fee=${ext.fee}`);
      if (notice) queueAnnouncement(txHash, notice);
      afterRelay(pool, txHash);
      return { txHash };
    } catch (e) {
      throw new HttpError(400, `Transaction would fail: ${(e.shortMessage || e.message).split('\n')[0]}`);
    }
  });
}

