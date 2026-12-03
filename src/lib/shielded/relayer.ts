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

function schedule(relayer: RelayerInfo, pool: Address) {
  const listed = relayer.pools.find((p) => p.pool.toLowerCase() === pool.toLowerCase());
  return { feeBps: BigInt(listed?.feeBps ?? relayer.feeBps ?? 30), min: BigInt(listed?.minFee ?? relayer.defaultMinFee ?? '0') };
}

export function relayerFee(relayer: RelayerInfo, pool: Address, amount: bigint): bigint {
  const { feeBps, min } = schedule(relayer, pool);
  const pct = (amount * feeBps) / 10_000n;
  return pct > min ? pct : min;
}

/** Largest amount that, with the relayer fee added on top, fits in `total`. */
export function maxBeforeFee(relayer: RelayerInfo | null | undefined, pool: Address, total: bigint): bigint {
  if (!relayer || total <= 0n) return total > 0n ? total : 0n;
  const { feeBps } = schedule(relayer, pool);
  let a = (total * 10_000n) / (10_000n + feeBps);
  while (a > 0n && a + relayerFee(relayer, pool, a) > total) {
    const over = a + relayerFee(relayer, pool, a) - total;
    a = a > over ? a - over : 0n;
  }
  return a;
}

function relayRefusal(reason: string | undefined): string {
  if (!reason) return 'The private delivery service is not responding. Try again, or turn off private delivery.';
  if (/merkle root|already spent/i.test(reason)) return 'Your balance was out of date. Please try again.';
  if (/insufficient output|return amount|expired/i.test(reason)) return 'The price moved before the swap went through. Get a new quote and try again.';
  return `The private delivery service refused this: ${reason.replace(/^Transaction would fail: /, '')}`;
}

/** Hands a finished proof to the relayer, which pays gas and submits it. Returns the transaction hash. */
/** What the recipient of a stealth payment needs to find it; the relayer announces it once the withdrawal lands. */
export interface PaymentNotice {
  stealthAddress: Address;
  ephemeralPubKey: Hex;
  metadata: Hex;
}

export async function submitToRelayer(pool: Address, proof: ProofArgs, extData: ExtData, announce?: PaymentNotice): Promise<Hex> {
  const body = JSON.stringify({ pool, proof, extData, announce }, bigintReplacer);
  const { data } = await api
    .post<{ txHash: Hex }>('/relay', body, { headers: { 'Content-Type': 'application/json' }, timeout: 120_000 })
    .catch((e) => {
      throw new Error(relayRefusal(e?.response?.data?.error));
    });
  return data.txHash;
}
