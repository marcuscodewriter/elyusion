import { Alert, AlertIcon, Box, Button, Heading, Text, VStack } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { useChainGuard } from '../../hooks/useChainGuard';
import { activeChain } from '../../config/chains';
import { fonts, palette } from '../../theme';
import Panel from './Panel';
import Sigil from './Sigil';
import { WalletButton } from './Header';

/** A sealed panel shown in place of an action until the visitor can use it. */
export function Seal({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
  return (
    <Panel textAlign="center" py={{ base: 10, md: 14 }} overflow="hidden" position="relative">
      <Box w="120px" h="120px" mx="auto" mb={6}>
        <Sigil />
      </Box>
      <Heading fontSize="3xl" mb={3}>
        {title}
      </Heading>
      <Text color={palette.muted} maxW="420px" mx="auto" mb={8} lineHeight="1.7" fontSize="sm">
        {children}
      </Text>
      <VStack>{action}</VStack>
    </Panel>
  );
}

/** Renders children only when a wallet is connected on the right chain. */
export default function WalletGate({ children, message = 'Connect your wallet to continue.' }: { children: ReactNode; message?: string }) {
  const { isConnected, wrongNetwork, switchNetwork, switching } = useChainGuard();
  if (!isConnected) {
    return (
      <Seal title="The door is sealed" action={<WalletButton />}>
        {message}
      </Seal>
    );
  }
  if (wrongNetwork) {
    return (
      <Seal
        title="Wrong realm"
        action={
          <Button onClick={() => switchNetwork().catch(() => undefined)} isLoading={switching}>
            Switch to {activeChain.name}
          </Button>
        }
      >
        Your wallet is on another network. Elyusion lives on {activeChain.name}.
      </Seal>
    );
  }
  return <Box>{children}</Box>;
}

export function NotDeployed({ what }: { what: string }) {
  return (
    <Alert status="warning">
      <AlertIcon />
      <Text fontSize="sm">
        {what} is not configured for {activeChain.name} yet. Deploy the contracts (see DEPLOYMENT_GUIDE.md) and set the addresses in
        <Text as="code" fontFamily={fonts.mono}> src/config/deployments.json </Text>or the <Text as="code" fontFamily={fonts.mono}>VITE_*_ADDRESS</Text> variables.
      </Text>
    </Alert>
  );
}
