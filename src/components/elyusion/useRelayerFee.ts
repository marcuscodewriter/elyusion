import { useShielded } from '../../context/ShieldedContext';
import type { PoolConfig } from '../../config/contracts';
import { relayerFee } from '../../lib/shielded/relayer';

/** Fee (in the pool asset) the relayer will charge for moving `amount`. Zero when no relayer is available or wanted. */
export function useRelayerFee(pool: PoolConfig | undefined, amount: bigint, enabled: boolean): bigint {
  const { relayer } = useShielded();
  if (!pool || !relayer || !enabled) return 0n;
  return relayerFee(relayer, pool.pool, amount);
}
