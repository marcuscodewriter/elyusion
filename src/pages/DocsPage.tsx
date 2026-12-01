import { Box, Code, Flex, Grid, GridItem, Heading, Link, ListItem, Text, UnorderedList, VStack } from '@chakra-ui/react';
import { Link as RouterLink, Navigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import { Eyebrow } from '../components/ui/Reveal';
import { contracts } from '../config/contracts';
import { activeChain, explorerAddress } from '../config/chains';
import { fonts, palette } from '../theme';
import { DOCS } from './docs/content';

const MotionBox = motion(Box);
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function ContractTable() {
  const rows: [string, string | undefined][] = [
    ...contracts.pools.map((p): [string, string] => [`Shielded pool (${p.symbol})`, p.pool]),
    ['Pool factory', contracts.poolFactory],
    ['Private swap router', contracts.swapRouter],
    ['Fee settler (fees to HYPE)', contracts.feeSettler],
    ['Stealth registry', contracts.stealth],
  ];
  return (
    <Box mt={6}>
      <Heading fontSize="2xl" mb={3}>
        Deployed on {activeChain.name}
      </Heading>
      <VStack align="stretch" spacing={0} fontSize="sm">
        {rows.map(([k, v]) => (
          <Flex key={k} gap={3} flexWrap="wrap" py={3} borderBottom="1px solid" borderColor={palette.border}>
            <Text w="220px" fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase" color={palette.muted} pt={0.5}>
              {k}
            </Text>
            {v ? (
              <Link href={explorerAddress(v)} isExternal fontFamily={fonts.mono} fontSize="sm" color={palette.moon} wordBreak="break-all">
                {v}
              </Link>
            ) : (
              <Text color={palette.faint}>not deployed</Text>
            )}
          </Flex>
        ))}
      </VStack>
    </Box>
  );
}

export default function DocsPage() {
  const { slug } = useParams();
  if (!slug) return <Navigate to={`/docs/${DOCS[0]!.slug}`} replace />;
  const idx = DOCS.findIndex((d) => d.slug === slug);
  const page = DOCS[idx];
  if (!page) return <Navigate to={`/docs/${DOCS[0]!.slug}`} replace />;
  return (
    <PageShell>
      <Grid templateColumns={{ base: '1fr', md: '250px 1fr' }} gap={{ base: 6, md: 10 }}>
        <GridItem>
          <Box position={{ md: 'sticky' }} top="110px">
            <Eyebrow mark="§">The codex</Eyebrow>
            <VStack align="stretch" spacing={0.5}>
              {DOCS.map((d, i) => {
                const active = d.slug === slug;
                return (
                  <Link
                    key={d.slug}
                    as={RouterLink}
                    to={`/docs/${d.slug}`}
                    position="relative"
                    display="flex"
                    gap={3}
                    alignItems="baseline"
                    px={4}
                    py={2.5}
                    borderRadius="lg"
                    fontSize="sm"
                    color={active ? palette.text : palette.muted}
                    _hover={{ textDecoration: 'none', color: palette.text }}
                  >
                    {active && <MotionBox layoutId="docs-active" position="absolute" inset={0} borderRadius="lg" bg="rgba(91,140,255,0.10)" borderLeft="1px solid" borderColor={palette.gilt} transition={{ type: 'spring', stiffness: 380, damping: 34 }} />}
                    <Text as="span" position="relative" fontFamily={fonts.mono} fontSize="9px" color={palette.gilt} minW="20px" opacity={active ? 1 : 0.6}>
                      {ROMAN[i] ?? i + 1}
                    </Text>
                    <Text as="span" position="relative">
                      {d.title}
                    </Text>
                  </Link>
                );
              })}
            </VStack>
          </Box>
        </GridItem>
        <GridItem minW={0}>
          <MotionBox key={page.slug} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
            <Panel p={{ base: 6, md: 10 }}>
              <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.25em" color={palette.gilt} mb={3}>
                CHAPTER {ROMAN[idx] ?? idx + 1}
              </Text>
              <Heading fontSize={{ base: '4xl', md: '5xl' }} mb={3}>
                {page.title}
              </Heading>
              <Text color={palette.muted} mb={8} fontSize="lg" lineHeight="1.7">
                {page.summary}
              </Text>
              {page.blocks.map((b, i) => {
                if (b.t === 'h')
                  return (
                    <Heading key={i} fontSize="2xl" mt={8} mb={3}>
                      {b.text}
                    </Heading>
                  );
                if (b.t === 'p')
                  return (
                    <Text key={i} mb={4} color={palette.soft} lineHeight="1.85">
                      {b.text}
                    </Text>
                  );
                if (b.t === 'ul')
                  return (
                    <UnorderedList key={i} mb={4} ml={6} spacing={2} color={palette.soft} lineHeight="1.8" sx={{ '& li::marker': { color: palette.gilt } }}>
                      {b.items.map((it) => (
                        <ListItem key={it}>{it}</ListItem>
                      ))}
                    </UnorderedList>
                  );
                return (
                  <Code key={i} display="block" whiteSpace="pre" overflowX="auto" p={5} borderRadius="xl" bg="rgba(3, 6, 13, 0.7)" border="1px solid" borderColor={palette.border} color={palette.moon} mb={4} fontSize="xs" lineHeight="1.8">
                    {b.text}
                  </Code>
                );
              })}
              {page.slug === 'contracts' && <ContractTable />}
            </Panel>
          </MotionBox>
        </GridItem>
      </Grid>
    </PageShell>
  );
}
