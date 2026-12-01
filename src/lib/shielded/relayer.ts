import { api } from '../api';
import { bigintReplacer } from '../format';
import type { ExtData, ProofArgs } from './prover';
import type { Address, Hex } from 'viem';

export interface RelayerPoolInfo {
  pool: Address;
  /** smallest fee (in the pool's asset, base units) the relayer accepts */
  minFee: string;
  /** fee as basis points of the moved amount */
  feeBps: number;
}

export interface RelayerInfo {
  enabled: boolean;
  chainId: number;
  address: Address;
  /** default fee schedule, used for pools that are not listed in `pools` (tokens added later) */
  feeBps?: number;
  defaultMinFee?: string;
  pools: RelayerPoolInfo[];
}

export async function getRelayerInfo(): Promise<RelayerInfo | null> {
  try {
    const { data } = await api.get<RelayerInfo>('/relay/info', { timeout: 8000 });
    return data?.enabled ? data : null;
  } catch {
    return null;
  }
}

export function relayerFee(relayer: RelayerInfo, pool: Address, amount: bigint): bigint {
  const listed = relayer.pools.find((p) => p.pool.toLowerCase() === pool.toLowerCase());
  const feeBps = listed?.feeBps ?? relayer.feeBps ?? 30;
  const min = BigInt(listed?.minFee ?? relayer.defaultMinFee ?? '0');
  const pct = (amount * BigInt(feeBps)) / 10_000n;
  return pct > min ? pct : min;
}

/** Hands a finished proof to the relayer, which pays gas and submits it. Returns the transaction hash. */
export async function submitToRelayer(pool: Address, proof: ProofArgs, extData: ExtData): Promise<Hex> {
  const body = JSON.stringify({ pool, proof, extData }, bigintReplacer);
  const { data } = await api.post<{ txHash: Hex }>('/relay', body, { headers: { 'Content-Type': 'application/json' }, timeout: 120_000 });
  return data.txHash;
}
