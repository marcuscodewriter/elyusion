import { config } from './config.js';
import { HttpError } from './errors.js';

const cache = new Map(); // key -> { at, value }

async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return value;
}

/** One call to the Etherscan-compatible explorer API. Retries once when the explorer reports it is busy. */
async function explorerCall(params, attempt = 0) {
  if (!config.explorerApi) throw new HttpError(503, 'Token lookups are unavailable right now');
  const url = new URL(config.explorerApi);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  let data;
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; Elyusion/1.0)' }, signal: AbortSignal.timeout(15_000) });
    data = await res.json();
  } catch {
    data = null;
  }
  if (data?.status === '1' || (data?.message === 'No tokens found' && Array.isArray(data?.result))) return data.result;
  if (attempt < 1) {
    await new Promise((r) => setTimeout(r, 800));
    return explorerCall(params, attempt + 1);
  }
  throw new HttpError(502, 'Token lookups are unavailable right now');
}

/** ERC-20 tokens held by an address, with raw balances. */
export function walletTokens(address) {
  return cached(`wt:${address.toLowerCase()}`, 20_000, async () => {
    const rows = await explorerCall({ module: 'account', action: 'addresstokenbalance', address, page: 1, offset: 200 });
    return (Array.isArray(rows) ? rows : [])
      .map((r) => ({
        address: r.TokenAddress,
        symbol: String(r.TokenSymbol ?? '').slice(0, 16),
        name: String(r.TokenName ?? '').slice(0, 64),
        decimals: Number(r.TokenDivisor ?? 18),
        balance: String(r.TokenQuantity ?? '0'),
      }))
      .filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address) && /^\d+$/.test(t.balance) && t.balance !== '0');
  });
}

export function holderCount(token) {
  return cached(`hc:${token.toLowerCase()}`, 10 * 60_000, async () => Number(await explorerCall({ module: 'token', action: 'tokenholdercount', contractaddress: token })));
}
