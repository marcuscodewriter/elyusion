import type { Address } from 'viem';
import { api } from './api';

export interface TokenPoolSummary {
  address: string;
  name: string;
  dex: string | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24h: number | null;
}

export interface TokenInfo {
  /** address(0) for native HYPE */
  address: Address;
  /** address the markets know the token by (WHYPE for HYPE) */
  marketAddress: Address;
  native: boolean;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: number | null;
  image: string | null;
  priceUsd: number | null;
  priceChange24h: number | null;
  marketCapUsd: number | null;
  marketCapKind: 'market cap' | 'fully diluted';
  fdvUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  /** total minus what sits at the burn addresses; market cap = price × this (null for native HYPE) */
  circulatingSupply: number | null;
  /** the pool the price, and the chart, come from */
  pricePool: string | null;
  updatedAt: number;
  holders: number | null;
  topHoldersPct: number | null;
  description: string | null;
  socials: { websites: string[]; twitter: string | null; telegram: string | null; discord: string | null };
  verified: boolean;
  pools: TokenPoolSummary[];
  topPool: TokenPoolSummary | null;
  /** false while the market data sites have not picked the token up yet */
  tracked: boolean;
  /** holders and description are still loading on the server */
  partial?: boolean;
}

export interface TrendingToken {
  address: Address;
  symbol: string;
  priceUsd?: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24h: number | null;
}

/** The moving numbers of a token, pushed by the live feed. */
export type LiveTick = Pick<
  TokenInfo,
  'priceUsd' | 'priceChange24h' | 'marketCapUsd' | 'fdvUsd' | 'liquidityUsd' | 'volume24hUsd' | 'circulatingSupply' | 'pricePool' | 'updatedAt'
> & { token: string };

export type Candle = [time: number, open: number, high: number, low: number, close: number, volume: number];
export const FRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export type Frame = (typeof FRAMES)[number];

const errorOf = (e: unknown) => {
  const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error;
  return new Error(msg ?? 'Could not load market data. Try again in a moment.');
};

export async function fetchTokenInfo(token: string): Promise<TokenInfo> {
  return (await api.get<TokenInfo>(`/token/${token}`, { timeout: 25_000 }).catch((e) => Promise.reject(errorOf(e)))).data;
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

export const fmtUsd = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : `$${compact.format(n)}`);

/** Token price with enough digits for very small values ($0.0₅123 style is avoided for readability). */
export function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n >= 1) return `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 2 : 4 })}`;
  if (n === 0) return '$0';
  return `$${n.toPrecision(4).replace(/0+$/, '')}`;
}

export const fmtPct = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`);
