// Central place that reads every server-side environment variable. See ../.env.example for documentation.
import 'dotenv/config';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineChain, isAddress, zeroAddress } from 'viem';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
// The root .env is shared with the frontend and contracts; server/.env (if present) wins.
dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(here, '..', '.env'), override: true });

const env = (k, d = '') => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const num = (k, d) => (Number.isFinite(Number(env(k))) && env(k) !== '' ? Number(env(k)) : d);
const bool = (k, d = false) => (env(k) ? ['1', 'true', 'yes'].includes(env(k).toLowerCase()) : d);

const chainId = num('CHAIN_ID', num('VITE_CHAIN_ID', 99901));
const DEFAULT_RPC = { 99901: 'https://rpc.elysium.kinetiq.xyz', 99801: 'https://testnet-rpc.elysium.kinetiq.xyz', 31337: 'http://127.0.0.1:8545' };
const rpcUrl = env('RPC_URL', chainId === 99901 ? env('ELYSIUM_RPC_URL', DEFAULT_RPC[chainId]) : chainId === 99801 ? env('ELYSIUM_TESTNET_RPC_URL', DEFAULT_RPC[chainId]) : DEFAULT_RPC[chainId] ?? '');
if (!rpcUrl) throw new Error('RPC_URL is required for this CHAIN_ID');

export const chain = defineChain({
  id: chainId,
  name: chainId === 99901 ? 'Elysium' : chainId === 99801 ? 'Elysium Testnet' : `Chain ${chainId}`,
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});

// ---- contract addresses: deployments.json (written by the deploy script) + env overrides -----------
const deploymentsFile = env('DEPLOYMENTS_FILE', path.join(root, 'src', 'config', 'deployments.json'));
let deployment = {};
try {
  deployment = JSON.parse(fs.readFileSync(deploymentsFile, 'utf8'))[String(chainId)] ?? {};
} catch {
  /* no deployments file: rely on env */
}
const addr = (...candidates) => candidates.find((a) => a && isAddress(a));

const poolFactory = addr(env('POOL_FACTORY_ADDRESS'), env('VITE_POOL_FACTORY_ADDRESS'), deployment.contracts?.ElyusionPoolFactory);

const pools = (deployment.pools ?? []).map((p) => ({ ...p }));
const overridePool = (symbol, token, decimals, address) => {
  if (!address || !isAddress(address)) return;
  const existing = pools.find((p) => p.symbol === symbol);
  if (existing) existing.pool = address;
  else pools.push({ symbol, name: symbol, token, decimals, pool: address });
};
overridePool('HYPE', zeroAddress, 18, env('HYPE_POOL_ADDRESS', env('VITE_HYPE_POOL_ADDRESS')));
overridePool('USDC', env('USDC_ADDRESS', env('VITE_USDC_ADDRESS', deployment.infra?.usdc ?? '')), 6, env('USDC_POOL_ADDRESS', env('VITE_USDC_POOL_ADDRESS')));

const rawKey = env('RELAYER_PRIVATE_KEY');
const relayerKey = rawKey ? (rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`) : '';
if (relayerKey && !/^0x[0-9a-fA-F]{64}$/.test(relayerKey)) throw new Error('RELAYER_PRIVATE_KEY must be 32 bytes of hex (64 characters, optionally prefixed with 0x)');

export const config = {
  port: num('PORT', num('SERVER_PORT', 3004)),
  host: env('HOST', '0.0.0.0'),
  corsOrigins: env('CORS_ORIGINS', '*').split(',').map((s) => s.trim()).filter(Boolean),
  // Serves the built site (dist/) from this process whenever it exists, so site and API share one origin.
  serveStatic: bool('SERVE_STATIC', fs.existsSync(path.join(env('STATIC_DIR', path.join(root, 'dist')), 'index.html'))),
  staticDir: env('STATIC_DIR', path.join(root, 'dist')),
  dataDir: env('DATA_DIR', path.join(here, '..', 'data')),
  chain,
  chainId,
  rpcUrl,
  contracts: {
    poolFactory,
    usdc: addr(env('USDC_ADDRESS'), env('VITE_USDC_ADDRESS'), deployment.infra?.usdc),
    whype: addr(env('WHYPE_ADDRESS'), env('VITE_WHYPE_ADDRESS'), deployment.infra?.whype),
    v2Router: addr(env('UNISWAP_V2_ROUTER'), env('VITE_UNISWAP_V2_ROUTER'), deployment.infra?.v2Router),
    swapRouter: addr(env('SWAP_ROUTER_ADDRESS'), env('VITE_SWAP_ROUTER_ADDRESS'), deployment.contracts?.ElyusionPrivateSwapRouter),
    feeSettler: addr(env('FEE_SETTLER_ADDRESS'), deployment.contracts?.ElyusionFeeSettler),
    // Pools known at boot. Pools opened later through the factory are discovered by the indexer.
    pools,
  },
  // 0 means "not set", so the block recorded by the deploy script is used.
  startBlock: num('START_BLOCK', 0) || num('VITE_START_BLOCK', 0) || deployment.startBlock || 0,
  indexer: {
    enabled: bool('INDEXER_ENABLED', true),
    pollMs: num('INDEXER_POLL_MS', 4000),
    blockRange: num('INDEXER_BLOCK_RANGE', 5000),
  },
  // Bridge page: proxy to the Relay API. The key never reaches the browser.
  bridge: {
    enabled: bool('BRIDGE_ENABLED', true),
    apiUrl: env('RELAY_API_URL', 'https://api.relay.link').replace(/\/$/, ''),
    apiKey: env('RELAY_API_KEY'),
    referrer: env('RELAY_REFERRER', 'elyusion'),
    appFeeBps: num('RELAY_APP_FEE_BPS', 0),
    feeRecipient: addr(env('RELAY_FEE_RECIPIENT'), env('TREASURY_ADDRESS')),
  },
  // Swap every non-HYPE fee to HYPE right after it is earned (relayer fees and treasury fees).
  settle: {
    enabled: bool('AUTO_SETTLE', true),
    slippageBps: num('SETTLE_SLIPPAGE_BPS', 300),
  },
  relayer: {
    enabled: bool('RELAYER_ENABLED', !!relayerKey) && !!relayerKey,
    privateKey: relayerKey,
    feeBps: num('RELAYER_FEE_BPS', 30),
    // minimum fee per asset, in the asset's smallest unit
    minFee: { HYPE: env('RELAYER_MIN_FEE_HYPE', '1000000000000000'), USDC: env('RELAYER_MIN_FEE_USDC', '20000'), default: env('RELAYER_MIN_FEE_DEFAULT', '0') },
  },
};
