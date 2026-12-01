import { defineChain } from 'viem';
import { env } from './env';

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;

/**
 * Elysium - an Arbitrum Orbit L2 settling to HyperEVM. Native gas token: HYPE (18 decimals).
 * RPC / explorer defaults can be overridden with VITE_RPC_URL / VITE_EXPLORER_URL.
 */
export const elysium = defineChain({
  id: 99901,
  name: 'Elysium',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [env.chainId === 99901 && env.rpcUrl ? env.rpcUrl : 'https://rpc.elysium.kinetiq.xyz'] } },
  blockExplorers: {
    default: { name: 'Elysium Explorer', url: env.chainId === 99901 && env.explorerUrl ? env.explorerUrl : 'https://elysium.kinetiq.xyz' },
  },
  contracts: { multicall3: { address: MULTICALL3 } },
});

export const elysiumTestnet = defineChain({
  id: 99801,
  name: 'Elysium Testnet',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: {
    default: { http: [env.chainId === 99801 && env.rpcUrl ? env.rpcUrl : 'https://testnet-rpc.elysium.kinetiq.xyz'] },
  },
  blockExplorers: {
    default: {
      name: 'Elysium Testnet Explorer',
      url: env.chainId === 99801 && env.explorerUrl ? env.explorerUrl : 'https://testnet.elysium.kinetiq.xyz',
    },
  },
  contracts: { multicall3: { address: MULTICALL3 } },
  testnet: true,
});

export const localChain = defineChain({
  id: 31337,
  name: 'Local Hardhat',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: [env.chainId === 31337 && env.rpcUrl ? env.rpcUrl : 'http://127.0.0.1:8545'] } },
  testnet: true,
});

const ALL = [elysium, elysiumTestnet, localChain] as const;

/** The chain this deployment of the site talks to. */
export const activeChain = ALL.find((c) => c.id === env.chainId) ?? elysium;

export const explorerUrl = (activeChain.blockExplorers as { default: { url: string } } | undefined)?.default.url ?? '';
export const explorerTx = (hash: string) => (explorerUrl ? `${explorerUrl}/tx/${hash}` : '');
export const explorerAddress = (addr: string) => (explorerUrl ? `${explorerUrl}/address/${addr}` : '');
export const explorerToken = (addr: string) => (explorerUrl ? `${explorerUrl}/token/${addr}` : '');

export const NATIVE_SYMBOL = 'HYPE';
