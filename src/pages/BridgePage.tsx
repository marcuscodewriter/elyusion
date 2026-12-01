import { Box, Button, Flex, Heading, SimpleGrid, Text } from '@chakra-ui/react';
import { FaArrowRight } from 'react-icons/fa';
import { useAccount } from 'wagmi';
import { activeChain } from '../config/chains';
import BridgeTracker from '../components/bridge/BridgeTracker';
import BridgeWidget from '../components/bridge/BridgeWidget';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import { Reveal } from '../components/ui/Reveal';
import { fonts, palette } from '../theme';

const NOTES = [
  { n: 'Ⅰ', title: 'Any chain, any token', body: 'Ethereum, Base, Arbitrum, Elysium and dozens more. Pick what you have and what you want, and we handle the rest.' },
  { n: 'Ⅱ', title: 'Seconds, not hours', body: 'Most transfers arrive in under a minute, and you can follow every step right here.' },
  { n: 'Ⅲ', title: 'No wallet? No problem', body: 'Send from any wallet or exchange to a one-time address and the tokens arrive wherever you choose.' },
];

export default function BridgePage() {
  const { connector } = useAccount();
  const addNetwork = async () => {
    type Eip1193 = { request: (a: { method: string; params: unknown[] }) => Promise<unknown> };
    const provider = ((await connector?.getProvider?.()) ?? (window as unknown as { ethereum?: Eip1193 }).ethereum) as Eip1193 | undefined;
    await provider?.request?.({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: `0x${activeChain.id.toString(16)}`,
          chainName: activeChain.name,
          nativeCurrency: activeChain.nativeCurrency,
          rpcUrls: activeChain.rpcUrls.default.http,
          blockExplorerUrls: activeChain.blockExplorers ? [activeChain.blockExplorers.default.url] : undefined,
        },
      ],
    });
  };
  return (
    <PageShell maxW="container.lg">
      <PageHeading mark="§ II" eyebrow="The passage" title="Move between chains" subtitle="Swap any token on one chain for any token on another, all without leaving this page." />

      <Reveal>
        <Box mb={16}>
          <BridgeWidget />
        </Box>
      </Reveal>

      <Reveal>
        <Box mb={16}>
          <BridgeTracker />
        </Box>
      </Reveal>

      <SimpleGrid columns={{ base: 1, md: 3 }} spacing={5} mb={12}>
        {NOTES.map((s, i) => (
          <Reveal key={s.title} delay={i * 0.1} h="full">
            <Panel spotlight h="full" p={{ base: 5, md: 6 }}>
              <Text fontFamily={fonts.display} fontSize="3xl" color={palette.gilt} lineHeight={1} mb={4}>
                {s.n}
              </Text>
              <Heading fontSize="xl" mb={2}>
                {s.title}
              </Heading>
              <Text fontSize="sm" color={palette.muted} lineHeight="1.75">
                {s.body}
              </Text>
            </Panel>
          </Reveal>
        ))}
      </SimpleGrid>

      <Flex direction="column" align="center" gap={3} mt={4}>
        <Button size="sm" variant="outline" rightIcon={<FaArrowRight size={10} />} onClick={() => addNetwork().catch(() => undefined)}>
          Add {activeChain.name} to your wallet
        </Button>
        <Text fontSize="xs" color={palette.faint} textAlign="center" maxW="480px" lineHeight="1.7">
          Your wallet always shows you exactly what you are signing before anything happens.
        </Text>
      </Flex>
    </PageShell>
  );
}

