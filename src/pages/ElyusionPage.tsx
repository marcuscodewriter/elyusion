import { Box, HStack, Text } from '@chakra-ui/react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAccount } from 'wagmi';
import ShieldedGate from '../components/elyusion/ShieldedGate';
import VaultPanel from '../components/elyusion/VaultPanel';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import { palette } from '../theme';

const MotionBox = motion(Box);

export default function ElyusionPage() {
  const { address } = useAccount();
  return (
    <PageShell maxW="1240px" pt={{ base: 8, md: 14 }}>
      <PageHeading
        mark="§ I"
        eyebrow="The vault"
        title="Hold in silence"
        subtitle="Your private and public funds in one place. Hide tokens in your vault, reveal them to any address, and send or receive privately with a normal wallet address."
      />
      <AnimatePresence mode="wait">
        {/* keyed by wallet: switching wallets starts from a clean slate */}
        <MotionBox key={address ?? ''} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
          <ShieldedGate>
            <VaultPanel />
          </ShieldedGate>
        </MotionBox>
      </AnimatePresence>
      <HStack mt={10} spacing={3} justify="center" align="flex-start" maxW="560px" mx="auto">
        <Box mt="7px" w="5px" h="5px" borderRadius="full" bg={palette.warning} flexShrink={0} boxShadow={`0 0 8px ${palette.warning}`} />
        <Text fontSize="xs" color={palette.faint} lineHeight="1.7">
          Start with small amounts. Your vault is tied to your wallet, so the same wallet always unlocks the same funds.
        </Text>
      </HStack>
    </PageShell>
  );
}
