import { erc20Abi, zeroAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { PoolConfig } from '../../src/config/contracts';
import { contracts } from '../../src/config/contracts';
import { deriveAccount, type ShieldedAccount } from '../../src/lib/shielded/account';
import { ACCOUNT_SIGN_MESSAGE } from '../../src/lib/shielded/constants';
import { initPoseidon } from '../../src/lib/shielded/poseidon';
import { ensureSpendable, maxSpend, submit, type VaultCtx } from '../../src/lib/shielded/flow';
import { buildUnshield } from '../../src/lib/shielded/ops';
import { findPool, hypePool } from '../../src/lib/shielded/pools';
import { getRelayerInfo, relayerFee, type RelayerInfo } from '../../src/lib/shielded/relayer';
import { syncPool } from '../../src/lib/shielded/sync';
import type { BotUser } from './store';
import { trades } from './store';
import { publicClient, walletFor } from './wallet';

const accounts = new Map<number, ShieldedAccount>();

/** The same vault the website opens for this wallet: derived from the wallet's signature of the fixed unlock message. */
export async function vaultAccount(user: BotUser, key: Hex): Promise<ShieldedAccount> {
  const hit = accounts.get(user.id);
  if (hit) return hit;
  await initPoseidon();
  const signature = await privateKeyToAccount(key).signMessage({ message: ACCOUNT_SIGN_MESSAGE });
  const acct = deriveAccount(signature);
  accounts.set(user.id, acct);
  return acct;
}

export const forgetVault = (userId: number) => accounts.delete(userId);

let relayerCache: { at: number; info: RelayerInfo | null } = { at: 0, info: null };

export async function relayer(): Promise<RelayerInfo> {
  if (!relayerCache.info || Date.now() - relayerCache.at > 60_000) relayerCache = { at: Date.now(), info: await getRelayerInfo() };
  if (!relayerCache.info) throw new Error('Private trading is offline for a moment. Your funds are safe; try again shortly.');
  return relayerCache.info;
}

/** Pools this user has touched: HYPE, the listed pools and every token they traded. */
async function userPools(userId: number): Promise<PoolConfig[]> {
  const list = [...contracts.pools];
  const tokens = new Set(trades.values().filter((t) => t.userId === userId).map((t) => t.token.toLowerCase()));
  for (const t of tokens) {
    if (list.some((p) => p.token.toLowerCase() === t)) continue;
    const p = await findPool(publicClient, t).catch(() => undefined);
    if (p) list.push(p);
  }
  return list;
}

export interface VaultBalance {
  pool: PoolConfig;
  balance: bigint;
  /** what can be withdrawn after the relayer fee */
  withdrawable: bigint;
}

export async function vaultBalances(user: BotUser): Promise<VaultBalance[]> {
  const { key } = walletFor(user);
  const account = await vaultAccount(user, key);
  const r = await relayer();
  const pools = await userPools(user.id);
  const out: VaultBalance[] = [];
  for (const pool of pools) {
    const snap = await syncPool(publicClient, pool, account).catch(() => undefined);
    if (!snap || snap.balance === 0n) continue;
    out.push({ pool, balance: snap.balance, withdrawable: maxSpend(r, pool, snap.unspent.map((n) => n.amount)) });
  }
  return out;
}

/** Withdraws everything withdrawable in `pool` to the bot wallet, sent by the relayer. */
export async function withdrawAll(user: BotUser, poolAddress: Address, step: (s: string) => void): Promise<Hex> {
  const { key, client, address } = walletFor(user);
  const account = await vaultAccount(user, key);
  const r = await relayer();
  const pool = (await userPools(user.id)).find((p) => p.pool.toLowerCase() === poolAddress.toLowerCase());
  if (!pool) throw new Error('That vault balance was not found');
  const ctx: VaultCtx = { client: publicClient, account, pool, relayer: r, useRelayer: true, walletClient: client, address, step };
  step('Updating your vault balance…');
  let snap = await syncPool(publicClient, pool, account);
  const amount = maxSpend(r, pool, snap.unspent.map((n) => n.amount));
  if (amount <= 0n) throw new Error('Nothing to withdraw (the balance is smaller than the delivery fee)');
  const fee = relayerFee(r, pool.pool, amount);
  // merges pieces first when the balance is spread out
  snap = await ensureSpendable(ctx, amount + fee, 0n);
  step('Preparing the withdrawal… (a few seconds)');
  const built = await buildUnshield(snap, account, address, amount, { relayer: r.address, fee });
  return submit(ctx, built);
}

/** Wallet balances of HYPE and one token. */
export async function walletBalances(address: Address, token?: Address) {
  const hype = await publicClient.getBalance({ address });
  const tok = token && token !== zeroAddress ? await publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [address] }) : 0n;
  return { hype, token: tok };
}

export { hypePool };
