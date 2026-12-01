import { Heading, SimpleGrid, Text } from '@chakra-ui/react';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import { Reveal } from '../components/ui/Reveal';
import { fonts, palette } from '../theme';

const CARDS = [
  { t: 'Why Elyusion', b: 'On a public blockchain anyone can look up a wallet and see every balance and payment it has ever made. Elyusion gives you back the choice of what to share.' },
  { t: 'You stay in control', b: 'There are no accounts and no company holding your money. Your wallet unlocks your vault, and everything private happens on your own device.' },
  { t: 'Private by design', b: 'Elyusion uses proven cryptography to show the network that a transaction is valid without revealing who made it or how much moved.' },
  { t: 'Made for Elysium', b: 'Every tool runs on the Elysium network, with fast confirmations and low fees paid in HYPE.' },
  { t: 'Open to every token', b: 'Any token can be used. If one is not supported yet, anyone can add it in a single step.' },
];

export default function AboutPage() {
  return (
    <PageShell maxW="container.lg">
      <PageHeading mark="§ V" eyebrow="The order" title="Of whom we speak softly" subtitle="Privacy tools for the Elysium network. You stay in control, your secrets stay on your device, and every token is welcome." />
      <SimpleGrid columns={{ base: 1, md: 2 }} spacing={5}>
        {CARDS.map((c, i) => (
          <Reveal key={c.t} delay={(i % 2) * 0.1} h="full">
            <Panel spotlight h="full">
              <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.25em" color={palette.gilt} mb={4}>
                0{i + 1}
              </Text>
              <Heading fontSize="3xl" mb={3}>
                {c.t}
              </Heading>
              <Text color={palette.muted} lineHeight="1.8">
                {c.b}
              </Text>
            </Panel>
          </Reveal>
        ))}
      </SimpleGrid>
    </PageShell>
  );
}
