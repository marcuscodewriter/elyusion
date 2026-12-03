import type { Address, Hex, PublicClient, WalletClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { fmtUnits } from '../format';
import type { ShieldedAccount } from './account';
import { ensureSpendable, relayOpts, submit, type Intent, type VaultCtx } from './flow';
import { buildSwap, buildUnshield, quoteSwap, type SwapQuote } from './ops';
import { poolLimits, type PoolLimits } from './pools';
import { maxBeforeFee, relayerFee, type RelayerInfo } from './relayer';
import { syncPool, type PoolSnapshot } from './sync';
import type { Utxo } from './notes';

/** Where the bought tokens end up: back in the wallet, or kept in the vault (the private option). */
export type Delivery = 'wallet' | 'vault';

export interface TradePlan {
  poolIn: PoolConfig;
  poolOut: PoolConfig;
  amountIn: bigint;
  slippageBps: bigint;
  delivery: Delivery;
  /** relayer fee for the swap, paid from the vault on top of `amountIn` */
  swapFee: bigint;
  protocolFeeIn: bigint;
  quote: SwapQuote;
  /** credited to the vault by the swap */
  minOut: bigint;
  /** wallet delivery: withdrawal size (before the output pool's protocol fee) and its relayer fee */
  withdrawAmount: bigint;
  withdrawFee: bigint;
  protocolFeeOut: bigint;
  /** least the user ends up with (in the wallet or the vault) */
  receiveMin: bigint;
  /** what the user ends up with at the quoted price */
  receiveExpected: bigint;
  limitsIn: PoolLimits;
  limitsOut: PoolLimits;
}

export interface TradeCtx {
  client: PublicClient;
  walletClient?: WalletClient;
  address?: Address;
  account: ShieldedAccount;
  relayer: RelayerInfo;
  step: (s: string) => void;
  /** Signed by the wallet first when the whole trade is paid from the vault (see `confirmIntent`). */
  confirm?: Intent;
}

export interface TradeResult {
  swapHash: Hex;
  withdrawHash?: Hex;
  delivery: Delivery;
  /** least amount delivered (exact for vault delivery) */
  received: bigint;
}

/** The swap went through but sending the tokens on to the wallet did not: they are safe in the vault. */
export class DeliveryError extends Error {
  constructor(
    readonly swapHash: Hex,
    readonly pool: PoolConfig,
    readonly amount: bigint,
    cause: unknown,
  ) {
    super(
      `Your trade went through and ${fmtUnits(amount, pool.decimals, 6)} ${pool.symbol} is safe in your vault, but sending it on to your wallet did not finish (${cause instanceof Error ? cause.message : String(cause)}). Withdraw it from the vault whenever you like.`,
    );
    this.name = 'DeliveryError';
  }
}

const bps = (amount: bigint, b: bigint) => (amount * b) / 10_000n;

/** Prices a private trade of `amountIn` (taken from vault + wallet) from `poolIn` to `poolOut`, with every fee spelled out. */
export async function planTrade(args: {
  client: PublicClient;
  relayer: RelayerInfo;
  poolIn: PoolConfig;
  poolOut: PoolConfig;
  amountIn: bigint;
  slippageBps: bigint;
  delivery: Delivery;
  limitsIn?: PoolLimits;
  limitsOut?: PoolLimits;
}): Promise<TradePlan> {
  const { client, relayer, poolIn, poolOut, amountIn, slippageBps, delivery } = args;
  if (amountIn <= 0n) throw new Error('Enter an amount');
  const [limitsIn, limitsOut] = await Promise.all([args.limitsIn ?? poolLimits(client, poolIn), args.limitsOut ?? poolLimits(client, poolOut)]);
  if (limitsOut.depositsPaused) throw new Error(`${poolOut.symbol} is not accepting trades right now`);
  const protocolFeeIn = bps(amountIn, limitsIn.protocolFeeBps);
  const quote = await quoteSwap(client, poolIn, poolOut, amountIn - protocolFeeIn);
  const minOut = bps(quote.amountOut, 10_000n - slippageBps);
  if (minOut > limitsOut.depositLimit) throw new Error(`This trade is larger than the ${poolOut.symbol} vault accepts in one go (${fmtUnits(limitsOut.depositLimit, poolOut.decimals)}). Try a smaller amount.`);
  const swapFee = relayerFee(relayer, poolIn.pool, amountIn);

  let withdrawAmount = 0n;
  let withdrawFee = 0n;
  let protocolFeeOut = 0n;
  let receiveMin = minOut;
  let receiveExpected = quote.amountOut;
  if (delivery === 'wallet') {
    withdrawAmount = maxBeforeFee(relayer, poolOut.pool, minOut);
    withdrawFee = relayerFee(relayer, poolOut.pool, withdrawAmount);
    protocolFeeOut = bps(withdrawAmount, limitsOut.protocolFeeBps);
    receiveMin = withdrawAmount - protocolFeeOut;
    // the swap's surplus above the minimum is paid straight to the wallet
    receiveExpected = receiveMin + (quote.amountOut - minOut);
    if (receiveMin <= 0n) throw new Error('This amount is too small to cover the fees');
  }
  return { poolIn, poolOut, amountIn, slippageBps, delivery, swapFee, protocolFeeIn, quote, minOut, withdrawAmount, withdrawFee, protocolFeeOut, receiveMin, receiveExpected, limitsIn, limitsOut };
}

/** Polls the vault until `note` (just created by a transaction) shows up as spendable. */
async function waitForNote(client: PublicClient, pool: PoolConfig, account: ShieldedAccount, note: Utxo | undefined): Promise<PoolSnapshot> {
  const want = note?.commitment;
  let snap = await syncPool(client, pool, account);
  for (let i = 0; i < 30; i++) {
    if (want === undefined || snap.unspent.some((n) => n.commitment === want)) return snap;
    await new Promise((r) => setTimeout(r, 2000));
    snap = await syncPool(client, pool, account);
  }
  throw new Error('the vault has not picked up the new balance yet');
}

/**
 * Runs a private trade:
 *  1. whatever the vault lacks of `amountIn` is moved in from the wallet (`walletAvailable`);
 *  2. the relayer sends the private swap, crediting the vault's `poolOut` balance;
 *  3. for wallet delivery, the relayer then withdraws exactly that amount to the wallet.
 * The price is fetched again right before the swap; the minimum is never lower than the plan's.
 */
export async function executeTrade(ctx: TradeCtx, plan: TradePlan, walletAvailable: bigint): Promise<TradeResult> {
  const { poolIn, poolOut, amountIn, slippageBps, delivery } = plan;
  if (delivery === 'wallet' && !ctx.address) throw new Error('Connect a wallet');
  const inCtx: VaultCtx = { client: ctx.client, account: ctx.account, pool: poolIn, relayer: ctx.relayer, useRelayer: true, walletClient: ctx.walletClient, address: ctx.address, step: ctx.step, confirm: ctx.confirm };
  const opts = relayOpts(inCtx, amountIn);
  const snapIn = await ensureSpendable(inCtx, amountIn + (opts.fee ?? 0n), walletAvailable);
  const snapOut = await syncPool(ctx.client, poolOut, ctx.account);

  ctx.step('Getting the latest price…');
  const fresh = await quoteSwap(ctx.client, poolIn, poolOut, amountIn - plan.protocolFeeIn);
  if (fresh.amountOut < plan.minOut) throw new Error('The price moved past your price protection since the quote. Check the new price and try again.');
  // the planned minimum stays, so the withdrawal below matches what the user approved; extra fill is surplus
  ctx.step('Preparing your private trade… (a few seconds)');
  const built = await buildSwap({
    snapIn,
    snapOut,
    account: ctx.account,
    amountIn,
    minOut: plan.minOut,
    quote: fresh,
    slippageBps,
    opts,
    surplusTo: delivery === 'wallet' ? ctx.address : undefined,
  });
  const swapHash = await submit(inCtx, built);
  if (delivery === 'vault') return { swapHash, delivery, received: plan.minOut };

  const outCtx: VaultCtx = { ...inCtx, pool: poolOut };
  try {
    ctx.step(`Sending ${poolOut.symbol} to your wallet…`);
    const snap = await waitForNote(ctx.client, poolOut, ctx.account, built.newOwnedNotes[0]);
    const unshield = await buildUnshield(snap, ctx.account, ctx.address!, plan.withdrawAmount, { relayer: ctx.relayer.address, fee: plan.withdrawFee });
    const withdrawHash = await submit(outCtx, unshield);
    return { swapHash, withdrawHash, delivery, received: plan.receiveMin };
  } catch (e) {
    throw new DeliveryError(swapHash, poolOut, plan.minOut, e);
  }
}
