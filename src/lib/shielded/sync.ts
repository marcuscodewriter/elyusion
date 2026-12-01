import { getAbiItem, type Hex, type PublicClient } from 'viem';
import { shieldedPoolAbi } from '../../abi';
import { api } from '../api';
import { contracts, type PoolConfig } from '../../config/contracts';
import { initPoseidon } from './poseidon';
import { MerkleTree } from './tree';
import { Utxo, decryptNote } from './notes';
import type { ShieldedAccount } from './account';

export interface CommitmentEvent {
  commitment: bigint;
  index: number;
  encryptedOutput: Hex;
}

export interface PoolSnapshot {
  pool: PoolConfig;
  tree: MerkleTree;
  /** every note that belongs to the account (spent ones included) */
  owned: Utxo[];
  unspent: Utxo[];
  balance: bigint;
  leafCount: number;
}

interface PoolCache {
  tree: MerkleTree;
  events: CommitmentEvent[];
  lastBlock: bigint;
  scanned: Map<string, number>;
  owned: Map<string, Utxo[]>;
}

const caches = new Map<string, PoolCache>();
const cacheKey = (chainId: number, pool: string) => `${chainId}:${pool.toLowerCase()}`;

const newCommitmentEvent = getAbiItem({ abi: shieldedPoolAbi, name: 'NewCommitment' });

async function fetchFromApi(pool: string, from: number): Promise<{ events: CommitmentEvent[]; lastBlock: bigint } | null> {
  try {
    const { data } = await api.get(`/pools/${pool}/commitments`, { params: { from }, timeout: 20_000 });
    if (!data || !Array.isArray(data.commitments)) return null;
    return {
      events: data.commitments.map((c: { commitment: string; index: number; encryptedOutput: Hex }) => ({
        commitment: BigInt(c.commitment),
        index: Number(c.index),
        encryptedOutput: c.encryptedOutput,
      })),
      lastBlock: BigInt(data.lastBlock ?? 0),
    };
  } catch {
    return null;
  }
}

/** `eth_getLogs` over a long range, halving the window whenever the RPC rejects it. */
async function fetchFromLogs(client: PublicClient, pool: Hex, fromBlock: bigint): Promise<{ events: CommitmentEvent[]; lastBlock: bigint }> {
  const latest = await client.getBlockNumber();
  const events: CommitmentEvent[] = [];
  let start = fromBlock;
  let span = 500_000n;
  while (start <= latest) {
    const end = start + span - 1n > latest ? latest : start + span - 1n;
    try {
      const logs = await client.getLogs({ address: pool, event: newCommitmentEvent, fromBlock: start, toBlock: end });
      for (const l of logs) {
        events.push({ commitment: l.args.commitment!, index: Number(l.args.index!), encryptedOutput: l.args.encryptedOutput as Hex });
      }
      start = end + 1n;
      if (span < 500_000n) span *= 2n;
    } catch (e) {
      if (span <= 1_000n) throw e;
      span /= 4n;
    }
  }
  events.sort((a, b) => a.index - b.index);
  return { events, lastBlock: latest };
}

async function readRoot(client: PublicClient, pool: Hex): Promise<bigint> {
  return (await client.readContract({ address: pool, abi: shieldedPoolAbi, functionName: 'getLastRoot' })) as bigint;
}

/**
 * Brings the local Merkle tree up to date with the chain and (re)discovers the account's notes.
 * Prefers the Elyusion indexer API and transparently falls back to plain RPC logs.
 */
export async function syncPool(client: PublicClient, pool: PoolConfig, account: ShieldedAccount): Promise<PoolSnapshot> {
  await initPoseidon();
  const chainId = client.chain?.id ?? 0;
  const key = cacheKey(chainId, pool.pool);
  let cache = caches.get(key);
  if (!cache) {
    cache = { tree: new MerkleTree(), events: [], lastBlock: BigInt(contracts.startBlock), scanned: new Map(), owned: new Map() };
    caches.set(key, cache);
  }

  const have = cache.events.length;
  let fetched = await fetchFromApi(pool.pool, have);
  if (!fetched) fetched = await fetchFromLogs(client, pool.pool, have === 0 ? BigInt(contracts.startBlock) : cache.lastBlock + 1n);

  // Append only events we have not seen; indexes must be contiguous.
  const fresh = fetched.events.filter((e) => e.index >= cache!.events.length).sort((a, b) => a.index - b.index);
  for (const e of fresh) {
    if (e.index !== cache.events.length) {
      caches.delete(key);
      throw new Error('Pool history has a gap - retrying from scratch on next sync');
    }
    cache.events.push(e);
  }
  cache.tree.append(fresh.map((e) => e.commitment));
  cache.lastBlock = fetched.lastBlock > cache.lastBlock ? fetched.lastBlock : cache.lastBlock;

  // Safety net: our tree must match the contract's current root.
  const onChainRoot = await readRoot(client, pool.pool);
  if (cache.tree.root !== onChainRoot) {
    // a block may have been mined between the fetch and the root read; try one more incremental pass
    const again = (await fetchFromApi(pool.pool, cache.events.length)) ?? (await fetchFromLogs(client, pool.pool, cache.lastBlock + 1n));
    const more = again.events.filter((e) => e.index >= cache!.events.length).sort((a, b) => a.index - b.index);
    for (const e of more) cache.events.push(e);
    cache.tree.append(more.map((e) => e.commitment));
    const root2 = await readRoot(client, pool.pool);
    if (cache.tree.root !== root2) {
      caches.delete(key);
      throw new Error('Local Merkle tree does not match the pool. Please retry.');
    }
  }

  // Discover the account's notes among newly added events.
  const accKey = account.publicKey.toString();
  const from = cache.scanned.get(accKey) ?? 0;
  const owned = cache.owned.get(accKey) ?? [];
  for (let i = from; i < cache.events.length; i++) {
    const ev = cache.events[i]!;
    if (!ev.encryptedOutput || ev.encryptedOutput === '0x') continue;
    const dec = decryptNote(account.encSecret, ev.encryptedOutput);
    if (!dec || dec.amount === 0n) continue;
    const note = new Utxo({ amount: dec.amount, privateKey: account.privateKey, blinding: dec.blinding, index: ev.index });
    if (note.commitment === ev.commitment) owned.push(note);
  }
  cache.scanned.set(accKey, cache.events.length);
  cache.owned.set(accKey, owned);

  // Which of them are already spent?
  const open = owned.filter((n) => !n.spent);
  if (open.length > 0) {
    const flags = (await client.readContract({
      address: pool.pool,
      abi: shieldedPoolAbi,
      functionName: 'isSpentArray',
      args: [open.map((n) => n.nullifier)],
    })) as readonly boolean[];
    open.forEach((n, i) => {
      if (flags[i]) n.spent = true;
    });
  }

  const unspent = owned.filter((n) => !n.spent);
  return {
    pool,
    tree: cache.tree,
    owned,
    unspent,
    balance: unspent.reduce((s, n) => s + n.amount, 0n),
    leafCount: cache.events.length,
  };
}

/** Forget everything cached for an account (used on disconnect / account switch). */
export function clearAccountCache(account?: ShieldedAccount): void {
  if (!account) {
    caches.clear();
    return;
  }
  const k = account.publicKey.toString();
  caches.forEach((c) => {
    c.scanned.delete(k);
    c.owned.delete(k);
  });
}
