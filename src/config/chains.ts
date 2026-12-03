import { defineChain, fallback, http } from 'viem';
import { env } from './env';

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
const PUBLIC_RPC = 'https://rpc.elysium.kinetiq.xyz';

/** VITE_RPC_URL may list several endpoints separated by commas; the public endpoint is always the last resort. */
const configuredRpcs = env.rpcUrl
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/**
 * Elysium - an Arbitrum Orbit L2 settling to HyperEVM. Native gas token: HYPE (18 decimals).
 * RPC / explorer defaults can be overridden with VITE_RPC_URL / VITE_EXPLORER_URL.
 */
export const elysium = defineChain({
  id: 99901,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [...new Set(env.chainId === 99901 ? [...configuredRpcs, PUBLIC_RPC] : [PUBLIC_RPC])] } },
  blockExplorers: {
    default: { name: 'Elysium Explorer', url: env.chainId === 99901 && env.explorerUrl ? env.explorerUrl : 'https://elysium.kinetiq.xyz' },
  },
  contracts: { multicall3: { address: MULTICALL3 } },
});

/** In-process development chain (`npx hardhat node`). */
export const localChain = defineChain({
  id: 31337,
  name: 'Local Hardhat',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [env.chainId === 31337 && configuredRpcs[0] ? configuredRpcs[0] : 'http://127.0.0.1:8545'] } },
});

const ALL = [elysium, localChain] as const;

/** The chain this deployment of the site talks to. */
export const activeChain = ALL.find((c) => c.id === env.chainId) ?? elysium;

/**
 * Batched JSON-RPC with retries, falling through the configured endpoints in order. Batching turns the many small
 * reads of a page load into a handful of requests, which keeps shared endpoints from answering 429.
 */
export function rpcTransport() {
  const urls = activeChain.rpcUrls.default.http;
  const one = (u: string) => http(u, { batch: { batchSize: 50, wait: 20 }, retryCount: 4, retryDelay: 300, timeout: 20_000 });
  return urls.length > 1 ? fallback(urls.map(one), { rank: false }) : one(urls[0]!);
}

// Blocks are ~0.1s apart and endpoints can disagree on the head by a block or two; a free-tier key that refuses
// eth_getLogs hands the query to the next endpoint, which may not have the newest block yet.
const HEAD_LAG = 20n;

/** Upper bound for eth_getLogs scans: a block every endpoint has. Later blocks are picked up by the next scan. */
export async function scanHead(client: { getBlockNumber: () => Promise<bigint> }) {
  const head = await client.getBlockNumber();
  return head > HEAD_LAG ? head - HEAD_LAG : 0n;
}

export const explorerUrl = (activeChain.blockExplorers as { default: { url: string } } | undefined)?.default.url ?? '';
export const explorerTx = (hash: string) => (explorerUrl ? `${explorerUrl}/tx/${hash}` : '');
export const explorerAddress = (addr: string) => (explorerUrl ? `${explorerUrl}/address/${addr}` : '');
export const explorerToken = (addr: string) => (explorerUrl ? `${explorerUrl}/token/${addr}` : '');

export const NATIVE_SYMBOL = 'HYPE';
