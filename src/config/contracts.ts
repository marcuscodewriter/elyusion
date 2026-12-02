import type { Address } from 'viem';
import { zeroAddress, isAddress } from 'viem';
import deployments from './deployments.json';
import { env } from './env';
import { activeChain } from './chains';

export interface PoolConfig {
  symbol: string;
  name: string;
  /** address(0) for native HYPE */
  token: Address;
  decimals: number;
  pool: Address;
}

export interface ContractConfig {
  stealth?: Address;
  /** legacy private swap router (Uniswap V2 only) */
  swapRouter?: Address;
  /** private swap router that routes through the DEX aggregator */
  aggregatorRouter?: Address;
  /** opens (and registers) the shielded pool for any ERC-20 */
  poolFactory?: Address;
  feeSettler?: Address;
  pools: PoolConfig[];
  whype: Address;
  v2Router: Address;
  v2Factory: Address;
  usdc: Address;
  startBlock: number;
}

// Known Elysium mainnet infrastructure (used as defaults when nothing else is configured).
const ELYSIUM_INFRA = {
  whype: '0xbA876237B0F021A6c6D852d6c26E107997cC5E81',
  v2Router: '0xE783DE89a7F0408687f051e3E6D0BEb62719EbAd',
  v2Factory: '0xBbBcC62853a5fA27b93d6Bab3E6F7ce841E25Df2',
  usdc: '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65',
} as const;

type DeploymentRecord = {
  startBlock?: number;
  contracts?: Record<string, string>;
  infra?: Partial<Record<'whype' | 'v2Router' | 'v2Factory' | 'usdc', string>>;
  pools?: PoolConfig[];
};

const pick = (override: string, fallback?: string): Address | undefined => {
  const v = override || fallback;
  return v && isAddress(v) ? (v as Address) : undefined;
};

export function loadContracts(chainId: number = activeChain.id): ContractConfig {
  const d = ((deployments as Record<string, DeploymentRecord>)[String(chainId)] ?? {}) as DeploymentRecord;
  const c = d.contracts ?? {};
  const a = env.addresses;

  const infra = {
    whype: pick(a.whype, d.infra?.whype) ?? (chainId === 99901 ? ELYSIUM_INFRA.whype : zeroAddress),
    v2Router: pick(a.v2Router, d.infra?.v2Router) ?? (chainId === 99901 ? ELYSIUM_INFRA.v2Router : zeroAddress),
    v2Factory: pick(a.v2Factory, d.infra?.v2Factory) ?? (chainId === 99901 ? ELYSIUM_INFRA.v2Factory : zeroAddress),
    usdc: pick(a.usdc, d.infra?.usdc) ?? (chainId === 99901 ? ELYSIUM_INFRA.usdc : zeroAddress),
  } as Record<'whype' | 'v2Router' | 'v2Factory' | 'usdc', Address>;

  // Pools: start from the deployment record, then let env override the two standard pools.
  const pools: PoolConfig[] = (d.pools ?? []).map((p) => ({ ...p }));
  const override = (symbol: string, name: string, token: Address, decimals: number, addr: string) => {
    const a2 = pick(addr);
    if (!a2) return;
    const existing = pools.find((p) => p.symbol === symbol);
    if (existing) existing.pool = a2;
    else pools.push({ symbol, name, token, decimals, pool: a2 });
  };
  override('HYPE', 'HYPE', zeroAddress, 18, a.hypePool);
  override('USDC', 'USD Coin', infra.usdc, 6, a.usdcPool);

  return {
    stealth: pick(a.stealth, c.ElyusionStealth),
    swapRouter: pick(a.swapRouter, c.ElyusionPrivateSwapRouter),
    aggregatorRouter: pick(a.aggregatorRouter, c.ElyusionAggregatorSwapRouter),
    poolFactory: pick(a.poolFactory, c.ElyusionPoolFactory),
    feeSettler: pick(c.ElyusionFeeSettler),
    pools,
    ...infra,
    startBlock: env.startBlock || d.startBlock || 0,
  };
}

export const contracts = loadContracts();

export const hasPrivacyLayer = contracts.pools.length > 0;
