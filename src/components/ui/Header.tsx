import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerOverlay,
  Flex,
  HStack,
  IconButton,
  Image,
  Link,
  Text,
  VStack,
  useDisclosure,
} from '@chakra-ui/react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { motion } from 'framer-motion';
import { FaTelegramPlane, FaTimes } from 'react-icons/fa';
import { FaXTwitter } from 'react-icons/fa6';
import { env } from '../../config/env';
import { activeChain } from '../../config/chains';
import { fonts, palette } from '../../theme';

const MotionBox = motion(Box);

const navLinks = [
  { name: 'Vault', path: '/vault', mark: 'I' },
  { name: 'Trade', path: '/trade', mark: 'II' },
  { name: 'Bridge', path: '/bridge', mark: 'III' },
  { name: 'Analytics', path: '/analytics', mark: 'IV' },
  { name: 'Codex', path: '/docs', mark: 'V' },
];

// Every page mounts its own header, so the active pill remembers where it was and slides from there.
// Offsets are measured inside the nav, which keeps page scroll out of the animation.
let lastPill: { x: number; width: number } | null = null;

const externalLinks = [
  { name: 'X', url: env.twitterUrl, icon: FaXTwitter },
  { name: 'Telegram', url: env.telegramUrl, icon: FaTelegramPlane },
];

/** Wallet button drawn in the Elyusion style on top of RainbowKit's state. */
export const WalletButton: React.FC<{ compact?: boolean }> = ({ compact }) => (
  <ConnectButton.Custom>
    {({ account, chain, mounted, openAccountModal, openChainModal, openConnectModal }) => {
      const ready = mounted;
      if (!ready) return <Box aria-hidden opacity={0} w="120px" h="40px" />;
      if (!account || !chain) {
        return (
          <Button size="sm" h={10} px={5} onClick={openConnectModal}>
            Connect
          </Button>
        );
      }
      if (chain.unsupported) {
        return (
          <Button size="sm" h={10} px={5} variant="outline" borderColor="rgba(242,121,123,0.5)" color={palette.danger} onClick={openChainModal}>
            Wrong network
          </Button>
        );
      }
      return (
        <Button size="sm" h={10} px={4} variant="outline" onClick={openAccountModal} fontFamily={fonts.mono} fontWeight={500} fontSize="xs" letterSpacing="0.04em">
          <Box w="7px" h="7px" borderRadius="full" bg={palette.success} boxShadow={`0 0 10px ${palette.success}`} mr={2.5} />
          {compact ? account.displayName : `${account.displayName}${account.displayBalance ? `  ·  ${account.displayBalance}` : ''}`}
        </Button>
      );
    }}
  </ConnectButton.Custom>
);

const Header: React.FC<{ showWalletButton?: boolean }> = ({ showWalletButton = true }) => {
  const { isOpen, onOpen, onClose } = useDisclosure();
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const isActive = (path: string) => {
    return location.pathname.startsWith(path);
  };

  const navRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = navRef.current?.querySelector<HTMLElement>('[data-active="true"]');
      setPill(el && el.offsetWidth ? { x: el.offsetLeft, width: el.offsetWidth } : null);
    };
    measure();
    void document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [location.pathname]);
  useEffect(() => {
    if (pill) lastPill = pill;
  }, [pill]);

  return (
    <Box as="header" position="sticky" top={0} zIndex={1000} px={{ base: 3, md: 6 }} pt={3}>
      <Flex
        maxW="1200px"
        mx="auto"
        h={16}
        px={{ base: 4, md: 5 }}
        align="center"
        justify="space-between"
        gap={4}
        borderRadius="full"
        bg={scrolled ? 'rgba(6, 11, 24, 0.72)' : 'rgba(6, 11, 24, 0.25)'}
        backdropFilter="blur(20px) saturate(150%)"
        border="1px solid"
        borderColor={scrolled ? palette.border : 'transparent'}
        boxShadow={scrolled ? '0 1px 0 rgba(255,255,255,0.05) inset, 0 20px 50px -25px rgba(0,0,0,0.8)' : 'none'}
        transition="all .4s ease"
      >
        <Link as={RouterLink} to="/" _hover={{ textDecoration: 'none' }} flexShrink={0}>
          <HStack spacing={3}>
            <Image src="/logo.png" alt="" boxSize="36px" borderRadius="full" filter="drop-shadow(0 0 12px rgba(91,140,255,0.45))" />
            <Text fontFamily={fonts.display} fontWeight={500} fontSize="2xl" letterSpacing="0.22em" color={palette.text} display={{ base: 'none', sm: 'block' }}>
              ELYUSION
            </Text>
            {activeChain.id === 31337 && (
              <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.15em" textTransform="uppercase" px={2} py={0.5} borderRadius="full" border="1px solid rgba(230,180,92,0.35)" color={palette.warning}>
                local
              </Text>
            )}
          </HStack>
        </Link>

        <HStack as="nav" ref={navRef} spacing={1} display={{ base: 'none', lg: 'flex' }} position="relative">
          {pill && (
            <MotionBox
              aria-hidden
              position="absolute"
              top={0}
              bottom={0}
              left={0}
              borderRadius="full"
              bg="rgba(91,140,255,0.12)"
              boxShadow="0 0 0 1px rgba(156,196,255,0.18) inset"
              pointerEvents="none"
              initial={lastPill ?? pill}
              animate={pill}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            />
          )}
          {navLinks.map((l) => {
            const active = isActive(l.path);
            return (
              <Link
                key={l.name}
                as={RouterLink}
                to={l.path}
                data-active={active}
                position="relative"
                px={{ lg: 3, xl: 4 }}
                py={2}
                borderRadius="full"
                fontSize="sm"
                fontWeight={500}
                color={active ? palette.text : palette.muted}
                _hover={{ color: palette.text, textDecoration: 'none' }}
              >
                <Box as="span" position="relative">
                  <Box as="span" fontFamily={fonts.mono} fontSize="9px" color={palette.gilt} mr={1.5} verticalAlign="super" opacity={0.8}>
                    {l.mark}
                  </Box>
                  {l.name}
                </Box>
              </Link>
            );
          })}
        </HStack>

        <HStack spacing={2}>
          <HStack spacing={0} display={{ base: 'none', md: 'flex', lg: 'none', xl: 'flex' }}>
            {externalLinks.map((l) => (
              <IconButton key={l.name} as={Link} href={l.url} isExternal aria-label={l.name} icon={<l.icon />} variant="ghost" size="sm" borderRadius="full" color={palette.muted} />
            ))}
          </HStack>
          {showWalletButton && (
            <>
              <Box display={{ base: 'none', sm: 'block' }}>
                <WalletButton />
              </Box>
              <Box display={{ base: 'block', sm: 'none' }}>
                <WalletButton compact />
              </Box>
            </>
          )}
          <IconButton
            aria-label="Open menu"
            variant="ghost"
            size="sm"
            borderRadius="full"
            display={{ base: 'flex', lg: 'none' }}
            onClick={onOpen}
            icon={
              <VStack spacing="5px">
                <Box w="18px" h="1px" bg={palette.text} />
                <Box w="12px" h="1px" bg={palette.gilt} alignSelf="flex-end" />
              </VStack>
            }
          />
        </HStack>
      </Flex>

      <Drawer isOpen={isOpen} placement="right" onClose={onClose} size="full">
        <DrawerOverlay />
        <DrawerContent>
          <DrawerBody display="flex" flexDirection="column" px={8} py={6}>
            <Flex justify="space-between" align="center" mb={12}>
              <Text fontFamily={fonts.display} fontSize="2xl" letterSpacing="0.22em">
                ELYUSION
              </Text>
              <IconButton aria-label="Close menu" icon={<FaTimes />} variant="ghost" borderRadius="full" onClick={onClose} />
            </Flex>
            <VStack align="stretch" spacing={2} flex={1}>
              {navLinks.map((l, i) => (
                <MotionBox key={l.name} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 + i * 0.06, duration: 0.5 }}>
                  <Link as={RouterLink} to={l.path} onClick={onClose} display="flex" alignItems="baseline" gap={4} py={3} borderBottom="1px solid" borderColor={palette.border} _hover={{ textDecoration: 'none', color: palette.moon }}>
                    <Text fontFamily={fonts.mono} fontSize="xs" color={palette.gilt} w="28px">
                      {l.mark}
                    </Text>
                    <Text fontFamily={fonts.display} fontSize="4xl" color={isActive(l.path) ? palette.text : palette.soft}>
                      {l.name}
                    </Text>
                  </Link>
                </MotionBox>
              ))}
            </VStack>
            <VStack align="stretch" spacing={5} pt={8}>
              <WalletButton compact />
              <HStack spacing={2}>
                {externalLinks.map((l) => (
                  <Button key={l.name} as={Link} href={l.url} isExternal leftIcon={<l.icon />} variant="outline" size="sm" _hover={{ textDecoration: 'none' }}>
                    {l.name}
                  </Button>
                ))}
              </HStack>
            </VStack>
          </DrawerBody>
        </DrawerContent>
      </Drawer>
    </Box>
  );
};

export default Header;
