import { useAccount, useSwitchChain } from 'wagmi';
import { activeChain } from '../config/chains';

/** Tells whether the connected wallet is on the right network and offers a one-click switch. */
export function useChainGuard() {
  const { isConnected, chainId } = useAccount();
  const { switchChainAsync, isPending } = useSwitchChain();
  const wrongNetwork = isConnected && chainId !== activeChain.id;
  return {
    isConnected,
    wrongNetwork,
    switching: isPending,
    switchNetwork: () => switchChainAsync({ chainId: activeChain.id }),
  };
}
