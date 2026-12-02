import { Box, Flex, Text } from '@chakra-ui/react';
import { AnimatePresence, motion } from 'framer-motion';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAccount } from 'wagmi';
import { FaExchangeAlt, FaEyeSlash, FaLock, FaUserSecret } from 'react-icons/fa';
import ShieldedGate from './ShieldedGate';
import StealthPanel from './StealthPanel';
import SwapPanel from './SwapPanel';
import TransferPanel from './TransferPanel';
import VaultPanel from './VaultPanel';
import WalletGate from '../ui/WalletGate';
import { fonts, palette } from '../../theme';

const MotionBox = motion(Box);

const TABS = [
  { key: 'vault', label: 'Vault', mark: 'I', icon: FaLock },
  { key: 'swap', label: 'Swap', mark: 'II', icon: FaExchangeAlt },
  { key: 'transfer', label: 'Transfer', mark: 'III', icon: FaEyeSlash },
  { key: 'stealth', label: 'Stealth', mark: 'IV', icon: FaUserSecret },
] as const;

/** Every private action behind one tab rail. The active tab is mirrored in the URL (/vault, /swap, /transfer, /stealth). */
export default function ElyusionTabs() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { address } = useAccount();
  const active = TABS.find((t) => pathname.startsWith(`/${t.key}`))?.key ?? 'vault';

  return (
    <Box>
      <Flex
        role="tablist"
        aria-label="Private actions"
        p={1.5}
        mb={8}
        gap={1}
        borderRadius="full"
        bg="rgba(4, 8, 18, 0.6)"
        backdropFilter="blur(14px)"
        border="1px solid"
        borderColor={palette.border}
        maxW="560px"
        mx="auto"
      >
        {TABS.map((t) => {
          const selected = t.key === active;
          return (
            <Box
              as="button"
              key={t.key}
              role="tab"
              aria-selected={selected}
              onClick={() => navigate(`/${t.key}`)}
              position="relative"
              flex={1}
              py={2.5}
              px={2}
              borderRadius="full"
              color={selected ? palette.text : palette.muted}
              transition="color .3s ease"
              _hover={{ color: palette.text }}
              _focusVisible={{ outline: 'none', boxShadow: `0 0 0 2px ${palette.primary}` }}
            >
              {selected && (
                <MotionBox
                  layoutId="vault-tab"
                  position="absolute"
                  inset={0}
                  borderRadius="full"
                  bg="linear-gradient(135deg, rgba(91,140,255,0.28), rgba(58,99,224,0.18))"
                  boxShadow="0 0 0 1px rgba(156,196,255,0.25) inset, 0 8px 24px -10px rgba(91,140,255,0.6)"
                  transition={{ type: 'spring', stiffness: 400, damping: 34 }}
                />
              )}
              <Flex position="relative" align="center" justify="center" gap={2}>
                <Box as={t.icon} boxSize={3} display={{ base: 'none', sm: 'block' }} opacity={selected ? 1 : 0.7} />
                <Text fontSize="sm" fontWeight={600}>
                  {t.label}
                </Text>
                <Text fontFamily={fonts.mono} fontSize="9px" color={palette.gilt} opacity={selected ? 0.9 : 0.4} display={{ base: 'none', md: 'block' }}>
                  {t.mark}
                </Text>
              </Flex>
            </Box>
          );
        })}
      </Flex>

      <AnimatePresence mode="wait">
        {/* keyed by wallet too: switching wallets starts every tool from a clean slate */}
        <MotionBox
          key={`${active}:${address ?? ''}`}
          role="tabpanel"
          initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        >
          {active === 'vault' && (
            <ShieldedGate>
              <VaultPanel />
            </ShieldedGate>
          )}
          {active === 'swap' && (
            <ShieldedGate>
              <SwapPanel />
            </ShieldedGate>
          )}
          {active === 'transfer' && (
            <ShieldedGate>
              <TransferPanel />
            </ShieldedGate>
          )}
          {active === 'stealth' && (
            <WalletGate message="Connect your wallet to send or receive privately.">
              <StealthPanel />
            </WalletGate>
          )}
        </MotionBox>
      </AnimatePresence>
    </Box>
  );
}
