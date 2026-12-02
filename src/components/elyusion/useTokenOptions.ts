import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { erc20Abi, getAddress, isAddress, zeroAddress, type Address, type PublicClient } from 'viem';
import { usePublicClient } from 'wagmi';
import { poolFactoryAbi } from '../../abi';
import { activeChain } from '../../config/chains';
import { contracts, type PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { api } from '../../lib/api';
import { useBridgeChains, useChainTokens } from '../bridge/hooks';

/** Where the balance next to each token comes from. */
export type TokenSource = 'wallet' | 'vault' | 'combined' | 'all';

export interface TokenOption {
  token: Address;
  symbol: string;
  name: string;
  decimals: number;
  logoURI?: string;
  /** on the common token list (or a token with a vault pool) */
  listed: boolean;
  pool?: Address;
  balance?: bigint;
}

interface WalletToken {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  balance: string;
}

const lc = (s: string) => s.toLowerCase();

async function readWalletBalances(client: PublicClient, owner: Address, tokens: Address[]) {
  const out: Record<string, bigint> = {};
  const erc20s = tokens.filter((t) => t !== zeroAddress);
  const [native, results] = await Promise.all([
    client.getBalance({ address: owner }).catch(() => undefined),
    erc20s.length ? client.multicall({ allowFailure: true, contracts: erc20s.map((t) => ({ address: t, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) as const) }) : Promise.resolve([]),
  ]);
  if (native !== undefined) out[zeroAddress] = native;
  results.forEach((r, i) => {
    if (r.status === 'success') out[lc(erc20s[i]!)] = r.result as bigint;
  });
  return out;
}

/**
 * Tokens for the vault pickers: tokens with a vault pool, the common Elysium token list and (for `wallet`)
 * whatever the connected wallet actually holds, each with the balance that matters for that picker.
 */
export function useTokenOptions(source: TokenSource, owner?: Address) {
  const publicClient = usePublicClient() as PublicClient | undefined;
  const { pools, snapshots } = useShielded();
  const chains = useBridgeChains();
  const home = chains.data?.find((c) => c.id === activeChain.id);
  const list = useChainTokens(source === 'vault' ? undefined : home, '');

  const held = useQuery({
    queryKey: ['vault', 'wallet-tokens', owner?.toLowerCase()],
    queryFn: async () => (await api.get<{ tokens: WalletToken[] }>('/wallet/tokens', { params: { address: owner } })).data.tokens,
    enabled: (source === 'wallet' || source === 'combined') && !!owner,
    staleTime: 30_000,
    retry: 1,
  });

  const candidates = useMemo(() => {
    const map = new Map<string, TokenOption>();
    const put = (t: TokenOption) => {
      const k = lc(t.token);
      const prev = map.get(k);
      map.set(k, prev ? { ...t, ...prev, logoURI: prev.logoURI ?? t.logoURI, pool: prev.pool ?? t.pool, listed: prev.listed || t.listed } : t);
    };
    for (const p of pools) put({ token: p.token, symbol: p.symbol, name: p.name, decimals: p.decimals, pool: p.pool, listed: true });
    if (source !== 'vault') {
      for (const t of list.tokens) {
        if (!isAddress(t.address)) continue;
        put({ token: getAddress(t.address), symbol: t.symbol, name: t.name, decimals: t.decimals, logoURI: t.logoURI, listed: t.verified !== false || t.address === zeroAddress });
      }
    }
    if (source === 'wallet' || source === 'combined') {
      for (const t of held.data ?? []) {
        if (!isAddress(t.address)) continue;
        put({ token: getAddress(t.address), symbol: t.symbol || 'TOKEN', name: t.name || 'Token', decimals: t.decimals, listed: false });
      }
    }
    // Logos for pool tokens come from the token list when it has them.
    for (const t of list.tokens) {
      const hit = map.get(lc(t.address));
      if (hit && !hit.logoURI && t.logoURI) hit.logoURI = t.logoURI;
    }
    return [...map.values()];
  }, [pools, list.tokens, held.data, source]);

  const tokenSig = candidates.map((c) => lc(c.token)).sort().join(',');

  const walletBalances = useQuery({
    queryKey: ['vault', 'wallet-balances', owner?.toLowerCase(), tokenSig],
    queryFn: () => readWalletBalances(publicClient!, owner!, candidates.map((c) => c.token)),
    enabled: (source === 'wallet' || source === 'combined') && !!owner && !!publicClient && candidates.length > 0,
    refetchInterval: 20_000,
    placeholderData: (prev) => prev,
  });

  const unpooled = candidates.filter((c) => !c.pool && c.token !== zeroAddress);
  const poolLookup = useQuery({
    queryKey: ['vault', 'pool-for', unpooled.map((c) => lc(c.token)).sort().join(',')],
    queryFn: async () => {
      const res = await publicClient!.multicall({ allowFailure: true, contracts: unpooled.map((c) => ({ address: contracts.poolFactory!, abi: poolFactoryAbi, functionName: 'poolFor', args: [c.token] }) as const) });
      const out: Record<string, Address> = {};
      res.forEach((r, i) => {
        if (r.status === 'success' && r.result !== zeroAddress) out[lc(unpooled[i]!.token)] = r.result as Address;
      });
      return out;
    },
    enabled: !!contracts.poolFactory && !!publicClient && unpooled.length > 0,
    staleTime: 60_000,
  });

  const options = useMemo(() => {
    const withData = candidates.map((c) => {
      const pool = c.pool ?? poolLookup.data?.[lc(c.token)];
      const heldRow = held.data?.find((h) => lc(h.address) === lc(c.token));
      const inWallet = walletBalances.data?.[c.token === zeroAddress ? zeroAddress : lc(c.token)] ?? (heldRow ? BigInt(heldRow.balance) : undefined);
      const inVault = pool ? snapshots[lc(pool)]?.balance : undefined;
      const balance =
        source === 'wallet'
          ? inWallet
          : source === 'vault'
            ? inVault
            : source === 'combined' && (inWallet !== undefined || inVault !== undefined)
              ? (inWallet ?? 0n) + (inVault ?? 0n)
              : undefined;
      return { ...c, pool, balance };
    });
    const scoped = source === 'vault' || source === 'all' ? withData.filter((c) => c.pool || source === 'all') : withData;
    const rank = (c: TokenOption) => (c.balance && c.balance > 0n ? 0 : c.pool ? 1 : c.listed ? 2 : 3);
    return scoped
      .filter((c) => (source !== 'wallet' && source !== 'combined') || c.listed || c.pool || (c.balance ?? 0n) > 0n)
      .sort((a, b) => rank(a) - rank(b) || Number(b.token === zeroAddress) - Number(a.token === zeroAddress) || a.symbol.localeCompare(b.symbol));
  }, [candidates, poolLookup.data, walletBalances.data, held.data, snapshots, source]);

  return {
    options,
    loading: ((source === 'wallet' || source === 'combined') && !!owner && (held.isLoading || walletBalances.isLoading)) || list.isLoading,
    walletLookupFailed: (source === 'wallet' || source === 'combined') && held.isError,
  };
}

export const toPoolConfig = (t: TokenOption): PoolConfig => ({ symbol: t.symbol, name: t.name, token: t.token, decimals: t.decimals, pool: t.pool ?? zeroAddress });
