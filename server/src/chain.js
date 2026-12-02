import { createPublicClient, fallback, http } from 'viem';
import { config } from './config.js';

const urls = [config.rpcUrl, ...config.rpcFallbacks.filter((u) => u !== config.rpcUrl)];

/** Main RPC first, then each fallback, so a rate-limited or offline endpoint does not stall the server. */
export const transport = () =>
  urls.length > 1
    ? fallback(urls.map((u) => http(u, { retryCount: 2, retryDelay: 400, timeout: 30_000 })), { rank: false })
    : http(urls[0], { retryCount: 3, timeout: 30_000 });

export const publicClient = createPublicClient({ chain: config.chain, transport: transport() });
