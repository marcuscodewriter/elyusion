import { parseEventLogs } from 'viem';
import { config } from './config.js';
import { publicClient, safeHead } from './chain.js';
import { poolAbi, poolEventsAbi } from './abi.js';
import { loadJson, saveJson } from './store.js';
import { discoverPools, knownPools } from './pools.js';
import { onTreasuryFee } from './settle.js';

const FILE = `index-${config.chainId}.json`;
// state: { pools: { [addr]: { lastBlock, commitments: [{commitment,index,encryptedOutput}] } } }
const state = loadJson(FILE, { pools: {} });
let running = false;
let headBlock = 0;
let lastError = null;

const lc = (s) => s.toLowerCase();

export async function getLogsAdaptive(params, from, to) {
  const out = [];
  let start = from;
  const max = BigInt(config.indexer.blockRange);
  let span = max;
  while (start <= to) {
    const end = start + span - 1n > to ? to : start + span - 1n;
    try {
      out.push(...(await publicClient.getLogs({ ...params, fromBlock: start, toBlock: end })));
      start = end + 1n;
      if (span < max) span *= 2n;
    } catch (e) {
      if (span <= 100n) throw e;
      span /= 4n; // RPC rejected the range (too many logs / too wide): shrink and retry
    }
  }
  return out;
}

async function syncPool(pool) {
  const key = lc(pool.pool);
  const st = (state.pools[key] ??= { lastBlock: Math.max(0, config.startBlock - 1), commitments: [] });
  const from = BigInt(st.lastBlock + 1);
  if (from > BigInt(headBlock)) return;
  const logs = await getLogsAdaptive({ address: pool.pool, events: [poolAbi[1], ...poolEventsAbi] }, from, BigInt(headBlock));
  const router = config.contracts.swapRouter && lc(config.contracts.swapRouter);
  for (const l of logs) {
    if (l.eventName === 'Withdrawal') {
      if (l.args.protocolFee > 0n) onTreasuryFee(pool);
      continue;
    }
    if (l.eventName === 'Deposit') {
      // A private swap deposited into this pool; its surplus went to the fee settler in this pool's asset.
      if (router && lc(l.args.depositor) === router) onTreasuryFee(pool);
      continue;
    }
    const index = Number(l.args.index);
    if (index < st.commitments.length) continue; // already have it (re-scan)
    if (index !== st.commitments.length) {
      // An earlier scan advanced past a commitment it never received. Rescan from the start; known ones are skipped.
      st.lastBlock = Math.max(0, config.startBlock - 1);
      throw new Error(`gap in ${pool.symbol} pool commitments (have ${st.commitments.length}, got ${index}), rescanning`);
    }
    st.commitments.push({ commitment: l.args.commitment.toString(), index, encryptedOutput: l.args.encryptedOutput });
  }
  st.lastBlock = headBlock;
}

async function tick() {
  if (running) return;
  running = true;
  try {
    headBlock = Number(await safeHead());
    await discoverPools();
    for (const p of knownPools()) await syncPool(p);
    saveJson(FILE, state);
    lastError = null;
  } catch (e) {
    lastError = e.shortMessage || e.message;
    console.error('[indexer]', lastError);
  } finally {
    running = false;
  }
}

export function startIndexer() {
  if (!config.indexer.enabled) return;
  console.log(`[indexer] watching ${knownPools().length} pool(s) on chain ${config.chainId}${config.contracts.poolFactory ? ' (+ new pools from the factory)' : ''}`);
  tick();
  setInterval(tick, config.indexer.pollMs);
}

export function getCommitments(pool, from = 0) {
  const st = state.pools[lc(pool)];
  if (!st) return null;
  return { commitments: st.commitments.slice(from), lastBlock: st.lastBlock, total: st.commitments.length };
}
