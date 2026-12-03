import { Box, Flex, HStack, Image, Link, SimpleGrid, Text, VStack } from '@chakra-ui/react';
import { Link as RouterLink } from 'react-router-dom';
import { env } from '../../config/env';
import { activeChain } from '../../config/chains';
import TokenContract from './TokenContract';
import { fonts, palette } from '../../theme';

const COLUMNS = [
  { title: 'Rites', links: [{ name: 'Vault', to: '/vault' }, { name: 'Trade', to: '/trade' }, { name: 'Send privately', to: '/vault?tab=send' }, { name: 'Receive privately', to: '/vault?tab=receive' }] },
  { title: 'Passage', links: [{ name: 'Bridge', to: '/bridge' }, { name: 'Analytics', to: '/analytics' }, { name: 'Codex', to: '/docs' }, { name: 'About', to: '/docs/about' }] },
  { title: 'Fine print', links: [{ name: 'Terms', to: '/tos' }, { name: 'Privacy', to: '/privacy' }] },
];

export default function Footer() {
  return (
    <Box as="footer" mt={24} position="relative" zIndex={1} px={{ base: 4, md: 6 }} pb={10}>
      <Box maxW="1200px" mx="auto" pt={12} borderTop="1px solid" borderColor={palette.border}>
        <Flex direction={{ base: 'column', md: 'row' }} justify="space-between" gap={12}>
          <VStack align="flex-start" spacing={4} maxW="340px">
            <HStack spacing={3}>
              <Image src="/logo.png" alt="" boxSize="32px" borderRadius="full" />
              <Text fontFamily={fonts.display} fontSize="xl" letterSpacing="0.22em">
                ELYUSION
              </Text>
            </HStack>
            <Text fontFamily={fonts.display} fontStyle="italic" fontSize="lg" color={palette.soft} lineHeight="1.5">
              “Quod tacitum velis nemini dixeris.”
            </Text>
            <Text fontSize="xs" color={palette.faint} lineHeight="1.7">
              What you would keep secret, tell no one. Private, self-custodial tools for {activeChain.name}.
            </Text>
            <TokenContract compact />
          </VStack>
          <SimpleGrid columns={{ base: 2, sm: 3 }} spacing={{ base: 8, md: 16 }}>
            {COLUMNS.map((c) => (
              <VStack key={c.title} align="flex-start" spacing={3}>
                <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.25em" textTransform="uppercase" color={palette.gilt}>
                  {c.title}
                </Text>
                {c.links.map((l) => (
                  <Link key={l.name} as={RouterLink} to={l.to} fontSize="sm" color={palette.muted} _hover={{ color: palette.text, textDecoration: 'none' }}>
                    {l.name}
                  </Link>
                ))}
              </VStack>
            ))}
          </SimpleGrid>
        </Flex>
        <Flex mt={14} justify="space-between" align={{ base: 'flex-start', md: 'center' }} direction={{ base: 'column', md: 'row' }} gap={4}>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase" color={palette.faint}>
            © {new Date().getFullYear()} Elyusion · {activeChain.name}
          </Text>
          <HStack spacing={6} fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase">
            <Link href={env.twitterUrl} isExternal color={palette.muted} _hover={{ color: palette.text }}>
              X
            </Link>
            <Link href={env.telegramUrl} isExternal color={palette.muted} _hover={{ color: palette.text }}>
              Telegram
            </Link>
          </HStack>
        </Flex>
      </Box>
    </Box>
  );
}
