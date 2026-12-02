import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isAddress, type Address } from 'viem';
import { fetchBridgeChains, fetchCurrencies, isValidAddressFor, readBalances, tokenKey, type BridgeChain, type BridgeCurrency } from '../../lib/bridge';

export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useBridgeChains() {
  return useQuery({ queryKey: ['bridge', 'chains'], queryFn: fetchBridgeChains, staleTime: 10 * 60_000, retry: 2 });
}

/** Featured tokens for the chain first, then the default list or search results. */
export function useChainTokens(chain: BridgeChain | undefined, rawTerm: string) {
  const term = useDebounced(rawTerm.trim(), 300);
  const q = useQuery({
    queryKey: ['bridge', 'tokens', chain?.id, chain?.vmType === 'evm' ? term.toLowerCase() : term],
    queryFn: () => fetchCurrencies({ chainIds: [chain!.id], ...(isAddress(term) || (chain!.vmType === 'svm' && isValidAddressFor(chain, term)) ? { address: term } : term ? { term } : {}), limit: 50 }),
    enabled: !!chain,
    staleTime: 5 * 60_000,
  });
  const tokens = useMemo<BridgeCurrency[]>(() => {
    if (!chain) return [];
    const featured = term ? [] : chain.featuredTokens.map((t) => ({ ...t, chainId: chain.id, verified: true }));
    const seen = new Set<string>();
    return [...featured, ...(q.data ?? [])].filter((t) => {
      const k = tokenKey(t.chainId, t.address);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [chain, q.data, term]);
  return { tokens, isLoading: q.isLoading, isFetching: q.isFetching, term };
}

export function useBalances(chain: BridgeChain | undefined, owner: string | undefined, tokens: { address: string }[]) {
  const sig = tokens.map((t) => t.address.toLowerCase()).sort().join(',');
  return useQuery({
    queryKey: ['bridge', 'balances', chain?.id, owner?.toLowerCase(), sig],
    queryFn: () => readBalances(chain!, owner as Address, tokens),
    enabled: !!chain && chain.vmType === 'evm' && !!owner && isAddress(owner) && tokens.length > 0,
    refetchInterval: 20_000,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });
}
