import { Box, Button, Flex, Heading, HStack, Link, SimpleGrid, Text, VStack } from '@chakra-ui/react';
import { Link as RouterLink } from 'react-router-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { FaArrowRight, FaExchangeAlt, FaEyeSlash, FaLock, FaUserSecret } from 'react-icons/fa';
import type { IconType } from 'react-icons';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import Sigil from '../components/ui/Sigil';
import TokenContract from '../components/ui/TokenContract';
import { Eyebrow, Reveal, WordReveal } from '../components/ui/Reveal';
import { activeChain } from '../config/chains';
import { fonts, palette } from '../theme';

const MotionBox = motion(Box);

const RITES: { mark: string; icon: IconType; title: string; body: string; to: string }[] = [
  { mark: 'I', icon: FaLock, title: 'The Vault', body: 'Shield HYPE, USDC or any ERC-20 into a zero-knowledge pool. No deposit limits. Withdraw to any address through a relayer.', to: '/vault' },
  { mark: 'II', icon: FaExchangeAlt, title: 'The Exchange', body: "Swap one shielded asset for another through Elysium's Uniswap V2, in a single atomic transaction that links nothing.", to: '/swap' },
  { mark: 'III', icon: FaEyeSlash, title: 'The Whisper', body: 'Send value to another member’s shielded address. Amounts are hidden and no public trail connects sender and receiver.', to: '/transfer' },
  { mark: 'IV', icon: FaUserSecret, title: 'The Mask', body: 'Receive at one-time stealth addresses derived from your registered key. Each payment lands somewhere new (ERC-5564).', to: '/stealth' },
];

const PASSAGE = [
  { n: 'Ⅰ', title: 'Enter', body: 'Deposit into the vault. You receive an encrypted note that only your keys can open.' },
  { n: 'Ⅱ', title: 'Move unseen', body: 'Transfer or swap. The proof is forged in your browser; nothing secret ever leaves it.' },
  { n: 'Ⅲ', title: 'Depart', body: 'Withdraw to a fresh address through a relayer. No line runs back to where you came in.' },
];

const TENETS = [
  { t: 'Self-custody', b: 'No accounts and no custodian. Shielded keys are derived from one wallet signature, so the same wallet always recovers the same funds.' },
  { t: 'Local proofs', b: 'Groth16 proofs over BN254 are generated on your device. The relayer only ever sees a proof, never a secret.' },
  { t: 'Open contracts', b: 'Pools, router, settler and stealth registry are verifiable on-chain. Anyone can open a pool for any token.' }
];

function Hero() {
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const sigilY = useTransform(scrollY, [0, 800], [0, 160]);
  const sigilOpacity = useTransform(scrollY, [0, 600], [1, 0.25]);
  return (
    <Flex position="relative" minH={{ base: '86vh', md: '90vh' }} align="center" justify="center" textAlign="center" pt={{ base: 16, md: 10 }} pb={{ base: 16, md: 20 }}>
      <Box position="absolute" top="50%" left="50%" transform="translate(-50%, -50%)" w={{ base: '135vw', md: '760px' }} h={{ base: '135vw', md: '760px' }}>
        <MotionBox w="100%" h="100%" style={reduce ? undefined : { y: sigilY, opacity: sigilOpacity }}>
          <MotionBox w="100%" h="100%" initial={reduce ? false : { scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 2.2, ease: [0.22, 1, 0.36, 1] }}>
            <Sigil mark={false} opacity={0.4} w="100%" h="100%" />
          </MotionBox>
        </MotionBox>
      </Box>

      <VStack position="relative" spacing={0} maxW="900px">
        <Reveal>
          <Eyebrow mark="✦" center>
            An order of private value on {activeChain.name}
          </Eyebrow>
        </Reveal>
        <Heading as="h1" fontSize={{ base: '5xl', sm: '6xl', md: '8xl' }} lineHeight={{ base: 1.02, md: 0.98 }} fontWeight={500} letterSpacing="-0.02em">
          <WordReveal text="Move unseen." delay={0.2} />
          <Box as="span" display="block" fontStyle="italic" color={palette.moon} fontWeight={400}>
            <WordReveal text="Hold in silence." delay={0.5} />
          </Box>
        </Heading>
        <Reveal delay={0.9}>
          <Text mt={7} maxW="560px" mx="auto" fontSize={{ base: 'md', md: 'lg' }} color={palette.muted} lineHeight="1.8">
            Shielded balances, private swaps, quiet transfers and stealth addresses, sealed by zero-knowledge proofs and paid for in HYPE.
          </Text>
        </Reveal>
        <Reveal delay={1.1}>
          <HStack justify="center" spacing={4} mt={10} flexWrap="wrap">
            <Button as={RouterLink} to="/vault" size="lg" rightIcon={<FaArrowRight />}>
              Enter the vault
            </Button>
            <Button as={RouterLink} to="/docs" size="lg" variant="outline">
              Read the codex
            </Button>
          </HStack>
        </Reveal>
        <Reveal delay={1.2}>
          <Flex justify="center" mt={8} px={2}>
            <TokenContract />
          </Flex>
        </Reveal>
        <Reveal delay={1.35}>
          <HStack mt={14} spacing={{ base: 4, md: 8 }} justify="center" flexWrap="wrap" fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.22em" textTransform="uppercase" color={palette.faint}>
            <Text>Groth16 · BN254</Text>
            <Text color={palette.gilt}>✦</Text>
            <Text>Proofs in your browser</Text>
            <Text color={palette.gilt}>✦</Text>
            <Text>Fees settle in HYPE</Text>
          </HStack>
        </Reveal>
      </VStack>

      <VStack position="absolute" bottom={2} left="50%" transform="translateX(-50%)" spacing={2} display={{ base: 'none', md: 'flex' }}>
        <Text fontFamily={fonts.mono} fontSize="9px" letterSpacing="0.3em" color={palette.faint}>
          DESCEND
        </Text>
        <Box w="1px" h="34px" bg={`linear-gradient(${palette.gilt}, transparent)`} className="ely-scroll-cue" />
      </VStack>
    </Flex>
  );
}

function SectionTitle({ mark, eyebrow, title, sub }: { mark: string; eyebrow: string; title: string; sub?: string }) {
  return (
    <Reveal textAlign="center" mb={{ base: 10, md: 14 }}>
      <Eyebrow mark={mark} center>
        {eyebrow}
      </Eyebrow>
      <Heading fontSize={{ base: '4xl', md: '5xl' }} fontWeight={500}>
        {title}
      </Heading>
      {sub && (
        <Text mt={4} color={palette.muted} maxW="560px" mx="auto" lineHeight="1.7">
          {sub}
        </Text>
      )}
    </Reveal>
  );
}

export default function HomePage() {
  return (
    <PageShell pt={0}>
      <Hero />

      <Box as="section" mt={{ base: 16, md: 28 }}>
        <SectionTitle mark="§ I" eyebrow="The four rites" title="Everything a ledger would rather know" sub="Four instruments, one shielded account. Unlock it with a single signature and use them all." />
        <SimpleGrid columns={{ base: 1, md: 2 }} spacing={5}>
          {RITES.map((r, i) => (
            <Reveal key={r.title} delay={(i % 2) * 0.1} h="full">
              <Panel spotlight h="full" role="group" transition="transform .5s cubic-bezier(.2,.8,.2,1)" _hover={{ transform: 'translateY(-4px)' }}>
                <Flex justify="space-between" align="flex-start" mb={8}>
                  <Flex w={12} h={12} align="center" justify="center" borderRadius="full" border="1px solid" borderColor={palette.borderStrong} color={palette.moon} bg="rgba(91,140,255,0.06)" transition="all .4s" _groupHover={{ borderColor: palette.gilt, color: palette.gilt }}>
                    <Box as={r.icon} boxSize={4} />
                  </Flex>
                  <Text fontFamily={fonts.display} fontSize="3xl" color={palette.faint} lineHeight={1} transition="color .4s" _groupHover={{ color: palette.gilt }}>
                    {r.mark}
                  </Text>
                </Flex>
                <Heading fontSize="3xl" mb={3}>
                  {r.title}
                </Heading>
                <Text color={palette.muted} lineHeight="1.75" mb={6}>
                  {r.body}
                </Text>
                <Link as={RouterLink} to={r.to} fontFamily={fonts.mono} fontSize="11px" letterSpacing="0.2em" textTransform="uppercase" color={palette.moon} display="inline-flex" alignItems="center" gap={2} _hover={{ textDecoration: 'none', gap: 3, color: palette.text }} transition="all .3s">
                  Begin <FaArrowRight size={10} />
                </Link>
              </Panel>
            </Reveal>
          ))}
        </SimpleGrid>
      </Box>

      <Box as="section" mt={{ base: 24, md: 36 }}>
        <SectionTitle mark="§ II" eyebrow="The passage" title="In, unseen, out" />
        <Box position="relative">
          <MotionBox
            display={{ base: 'none', md: 'block' }}
            position="absolute"
            top="27px"
            left="16.6%"
            right="16.6%"
            h="1px"
            bg={`linear-gradient(90deg, ${palette.gilt}, ${palette.primary}, ${palette.gilt})`}
            opacity={0.5}
            style={{ originX: 0 }}
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true, margin: '-80px' }}
            transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1] }}
          />
          <SimpleGrid columns={{ base: 1, md: 3 }} spacing={{ base: 10, md: 8 }}>
            {PASSAGE.map((s, i) => (
              <Reveal key={s.title} delay={0.2 + i * 0.2} textAlign="center">
                <Flex mx="auto" w="56px" h="56px" align="center" justify="center" borderRadius="full" border="1px solid" borderColor={palette.gilt} bg={palette.bg} boxShadow="0 0 30px -6px rgba(201,169,110,0.5)" mb={6} position="relative">
                  <Text fontFamily={fonts.display} fontSize="2xl" color={palette.gilt}>
                    {s.n}
                  </Text>
                </Flex>
                <Heading fontSize="3xl" mb={3}>
                  {s.title}
                </Heading>
                <Text color={palette.muted} maxW="300px" mx="auto" lineHeight="1.75">
                  {s.body}
                </Text>
              </Reveal>
            ))}
          </SimpleGrid>
        </Box>
      </Box>

      <Box as="section" mt={{ base: 24, md: 36 }}>
        <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={{ base: 12, lg: 20 }} alignItems="center">
          <Reveal>
            <Eyebrow mark="§ III">The tenets</Eyebrow>
            <Heading fontSize={{ base: '4xl', md: '6xl' }} fontWeight={400} lineHeight="1.1">
              Privacy is not a feature.{' '}
              <Box as="span" fontStyle="italic" color={palette.moon}>
                It is a vow.
              </Box>
            </Heading>
            <Text mt={6} color={palette.muted} lineHeight="1.8" maxW="460px">
              A public ledger remembers every balance and every payment forever. Elyusion lets you choose what it learns, and keeps the keys with you.
            </Text>
          </Reveal>
          <VStack align="stretch" spacing={0}>
            {TENETS.map((t, i) => (
              <Reveal key={t.t} delay={i * 0.1}>
                <Flex gap={6} py={6} borderTop="1px solid" borderColor={palette.border} _last={{ borderBottom: '1px solid', borderColor: palette.border }}>
                  <Text fontFamily={fonts.mono} fontSize="xs" color={palette.gilt} pt={1.5} minW="24px">
                    0{i + 1}
                  </Text>
                  <Box>
                    <Heading fontSize="2xl" mb={1.5}>
                      {t.t}
                    </Heading>
                    <Text color={palette.muted} fontSize="sm" lineHeight="1.75">
                      {t.b}
                    </Text>
                  </Box>
                </Flex>
              </Reveal>
            ))}
          </VStack>
        </SimpleGrid>
      </Box>

      <Reveal as="section" mt={{ base: 24, md: 36 }}>
        <Panel textAlign="center" py={{ base: 14, md: 20 }} overflow="hidden" position="relative">
          <Sigil mark={false} position="absolute" top="50%" left="50%" transform="translate(-50%, -50%)" w="620px" h="620px" opacity={0.18} />
          <Box position="relative">
            <Eyebrow mark="✦" center>
              Initiation
            </Eyebrow>
            <Heading fontSize={{ base: '4xl', md: '6xl' }} fontWeight={400} mb={5}>
              It takes <Box as="span" fontStyle="italic" color={palette.moon}>one signature.</Box>
            </Heading>
            <Text maxW="520px" mx="auto" color={palette.muted} lineHeight="1.8" mb={10}>
              Connect a wallet and sign once. Your shielded keys are derived from that signature and never leave this browser. Arriving from another chain? Bridge in first.
            </Text>
            <HStack justify="center" spacing={4} flexWrap="wrap">
              <Button as={RouterLink} to="/vault" size="lg" rightIcon={<FaArrowRight />}>
                Enter the vault
              </Button>
              <Button as={RouterLink} to="/bridge" size="lg" variant="outline">
                Bridge to {activeChain.name}
              </Button>
            </HStack>
          </Box>
        </Panel>
      </Reveal>
    </PageShell>
  );
}
