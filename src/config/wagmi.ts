import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import type { Transport } from 'viem';
import { activeChain, rpcTransport } from './chains';
import { env } from './env';

/**
 * One chain per deployment of the site (set VITE_CHAIN_ID). RainbowKit gives MetaMask, Rabby, Coinbase,
 * WalletConnect (mobile wallets) and injected wallets out of the box.
 */
export const wagmiConfig = getDefaultConfig({
  appName: 'Elyusion',
  projectId: env.walletConnectProjectId,
  chains: [activeChain],
  transports: { [activeChain.id]: rpcTransport() } as Record<number, Transport>,
  ssr: false,
});
