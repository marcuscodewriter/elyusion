import { Box, HStack, Text } from '@chakra-ui/react';
import { useLocation } from 'react-router-dom';
import ElyusionTabs from '../components/elyusion/ElyusionTabs';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import { fonts, palette } from '../theme';

const HEADINGS: Record<string, { mark: string; eyebrow: string; title: string; subtitle: string }> = {
  vault: { mark: '§ I', eyebrow: 'The vault', title: 'Hold in silence', subtitle: 'Shield any token, then withdraw to any address without leaving a trail. Every proof is generated in your browser.' },
  swap: { mark: '§ II', eyebrow: 'The exchange', title: 'Trade without a trace', subtitle: "One shielded asset becomes another through Elysium's Uniswap V2, in a single transaction that links neither side." },
  transfer: { mark: '§ III', eyebrow: 'The whisper', title: 'Pass it quietly', subtitle: 'Send to another shielded address. The amount stays hidden and nothing on-chain ties you together.' },
  stealth: { mark: '§ IV', eyebrow: 'The mask', title: 'A new face each time', subtitle: 'Publish one meta-address and receive every payment at a fresh, unlinkable stealth address.' },
};

export default function ElyusionPage() {
  const { pathname } = useLocation();
  const key = Object.keys(HEADINGS).find((k) => pathname.startsWith(`/${k}`)) ?? 'vault';
  const h = HEADINGS[key]!;
  return (
    <PageShell maxW="container.md">
      <PageHeading key={key} mark={h.mark} eyebrow={h.eyebrow} title={h.title} subtitle={h.subtitle} />
      <ElyusionTabs />
      <HStack mt={10} spacing={3} justify="center" align="flex-start" maxW="560px" mx="auto">
        <Box mt="7px" w="5px" h="5px" borderRadius="full" bg={palette.warning} flexShrink={0} boxShadow={`0 0 8px ${palette.warning}`} />
        <Text fontSize="xs" color={palette.faint} lineHeight="1.7">
          <Text as="span" fontFamily={fonts.mono} letterSpacing="0.15em" color={palette.muted}>
            UNAUDITED.{' '}
          </Text>
          Start with small amounts. Your shielded keys come from your wallet signature, so the same wallet always recovers the same funds.
        </Text>
      </HStack>
    </PageShell>
  );
}
