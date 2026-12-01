import { Button } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { FaKey } from 'react-icons/fa';
import { useShielded } from '../../context/ShieldedContext';
import { contracts } from '../../config/contracts';
import WalletGate, { NotDeployed, Seal } from '../ui/WalletGate';
import { useTx } from '../../hooks/useTx';

/** Wallet connected -> shielded account unlocked -> render children. */
export default function ShieldedGate({ children }: { children: ReactNode }) {
  const { account, unlock, unlocking } = useShielded();
  const { run } = useTx();
  if (contracts.pools.length === 0) return <NotDeployed what="The vault" />;
  return (
    <WalletGate message="Connect your wallet to open your vault.">
      {account ? (
        <>{children}</>
      ) : (
        <Seal
          title="Speak the word"
          action={
            <Button size="lg" leftIcon={<FaKey />} isLoading={unlocking} loadingText="Awaiting signature" onClick={() => run('Unlock', async () => (await unlock()) ?? undefined, { quiet: true })}>
              Unlock my vault
            </Button>
          }
        >
          Sign one free message to unlock your vault. It costs nothing, no transaction is sent, and the signature never leaves this device.
        </Seal>
      )}
    </WalletGate>
  );
}
