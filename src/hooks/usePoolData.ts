import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAccount, usePublicClient } from 'wagmi';
import { erc20Abi, zeroAddress, type Address, type PublicClient } from 'viem';
import { shieldedPoolAbi } from '../abi';
import type { PoolConfig } from '../config/contracts';

/** Pools are created without a deposit limit (stored as uint256 max). Anything this large means "no limit". */
export const NO_LIMIT = 2n ** 128n;

export interface PoolParams {
  protocolFeeBps: bigint;
  depositLimit: bigint;
  depositsPaused: boolean;
  nextIndex: number;
}

export function usePoolParams(pool?: PoolConfig) {
  const client = usePublicClient() as PublicClient | undefined;
  const [params, setParams] = useState<PoolParams>();
  const load = useCallback(async () => {
    if (!client || !pool) return;
    const read = (functionName: string) => client.readContract({ address: pool.pool, abi: shieldedPoolAbi, functionName } as never);
    try {
      const [protocolFeeBps, depositLimit, depositsPaused, nextIndex] = await Promise.all([
        read('protocolFeeBps'),
        read('depositLimit'),
        read('depositsPaused'),
        read('nextIndex'),
      ]);
      setParams({
        protocolFeeBps: protocolFeeBps as bigint,
        depositLimit: depositLimit as bigint,
        depositsPaused: depositsPaused as boolean,
        nextIndex: Number(nextIndex),
      });
    } catch {
      setParams(undefined);
    }
  }, [client, pool]);
  useEffect(() => {
    load();
  }, [load]);
  return { params, reload: load };
}

/** Public (non-shielded) balance of the connected wallet in a pool's asset. Reloaded by `afterTx` with every other vault query. */
export function usePublicBalance(token: Address | undefined, owner?: Address) {
  const client = usePublicClient() as PublicClient | undefined;
  const { address } = useAccount();
  const who = owner ?? address;
  const q = useQuery({
    queryKey: ['vault', 'public-balance', who?.toLowerCase(), token?.toLowerCase()],
    queryFn: () =>
      token === zeroAddress ? client!.getBalance({ address: who! }) : client!.readContract({ address: token!, abi: erc20Abi, functionName: 'balanceOf', args: [who!] }),
    enabled: !!client && !!who && !!token,
    refetchInterval: 20_000,
  });
  const { refetch } = q;
  const reload = useCallback(async () => {
    await refetch();
  }, [refetch]);
  return { balance: who && token ? q.data : undefined, reload };
}
