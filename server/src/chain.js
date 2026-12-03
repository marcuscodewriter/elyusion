import { createPublicClient, fallback, http } from 'viem';
import { config } from './config.js';

const PUBLIC_RPC = { 99901: 'https://rpc.elysium.kinetiq.xyz' };

// The public endpoint is always the last resort: free-tier provider keys reject wide eth_getLogs ranges
// (Alchemy free allows 10 blocks), which would otherwise stall the indexer.
const urls = [...new Set([config.rpcUrl, ...config.rpcFallbacks, PUBLIC_RPC[config.chainId]].filter(Boolean))];

/** Main RPC first, then each fallback, so a rate-limited or offline endpoint does not stall the server. */
export const transport = () =>
  urls.length > 1
    ? fallback(urls.map((u) => http(u, { retryCount: 2, retryDelay: 400, timeout: 30_000 })), { rank: false })
    : http(urls[0], { retryCount: 3, timeout: 30_000 });

export const publicClient = createPublicClient({ chain: config.chain, transport: transport() });

// Blocks are ~0.1s apart and the endpoints can disagree on the head by a block or two. Scanning a little
// behind the head keeps a log query from asking one node for a block it has not seen yet.
const HEAD_LAG = 20n;

/** Latest block that every endpoint has. Use it as the upper bound for eth_getLogs scans. */
export async function safeHead() {
  const head = await publicClient.getBlockNumber();
  return head > HEAD_LAG ? head - HEAD_LAG : 0n;
}
