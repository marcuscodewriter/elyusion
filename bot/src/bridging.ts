import { createWalletClient, http, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  executeQuote,
  fetchBridgeChains,
  fetchCurrencies,
  fetchDeposits,
  fetchQuote,
  fetchStatus,
  isNative,
  isTerminal,
  isValidAddressFor,
  publicClientFor,
  readBalances,
  tokenKey,
  toViemChain,
  type BridgeChain,
  type BridgeCurrency,
  type Progress,
  type Quote,
} from '../../src/lib/bridge';
import { activeChain } from '../../src/config/chains';
import { newId, orders, type BotUser, type BridgeOrder, type OrderStatus } from './store';
import { walletFor } from './wallet';

export type Token = Omit<BridgeCurrency, 'chainId'>;

const DEPOSIT_SENDER = '0x000000000000000000000000000000000000dEaD';

export interface BridgeDraft {
  mode: 'wallet' | 'deposit';
  from?: BridgeChain;
  fromToken?: Token;
  to?: BridgeChain;
  toToken?: Token;
  /** base units */
  amount?: bigint;
  recipient?: string;
  refundTo?: string;
  /** The token list on screen, so a button index always means the token that was shown. */
  choices?: Token[];
}

// Shown first; everything else Relay supports is under "More".
const FEATURED = [99901, 1, 8453, 42161, 999, 56, 10, 137, 43114, 792703809, 8253038];

let chainCache: { at: number; list: BridgeChain[] } = { at: 0, list: [] };

export async function bridgeChains(): Promise<BridgeChain[]> {
  if (!chainCache.list.length || Date.now() - chainCache.at > 10 * 60_000) chainCache = { at: Date.now(), list: await fetchBridgeChains() };
  return chainCache.list;
}

export async function chainById(id: number): Promise<BridgeChain | undefined> {
  return (await bridgeChains()).find((c) => c.id === id);
}

/** Chains to pick from: featured first, then the rest by name. `walletOnly` keeps chains the bot wallet can send from. */
export async function chainChoices(opts: { sending: boolean; walletOnly: boolean }): Promise<BridgeChain[]> {
  const list = (await bridgeChains()).filter((c) => (opts.sending ? c.canSend : true) && (!opts.walletOnly || c.vmType === 'evm'));
  const rank = (c: BridgeChain) => {
    const i = FEATURED.indexOf(c.id);
    return i === -1 ? FEATURED.length : i;
  };
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/**
 * Tokens to pick from, the same list the site's token picker shows: the chain's native coin and featured
 * tokens, then Relay's default list for the chain. With `term`, a Relay search by name, symbol or address.
 */
export async function tokenChoices(chain: BridgeChain, term?: string): Promise<Token[]> {
  const q = term?.trim();
  const base: Token[] = q ? [] : [chain.currency, ...chain.featuredTokens];
  const found = await fetchCurrencies({ chainIds: [chain.id], ...(q ? (isValidAddressFor(chain, q) ? { address: q } : { term: q }) : {}), limit: 50 }).catch(
    () => [] as BridgeCurrency[],
  );
  const seen = new Set<string>();
  return [...base, ...found.filter((c) => c.chainId === chain.id).map(({ chainId: _, ...t }) => t)].filter((t) => {
    const k = t.address.toLowerCase();
    if (!t.symbol || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const takesBotWallet = (chain?: BridgeChain) => !!chain && (chain.vmType === 'evm' || chain.vmType === 'hypevm');
export const validRecipient = (chain: BridgeChain | undefined, value: string) => isValidAddressFor(chain, value);

/** Bot wallet balance of the draft's input token on its chain. */
export async function sourceBalance(user: BotUser, draft: BridgeDraft): Promise<bigint | undefined> {
  if (draft.mode !== 'wallet' || !draft.from || !draft.fromToken) return undefined;
  const { address } = walletFor(user);
  const bal = await readBalances(draft.from, address, [draft.fromToken]).catch(() => ({}) as Record<string, bigint>);
  return bal[tokenKey(draft.from.id, draft.fromToken.address)];
}

export async function quoteDraft(user: BotUser, draft: BridgeDraft): Promise<Quote> {
  const { from, to, fromToken, toToken, amount, recipient } = draft;
  if (!from || !to || !fromToken || !toToken || !amount || !recipient) throw new Error('Something is missing. Start again with /bridge.');
  // a deposit-address bridge has no sending wallet; Relay only needs a placeholder sender (same as the website)
  const sender = draft.mode === 'deposit' ? DEPOSIT_SENDER : walletFor(user).address;
  return fetchQuote({
    user: sender,
    recipient,
    refundTo: draft.mode === 'deposit' ? draft.refundTo : undefined,
    originChainId: from.id,
    destinationChainId: to.id,
    originCurrency: fromToken.address,
    destinationCurrency: toToken.address,
    amount: amount.toString(),
    useDepositAddress: draft.mode === 'deposit' || undefined,
  });
}

function baseOrder(user: BotUser, draft: BridgeDraft, quote: Quote): BridgeOrder {
  const now = Date.now();
  return {
    id: newId(),
    userId: user.id,
    mode: draft.mode,
    requestId: quote.requestId,
    fromChainId: draft.from!.id,
    fromChain: draft.from!.name,
    fromSymbol: draft.fromToken!.symbol,
    toChainId: draft.to!.id,
    toChain: draft.to!.name,
    toSymbol: draft.toToken!.symbol,
    amountIn: quote.details.currencyIn?.amountFormatted ?? '',
    expectedOut: quote.details.currencyOut?.amountFormatted,
    recipient: draft.recipient!,
    status: 'waiting',
    txHashes: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** Deposit-address order: nothing is sent by the bot; the user funds the address from anywhere. */
export function createDepositOrder(user: BotUser, draft: BridgeDraft, quote: Quote): BridgeOrder {
  const step = quote.steps.find((s) => s.depositAddress);
  if (!step?.depositAddress) throw new Error('This pair cannot use a deposit address. Try the native coin or USDC, or bridge from the bot wallet.');
  const order = { ...baseOrder(user, draft, quote), depositAddress: step.depositAddress.address };
  orders.set(order.id, order);
  return order;
}

/** Runs the quote with the bot wallet (approvals, deposit, signatures) and records the order. */
export async function runWalletBridge(user: BotUser, draft: BridgeDraft, quote: Quote, onProgress: (p: Progress) => void): Promise<BridgeOrder> {
  const { key, address } = walletFor(user);
  const account = privateKeyToAccount(key);
  const chains = await bridgeChains();
  const order = baseOrder(user, draft, quote);
  orders.set(order.id, order);
  const wallet = (chain?: BridgeChain) =>
    createWalletClient({ account, chain: chain ? toViemChain(chain) : activeChain, transport: http(chain?.rpcUrl ?? activeChain.rpcUrls.default.http[0]) });
  try {
    const p = await executeQuote({ quote, account: address as Address, wallet, chains, onProgress, signal: { cancelled: false } });
    order.status = (p.status as OrderStatus) ?? 'success';
    order.txHashes = [...p.steps.map((s) => s.txHash).filter((h): h is string => !!h), ...p.fillTxHashes];
  } catch (e) {
    const p = (e as { progress?: Progress }).progress;
    order.txHashes = p ? p.steps.map((s) => s.txHash).filter((h): h is string => !!h) : [];
    // a sent deposit keeps being tracked: it either fills or gets refunded
    order.status = order.txHashes.length ? 'pending' : 'failure';
    order.error = (e as Error).message;
  }
  order.updatedAt = Date.now();
  orders.set(order.id, order);
  return order;
}

export const userOrders = (userId: number) =>
  orders
    .values()
    .filter((o) => o.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt);

/** Latest status from Relay. Returns true when it changed. */
export async function refreshOrder(order: BridgeOrder): Promise<boolean> {
  let status: string | undefined;
  let hashes: string[] | undefined;
  if (order.mode === 'deposit' && order.depositAddress) {
    const page = await fetchDeposits(order.depositAddress).catch(() => undefined);
    const req = page?.requests?.[0];
    if (req) {
      status = req.status;
      order.requestId = req.id;
      hashes = [...req.inTxs.map((t) => t.hash), ...req.outTxs.map((t) => t.hash)];
    }
  } else if (order.requestId) {
    const s = await fetchStatus(order.requestId).catch(() => undefined);
    if (s) {
      status = s.status;
      hashes = [...(s.inTxHashes ?? []), ...(s.txHashes ?? [])];
    }
  }
  const before = order.status;
  if (status) order.status = status as OrderStatus;
  else if (order.mode === 'deposit' && Date.now() - order.createdAt > 24 * 3600_000) order.status = 'expired';
  if (hashes?.length) order.txHashes = [...new Set([...order.txHashes, ...hashes])];
  if (order.status !== before) {
    order.updatedAt = Date.now();
    orders.set(order.id, order);
    return true;
  }
  return false;
}

export const isOpen = (o: BridgeOrder) => !isTerminal(o.status) && o.status !== 'expired' && Date.now() - o.createdAt < 3 * 24 * 3600_000;

/** Polls open orders and calls `onChange` for every status change. */
export function startOrderWatcher(onChange: (o: BridgeOrder) => Promise<void>) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const o of orders.values().filter(isOpen)) {
        if (await refreshOrder(o).catch(() => false)) await onChange(o).catch(() => undefined);
      }
    } finally {
      running = false;
    }
  };
  return setInterval(() => void tick(), 15_000);
}

export { isNative, publicClientFor };
