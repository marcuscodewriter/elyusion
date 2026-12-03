import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { withLatestTick } from './live';
import { fetchTokenInfo, type Candle, type Frame, type TrendingToken } from './market';

export * from './market';

export function useTokenInfo(token?: string) {
  return useQuery({
    queryKey: ['token', token?.toLowerCase()],
    queryFn: async () => withLatestTick(await fetchTokenInfo(token!), token!),
    enabled: !!token,
    staleTime: 30_000,
    // prices arrive over the live feed; this refresh is for holders, links and as a fallback if the feed drops
    refetchInterval: (q) => (q.state.data?.partial ? 5_000 : 60_000),
    retry: 2,
    retryDelay: (n) => 1_500 * (n + 1),
  });
}

export interface CandleData {
  candles: Candle[];
  pool: string | null;
  /** seconds per candle */
  bucket?: number;
}

export function useCandles(token: string | undefined, frame: Frame) {
  return useQuery({
    queryKey: ['candles', token?.toLowerCase(), frame],
    queryFn: async () => (await api.get<CandleData>(`/token/${token}/candles`, { params: { frame }, timeout: 30_000 })).data,
    enabled: !!token,
    staleTime: 20_000,
    refetchInterval: frame === '1m' || frame === '5m' ? 30_000 : 120_000,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === token?.toLowerCase() ? prev : undefined),
    retry: 3,
    retryDelay: (n) => 4_000 * (n + 1),
  });
}

export function useTrending() {
  return useQuery({ queryKey: ['trending'], queryFn: async () => (await api.get<TrendingToken[]>('/token/trending', { timeout: 25_000 })).data, staleTime: 120_000, retry: 2, retryDelay: 5_000 });
}
