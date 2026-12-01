import type { ReactNode } from 'react';
import { Box, Button, Flex, Heading, SimpleGrid, Text, VStack } from '@chakra-ui/react';
import { FaArrowRight } from 'react-icons/fa';
import { useAccount } from 'wagmi';
import { activeChain } from '../config/chains';
import { contracts } from '../config/contracts';
import BridgeTracker from '../components/bridge/BridgeTracker';
import BridgeWidget from '../components/bridge/BridgeWidget';
import AddressLink from '../components/ui/AddressLink';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import { Eyebrow, Reveal } from '../components/ui/Reveal';
import { fonts, palette } from '../theme';

const NOTES = [
  { n: 'Ⅰ', title: 'Any chain, any token', body: 'Send from Ethereum, Base, Arbitrum, HyperEVM and dozens more. Relay routes the swap and the crossing in one go.' },
  { n: 'Ⅱ', title: 'Seconds, not hours', body: 'Solvers fill on Elysium as soon as your deposit lands. Every step and transaction is tracked right here.' },
  { n: 'Ⅲ', title: 'Then step inside', body: 'Arrive with HYPE or USDC, keep a little HYPE for gas and deposit into the vault to go dark.' },
];

const ZERO = '0x0000000000000000000000000000000000000000';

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
      <PageHeading mark="§ II" eyebrow="The passage" title="Cross into Elysium" subtitle="Bring any token from any chain. Relay carries it across; you never leave this page." />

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

      <Reveal>
        <Panel>
          <Flex justify="space-between" align="center" gap={4} flexWrap="wrap" mb={2}>
            <Eyebrow mark="✦">Coordinates</Eyebrow>
            <Button size="sm" variant="outline" rightIcon={<FaArrowRight size={10} />} onClick={() => addNetwork().catch(() => undefined)}>
              Add {activeChain.name} to wallet
            </Button>
          </Flex>
          <VStack align="stretch" spacing={0} fontSize="sm">
            <Row k="Network" v={activeChain.name} />
            <Row k="Chain ID" v={String(activeChain.id)} />
            <Row k="Currency" v="HYPE · 18 decimals" />
            <Row k="RPC" v={activeChain.rpcUrls.default.http[0]!} />
            {activeChain.blockExplorers && <Row k="Explorer" v={activeChain.blockExplorers.default.url} />}
            {contracts.whype !== ZERO && <Row k="WHYPE" node={<AddressLink address={contracts.whype} copyOnly />} />}
            {contracts.usdc !== ZERO && <Row k="USDC" node={<AddressLink address={contracts.usdc} copyOnly />} />}
          </VStack>
        </Panel>
      </Reveal>
      <Box mt={8}>
        <Text fontSize="xs" color={palette.faint} textAlign="center" maxW="560px" mx="auto" lineHeight="1.7">
          Quotes refresh every few seconds; your wallet always shows the exact transaction before you sign.
        </Text>
      </Box>
    </PageShell>
  );
}

function Row({ k, v, node }: { k: string; v?: string; node?: ReactNode }) {
  return (
    <Flex py={3.5} gap={4} borderBottom="1px solid" borderColor={palette.border} _last={{ borderBottom: 'none' }} direction={{ base: 'column', sm: 'row' }} align={{ sm: 'center' }}>
      <Text w="140px" flexShrink={0} fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted}>
        {k}
      </Text>
      {node ?? (
        <Text fontFamily={fonts.mono} fontSize="sm" color={palette.soft} wordBreak="break-all">
          {v}
        </Text>
      )}
    </Flex>
  );
}
