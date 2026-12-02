// Private-swap routing through the KyberSwap aggregator (every DEX on Elysium, including Uniswap V3/V4).
// The browser asks for a route, then for calldata that sends the output back to the Elyusion swap router.
import { isAddress, zeroAddress } from 'viem';
import { config } from './config.js';
import { HttpError } from './errors.js';

const NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const asKyberToken = (t) => (t.toLowerCase() === zeroAddress ? NATIVE : t);

async function kyber(path, init = {}) {
  const headers = { 'content-type': 'application/json', 'x-client-id': config.swap.clientId };
  if (config.swap.apiKey) headers['X-Api-Key'] = config.swap.apiKey;
  const res = await fetch(`${config.swap.apiUrl}/${config.swap.chain}/api/v1${path}`, { ...init, headers, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const body = res ? await res.json().catch(() => null) : null;
  if (!res || !res.ok || !body || body.code !== 0 || !body.data) {
    const msg = String(body?.message ?? '');
    if (/route not found|no route|insufficient liquidity/i.test(msg)) throw new HttpError(404, 'No market can fill this swap right now. Try a smaller amount or another token.');
    if (res?.status === 429) throw new HttpError(429, 'Price service is busy. Try again in a moment.');
    throw new HttpError(502, 'Could not get a price right now. Try again in a moment.');
  }
  return body.data;
}

export function swapInfo() {
  return { enabled: config.swap.enabled, aggregatorRouter: config.swap.kyberRouter };
}

/** Best route for `amountIn` (base units) of tokenIn -> tokenOut. HYPE is address(0). */
export async function swapQuote(q = {}) {
  if (!config.swap.enabled) throw new HttpError(503, 'Swap routing is off');
  const { tokenIn, tokenOut } = q;
  const amountIn = String(q.amountIn ?? '');
  if (!isAddress(String(tokenIn)) || !isAddress(String(tokenOut))) throw new HttpError(400, 'Invalid token');
  if (!/^[1-9][0-9]{0,77}$/.test(amountIn)) throw new HttpError(400, 'Invalid amount');
  const params = new URLSearchParams({ tokenIn: asKyberToken(tokenIn), tokenOut: asKyberToken(tokenOut), amountIn, gasInclude: 'false' });
  const data = await kyber(`/routes?${params}`);
  const s = data.routeSummary;
  return {
    amountOut: s.amountOut,
    amountInUsd: s.amountInUsd,
    amountOutUsd: s.amountOutUsd,
    sources: [...new Set((s.route ?? []).flat().map((h) => h.exchange))],
    routeSummary: s,
    routerAddress: data.routerAddress,
  };
}

/** Calldata for a route whose output is sent to (and paid from) `account`, the Elyusion swap router. */
export async function swapBuild(body = {}) {
  if (!config.swap.enabled) throw new HttpError(503, 'Swap routing is off');
  const { routeSummary, account } = body;
  if (!routeSummary || typeof routeSummary !== 'object') throw new HttpError(400, 'Missing route');
  if (!isAddress(String(account))) throw new HttpError(400, 'Invalid account');
  const slippageTolerance = Math.max(1, Math.min(5000, Math.round(Number(body.slippageBps) || 50)));
  const deadline = Math.floor(Date.now() / 1000) + 20 * 60;
  const data = await kyber('/route/build', {
    method: 'POST',
    body: JSON.stringify({ routeSummary, sender: account, recipient: account, slippageTolerance, deadline, source: config.swap.clientId }),
  });
  if (config.swap.kyberRouter && data.routerAddress.toLowerCase() !== config.swap.kyberRouter.toLowerCase()) {
    throw new HttpError(502, 'Swap route uses an unexpected contract');
  }
  return { to: data.routerAddress, data: data.data, value: data.transactionValue ?? '0', amountIn: data.amountIn, amountOut: data.amountOut, deadline };
}
