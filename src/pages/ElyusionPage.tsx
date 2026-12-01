import { Box, HStack, Text } from '@chakra-ui/react';
import { useLocation } from 'react-router-dom';
import ElyusionTabs from '../components/elyusion/ElyusionTabs';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import { palette } from '../theme';

const HEADINGS: Record<string, { mark: string; eyebrow: string; title: string; subtitle: string }> = {
  vault: { mark: '§ I', eyebrow: 'The vault', title: 'Hold in silence', subtitle: 'Deposit any token privately, then withdraw it to any address whenever you like. No one can connect the two.' },
  swap: { mark: '§ II', eyebrow: 'The exchange', title: 'Trade without a trace', subtitle: 'Trade one token in your vault for another. It happens in one private step that cannot be traced back to you.' },
  transfer: { mark: '§ III', eyebrow: 'The whisper', title: 'Pass it quietly', subtitle: 'Send tokens from your vault to another member. The amount stays hidden and nothing ties you together.' },
  stealth: { mark: '§ IV', eyebrow: 'The mask', title: 'A new face each time', subtitle: 'Get paid at a brand-new address every time, so your payments can never be added up.' },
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
          Start with small amounts. Your vault is tied to your wallet, so the same wallet always unlocks the same funds.
        </Text>
      </HStack>
    </PageShell>
  );
}
