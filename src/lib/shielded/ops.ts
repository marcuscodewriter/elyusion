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
import { submitToRelayer } from './relayer';
import type { PoolSnapshot } from './sync';

export interface BuiltTx {
  args: ProofArgs;
  ext: ExtData;
  /** native value to attach (deposits into the HYPE pool) */
  value: bigint;
  /** notes created by this transaction that belong to the account (for UI feedback) */
  newOwnedNotes: Utxo[];
}

export class InsufficientShieldedBalance extends Error {
  constructor(public needed: bigint, public available: bigint) {
    super('Insufficient shielded balance');
  }
}
export class NeedsConsolidation extends Error {
  constructor() {
    super('Your balance is spread over many small notes. Merge them first (Consolidate), then retry.');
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

/** Deposit `amount` of the pool asset into the shielded pool. */
export async function buildShield(snap: PoolSnapshot, account: ShieldedAccount, amount: bigint): Promise<BuiltTx> {
  const out = selfNote(account, amount);
  const ext: ExtData = { ...ZERO_EXT, extAmount: amount, encryptedOutput1: out.enc, encryptedOutput2: '0x' };
  const { args } = await proveTransaction({ tree: snap.tree, inputs: [], outputs: [out.note], ext });
  return { args, ext, value: snap.pool.token === zeroAddress ? amount : 0n, newOwnedNotes: [out.note] };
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
  return { args, ext, value: 0n, newOwnedNotes: owned };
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
  return { args, ext, value: 0n, newOwnedNotes: owned };
}

/** Merge two small notes into one so that larger amounts can be spent. Does not need a relayer. */
export async function buildConsolidate(snap: PoolSnapshot, account: ShieldedAccount): Promise<BuiltTx> {
  const sorted = [...snap.unspent].sort((a, b) => (a.amount < b.amount ? 1 : -1));
  if (sorted.length < 2) throw new Error('Your balance is already combined.');
  const inputs = [sorted[0]!, sorted[1]!];
  const total = inputs[0]!.amount + inputs[1]!.amount;
  const out = selfNote(account, total);
  const ext: ExtData = { ...ZERO_EXT, extAmount: 0n, encryptedOutput1: out.enc, encryptedOutput2: '0x' };
  const { args } = await proveTransaction({ tree: snap.tree, inputs, outputs: [out.note], ext });
  return { args, ext, value: 0n, newOwnedNotes: [out.note] };
}

export interface SwapQuote {
  path: Address[];
  amountOut: bigint;
}

/** Best route on the Elysium Uniswap V2 deployment: direct pair, otherwise via WHYPE. `amountIn` is net of the pool's protocol fee. */
export async function quoteSwap(client: PublicClient, tokenIn: PoolConfig, tokenOut: PoolConfig, amountIn: bigint): Promise<SwapQuote> {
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
      if (!best || out > best.amountOut) best = { path, amountOut: out };
    } catch {
      /* pair missing on this route */
    }
  }
  if (!best) throw new Error('There is not enough trading activity to swap between these tokens yet.');
  return best;
}

/**
 * Private swap: withdraw from `snapIn`, swap on Uniswap V2 and re-shield the output in `snapOut`, atomically.
 * @param amountIn gross amount leaving the input pool (the pool's protocol fee is taken from it)
 * @param minOut   amount that will be credited to your shielded balance in the output pool
 */
export async function buildSwap(args: {
  snapIn: PoolSnapshot;
  snapOut: PoolSnapshot;
  account: ShieldedAccount;
  amountIn: bigint;
  minOut: bigint;
  path: Address[];
  deadlineSeconds?: number;
  opts?: RelayOpts;
}): Promise<BuiltTx> {
  const { snapIn, snapOut, account, amountIn, minOut, path } = args;
  if (!contracts.swapRouter) throw new Error('Private swaps are not available yet');
  const fee = args.opts?.fee ?? 0n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + (args.deadlineSeconds ?? 20 * 60));

  // 1) deposit proof for the output pool (generated first; its hash is committed inside the input proof)
  const out = selfNote(account, minOut);
  const extOut: ExtData = { ...ZERO_EXT, extAmount: minOut, encryptedOutput1: out.enc, encryptedOutput2: '0x' };
  const proofOut = await proveTransaction({ tree: snapOut.tree, inputs: [], outputs: [out.note], ext: extOut });

  // 2) swap parameters, executed by the router in the middle of the input pool's `transact`
  const encoded = encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: [
          { name: 'path', type: 'address[]' },
          { name: 'surplusTo', type: 'address' },
          { name: 'deadline', type: 'uint256' },
          { name: 'poolOut', type: 'address' },
          { name: 'proofOut', type: 'tuple', components: PROOF_COMPONENTS },
          { name: 'extOut', type: 'tuple', components: EXT_DATA_COMPONENTS },
        ],
      },
    ],
    [{ path, surplusTo: zeroAddress, deadline, poolOut: snapOut.pool.pool, proofOut: proofOut.args, extOut }],
  );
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
    recipient: contracts.swapRouter,
    extAmount: -amountIn,
    relayer: args.opts?.relayer ?? zeroAddress,
    fee,
    data,
    encryptedOutput1: enc1,
    encryptedOutput2: '0x',
  };
  const proofIn = await proveTransaction({ tree: snapIn.tree, inputs, outputs, ext });
  return { args: proofIn.args, ext, value: 0n, newOwnedNotes: owned };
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
    account: owner,
    chain: walletClient.chain,
  });
  await publicClient.waitForTransactionReceipt({ hash });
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
    account,
    chain: walletClient.chain,
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

/** Sends the transaction through the relayer so that the user's address never touches the pool. */
export async function submitRelayed(publicClient: PublicClient, pool: PoolConfig, built: BuiltTx): Promise<Hex> {
  const hash = await submitToRelayer(pool.pool, built.args, built.ext);
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
