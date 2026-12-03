import { recoverMessageAddress, zeroAddress, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { fmtUnits } from '../format';
import type { ShieldedAccount } from './account';
import { buildConsolidate, buildShield, ensureAllowance, InsufficientShieldedBalance, NeedsConsolidation, selectInputs, submitDirect, submitRelayed, type BuiltTx } from './ops';
import { maxBeforeFee, relayerFee, type PaymentNotice, type RelayerInfo } from './relayer';
import { syncPool, type PoolSnapshot } from './sync';

/** HYPE kept in the wallet for network fees when the wallet side of a balance is used. */
export const GAS_RESERVE = 10n ** 16n;

export interface VaultCtx {
  client: PublicClient;
  account: ShieldedAccount;
  pool: PoolConfig;
  relayer: RelayerInfo | null;
  useRelayer: boolean;
  walletClient?: WalletClient;
  address?: Address;
  step: (s: string) => void;
  /** Stealth payment notice, announced by the relayer once the withdrawal lands. */
  announce?: PaymentNotice;
  /** When set, a relayed action the wallet would not otherwise sign asks the wallet to sign this summary first. */
  confirm?: Intent;
}

export interface Intent {
  title: string;
  lines: string[];
}

const viaRelayer = (ctx: VaultCtx) => ctx.useRelayer && !!ctx.relayer;

const shortEly = (a: string) => (a.length > 20 ? `${a.slice(0, 12)}…${a.slice(-6)}` : a);

export function intentMessage(intent: Intent, wallet: Address, vault: string | undefined, issuedAt: string, nonce: string): string {
  return [
    'Elyusion',
    intent.title,
    '',
    ...intent.lines,
    '',
    `Wallet: ${wallet.toLowerCase()}`,
    ...(vault ? [`Vault: ${shortEly(vault)}`] : []),
    `Issued: ${issuedAt}`,
    `Nonce: ${nonce}`,
    '',
    'Signing is free. It sends nothing on its own.',
  ].join('\n');
}

/**
 * For actions the wallet would never see (relayed, or signed with a derived key): the wallet signs a readable
 * summary first. This confirms the person means it and that the connected wallet really is the one in use now.
 */
export async function signIntent(args: {
  client: PublicClient;
  walletClient?: WalletClient;
  address?: Address;
  vault?: string;
  intent: Intent;
  step?: (s: string) => void;
}): Promise<void> {
  const { client, walletClient, address, intent } = args;
  if (!walletClient || !address) throw new Error('Connect a wallet');
  const signer = walletClient.account?.address;
  if (signer && signer.toLowerCase() !== address.toLowerCase()) throw new Error('Your wallet switched accounts. Reload the page and try again.');
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');
  const message = intentMessage(intent, address, args.vault, new Date().toISOString(), nonce);
  args.step?.('Confirm in your wallet (a free signature)…');
  const signature = await walletClient.signMessage({ account: walletClient.account ?? address, message });
  const valid =
    (await recoverMessageAddress({ message, signature }).then((a) => a.toLowerCase() === address.toLowerCase()).catch(() => false)) ||
    (await client.verifyMessage({ address, message, signature }).catch(() => false));
  if (!valid) throw new Error('That signature came from a different wallet than the one connected. Reconnect and try again.');
}

export async function confirmIntent(ctx: VaultCtx): Promise<void> {
  if (!ctx.confirm || !viaRelayer(ctx)) return;
  await signIntent({ client: ctx.client, walletClient: ctx.walletClient, address: ctx.address, vault: ctx.account.address, intent: ctx.confirm, step: ctx.step });
}

/** Relayer options for a transaction moving `amount` (empty when the wallet sends it). */
export function relayOpts(ctx: VaultCtx, amount: bigint): { relayer?: Address; fee?: bigint } {
  return viaRelayer(ctx) ? { relayer: ctx.relayer!.address, fee: relayerFee(ctx.relayer!, ctx.pool.pool, amount) } : {};
}

/** Through the relayer when chosen (nothing links it to the wallet), otherwise from the wallet. */
export async function submit(ctx: VaultCtx, built: BuiltTx): Promise<Hex> {
  if (viaRelayer(ctx)) {
    ctx.step('Sending privately…');
    return submitRelayed(ctx.client, ctx.pool, built, ctx.announce);
  }
  if (!ctx.walletClient || !ctx.address) throw new Error('Connect a wallet');
  ctx.step('Confirm in your wallet…');
  return submitDirect(ctx.client, ctx.walletClient, ctx.address, ctx.pool, built);
}

/** How many merges it takes before two notes cover `needed` (largest first). */
function mergesFor(amounts: bigint[], needed: bigint): number {
  const sorted = [...amounts].sort((a, b) => (a < b ? 1 : -1));
  let acc = 0n;
  for (let i = 0; i < sorted.length; i++) {
    acc += sorted[i]!;
    if (acc >= needed) return Math.max(0, i - 1);
  }
  return Math.max(0, sorted.length - 2);
}

/** Pieces left after a wallet top-up, which folds the two largest vault pieces into the deposit. */
function afterTopUp(notes: bigint[], deposit: bigint): bigint[] {
  const sorted = [...notes].sort((a, b) => (a < b ? 1 : -1));
  return [deposit + (sorted[0] ?? 0n) + (sorted[1] ?? 0n), ...sorted.slice(2)];
}

/**
 * Largest amount that can be sent, with the relayer fee on top, from vault pieces `notes` plus `walletUsable`.
 * Merges sent through the relayer each cost its minimum fee, so they come out of the maximum too.
 */
export function maxSpend(relayer: RelayerInfo | null | undefined, pool: PoolConfig, notes: bigint[], walletUsable = 0n): bigint {
  const total = notes.reduce((t, n) => t + n, 0n) + walletUsable;
  if (!relayer || total <= 0n) return total > 0n ? total : 0n;
  const mergeFee = relayerFee(relayer, pool.pool, 0n);
  const pieces = walletUsable > 0n ? afterTopUp(notes, walletUsable) : notes;
  for (let m = 0; m <= Math.max(0, pieces.length - 2); m++) {
    const budget = total - BigInt(m) * mergeFee;
    if (budget <= 0n) return 0n;
    const amount = maxBeforeFee(relayer, pool.pool, budget);
    if (mergesFor(pieces, amount + relayerFee(relayer, pool.pool, amount)) <= m) return amount;
  }
  return 0n;
}

/** Wallet balance usable for a pool asset (HYPE keeps a little back for network fees). */
export function usableWallet(pool: PoolConfig, wallet: bigint | undefined): bigint {
  if (!wallet) return 0n;
  if (pool.token !== zeroAddress) return wallet;
  return wallet > GAS_RESERVE ? wallet - GAS_RESERVE : 0n;
}

/**
 * Makes `needed` spendable from the vault in one proof and returns a fresh snapshot:
 *  - when the vault holds less, the difference is deposited from the wallet (`walletAvailable`), folding the two
 *    largest existing pieces into the deposit so the balance ends up in fewer pieces;
 *  - when the balance is spread over more than two pieces, they are merged automatically.
 */
export async function ensureSpendable(ctx: VaultCtx, needed: bigint, walletAvailable = 0n): Promise<PoolSnapshot> {
  const sym = ctx.pool.symbol;
  const dec = ctx.pool.decimals;
  ctx.step('Updating your balance…');
  let snap = await syncPool(ctx.client, ctx.pool, ctx.account);
  const mergeFee = viaRelayer(ctx) ? relayerFee(ctx.relayer!, ctx.pool.pool, 0n) : 0n;
  // a top-up below is a wallet transaction, which is confirmation enough
  if (snap.balance >= needed) await confirmIntent(ctx);

  if (snap.balance < needed) {
    const fold = [...snap.unspent].sort((a, b) => (a.amount < b.amount ? 1 : -1)).slice(0, 2);
    const rest = snap.unspent.filter((n) => !fold.includes(n));
    let shortfall = needed - snap.balance;
    // the deposit becomes one piece holding the folded pieces too; merges after it cost a relayer fee each
    const projected = (s: bigint) => [s + fold.reduce((t, n) => t + n.amount, 0n), ...rest.map((n) => n.amount)];
    shortfall += BigInt(mergesFor(projected(shortfall), needed)) * mergeFee;
    if (shortfall > walletAvailable) {
      throw new Error(`Not enough ${sym}. This needs ${fmtUnits(needed, dec, 6)} ${sym} and you have ${fmtUnits(snap.balance + walletAvailable, dec, 6)} ${sym} in total (wallet and vault).`);
    }
    if (!ctx.walletClient || !ctx.address) throw new Error('Connect a wallet');
    if (ctx.pool.token !== zeroAddress) {
      ctx.step(`Allow the vault to use ${sym} from your wallet…`);
      await ensureAllowance(ctx.client, ctx.walletClient, ctx.pool.token, ctx.address, ctx.pool.pool, shortfall);
    }
    ctx.step(`Moving ${fmtUnits(shortfall, dec, 6)} ${sym} from your wallet into your vault… (a few seconds)`);
    const built = await buildShield(snap, ctx.account, shortfall, fold);
    ctx.step(`Confirm moving ${fmtUnits(shortfall, dec, 6)} ${sym} into your vault…`);
    await submitDirect(ctx.client, ctx.walletClient, ctx.address, ctx.pool, built);
    ctx.step('Updating your balance…');
    snap = await syncPool(ctx.client, ctx.pool, ctx.account);
  }

  for (let round = 1; round <= 12; round++) {
    try {
      selectInputs(snap.unspent, needed);
      return snap;
    } catch (e) {
      if (e instanceof InsufficientShieldedBalance && round > 1 && mergeFee > 0n) {
        throw new Error(`Combining your balance cost ${fmtUnits(BigInt(round - 1) * mergeFee, dec, 6)} ${sym} in delivery fees, so ${fmtUnits(snap.balance, dec, 6)} ${sym} is left in your vault. Press Max again and retry.`);
      }
      if (!(e instanceof NeedsConsolidation)) throw e;
    }
    ctx.step(`Combining your balance into fewer pieces (step ${round})… (a few seconds)`);
    const built = await buildConsolidate(snap, ctx.account, viaRelayer(ctx) ? { relayer: ctx.relayer!.address, fee: mergeFee } : {});
    await submit(ctx, built);
    snap = await syncPool(ctx.client, ctx.pool, ctx.account);
  }
  throw new NeedsConsolidation();
}

/** Gross withdrawal that leaves exactly `net` after the pool's protocol fee. */
export function grossForNet(net: bigint, protocolFeeBps: bigint): bigint {
  if (protocolFeeBps === 0n) return net;
  let gross = (net * 10_000n + (10_000n - protocolFeeBps) - 1n) / (10_000n - protocolFeeBps);
  while (gross - (gross * protocolFeeBps) / 10_000n < net) gross++;
  return gross;
}
