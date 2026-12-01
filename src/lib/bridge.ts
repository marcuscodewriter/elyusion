import { createPublicClient, createWalletClient, custom, defineChain, erc20Abi, http, type Address, type Chain, type EIP1193Provider, type Hex, type PublicClient } from 'viem';
import { api } from './api';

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
  amountUsd?: string;
  currency?: { symbol?: string; decimals?: number; address?: string; chainId?: number };
}

interface CurrencyAmount extends FeeAmount {
  currency?: FeeAmount['currency'] & { name?: string; metadata?: { logoURI?: string } };
  minimumAmount?: string;
}

export interface StepItem {
  status: 'complete' | 'incomplete';
  data?: Record<string, unknown> & { chainId?: number };
  check?: { endpoint: string; method: string };
}

export interface QuoteStep {
  id: string;
  action: string;
  description: string;
  kind: 'transaction' | 'signature';
  requestId?: string;
  items: StepItem[];
}

export interface Quote {
  steps: QuoteStep[];
  fees: Partial<Record<'gas' | 'relayer' | 'relayerGas' | 'relayerService' | 'app', FeeAmount>>;
  details: {
    operation?: string;
    timeEstimate?: number;
    rate?: string;
    currencyIn?: CurrencyAmount;
    currencyOut?: CurrencyAmount;
    totalImpact?: { usd?: string; percent?: string };
    swapImpact?: { usd?: string; percent?: string };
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
}

export type IntentStatus = 'waiting' | 'depositing' | 'pending' | 'submitted' | 'success' | 'failure' | 'refund';

export interface StatusResponse {
  status: IntentStatus;
  details?: string;
  inTxHashes?: string[];
  txHashes?: string[];
  failReason?: string;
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
    throw new Error(errText(e));
  }
}

export const fetchBridgeChains = () => call<BridgeChain[]>(api.get('/bridge/chains'));
export const fetchCurrencies = (body: { chainIds: number[]; term?: string; address?: string; limit?: number }) =>
  call<BridgeCurrency[]>(api.post('/bridge/currencies', body));
export const fetchQuote = (body: QuoteRequest, signal?: AbortSignal) => call<Quote>(api.post('/bridge/quote', body, { signal }));
export const fetchStatus = (requestId: string) => call<StatusResponse>(api.get('/bridge/status', { params: { requestId } }));

// ---- chains & clients ------------------------------------------------------------------------------
export const tokenKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;
export const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
export const isNative = (chain: BridgeChain | undefined, address: string) => !!chain && sameAddr(chain.currency.address, address);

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

export const explorerTx = (c: BridgeChain | undefined, hash: string) => (c?.explorerUrl ? `${c.explorerUrl.replace(/\/$/, '')}/tx/${hash}` : undefined);
export const explorerAddress = (c: BridgeChain | undefined, addr: string) => (c?.explorerUrl ? `${c.explorerUrl.replace(/\/$/, '')}/address/${addr}` : undefined);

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

export interface ProgressItem {
  state: ItemState;
  chainId?: number;
  txHash?: string;
}

export interface Progress {
  steps: { id: string; action: string; description: string; kind: QuoteStep['kind']; items: ProgressItem[] }[];
  status?: IntentStatus;
  requestId?: string;
  fillTxHashes: string[];
  error?: string;
  done: boolean;
}

export const initialProgress = (quote: Quote): Progress => ({
  steps: quote.steps.map((s) => ({ id: s.id, action: s.action, description: s.description, kind: s.kind, items: s.items.map(() => ({ state: 'idle' as const })) })),
  requestId: quote.steps.find((s) => s.requestId)?.requestId,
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
  if (!signal.cancelled) throw new Error('Still waiting on the destination chain. Check the status link below; funds are safe and will arrive or be refunded.');
}

interface ExecuteArgs {
  quote: Quote;
  provider: EIP1193Provider;
  account: Address;
  chains: BridgeChain[];
  onProgress: (p: Progress) => void;
  signal: { cancelled: boolean };
}

/** Runs every step Relay returned (approvals, deposits, signatures) with the user's wallet and tracks the fill. */
export async function executeQuote({ quote, provider, account, chains, onProgress, signal }: ExecuteArgs): Promise<Progress> {
  const progress = initialProgress(quote);
  const emit = () => onProgress(structuredClone(progress));
  const chainById = (id: number) => {
    const c = chains.find((x) => x.id === id);
    if (!c) throw new Error(`Chain ${id} is not supported`);
    return c;
  };
  emit();
  try {
    for (const [si, step] of quote.steps.entries()) {
      for (const [ii, item] of step.items.entries()) {
        if (signal.cancelled) return progress;
        const p = progress.steps[si]!.items[ii]!;
        if (item.status === 'complete') {
          p.state = 'done';
          continue;
        }
        const data = item.data ?? {};
        if (step.kind === 'transaction') {
          const chain = chainById(Number(data.chainId));
          p.chainId = chain.id;
          p.state = 'wallet';
          emit();
          await ensureChain(provider, chain);
          const wallet = createWalletClient({ account, chain: toViemChain(chain), transport: custom(provider) });
          const hash = await wallet.sendTransaction({
            account,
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
          if (receipt.status !== 'success') throw new Error('The transaction reverted on-chain.');
        } else {
          const sign = data.sign as { signatureKind: 'eip191' | 'eip712'; message?: string; domain?: Record<string, unknown>; types?: Record<string, unknown>; value?: Record<string, unknown>; primaryType?: string; chainId?: number };
          const post = data.post as { endpoint: string; method: string; body?: unknown } | undefined;
          p.state = 'wallet';
          emit();
          const wallet = createWalletClient({ account, transport: custom(provider) });
          let signature: Hex;
          if (sign.signatureKind === 'eip191') {
            const msg = String(sign.message ?? '');
            signature = await wallet.signMessage({ account, message: /^0x[0-9a-fA-F]*$/.test(msg) ? { raw: msg as Hex } : msg });
          } else {
            const domainChainId = Number((sign.domain as { chainId?: number } | undefined)?.chainId);
            if (domainChainId) await ensureChain(provider, chainById(domainChainId));
            const { EIP712Domain: _drop, ...types } = (sign.types ?? {}) as Record<string, unknown>;
            void _drop;
            signature = await wallet.signTypedData({
              account,
              domain: sign.domain,
              types,
              primaryType: String(sign.primaryType),
              message: sign.value ?? {},
            } as unknown as Parameters<typeof wallet.signTypedData>[0]);
          }
          if (post) {
            p.state = 'confirming';
            emit();
            await call(api.post('/bridge/signature', { endpoint: post.endpoint, method: post.method, body: post.body, signature }));
          }
        }
        if (item.check && progress.requestId) {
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
    }
    progress.done = true;
    if (!progress.status) progress.status = 'success';
    emit();
    return progress;
  } catch (e) {
    for (const s of progress.steps) for (const it of s.items) if (it.state !== 'done' && it.state !== 'idle') it.state = 'failed';
    const err = e as { shortMessage?: string; message?: string; code?: number };
    progress.error = err.code === 4001 || /reject|denied/i.test(err.message ?? '') ? 'You declined the request in your wallet.' : (err.shortMessage || err.message || 'Bridge failed').split('\n')[0];
    emit();
    throw Object.assign(new Error(progress.error), { progress });
  }
}
