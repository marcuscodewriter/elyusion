import { formatUnits, parseAbi, zeroAddress } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { relayFetch } from './bridge.js';

const v2FactoryAbi = parseAbi(['function getPair(address, address) view returns (address)']);
const pairAbi = parseAbi(['function getReserves() view returns (uint112, uint112, uint32)', 'function token0() view returns (address)']);
const erc20Abi = parseAbi(['function decimals() view returns (uint8)']);

const cache = new Map(); // lowercase token -> { at, price }
const TTL = 5 * 60_000;
const lc = (s) => String(s).toLowerCase();

/** Price from the external price feed only, never derived from on-chain pools. */
export async function listedPrice(token) {
  if (config.contracts.whype && lc(token) === lc(config.contracts.whype)) token = zeroAddress;
  const data = await relayFetch('/currencies/token/price/v2', { query: { address: token, chainId: config.chainId } });
  const p = Number(data?.price);
  return Number.isFinite(p) && p > 0 ? p : null;
}

/** Pair with WHYPE on Elysium's main exchange: { pair, tokenReserve, whypeReserve, decimals } or null. */
export async function whypePair(token) {
  const { v2Factory, whype } = config.contracts;
  if (!v2Factory || !whype || lc(token) === lc(whype) || token === zeroAddress) return null;
  const pair = await publicClient.readContract({ address: v2Factory, abi: v2FactoryAbi, functionName: 'getPair', args: [token, whype] }).catch(() => zeroAddress);
  if (!pair || pair === zeroAddress) return null;
  const [[r0, r1], token0, decimals] = await Promise.all([
    publicClient.readContract({ address: pair, abi: pairAbi, functionName: 'getReserves' }),
    publicClient.readContract({ address: pair, abi: pairAbi, functionName: 'token0' }),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
  ]);
  const tokenFirst = lc(token0) === lc(token);
  return { pair, tokenReserve: tokenFirst ? r0 : r1, whypeReserve: tokenFirst ? r1 : r0, decimals: Number(decimals) };
}

async function dexPrice(token) {
  const p = await whypePair(token);
  if (!p || p.tokenReserve === 0n) return null;
  const hype = await usdPrice(zeroAddress);
  if (!hype) return null;
  return (Number(formatUnits(p.whypeReserve, 18)) / Number(formatUnits(p.tokenReserve, p.decimals))) * hype;
}

/** USD price for a token on this chain (address(0) is native HYPE), or null when nobody prices it. */
export async function usdPrice(token) {
  if (config.contracts.whype && lc(token) === lc(config.contracts.whype)) return usdPrice(zeroAddress);
  const key = lc(token);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.price;
  let price = await listedPrice(token).catch(() => null);
  if (price === null) price = await dexPrice(token).catch(() => null);
  cache.set(key, { at: Date.now(), price });
  return price;
}

export async function usdPrices(tokens) {
  const unique = [...new Set(tokens.map(lc))];
  const out = {};
  await Promise.all(unique.map(async (t) => (out[t] = await usdPrice(t))));
  return out;
}
