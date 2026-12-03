// Thin proxy over the Relay API (https://docs.relay.link) so the API key stays on the server.
// Only the fields the bridge UI needs are forwarded; everything else is dropped.
import { isAddress, parseAbi, verifyMessage } from 'viem';
import { config } from './config.js';
import { HttpError } from './errors.js';
import { publicClient } from './chain.js';

const rc = config.bridge;


/** Provider error text is shown to users, so strip the provider's name from it. */
function unbrand(msg) {
  if (typeof msg !== 'string') return msg;
  return msg.replace(/\b(the\s+)?relay(\.link)?('s)?\b(\s+(api|solver|service)\b)?/gi, 'the bridge').replace(/\s{2,}/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
}

export async function relayFetch(path, { method = 'GET', body, query } = {}) {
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
  if (res.status === 401 || res.status === 403) {
    console.error(`[bridge] ${path} rejected the API key (${res.status} ${data?.errorCode ?? ''}). Check RELAY_API_KEY.`);
    throw new HttpError(503, 'The bridge is unavailable right now');
  }
  if (!res.ok) {
    const revert = data?.errorData?.revert?.message;
    const msg = unbrand(data?.message || data?.error);
    throw new HttpError(res.status >= 500 ? 502 : 400, (msg && revert ? `${msg}: ${revert}` : msg) || `The bridge could not complete that request (${res.status})`);
  }
  return data;
}

// ---- address formats per chain family -------------------------------------------------------------
const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const ADDRESS_FORMATS = {
  evm: (v) => isAddress(v),
  hypevm: (v) => isAddress(v),
  svm: (v) => new RegExp(`^${BASE58}{32,44}$`).test(v),
  bvm: (v) => /^(bc1|tb1)[02-9ac-hj-np-z]{8,87}$/i.test(v) || new RegExp(`^[13]${BASE58}{25,34}$`).test(v),
  tvm: (v) => new RegExp(`^T${BASE58}{33}$`).test(v),
  tonvm: (v) => /^(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/.test(v) || /^-?\d:[0-9a-fA-F]{64}$/.test(v),
  xrpvm: (v) => new RegExp(`^r${BASE58}{24,34}$`).test(v),
  // Lighter credits an account number, not a wallet address.
  lvm: (v) => /^\d{1,15}$/.test(v),
};
const validAddress = (vmType, v) => typeof v === 'string' && (ADDRESS_FORMATS[vmType] ?? ((x) => /^[A-Za-z0-9:_-]{6,128}$/.test(x)))(v);
const validCurrency = (vmType, v) => typeof v === 'string' && (vmType === 'evm' ? isAddress(v) : /^[A-Za-z0-9:_-]{1,128}$/.test(v));
const anyAddress = (v) => typeof v === 'string' && Object.values(ADDRESS_FORMATS).some((f) => f(v));

// Valid-looking senders for price previews from chains where no wallet is connected. Never used for real orders.
const PREVIEW_SENDER = {
  svm: 'GTtzwxqy67xx9DVESJjx28TgXqpc8xTqtiytgNMaQBTE',
  bvm: 'bc1q4vxn43l44h30nkluqfxd9eckf45vr2awz38lwa',
  hypevm: '0x000000000000000000000000000000000000dEaD',
  tvm: 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL',
  tonvm: 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c',
};
const PREVIEW_RECIPIENT = { ...PREVIEW_SENDER, evm: '0x000000000000000000000000000000000000dEaD', xrpvm: 'rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh', lvm: '509564' };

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
    .filter((c) => !c.disabled && c.depositEnabled !== false && (c.vmType === 'evm' || ADDRESS_FORMATS[c.vmType]))
    .map((c) => ({
      id: Number(c.id),
      vmType: c.vmType,
      // Other chain families can only send through a deposit address (no wallet of theirs connects here).
      canSend: c.vmType === 'evm' || (Boolean(c.depositAddressEnabled) && Boolean(PREVIEW_SENDER[c.vmType])),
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
  const address = typeof body.address === 'string' && (isAddress(body.address) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(body.address)) ? body.address : undefined;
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
// RELAY_FEE_RECIPIENT, then TREASURY_ADDRESS, then the treasury the deployed fee settler pays out to.
let feeRecipient = rc.feeRecipient;
export async function resolveFeeRecipient() {
  if (feeRecipient || !(rc.appFeeBps > 0) || !config.contracts.feeSettler) return feeRecipient;
  feeRecipient = await publicClient
    .readContract({ address: config.contracts.feeSettler, abi: parseAbi(['function treasury() view returns (address)']), functionName: 'treasury' })
    .then((a) => (isAddress(a) && !/^0x0{40}$/i.test(a) ? a : undefined))
    .catch(() => undefined);
  return feeRecipient;
}

const appFees = async () => {
  if (!(rc.appFeeBps > 0)) return undefined;
  const recipient = await resolveFeeRecipient();
  return recipient ? [{ recipient, fee: String(rc.appFeeBps) }] : undefined;
};

// Deposit-address quotes have no connected wallet: Relay still needs a placeholder sender.
const DEPOSIT_USER = '0x000000000000000000000000000000000000dEaD';
// The zero address as refundTo tells Relay to refund whoever sent the deposit.
const REFUND_TO_DEPOSITOR = '0x0000000000000000000000000000000000000000';

export async function bridgeQuote(b = {}) {
  // /quote/v3 answers 401 to every request without a key.
  if (!rc.apiKey) throw new HttpError(503, 'Bridge quotes are unavailable right now');
  const originChainId = Number(b.originChainId);
  const destinationChainId = Number(b.destinationChainId);
  if (!Number.isInteger(originChainId) || !Number.isInteger(destinationChainId)) throw new HttpError(400, 'Invalid chain');
  const chains = await bridgeChains();
  const origin = chains.find((c) => c.id === originChainId);
  const destination = chains.find((c) => c.id === destinationChainId);
  if (!origin || !destination) throw new HttpError(400, 'That network is not available');
  if (!origin.canSend) throw new HttpError(400, `Sending from ${origin.name} is not available yet`);

  let recipient = typeof b.recipient === 'string' ? b.recipient.trim() : '';
  if (recipient && !validAddress(destination.vmType, recipient)) throw new HttpError(400, `Enter a valid ${destination.name} address`);
  // Price-only quote until the user enters their own address there: nothing in it can be executed.
  // (Without a recipient the sender would be used, which is the wrong format when the chain families differ.)
  let priceOnly = false;
  const evmDestination = destination.vmType === 'evm' || destination.vmType === 'hypevm';
  if (!recipient && (!evmDestination || origin.vmType !== 'evm')) {
    if (b.useDepositAddress === true || !PREVIEW_RECIPIENT[destination.vmType]) throw new HttpError(400, `Enter the ${destination.name} address that should receive the funds`);
    recipient = PREVIEW_RECIPIENT[destination.vmType];
    priceOnly = true;
  }
  if (!validCurrency(origin.vmType, b.originCurrency) || !validCurrency(destination.vmType, b.destinationCurrency)) throw new HttpError(400, 'Invalid token');
  if (!/^\d{1,78}$/.test(String(b.amount ?? ''))) throw new HttpError(400, 'Invalid amount');

  const nativeOrigin = origin.vmType !== 'evm';
  let deposit = b.useDepositAddress === true;
  let user = b.user;
  let refundTo;
  let preview = false;
  if (nativeOrigin) {
    // No wallet from that chain connects here: always a deposit address, refunded to the sender's own address.
    const refund = typeof b.refundTo === 'string' ? b.refundTo.trim() : '';
    if (refund && !validAddress(origin.vmType, refund)) throw new HttpError(400, `Enter a valid ${origin.name} refund address`);
    if (deposit && !refund) throw new HttpError(400, `Enter your ${origin.name} address for refunds`);
    preview = !deposit;
    deposit = true;
    user = refund || PREVIEW_SENDER[origin.vmType];
    refundTo = user;
  } else if (deposit) {
    if (!recipient || /^0x0{40}$/i.test(recipient) || recipient.toLowerCase() === DEPOSIT_USER.toLowerCase()) throw new HttpError(400, 'Enter the address that should receive the funds');
    if (b.refundTo && !isAddress(String(b.refundTo))) throw new HttpError(400, 'Invalid refund address');
    user = DEPOSIT_USER;
    refundTo = b.refundTo || REFUND_TO_DEPOSITOR;
  } else if (!isAddress(String(user ?? ''))) {
    throw new HttpError(400, 'Invalid user');
  }

  const slippage = b.slippageTolerance !== undefined && /^\d{1,4}$/.test(String(b.slippageTolerance)) ? String(b.slippageTolerance) : undefined;
  const fees = await appFees();
  // v3 rejects unknown fields with 400, so only documented parameters go in this body.
  const quote = await relayFetch('/quote/v3', {
    method: 'POST',
    body: {
      user,
      recipient: recipient || undefined,
      originChainId,
      destinationChainId,
      originCurrency: b.originCurrency,
      destinationCurrency: b.destinationCurrency,
      amount: String(b.amount),
      tradeType: b.tradeType === 'EXACT_OUTPUT' ? 'EXACT_OUTPUT' : 'EXACT_INPUT',
      slippageTolerance: slippage,
      topupGas: b.topupGas === true ? true : undefined,
      useDepositAddress: deposit || undefined,
      refundTo,
      referrer: rc.referrer,
      appFees: fees,
    },
  });
  // A preview's deposit address refunds to a placeholder, so it must never be shown or funded.
  if (preview) for (const st of quote.steps ?? []) delete st.depositAddress;
  if (priceOnly) quote.steps = [];
  return quote;
}

// ---- execution helpers -------------------------------------------------------------------------
export async function bridgeStatus(requestId) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(requestId ?? ''))) throw new HttpError(400, 'Invalid requestId');
  return relayFetch('/intents/status/v3', { query: { requestId } });
}

// ---- history / lookup (requests/v3 needs the API key) ---------------------------------------------
const slimAmount = (c) =>
  c?.currency && {
    chainId: Number(c.currency.chainId),
    symbol: c.currency.symbol,
    name: c.currency.name,
    address: c.currency.address,
    decimals: c.currency.decimals,
    logoURI: c.currency.metadata?.logoURI,
    amount: c.amountFormatted,
    amountUsd: c.amountUsd,
  };

const slimTx = (t) => ({ hash: t.txHash ?? t.hash ?? null, chainId: Number(t.chainId), timestamp: t.timestamp ?? null, status: t.status ?? null, block: t.block ?? null, feeUsd: t.feeUsd ?? null });

const usdCost = (f) => (f?.usd !== undefined ? String(-Number(f.usd)) : undefined);

function slimRequest(r) {
  const d = r.data ?? {};
  const route = d.route?.actual?.origin ? d.route.actual : d.route?.quoted ?? {};
  const fees = d.fees?.actual ?? d.fees?.quoted ?? {};
  return {
    id: r.id,
    status: r.status,
    type: r.requestType ?? null,
    user: r.user,
    recipient: r.recipient,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    from: slimAmount(route.origin?.inputCurrency),
    to: slimAmount(route.destination?.outputCurrency),
    slippageBps: d.slippageTolerance ?? null,
    timeEstimate: d.timeEstimate ?? null,
    failReason: d.failReason ?? null,
    refundFailReason: d.refundFailReason ?? null,
    feesUsd: { execution: usdCost(fees.execution), service: usdCost(fees.platform), swap: usdCost(fees.swap), app: usdCost(fees.app) },
    inTxs: (d.inTxs ?? []).map(slimTx).filter((t) => t.hash),
    outTxs: (d.outTxs ?? []).map(slimTx).filter((t) => t.hash),
  };
}

const REQUEST_ID = /^0x[0-9a-fA-F]{64}$/;
const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;

/** Must match `historyMessage` in src/lib/bridge.ts byte for byte. */
const historyMessage = (address, issuedAt) => `Elyusion\nView my bridge history\n\nWallet: ${address.toLowerCase()}\nIssued: ${issuedAt}`;

const requireKey = () => {
  if (!rc.apiKey) throw new HttpError(503, 'Bridge history is unavailable right now');
};

const pageParams = (src) => ({
  limit: Math.min(Math.max(Number(src.limit) || 10, 1), 20),
  continuation: typeof src.continuation === 'string' && src.continuation.length < 600 ? src.continuation : undefined,
  sortBy: 'createdAt',
  sortDirection: 'desc',
  includePendingRequests: true,
});

const page = (data) => ({ requests: (data.requests ?? []).map(slimRequest), continuation: data.continuation ?? null });

/** Lookup by bridge (request) ID only. Hashes and addresses are deliberately not searchable. */
export async function bridgeRequest(query = {}) {
  requireKey();
  const id = String(query.id ?? '').trim();
  if (!REQUEST_ID.test(id)) throw new HttpError(400, 'Enter a valid bridge ID');
  const data = await relayFetch('/requests/v3', { query: { ...pageParams({ limit: 1 }), id } });
  return page({ requests: (data.requests ?? []).filter((r) => r.id?.toLowerCase() === id.toLowerCase()) });
}

/** Bridges started by funds sent to a deposit address. Deposit addresses are only shown to whoever requested them. */
export async function bridgeDeposits(query = {}) {
  requireKey();
  const address = String(query.address ?? '').trim();
  if (!anyAddress(address)) throw new HttpError(400, 'Invalid deposit address');
  const data = await relayFetch('/requests/v3', { query: { ...pageParams({ limit: 10 }), depositAddress: address } });
  return page(data);
}

/** A wallet's own history, gated by a signed message proving the caller controls that wallet. */
export async function bridgeHistory(body = {}) {
  requireKey();
  const { address, issuedAt, signature } = body;
  if (typeof address !== 'string' || !isAddress(address)) throw new HttpError(400, 'Invalid address');
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature) || signature.length > 2000) throw new HttpError(400, 'Invalid signature');
  const issued = typeof issuedAt === 'string' ? Date.parse(issuedAt) : NaN;
  const age = Date.now() - issued;
  if (!Number.isFinite(issued) || age > HISTORY_TTL_MS || age < -5 * 60 * 1000) throw new HttpError(401, 'Signature expired, sign again to view your bridges');
  const ok = await verifyMessage({ address, message: historyMessage(address, issuedAt), signature }).catch(() => false);
  if (!ok) throw new HttpError(401, 'Signature does not match this wallet');
  const data = await relayFetch('/requests/v3', { query: { ...pageParams(body), user: address } });
  return page(data);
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
  return { enabled: rc.enabled, keyed: Boolean(rc.apiKey), appFeeBps: feeRecipient ? rc.appFeeBps : 0 };
}
