import {
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateSwapRouterAbi, shieldedPoolAbi, v2RouterAbi } from '../../abi';
import { contracts, type PoolConfig } from '../../config/contracts';
import { parseAddress, type ShieldedAccount } from './account';
import { Utxo, encryptNote } from './notes';
import { EXT_DATA_COMPONENTS, PROOF_COMPONENTS, proveTransaction, type ExtData, type ProofArgs } from './prover';
import { submitToRelayer, type PaymentNotice } from './relayer';
import { api } from '../api';
import type { PoolSnapshot } from './sync';

export interface BuiltTx {
  args: ProofArgs;
  ext: ExtData;
  /** native value to attach (deposits into the HYPE pool) */
  value: bigint;
  /** notes created by this transaction that belong to the account (for UI feedback) */
  newOwnedNotes: Utxo[];
  /** the account's notes this transaction spends (marked spent locally once it lands) */
  spends: Utxo[];
}

export class InsufficientShieldedBalance extends Error {
  constructor(public needed: bigint, public available: bigint) {
    super('Not enough private balance for this amount.');
  }
}
export class NeedsConsolidation extends Error {
  constructor() {
    super('Your private balance is split into too many pieces for this amount.');
  }
}

/** Picks at most two unspent notes whose sum covers `needed`. */
export function selectInputs(unspent: Utxo[], needed: bigint): Utxo[] {
  const total = unspent.reduce((s, n) => s + n.amount, 0n);
  if (total < needed) throw new InsufficientShieldedBalance(needed, total);
  const sorted = [...unspent].sort((a, b) => (a.amount < b.amount ? 1 : -1)); // largest first
  const single = [...sorted].reverse().find((n) => n.amount >= needed); // smallest note that is enough
  if (single) return [single];
  if (sorted.length >= 2 && sorted[0]!.amount + sorted[1]!.amount >= needed) return [sorted[0]!, sorted[1]!];
  throw new NeedsConsolidation();
}

const ZERO_EXT = { recipient: zeroAddress, relayer: zeroAddress, fee: 0n, data: '0x' as Hex };

function selfNote(account: ShieldedAccount, amount: bigint): { note: Utxo; enc: Hex } {
  const note = new Utxo({ amount, publicKey: account.publicKey, privateKey: account.privateKey });
  return { note, enc: encryptNote(account.encPublic, amount, note.blinding) };
}

// ------------------------------------------------------------------------------------------------
// Builders
// ------------------------------------------------------------------------------------------------

/**
 * Deposit `amount` of the pool asset into the shielded pool. Up to two existing notes can be folded into the
 * new one in the same proof, so the balance ends up in fewer pieces at no extra cost.
 */
export async function buildShield(snap: PoolSnapshot, account: ShieldedAccount, amount: bigint, fold: Utxo[] = []): Promise<BuiltTx> {
  const inputs = fold.slice(0, 2);
  const out = selfNote(account, amount + inputs.reduce((s, n) => s + n.amount, 0n));
  const ext: ExtData = { ...ZERO_EXT, extAmount: amount, encryptedOutput1: out.enc, encryptedOutput2: '0x' };
  const { args } = await proveTransaction({ tree: snap.tree, inputs, outputs: [out.note], ext });
  return { args, ext, value: snap.pool.token === zeroAddress ? amount : 0n, newOwnedNotes: [out.note], spends: inputs };
}

export interface RelayOpts {
  relayer?: Address;
  fee?: bigint;
}

/** Private transfer to another shielded address (or to yourself). `fee` is paid to the relayer. */
export async function buildTransfer(
  snap: PoolSnapshot,
  account: ShieldedAccount,
  toAddress: string,
  amount: bigint,
  opts: RelayOpts = {},
): Promise<BuiltTx> {
  const to = parseAddress(toAddress);
  if (!to) throw new Error('That is not a valid private address (it should start with "ely1")');
  const fee = opts.fee ?? 0n;
  const inputs = selectInputs(snap.unspent, amount + fee);
  const sum = inputs.reduce((s, n) => s + n.amount, 0n);
  const change = sum - amount - fee;

  const recipientNote = new Utxo({ amount, publicKey: to.publicKey });
  const outputs: Utxo[] = [recipientNote];
  const enc1 = encryptNote(to.encPublic, amount, recipientNote.blinding);
  let enc2: Hex = '0x';
  const owned: Utxo[] = [];
  if (change > 0n) {
    const c = selfNote(account, change);
    outputs.push(c.note);
    enc2 = c.enc;
    owned.push(c.note);
  }
  if (to.publicKey === account.publicKey) owned.push(recipientNote);

  const ext: ExtData = {
    recipient: zeroAddress,
    extAmount: 0n,
    relayer: opts.relayer ?? zeroAddress,
    fee,
    data: '0x',
    encryptedOutput1: enc1,
    encryptedOutput2: enc2,
  };
  const { args } = await proveTransaction({ tree: snap.tree, inputs, outputs, ext });
  return { args, ext, value: 0n, newOwnedNotes: owned, spends: inputs };
}

/** Withdraw `amount` (before the protocol fee) to a public address. */
export async function buildUnshield(
  snap: PoolSnapshot,
  account: ShieldedAccount,
  recipient: Address,
  amount: bigint,
  opts: RelayOpts = {},
): Promise<BuiltTx> {
  const fee = opts.fee ?? 0n;
  const inputs = selectInputs(snap.unspent, amount + fee);
  const change = inputs.reduce((s, n) => s + n.amount, 0n) - amount - fee;
  const outputs: Utxo[] = [];
  let enc1: Hex = '0x';
  const owned: Utxo[] = [];
  if (change > 0n) {
    const c = selfNote(account, change);
    outputs.push(c.note);
    enc1 = c.enc;
    owned.push(c.note);
  }
  const ext: ExtData = {
    recipient,
    extAmount: -amount,
    relayer: opts.relayer ?? zeroAddress,
    fee,
    data: '0x',
    encryptedOutput1: enc1,
    encryptedOutput2: '0x',
  };
  const { args } = await proveTransaction({ tree: snap.tree, inputs, outputs, ext });
  return { args, ext, value: 0n, newOwnedNotes: owned, spends: inputs };
}

/** Merge the two largest notes into one so that larger amounts can be spent. `fee` goes to the relayer, if one sends it. */
export async function buildConsolidate(snap: PoolSnapshot, account: ShieldedAccount, opts: RelayOpts = {}): Promise<BuiltTx> {
  const sorted = [...snap.unspent].sort((a, b) => (a.amount < b.amount ? 1 : -1));
  if (sorted.length < 2) throw new Error('Your balance is already combined.');
  const fee = opts.fee ?? 0n;
  const inputs = [sorted[0]!, sorted[1]!];
  const total = inputs[0]!.amount + inputs[1]!.amount;
  if (total <= fee) throw new Error('These pieces are too small to combine.');
  const out = selfNote(account, total - fee);
  const ext: ExtData = { ...ZERO_EXT, relayer: opts.relayer ?? zeroAddress, fee, extAmount: 0n, encryptedOutput1: out.enc, encryptedOutput2: '0x' };
  const { args } = await proveTransaction({ tree: snap.tree, inputs, outputs: [out.note], ext });
  return { args, ext, value: 0n, newOwnedNotes: [out.note], spends: inputs };
}

export interface SwapQuote {
  /** expected output for the routed amount */
  amountOut: bigint;
  /** where the liquidity comes from, for display */
  sources: string[];
  /** Uniswap V2 path (legacy router) */
  path?: Address[];
  /** aggregator route, turned into calldata right before the swap */
  route?: unknown;
}

const NO_ROUTE = 'No market can fill this swap right now. Try a smaller amount or another token.';

/** Private swaps go through the aggregator router when it is deployed, otherwise through the Uniswap V2 router. */
export const swapMode = (): 'aggregator' | 'v2' | null => (contracts.aggregatorRouter ? 'aggregator' : contracts.swapRouter ? 'v2' : null);

/** Best route for `amountIn` (net of the input pool's protocol fee). */
export async function quoteSwap(client: PublicClient, tokenIn: PoolConfig, tokenOut: PoolConfig, amountIn: bigint): Promise<SwapQuote> {
  if (swapMode() === 'aggregator') {
    const { data } = await api
      .get<{ amountOut: string; sources: string[]; routeSummary: unknown }>('/swap/quote', { params: { tokenIn: tokenIn.token, tokenOut: tokenOut.token, amountIn: amountIn.toString() }, timeout: 20_000 })
      .catch((e) => {
        throw new Error(e?.response?.data?.error ?? 'Could not get a price right now. Try again in a moment.');
      });
    const amountOut = BigInt(data.amountOut);
    if (amountOut <= 0n) throw new Error(NO_ROUTE);
    return { amountOut, sources: data.sources ?? [], route: data.routeSummary };
  }
  const a = tokenIn.token === zeroAddress ? contracts.whype : tokenIn.token;
  const b = tokenOut.token === zeroAddress ? contracts.whype : tokenOut.token;
  const candidates: Address[][] = [[a, b]];
  if (a.toLowerCase() !== contracts.whype.toLowerCase() && b.toLowerCase() !== contracts.whype.toLowerCase()) {
    candidates.push([a, contracts.whype, b]);
  }
  let best: SwapQuote | undefined;
  for (const path of candidates) {
    try {
      const amounts = (await client.readContract({
        address: contracts.v2Router,
        abi: v2RouterAbi,
        functionName: 'getAmountsOut',
        args: [amountIn, path],
      })) as readonly bigint[];
      const out = amounts[amounts.length - 1]!;
      if (!best || out > best.amountOut) best = { path, amountOut: out, sources: ['uniswap-v2'] };
    } catch {
      /* pair missing on this route */
    }
  }
  if (!best || best.amountOut === 0n) throw new Error(NO_ROUTE);
  return best;
}

const PROOF_PARAM = { name: 'proofOut', type: 'tuple', components: PROOF_COMPONENTS } as const;
const EXT_PARAM = { name: 'extOut', type: 'tuple', components: EXT_DATA_COMPONENTS } as const;

/**
 * Private swap: withdraw from `snapIn`, swap, and re-shield the output in `snapOut`, atomically.
 * @param amountIn gross amount leaving the input pool (the pool's protocol fee is taken from it)
 * @param minOut   amount that will be credited to your shielded balance in the output pool
 */
export async function buildSwap(args: {
  snapIn: PoolSnapshot;
  snapOut: PoolSnapshot;
  account: ShieldedAccount;
  amountIn: bigint;
  minOut: bigint;
  quote: SwapQuote;
  slippageBps: bigint;
  deadlineSeconds?: number;
  opts?: RelayOpts;
  /** receives anything filled above `minOut` (zero sends it to the treasury) */
  surplusTo?: Address;
}): Promise<BuiltTx> {
  const { snapIn, snapOut, account, amountIn, minOut, quote } = args;
  const mode = swapMode();
  const router = mode === 'aggregator' ? contracts.aggregatorRouter! : contracts.swapRouter;
  if (!router) throw new Error('Private swaps are not available yet');
  const fee = args.opts?.fee ?? 0n;
  const surplusTo = args.surplusTo ?? zeroAddress;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + (args.deadlineSeconds ?? 20 * 60));

  // 1) deposit proof for the output pool (generated first; its hash is committed inside the input proof)
  const out = selfNote(account, minOut);
  const extOut: ExtData = { ...ZERO_EXT, extAmount: minOut, encryptedOutput1: out.enc, encryptedOutput2: '0x' };
  const proofOut = await proveTransaction({ tree: snapOut.tree, inputs: [], outputs: [out.note], ext: extOut });

  // 2) swap parameters, executed by the router in the middle of the input pool's `transact`
  let encoded: Hex;
  if (mode === 'aggregator') {
    const { data: call } = await api
      .post<{ to: Address; data: Hex }>('/swap/build', { routeSummary: quote.route, account: router, slippageBps: Number(args.slippageBps) }, { timeout: 20_000 })
      .catch((e) => {
        throw new Error(e?.response?.data?.error ?? 'Could not prepare the swap right now. Try again in a moment.');
      });
    encoded = encodeAbiParameters(
      [
        {
          type: 'tuple',
          components: [
            { name: 'target', type: 'address' },
            { name: 'callData', type: 'bytes' },
            { name: 'surplusTo', type: 'address' },
            { name: 'deadline', type: 'uint256' },
            { name: 'poolOut', type: 'address' },
            PROOF_PARAM,
            EXT_PARAM,
          ],
        },
      ],
      [{ target: call.to, callData: call.data, surplusTo, deadline, poolOut: snapOut.pool.pool, proofOut: proofOut.args, extOut }],
    );
  } else {
    if (!quote.path) throw new Error(NO_ROUTE);
    encoded = encodeAbiParameters(
      [
        {
          type: 'tuple',
          components: [{ name: 'path', type: 'address[]' }, { name: 'surplusTo', type: 'address' }, { name: 'deadline', type: 'uint256' }, { name: 'poolOut', type: 'address' }, PROOF_PARAM, EXT_PARAM],
        },
      ],
      [{ path: quote.path, surplusTo, deadline, poolOut: snapOut.pool.pool, proofOut: proofOut.args, extOut }],
    );
  }
  const data = encodeFunctionData({ abi: privateSwapRouterAbi, functionName: 'onShieldedWithdraw', args: [encoded] });

  // 3) withdrawal proof from the input pool, paying the router
  const inputs = selectInputs(snapIn.unspent, amountIn + fee);
  const change = inputs.reduce((s, n) => s + n.amount, 0n) - amountIn - fee;
  const outputs: Utxo[] = [];
  let enc1: Hex = '0x';
  const owned: Utxo[] = [out.note];
  if (change > 0n) {
    const c = selfNote(account, change);
    outputs.push(c.note);
    enc1 = c.enc;
    owned.push(c.note);
  }
  const ext: ExtData = {
    recipient: router,
    extAmount: -amountIn,
    relayer: args.opts?.relayer ?? zeroAddress,
    fee,
    data,
    encryptedOutput1: enc1,
    encryptedOutput2: '0x',
  };
  const proofIn = await proveTransaction({ tree: snapIn.tree, inputs, outputs, ext });
  return { args: proofIn.args, ext, value: 0n, newOwnedNotes: owned, spends: inputs };
}

// ------------------------------------------------------------------------------------------------
// Submission
// ------------------------------------------------------------------------------------------------

/** Approves the pool to pull `amount` of an ERC-20 if the current allowance is too low. */
export async function ensureAllowance(
  publicClient: PublicClient,
  walletClient: WalletClient,
  token: Address,
  owner: Address,
  spender: Address,
  amount: bigint,
): Promise<void> {
  const allowance = await publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, spender] });
  if (allowance >= amount) return;
  const hash = await walletClient.writeContract({
    address: token,
    abi: erc20Abi,
    functionName: 'approve',
    args: [spender, amount],
    account: walletClient.account ?? owner,
    chain: walletClient.chain,
  });
  await publicClient.waitForTransactionReceipt({ hash });
}

/** Waits for the receipt, fails loudly on a revert, and marks the spent notes so a lagging RPC cannot offer them again. */
async function settle(publicClient: PublicClient, hash: Hex, built: BuiltTx): Promise<Hex> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash, retryCount: 10 });
  if (receipt.status !== 'success') throw new Error('The transaction did not go through. Your balance is unchanged.');
  for (const n of built.spends) n.spent = true;
  return hash;
}

/** Sends the transaction from the user's own wallet (required for deposits). */
export async function submitDirect(
  publicClient: PublicClient,
  walletClient: WalletClient,
  account: Address,
  pool: PoolConfig,
  built: BuiltTx,
): Promise<Hex> {
  const hash = await walletClient.writeContract({
    address: pool.pool,
    abi: shieldedPoolAbi,
    functionName: 'transact',
    args: [built.args, built.ext],
    value: built.value,
    account: walletClient.account ?? account,
    chain: walletClient.chain,
  });
  return settle(publicClient, hash, built);
}

/** Sends the transaction through the relayer so that the user's address never touches the pool. */
export async function submitRelayed(publicClient: PublicClient, pool: PoolConfig, built: BuiltTx, announce?: PaymentNotice): Promise<Hex> {
  const hash = await submitToRelayer(pool.pool, built.args, built.ext, announce);
  return settle(publicClient, hash, built);
}
