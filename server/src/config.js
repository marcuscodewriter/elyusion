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
const DEFAULT_RPC = { 99901: 'https://rpc.elysium.kinetiq.xyz', 31337: 'http://127.0.0.1:8545' };
const rpcUrl = env('RPC_URL', chainId === 99901 ? env('ELYSIUM_RPC_URL', DEFAULT_RPC[chainId]) : DEFAULT_RPC[chainId] ?? '');
if (!rpcUrl) throw new Error('RPC_URL is required for this CHAIN_ID');
// Extra endpoints tried in order when the main one is rate limited or down (comma separated).
const rpcFallbacks = env('RPC_FALLBACK_URLS').split(',').map((s) => s.trim()).filter(Boolean);

export const chain = defineChain({
  id: chainId,
  name: chainId === 99901 ? 'Elysium' : `Chain ${chainId}`,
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
const addrList = (k) => env(k).split(',').map((s) => s.trim()).filter((a) => isAddress(a));

// Known Elysium mainnet infrastructure, used when nothing else is configured.
const ELYSIUM_INFRA = chainId === 99901
  ? { whype: '0xbA876237B0F021A6c6D852d6c26E107997cC5E81', v2Router: '0xE783DE89a7F0408687f051e3E6D0BEb62719EbAd', v2Factory: '0xBbBcC62853a5fA27b93d6Bab3E6F7ce841E25Df2', usdc: '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65' }
  : {};
const DEFAULT_EXPLORER = { 99901: 'https://elysium.kinetiq.xyz' };
const explorerUrl = env('ELYSIUM_EXPLORER_URL', env('VITE_EXPLORER_URL', DEFAULT_EXPLORER[chainId] ?? '')).replace(/\/$/, '');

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
  rpcFallbacks,
  contracts: {
    poolFactory,
    usdc: addr(env('USDC_ADDRESS'), env('VITE_USDC_ADDRESS'), deployment.infra?.usdc, ELYSIUM_INFRA.usdc),
    whype: addr(env('WHYPE_ADDRESS'), env('VITE_WHYPE_ADDRESS'), deployment.infra?.whype, ELYSIUM_INFRA.whype),
    v2Router: addr(env('UNISWAP_V2_ROUTER'), env('VITE_UNISWAP_V2_ROUTER'), deployment.infra?.v2Router, ELYSIUM_INFRA.v2Router),
    v2Factory: addr(env('UNISWAP_V2_FACTORY'), env('VITE_UNISWAP_V2_FACTORY'), deployment.infra?.v2Factory, ELYSIUM_INFRA.v2Factory),
    stealth: addr(env('STEALTH_ADDRESS'), env('VITE_STEALTH_ADDRESS'), deployment.contracts?.ElyusionStealth),
    swapRouter: addr(env('SWAP_ROUTER_ADDRESS'), env('VITE_SWAP_ROUTER_ADDRESS'), deployment.contracts?.ElyusionAggregatorSwapRouter, deployment.contracts?.ElyusionPrivateSwapRouter),
    feeSettler: addr(env('FEE_SETTLER_ADDRESS'), deployment.contracts?.ElyusionFeeSettler),
    // Pools known at boot. Pools opened later through the factory are discovered by the indexer.
    pools,
  },
  // 0 means "not set", so the block recorded by the deploy script is used.
  startBlock: num('START_BLOCK', 0) || num('VITE_START_BLOCK', 0) || deployment.startBlock || 0,
  indexer: {
    enabled: bool('INDEXER_ENABLED', true),
    pollMs: num('INDEXER_POLL_MS', 4000),
    blockRange: num('INDEXER_BLOCK_RANGE', 100_000),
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
  // Etherscan-compatible explorer API: wallet token lists and holder counts.
  explorerApi: env('EXPLORER_API_URL', explorerUrl ? `${explorerUrl}/api` : ''),
  // Project token shown on the analytics page.
  token: {
    address: addr(env('TOKEN_ADDRESS'), env('VITE_TOKEN_ADDRESS')),
    // Whole tokens minted at launch. Set it if the token can be burned with burn(), so those burns are counted.
    initialSupply: env('TOKEN_INITIAL_SUPPLY'),
    burnAddresses: [...new Set(['0x000000000000000000000000000000000000dEaD', zeroAddress, ...addrList('TOKEN_BURN_ADDRESSES')])],
    // Team, treasury or vesting wallets left out of the circulating supply.
    lockedAddresses: addrList('TOKEN_LOCKED_ADDRESSES'),
  },
  analytics: {
    enabled: bool('ANALYTICS_ENABLED', true),
    pollMs: num('ANALYTICS_POLL_MS', 30_000),
  },
  // The relayer pays the gas to collect tokens from stealth addresses that hold no HYPE.
  sponsor: {
    enabled: bool('STEALTH_GAS_SPONSOR', true),
    maxPerRequestHype: env('STEALTH_SPONSOR_MAX_HYPE', '0.005'),
    dailyCapHype: env('STEALTH_SPONSOR_DAILY_CAP_HYPE', '0.5'),
    perAddressPerDay: num('STEALTH_SPONSOR_PER_ADDRESS', 3),
  },
  // Private-swap routes from the KyberSwap aggregator (covers every DEX on Elysium).
  swap: {
    enabled: bool('SWAP_ROUTING_ENABLED', chainId === 99901),
    apiUrl: env('KYBER_API_URL', 'https://aggregator-api.kyberswap.com').replace(/\/$/, ''),
    chain: env('KYBER_CHAIN', 'elysium'),
    clientId: env('KYBER_CLIENT_ID', 'elyusion'),
    apiKey: env('KYBER_API_KEY'),
    kyberRouter: addr(env('KYBER_ROUTER_ADDRESS'), chainId === 99901 ? '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5' : ''),
  },
  // Swap every non-HYPE fee to HYPE right after it is earned (relayer fees and treasury fees).
  settle: {
    enabled: bool('AUTO_SETTLE', true),
    slippageBps: num('SETTLE_SLIPPAGE_BPS', 300),
    maxLossBps: num('SETTLE_MAX_LOSS_BPS', 500),
  },
  relayer: {
    enabled: bool('RELAYER_ENABLED', !!relayerKey) && !!relayerKey,
    privateKey: relayerKey,
    feeBps: num('RELAYER_FEE_BPS', 30),
    // minimum fee per asset, in the asset's smallest unit
    minFee: { HYPE: env('RELAYER_MIN_FEE_HYPE', '1000000000000000'), USDC: env('RELAYER_MIN_FEE_USDC', '20000'), default: env('RELAYER_MIN_FEE_DEFAULT', '0') },
  },
};
