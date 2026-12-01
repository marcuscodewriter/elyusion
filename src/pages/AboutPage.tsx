import { Heading, SimpleGrid, Text } from '@chakra-ui/react';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import { Reveal } from '../components/ui/Reveal';
import { fonts, palette } from '../theme';

const CARDS = [
  { t: 'Why Elyusion', b: 'Public ledgers make every balance and payment visible forever. Elyusion brings optional, cryptographic privacy to Elysium so people and teams can transact without broadcasting their finances.' },
  { t: 'Non-custodial', b: 'No accounts and no company holding deposits. Shielded keys are derived from your wallet signature and proofs are generated in your browser.' },
  { t: 'Zero-knowledge core', b: 'A Groth16 UTXO circuit over BN254 with Poseidon hashing and a depth-20 Merkle tree (about a million notes per pool), two inputs and two outputs per transaction.' },
  { t: 'Built for Elysium', b: "Elysium is an Arbitrum Orbit L2 settling to HyperEVM with HYPE as gas. Private swaps route through the chain's Uniswap V2, and every protocol fee settles in HYPE." },
  { t: 'Open to every token', b: 'Anyone can open a shielded pool for any ERC-20 through the pool factory, with no deposit limits. Contracts are verifiable on-chain.' },
  { t: 'Honest about risk', b: 'The software is unaudited and the proving key comes from a development setup. Read the Terms and the security notes in the Codex before using real funds.' },
];

export default function AboutPage() {
  return (
    <PageShell maxW="container.lg">
      <PageHeading mark="§ IV" eyebrow="The order" title="Of whom we speak softly" subtitle="A privacy suite for the Elysium network: self-custodial, proven locally, open to every token." />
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
