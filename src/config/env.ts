// Single place where every build-time (VITE_*) variable is read. See `.env.example` for documentation.
const raw = import.meta.env as Record<string, string | undefined>;

const str = (key: string, fallback = ''): string => {
  const v = raw[key];
  return v !== undefined && v !== '' ? v : fallback;
};

export const env = {
  /** 99901 = Elysium, 31337 = local Hardhat node. */
  chainId: Number(str('VITE_CHAIN_ID', '99901')),
  /** Browser RPC endpoints, comma separated and tried in order (use a private, rate-limit-free endpoint in production). */
  rpcUrl: str('VITE_RPC_URL'),
  explorerUrl: str('VITE_EXPLORER_URL'),
  /** Base URL of the relayer / indexer server. Empty string = same origin (`/api/...`, proxied in dev). */
  apiUrl: str('VITE_API_URL', '').replace(/\/$/, ''),
  /** WalletConnect Cloud project id (https://cloud.walletconnect.com). Needed for mobile wallets. */
  walletConnectProjectId: str('VITE_WALLETCONNECT_PROJECT_ID', 'elyusion-dev-placeholder'),
  /** Social links shown in the header / footer. */
  twitterUrl: str('VITE_TWITTER_URL', 'https://x.com/elyusionx'),
  telegramUrl: str('VITE_TELEGRAM_URL', 'https://t.me/elyusion'),
  /** Public site URL (used in docs examples). */
  siteUrl: str('VITE_SITE_URL', 'https://elyusion.app'),

  // Optional contract address overrides. When set they win over `src/config/deployments.json`.
  addresses: {
    stealth: str('VITE_STEALTH_ADDRESS'),
    poolFactory: str('VITE_POOL_FACTORY_ADDRESS'),
    swapRouter: str('VITE_SWAP_ROUTER_ADDRESS'),
    aggregatorRouter: str('VITE_AGGREGATOR_ROUTER_ADDRESS'),
    hypePool: str('VITE_HYPE_POOL_ADDRESS'),
    usdcPool: str('VITE_USDC_POOL_ADDRESS'),
    usdc: str('VITE_USDC_ADDRESS'),
    whype: str('VITE_WHYPE_ADDRESS'),
    v2Router: str('VITE_UNISWAP_V2_ROUTER'),
    v2Factory: str('VITE_UNISWAP_V2_FACTORY'),
  },
  /** Project token shown on the site (click-to-copy contract, explorer and buy links). Empty hides it. */
  tokenAddress: str('VITE_TOKEN_ADDRESS'),
  tokenSymbol: str('VITE_TOKEN_SYMBOL'),
  /** First block to scan for events (set to the deployment block to keep log queries cheap). */
  startBlock: Number(str('VITE_START_BLOCK', '0')),
} as const;
