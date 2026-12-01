import { isAddress, zeroAddress } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { factoryAbi, poolTokenAbi } from './abi.js';

const lc = (s) => String(s).toLowerCase();
const known = new Map(); // lowercase pool address -> { pool, token, symbol }

const symbolFor = (token) => {
  if (token === zeroAddress) return 'HYPE';
  if (config.contracts.usdc && lc(token) === lc(config.contracts.usdc)) return 'USDC';
  return 'TOKEN';
};

export function registerPool(pool, token) {
  const entry = { pool, token, symbol: symbolFor(token) };
  known.set(lc(pool), entry);
  return entry;
}

for (const p of config.contracts.pools) registerPool(p.pool, p.token ?? zeroAddress);

export const knownPools = () => [...known.values()];

/**
 * Returns the pool record for an address, or null. Pools that are not known yet are accepted only if the
 * pool factory vouches for them (every pool opened through the factory runs the audited pool code).
 */
export async function findPool(address) {
  if (!isAddress(address)) return null;
  const hit = known.get(lc(address));
  if (hit) return hit;
  const factory = config.contracts.poolFactory;
  if (!factory) return null;
  const ok = await publicClient.readContract({ address: factory, abi: factoryAbi, functionName: 'isPool', args: [address] }).catch(() => false);
  if (!ok) return null;
  const token = await publicClient.readContract({ address, abi: poolTokenAbi, functionName: 'token' });
  return registerPool(address, token);
}

let discovered = 0;
/** Loads pools opened through the factory since the last call. */
export async function discoverPools() {
  const factory = config.contracts.poolFactory;
  if (!factory) return;
  const total = Number(await publicClient.readContract({ address: factory, abi: factoryAbi, functionName: 'poolCount' }));
  while (discovered < total) {
    const batch = await publicClient.readContract({ address: factory, abi: factoryAbi, functionName: 'listPools', args: [BigInt(discovered), 50n] });
    if (batch.length === 0) break;
    const tokens = await Promise.all(batch.map((pool) => publicClient.readContract({ address: pool, abi: poolTokenAbi, functionName: 'token' })));
    batch.forEach((pool, i) => registerPool(pool, tokens[i]));
    discovered += batch.length;
  }
}
