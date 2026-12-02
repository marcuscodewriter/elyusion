import { useMemo } from 'react';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { usePublicBalance } from '../../hooks/usePoolData';
import { usableWallet } from '../../lib/shielded/flow';

/** Vault and wallet balance of one asset. `total` is what swaps, transfers and stealth payments can draw on. */
export function useBalances(pool?: PoolConfig) {
  const { snapshots } = useShielded();
  const { balance: wallet, reload } = usePublicBalance(pool?.token);
  const snap = pool && pool.pool !== '0x0000000000000000000000000000000000000000' ? snapshots[pool.pool.toLowerCase()] : undefined;
  const vault = snap?.balance ?? 0n;
  const notes = useMemo(() => snap?.unspent.map((n) => n.amount) ?? [], [snap]);
  const walletUsable = pool ? usableWallet(pool, wallet) : 0n;
  return { vault, notes, wallet, walletUsable, total: vault + walletUsable, reloadWallet: reload };
}
