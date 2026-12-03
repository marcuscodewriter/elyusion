import { erc20Abi, getAddress, isAddress, zeroAddress, type Address, type PublicClient, type WalletClient } from 'viem';
import { poolFactoryAbi, shieldedPoolAbi } from '../../abi';
import { contracts, type PoolConfig } from '../../config/contracts';

/** Vault pool for native HYPE (the side every trade starts or ends on). */
export function hypePool(): PoolConfig | undefined {
  return contracts.pools.find((p) => p.token === zeroAddress);
}

async function tokenMeta(client: PublicClient, token: Address) {
  const read = (functionName: 'symbol' | 'name' | 'decimals') => client.readContract({ address: token, abi: erc20Abi, functionName });
  const [symbol, name, decimals] = await Promise.all([read('symbol').catch(() => 'TOKEN'), read('name').catch(() => 'Token'), read('decimals')]);
  return { symbol: String(symbol).slice(0, 12), name: String(name), decimals: Number(decimals) };
}

/** Vault pool for `token`, or undefined when nobody has opened one yet. */
export async function findPool(client: PublicClient, tokenInput: string, known: PoolConfig[] = contracts.pools): Promise<PoolConfig | undefined> {
  if (!isAddress(tokenInput)) throw new Error('That is not a valid token address');
  const token = getAddress(tokenInput);
  const listed = known.find((p) => p.token.toLowerCase() === token.toLowerCase());
  if (listed) return listed;
  if (!contracts.poolFactory) return undefined;
  const pool = await client.readContract({ address: contracts.poolFactory, abi: poolFactoryAbi, functionName: 'poolFor', args: [token] });
  if (pool === zeroAddress) return undefined;
  return { ...(await tokenMeta(client, token)), token, pool };
}

/** Opens the vault pool for `token` from the wallet (one transaction, anyone may do it). */
export async function openPool(client: PublicClient, walletClient: WalletClient, owner: Address, token: Address): Promise<PoolConfig> {
  const factory = contracts.poolFactory;
  if (!factory) throw new Error('Trading new tokens is not available yet');
  const { request } = await client.simulateContract({ account: owner, address: factory, abi: poolFactoryAbi, functionName: 'createPool', args: [token] });
  const hash = await walletClient.writeContract({ ...request, account: walletClient.account ?? owner, chain: walletClient.chain });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('Opening the vault for this token did not go through');
  const cfg = await findPool(client, token);
  if (!cfg) throw new Error('Opening the vault for this token did not go through. Please try again.');
  return cfg;
}

export interface PoolLimits {
  protocolFeeBps: bigint;
  depositLimit: bigint;
  depositsPaused: boolean;
}

export async function poolLimits(client: PublicClient, pool: PoolConfig): Promise<PoolLimits> {
  const read = (functionName: 'protocolFeeBps' | 'depositLimit' | 'depositsPaused') =>
    client.readContract({ address: pool.pool, abi: shieldedPoolAbi, functionName } as never) as Promise<unknown>;
  const [protocolFeeBps, depositLimit, depositsPaused] = await Promise.all([read('protocolFeeBps'), read('depositLimit'), read('depositsPaused')]);
  return { protocolFeeBps: protocolFeeBps as bigint, depositLimit: depositLimit as bigint, depositsPaused: depositsPaused as boolean };
}
