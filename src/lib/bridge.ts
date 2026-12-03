import { createPublicClient, isAddress, createWalletClient, custom, defineChain, erc20Abi, http, type Address, type Chain, type EIP1193Provider, type Hex, type PublicClient, type WalletClient } from 'viem';
import { isAxiosError } from 'axios';
import { api } from './api';
import { storage } from './storage';

// ---- types (subset of the Relay API that the bridge UI uses) ----------------------------------------
export interface BridgeCurrency {
  chainId: number;
  symbol: string;
  name: string;
  address: string;
  decimals: number;
  logoURI?: string;
  verified?: boolean;
}

export interface BridgeChain {
  id: number;
  name: string;
  /** Chain family: `evm`, `svm` (Solana), `bvm` (Bitcoin), `hypevm` (Hyperliquid), `lvm` (Lighter), … */
  vmType: string;
  /** False for chains that can only receive here. */
  canSend: boolean;
  iconUrl?: string;
  rpcUrl: string;
  explorerUrl?: string;
  currency: Omit<BridgeCurrency, 'chainId'>;
  featuredTokens: Omit<BridgeCurrency, 'chainId'>[];
  multicall3?: string;
}

interface FeeAmount {
  amount?: string;
  amountFormatted?: string;
  /** Null when Relay has no USD price for the currency. */
  amountUsd?: string | null;
  currency?: { symbol?: string; decimals?: number; address?: string; chainId?: number };
}

interface CurrencyAmount extends FeeAmount {
  currency?: FeeAmount['currency'] & { name?: string; metadata?: { logoURI?: string } };
  minimumAmount?: string;
}

/** Costs have a negative `usd`; `sponsored` is positive. */
interface FeeComponent {
  usd?: string;
  amount?: string;
  amountFormatted?: string;
}

/** One action per step (Relay quote v3). Ids can repeat, e.g. two `approve` steps. */
export interface QuoteStep {
  id: string;
  action: string;
  description: string;
  kind: 'transaction' | 'signature';
  status: 'complete' | 'incomplete';
  data?: Record<string, unknown> & { chainId?: number };
  check?: { endpoint: string; method: string };
  depositAddress?: { address: string; type?: 'strict' | 'open' } | null;
}

export interface Quote {
  requestId?: string;
  steps: QuoteStep[];
  fees: Partial<Record<'execution' | 'swap' | 'platform' | 'app' | 'sponsored', FeeComponent>> & { currency?: FeeAmount['currency'] };
  /** Gas the wallet pays on the origin chain, approvals included. Omitted when zero. */
  originGas?: FeeAmount;
  details: {
    operation?: string;
    timeEstimate?: number;
    rate?: string;
    currencyIn?: CurrencyAmount;
    currencyOut?: CurrencyAmount;
    totalImpact?: { usd?: string; percent?: string } | null;
    swapImpact?: { usd?: string; percent?: string } | null;
    slippageTolerance?: { destination?: { percent?: string }; origin?: { percent?: string } };
  };
}

export interface QuoteRequest {
  user: string;
  recipient?: string;
  originChainId: number;
  destinationChainId: number;
  originCurrency: string;
  destinationCurrency: string;
  amount: string;
  slippageTolerance?: string;
  /** No wallet: Relay returns an address to send funds to from anywhere. */
  useDepositAddress?: boolean;
  refundTo?: string;
}

export type IntentStatus = 'waiting' | 'depositing' | 'pending' | 'submitted' | 'success' | 'failure' | 'refund';

export interface StatusResponse {
  status: IntentStatus;
  details?: string;
  inTxHashes?: string[];
  txHashes?: string[];
  failReason?: string;
}

export interface RequestAmount {
  chainId: number;
  symbol: string;
  name?: string;
  address: string;
  decimals: number;
  logoURI?: string;
  amount?: string;
  amountUsd?: string;
}

export interface RequestTx {
  hash: string;
  chainId: number;
  timestamp: number | null;
  status: string | null;
  block: number | null;
  feeUsd: string | null;
}

/** A bridge as recorded by Relay, trimmed by the Elyusion server. */
export interface BridgeRequest {
  id: string;
  status: string;
  type: string | null;
  user: string;
  recipient: string;
  createdAt: string;
  updatedAt: string;
  from?: RequestAmount;
  to?: RequestAmount;
  slippageBps: string | null;
  timeEstimate: number | null;
  failReason: string | null;
  refundFailReason: string | null;
  feesUsd: { execution?: string; service?: string; swap?: string; app?: string };
  inTxs: RequestTx[];
  outTxs: RequestTx[];
}

export interface RequestPage {
  requests: BridgeRequest[];
  continuation: string | null;
}

// ---- API (all calls go through the Elyusion server, which holds the Relay key) ------------------------
const errText = (e: unknown) => {
  const r = (e as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
  return r?.error || r?.message || (e as Error)?.message || 'Bridge request failed';
};

async function call<T>(p: Promise<{ data: T }>): Promise<T> {
  try {
    return (await p).data;
  } catch (e) {
    throw Object.assign(new Error(errText(e)), { status: isAxiosError(e) ? e.response?.status : undefined });
  }
}

export const errorStatus = (e: unknown) => (e as { status?: number } | null)?.status;

export const fetchBridgeChains = () => call<BridgeChain[]>(api.get('/bridge/chains'));
export const fetchCurrencies = (body: { chainIds: number[]; term?: string; address?: string; limit?: number }) =>
  call<BridgeCurrency[]>(api.post('/bridge/currencies', body));
export const fetchQuote = (body: QuoteRequest, signal?: AbortSignal) => call<Quote>(api.post('/bridge/quote', body, { signal }));
export const fetchDeposits = (address: string) => call<RequestPage>(api.get('/bridge/deposit', { params: { address } }));

export const fetchRequest = (id: string) => call<RequestPage>(api.get('/bridge/request', { params: { id } }));

/** Signed once per wallet to prove ownership before the server returns its bridge history. Must match the server copy. */
export const historyMessage = (address: string, issuedAt: string) => `Elyusion\nView my bridge history\n\nWallet: ${address.toLowerCase()}\nIssued: ${issuedAt}`;

export interface HistoryProof {
  address: string;
  issuedAt: string;
  signature: string;
}

export const fetchHistory = (proof: HistoryProof, params: { limit?: number; continuation?: string } = {}) => call<RequestPage>(api.post('/bridge/history', { ...proof, ...params }));
export const fetchStatus = (requestId: string) => call<StatusResponse>(api.get('/bridge/status', { params: { requestId } }));

// ---- chains & clients ------------------------------------------------------------------------------
export const tokenKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;
export const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
export const isNative = (chain: BridgeChain | undefined, address: string) => !!chain && sameAddr(chain.currency.address, address);

// ---- address formats ---------------------------------------------------------------------------------
const B58 = '[1-9A-HJ-NP-Za-km-z]';
const FORMATS: Record<string, (v: string) => boolean> = {
  evm: (v) => isAddress(v),
  hypevm: (v) => isAddress(v),
  svm: (v) => new RegExp(`^${B58}{32,44}$`).test(v),
  bvm: (v) => /^(bc1|tb1)[02-9ac-hj-np-z]{8,87}$/i.test(v) || new RegExp(`^[13]${B58}{25,34}$`).test(v),
  tvm: (v) => new RegExp(`^T${B58}{33}$`).test(v),
  tonvm: (v) => /^(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/.test(v) || /^-?\d:[0-9a-fA-F]{64}$/.test(v),
  xrpvm: (v) => new RegExp(`^r${B58}{24,34}$`).test(v),
  lvm: (v) => /^\d{1,15}$/.test(v),
};

/** Whether `value` is a valid address (or Lighter account number) on `chain`. */
export const isValidAddressFor = (chain: BridgeChain | undefined, value: string) => !!chain && (FORMATS[chain.vmType] ?? (() => false))(value);

/** Chains whose addresses look like a connected EVM wallet's, so that wallet can receive there directly. */
export const takesEvmAddress = (chain?: BridgeChain) => !chain || chain.vmType === 'evm' || chain.vmType === 'hypevm';

/** What the user should paste for `chain`, e.g. "Solana address" or "Lighter account number". */
export const addressLabel = (chain?: BridgeChain) => (chain?.vmType === 'lvm' ? `${chain.name} account number` : `${chain?.name ?? 'destination'} address`);

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const chainCache = new Map<number, Chain>();
const clientCache = new Map<number, PublicClient>();

export function toViemChain(c: BridgeChain): Chain {
  const hit = chainCache.get(c.id);
  if (hit) return hit;
  const chain = defineChain({
    id: c.id,
    name: c.name,
    nativeCurrency: { name: c.currency.name || c.currency.symbol, symbol: c.currency.symbol, decimals: c.currency.decimals },
    rpcUrls: { default: { http: [c.rpcUrl] } },
    blockExplorers: c.explorerUrl ? { default: { name: c.name, url: c.explorerUrl } } : undefined,
    contracts: { multicall3: { address: (c.multicall3 || MULTICALL3) as Address } },
  });
  chainCache.set(c.id, chain);
  return chain;
}

export function publicClientFor(c: BridgeChain): PublicClient {
  let client = clientCache.get(c.id);
  if (!client) {
    client = createPublicClient({ chain: toViemChain(c), transport: http(c.rpcUrl, { batch: true, retryCount: 1 }) }) as PublicClient;
    clientCache.set(c.id, client);
  }
  return client;
}


/** Balances for a list of tokens on one chain. Missing entries mean the read failed. */
export async function readBalances(chain: BridgeChain, owner: Address, tokens: { address: string }[]): Promise<Record<string, bigint>> {
  const client = publicClientFor(chain);
  const out: Record<string, bigint> = {};
  const erc20 = tokens.filter((t) => !isNative(chain, t.address));
  const native = tokens.find((t) => isNative(chain, t.address));
  const [nativeBal, results] = await Promise.all([
    native ? client.getBalance({ address: owner }).catch(() => undefined) : Promise.resolve(undefined),
    erc20.length
      ? client
          .multicall({ allowFailure: true, contracts: erc20.map((t) => ({ address: t.address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) as const) })
          .catch(() =>
            Promise.all(
              erc20.map((t) =>
                client
                  .readContract({ address: t.address as Address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })
                  .then((result) => ({ status: 'success' as const, result }))
                  .catch(() => ({ status: 'failure' as const, result: undefined })),
              ),
            ),
          )
      : Promise.resolve([]),
  ]);
  if (native && nativeBal !== undefined) out[tokenKey(chain.id, native.address)] = nativeBal;
  results.forEach((r, i) => {
    if (r.status === 'success' && typeof r.result === 'bigint') out[tokenKey(chain.id, erc20[i]!.address)] = r.result;
  });
  return out;
}

// ---- wallet ----------------------------------------------------------------------------------------
async function ensureChain(provider: EIP1193Provider, chain: BridgeChain) {
  const current = Number(await provider.request({ method: 'eth_chainId' }));
  if (current === chain.id) return;
  const chainId = `0x${chain.id.toString(16)}` as Hex;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (e) {
    const code = (e as { code?: number; data?: { originalError?: { code?: number } } })?.code ?? (e as { data?: { originalError?: { code?: number } } })?.data?.originalError?.code;
    if (code === 4001) throw e;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId,
          chainName: chain.name,
          nativeCurrency: { name: chain.currency.name || chain.currency.symbol, symbol: chain.currency.symbol, decimals: chain.currency.decimals },
          rpcUrls: [chain.rpcUrl],
          blockExplorerUrls: chain.explorerUrl ? [chain.explorerUrl] : undefined,
        },
      ],
    });
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  }
}

export async function switchWalletChain(provider: EIP1193Provider, chain: BridgeChain) {
  await ensureChain(provider, chain);
}

// ---- execution ---------------------------------------------------------------------------------------
export type ItemState = 'idle' | 'wallet' | 'confirming' | 'waiting' | 'done' | 'failed';

export interface ProgressStep {
  id: string;
  action: string;
  description: string;
  kind: QuoteStep['kind'];
  state: ItemState;
  chainId?: number;
  txHash?: string;
}

export interface Progress {
  steps: ProgressStep[];
  status?: IntentStatus;
  requestId?: string;
  fillTxHashes: string[];
  error?: string;
  done: boolean;
}

const progressStep = (s: QuoteStep): ProgressStep => ({ id: s.id, action: s.action, description: s.description, kind: s.kind, state: 'idle' });

export const initialProgress = (quote: Quote): Progress => ({
  steps: quote.steps.map(progressStep),
  requestId: quote.requestId,
  fillTxHashes: [],
  done: false,
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FAIL_TEXT: Record<string, string> = {
  failure: 'The bridge could not be filled.',
  refund: 'The bridge was refunded to your wallet on the origin chain.',
};

async function pollStatus(requestId: string, onStatus: (s: StatusResponse) => void, signal: { cancelled: boolean }) {
  const deadline = Date.now() + 30 * 60_000;
  while (!signal.cancelled && Date.now() < deadline) {
    const s = await fetchStatus(requestId).catch(() => undefined);
    if (s) {
      onStatus(s);
      if (s.status === 'success') return s;
      if (s.status === 'failure' || s.status === 'refund') throw new Error(`${FAIL_TEXT[s.status]}${s.failReason && s.failReason !== 'UNKNOWN' ? ` (${s.failReason.toLowerCase().replace(/_/g, ' ')})` : ''}`);
    }
    await sleep(2_500);
  }
  if (!signal.cancelled) throw new Error('Still on its way. Your funds are safe and will either arrive or be refunded. Track it any time with its bridge ID.');
}

interface ExecuteArgs {
  quote: Quote;
  /** browser wallet; not needed when `wallet` signs locally */
  provider?: EIP1193Provider;
  account: Address;
  /** wallet that signs on `chain` by itself (a key held by the server), used instead of `provider` */
  wallet?: (chain?: BridgeChain) => WalletClient;
  chains: BridgeChain[];
  onProgress: (p: Progress) => void;
  signal: { cancelled: boolean };
}

/** Runs every step Relay returned (approvals, deposits, signatures) with the user's wallet and tracks the fill. */
export async function executeQuote({ quote, provider, account, wallet: localWallet, chains, onProgress, signal }: ExecuteArgs): Promise<Progress> {
  const walletOn = (chain?: BridgeChain): WalletClient => {
    if (localWallet) return localWallet(chain);
    if (!provider) throw new Error('Connect a wallet');
    return createWalletClient({ account, chain: chain ? toViemChain(chain) : undefined, transport: custom(provider) });
  };
  const switchTo = (chain: BridgeChain) => (localWallet || !provider ? Promise.resolve() : ensureChain(provider, chain));
  const progress = initialProgress(quote);
  const emit = () => onProgress(structuredClone(progress));
  const chainById = (id: number) => {
    const c = chains.find((x) => x.id === id);
    if (!c) throw new Error(`Chain ${id} is not supported`);
    return c;
  };
  emit();
  try {
    const steps = [...quote.steps];
    for (let si = 0; si < steps.length; si++) {
      const step = steps[si]!;
      if (signal.cancelled) return progress;
      const p = progress.steps[si]!;
      if (step.status === 'complete') {
        p.state = 'done';
        continue;
      }
      const data = step.data ?? {};
      if (step.kind === 'transaction') {
        const chain = chainById(Number(data.chainId));
        p.chainId = chain.id;
        p.state = 'wallet';
        emit();
        await switchTo(chain);
        const wallet = walletOn(chain);
        const hash = await wallet.sendTransaction({
          account: wallet.account ?? account,
          chain: toViemChain(chain),
          to: data.to as Address,
          data: (data.data as Hex) || undefined,
          value: data.value ? BigInt(String(data.value)) : 0n,
          gas: data.gas ? BigInt(String(data.gas)) : undefined,
        });
        p.txHash = hash;
        p.state = 'confirming';
        emit();
        const receipt = await publicClientFor(chain).waitForTransactionReceipt({ hash, timeout: 10 * 60_000 });
        if (receipt.status !== 'success') throw new Error('The transaction did not go through. Only the network fee was spent.');
      } else {
        const sign = data.sign as { signatureKind: 'eip191' | 'eip712'; message?: string; domain?: Record<string, unknown>; types?: Record<string, unknown>; value?: Record<string, unknown>; primaryType?: string; chainId?: number };
        const post = data.post as { endpoint: string; method: string; body?: unknown } | undefined;
        p.state = 'wallet';
        emit();
        const wallet = walletOn();
        let signature: Hex;
        if (sign.signatureKind === 'eip191') {
          const msg = String(sign.message ?? '');
          signature = await wallet.signMessage({ account: wallet.account ?? account, message: /^0x[0-9a-fA-F]*$/.test(msg) ? { raw: msg as Hex } : msg });
        } else {
          const domainChainId = Number((sign.domain as { chainId?: number } | undefined)?.chainId);
          if (domainChainId) await switchTo(chainById(domainChainId));
          const { EIP712Domain: _drop, ...types } = (sign.types ?? {}) as Record<string, unknown>;
          void _drop;
          signature = await wallet.signTypedData({
            account: wallet.account ?? account,
            domain: sign.domain,
            types,
            primaryType: String(sign.primaryType),
            message: sign.value ?? {},
          } as unknown as Parameters<typeof wallet.signTypedData>[0]);
        }
        if (post) {
          p.state = 'confirming';
          emit();
          const res = await call<{ steps?: QuoteStep[] }>(api.post('/bridge/signature', { endpoint: post.endpoint, method: post.method, body: post.body, signature }));
          // A permit can start a transaction the wallet must send before the remaining quote steps.
          if (res?.steps?.length) {
            steps.splice(si + 1, 0, ...res.steps);
            progress.steps.splice(si + 1, 0, ...res.steps.map(progressStep));
          }
        }
      }
      if (step.check && progress.requestId) {
        p.state = 'waiting';
        emit();
        await pollStatus(
          progress.requestId,
          (s) => {
            progress.status = s.status;
            progress.fillTxHashes = s.txHashes ?? [];
            emit();
          },
          signal,
        );
      }
      p.state = 'done';
      emit();
    }
    progress.done = true;
    if (!progress.status) progress.status = 'success';
    emit();
    return progress;
  } catch (e) {
    for (const s of progress.steps) if (s.state !== 'done' && s.state !== 'idle') s.state = 'failed';
    const err = e as { shortMessage?: string; message?: string; code?: number };
    progress.error = err.code === 4001 || /reject|denied/i.test(err.message ?? '') ? 'You declined the request in your wallet.' : (err.shortMessage || err.message || 'Bridge failed').split('\n')[0];
    emit();
    throw Object.assign(new Error(progress.error), { progress });
  }
}

// ---- request status (history / detail views) -------------------------------------------------------
export type StatusTone = 'success' | 'danger' | 'warning' | 'pending';

const STATUS: Record<string, { label: string; tone: StatusTone; text: string }> = {
  success: { label: 'Arrived', tone: 'success', text: 'Funds were delivered on the destination chain.' },
  failure: { label: 'Failed', tone: 'danger', text: 'The bridge could not be completed.' },
  refund: { label: 'Refunded', tone: 'warning', text: 'The deposit was returned on the origin chain.' },
  refunded: { label: 'Refunded', tone: 'warning', text: 'The deposit was returned on the origin chain.' },
  waiting: { label: 'Waiting', tone: 'pending', text: 'Waiting for the deposit to confirm.' },
  depositing: { label: 'Depositing', tone: 'pending', text: 'The deposit is confirming on the origin chain.' },
  pending: { label: 'Crossing', tone: 'pending', text: 'The deposit is in; the fill is being sent to the destination.' },
  submitted: { label: 'Filling', tone: 'pending', text: 'The fill was submitted on the destination chain.' },
  delayed: { label: 'Delayed', tone: 'pending', text: 'Taking longer than usual. Funds are safe and will arrive or be refunded.' },
};

export const requestStatus = (s: string) => STATUS[s] ?? { label: s ? s[0]!.toUpperCase() + s.slice(1) : 'Unknown', tone: 'pending' as const, text: '' };
export const isTerminal = (s: string) => ['success', 'failure', 'refund', 'refunded'].includes(s);
export const humanReason = (r?: string | null) => (r && r !== 'UNKNOWN' && r !== 'N/A' ? r.toLowerCase().replace(/_/g, ' ') : undefined);

// ---- deposit-address orders (no wallet) ------------------------------------------------------------
export interface DepositOrder {
  depositAddress: string;
  requestId?: string;
  fromChainId: number;
  toChainId: number;
  fromToken: BridgeCurrency;
  toToken: BridgeCurrency;
  amount: string;
  expectedOut?: string;
  recipient: string;
  createdAt: number;
}

const ORDER_KEY = 'ely:bridge-deposit';
// Relay deposit addresses stay valid well beyond this; it just keeps a stale order from reappearing forever.
const ORDER_TTL_MS = 24 * 60 * 60 * 1000;

export function loadDepositOrder(): DepositOrder | undefined {
  try {
    const o = JSON.parse(storage.get(ORDER_KEY) ?? 'null') as DepositOrder | null;
    return o && Date.now() - o.createdAt < ORDER_TTL_MS ? o : undefined;
  } catch {
    return undefined;
  }
}

export const saveDepositOrder = (o?: DepositOrder) => (o ? storage.set(ORDER_KEY, JSON.stringify(o)) : storage.remove(ORDER_KEY));
