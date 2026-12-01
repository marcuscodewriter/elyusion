import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { http } from 'wagmi';
import { activeChain } from './chains';
import { env } from './env';

/**
 * One chain per deployment of the site (set VITE_CHAIN_ID). RainbowKit gives MetaMask, Rabby, Coinbase,
 * WalletConnect (mobile wallets) and injected wallets out of the box.
 */
export const wagmiConfig = getDefaultConfig({
  appName: 'Elyusion',
  projectId: env.walletConnectProjectId,
  chains: [activeChain],
  transports: { [activeChain.id]: http(activeChain.rpcUrls.default.http[0]) } as Record<number, ReturnType<typeof http>>,
  ssr: false,
});
