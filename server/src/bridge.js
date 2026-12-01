// Thin proxy over the Relay API (https://docs.relay.link) so the API key stays on the server.
// Only the fields the bridge UI needs are forwarded; everything else is dropped.
import { isAddress } from 'viem';
import { config } from './config.js';
import { HttpError } from './errors.js';

const rc = config.bridge;

async function relayFetch(path, { method = 'GET', body, query } = {}) {
  const url = new URL(rc.apiUrl + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...(rc.apiKey ? { 'x-api-key': rc.apiKey } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text.slice(0, 200) };
  }
  if (!res.ok) throw new HttpError(res.status >= 500 ? 502 : 400, data?.message || data?.error || `Bridge provider error (${res.status})`);
  return data;
}

// ---- chains --------------------------------------------------------------------------------------
let chainsCache = { at: 0, list: [] };

const slimCurrency = (c) =>
  c && {
    symbol: c.symbol,
    name: c.name,
    address: c.address,
    decimals: c.decimals,
    logoURI: c.metadata?.logoURI ?? c.logoURI ?? undefined,
  };

export async function bridgeChains() {
  if (Date.now() - chainsCache.at < 10 * 60_000 && chainsCache.list.length) return chainsCache.list;
  const data = await relayFetch('/chains');
  const list = (data.chains ?? [])
    .filter((c) => !c.disabled && c.vmType === 'evm' && c.depositEnabled !== false)
    .map((c) => ({
      id: Number(c.id),
      name: c.displayName || c.name,
      // Relay's "light" icons are drawn for light backgrounds; the site is dark.
      iconUrl: (c.iconUrl || c.logoUrl || '').replace(/\/light\.(png|svg)$/, '/dark.$1') || undefined,
      rpcUrl: c.httpRpcUrl,
      explorerUrl: c.explorerUrl,
      currency: slimCurrency({ ...c.currency, metadata: c.featuredTokens?.find((t) => t.address === c.currency?.address)?.metadata }),
      // Featured entries carry logos, so they win the de-dupe; the native currency is then moved to the top.
      featuredTokens: [...(c.featuredTokens ?? []), c.currency, ...(c.erc20Currencies ?? [])]
        .filter(Boolean)
        .filter((t, i, all) => all.findIndex((x) => x.address?.toLowerCase() === t.address?.toLowerCase()) === i)
        .sort((a, b) => Number(b.address === c.currency?.address) - Number(a.address === c.currency?.address))
        .map(slimCurrency),
      multicall3: c.contracts?.multicall3 || undefined,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  chainsCache = { at: Date.now(), list };
  return list;
}

// ---- currencies (search / lookup) ----------------------------------------------------------------
export async function bridgeCurrencies(body = {}) {
  const chainIds = Array.isArray(body.chainIds) ? body.chainIds.map(Number).filter(Number.isFinite).slice(0, 5) : undefined;
  const term = typeof body.term === 'string' ? body.term.slice(0, 64) : undefined;
  const address = typeof body.address === 'string' && isAddress(body.address) ? body.address : undefined;
  const data = await relayFetch('/currencies/v2', {
    method: 'POST',
    body: {
      chainIds,
      term: address ? undefined : term,
      address,
      defaultList: !term && !address ? true : undefined,
      limit: Math.min(Number(body.limit) || 40, 80),
      useExternalSearch: Boolean(term || address),
    },
  });
  return (Array.isArray(data) ? data : []).map((c) => ({
    chainId: Number(c.chainId),
    symbol: c.symbol,
    name: c.name,
    address: c.address,
    decimals: c.decimals,
    logoURI: c.metadata?.logoURI,
    verified: Boolean(c.metadata?.verified),
  }));
}

// ---- quote ---------------------------------------------------------------------------------------
const appFees = () => (rc.appFeeBps > 0 && rc.feeRecipient ? [{ recipient: rc.feeRecipient, fee: String(rc.appFeeBps) }] : undefined);

export async function bridgeQuote(b = {}) {
  for (const k of ['user', 'originCurrency', 'destinationCurrency']) if (!isAddress(String(b[k] ?? ''))) throw new HttpError(400, `Invalid ${k}`);
  if (b.recipient && !isAddress(String(b.recipient))) throw new HttpError(400, 'Invalid recipient');
  if (!/^\d{1,78}$/.test(String(b.amount ?? ''))) throw new HttpError(400, 'Invalid amount');
  const originChainId = Number(b.originChainId);
  const destinationChainId = Number(b.destinationChainId);
  if (!Number.isInteger(originChainId) || !Number.isInteger(destinationChainId)) throw new HttpError(400, 'Invalid chain');
  const slippage = b.slippageTolerance !== undefined && /^\d{1,4}$/.test(String(b.slippageTolerance)) ? String(b.slippageTolerance) : undefined;
  return relayFetch('/quote/v2', {
    method: 'POST',
    body: {
      user: b.user,
      recipient: b.recipient || undefined,
      originChainId,
      destinationChainId,
      originCurrency: b.originCurrency,
      destinationCurrency: b.destinationCurrency,
      amount: String(b.amount),
      tradeType: b.tradeType === 'EXACT_OUTPUT' ? 'EXACT_OUTPUT' : 'EXACT_INPUT',
      slippageTolerance: slippage,
      topupGas: b.topupGas === true ? true : undefined,
      // Relay rejects custom referrers and app fees on unauthenticated requests.
      referrer: rc.apiKey ? rc.referrer : undefined,
      appFees: rc.apiKey ? appFees() : undefined,
    },
  });
}

// ---- execution helpers -------------------------------------------------------------------------
export async function bridgeStatus(requestId) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(requestId ?? ''))) throw new HttpError(400, 'Invalid requestId');
  return relayFetch('/intents/status/v3', { query: { requestId } });
}

// Signature steps (permits / authorizations) post the signed payload back to Relay.
const SIGNATURE_ENDPOINTS = [/^\/execute\/permits(\/v2)?$/, /^\/authorize(\/v\d)?$/, /^\/execute$/];

export async function bridgeSubmitSignature({ endpoint, method, body, signature } = {}) {
  const path = String(endpoint ?? '').split('?')[0];
  if (!SIGNATURE_ENDPOINTS.some((re) => re.test(path))) throw new HttpError(400, 'Unsupported signature endpoint');
  if (!/^0x[0-9a-fA-F]+$/.test(String(signature ?? ''))) throw new HttpError(400, 'Invalid signature');
  return relayFetch(path, { method: String(method ?? 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST', body, query: { signature } });
}

export function bridgeInfo() {
  return { enabled: rc.enabled, keyed: Boolean(rc.apiKey), appFeeBps: rc.appFeeBps };
}
