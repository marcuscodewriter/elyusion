import type { ReactNode } from 'react';
import { Box, Button, Center, Flex, HStack, SimpleGrid, Skeleton, Text, VStack } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { FaArrowLeft, FaArrowRight } from 'react-icons/fa';
import { CopyValue, StatusBadge } from '../components/bridge/bits';
import { useBridgeChains } from '../components/bridge/hooks';
import TokenLogo from '../components/bridge/TokenLogo';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import { Eyebrow } from '../components/ui/Reveal';
import { fetchRequest, humanReason, isTerminal, requestStatus, type BridgeChain, type BridgeRequest, type RequestAmount, type RequestTx } from '../lib/bridge';
import { fmtDuration as duration, fmtNumber } from '../lib/format';
import { fonts, palette } from '../theme';

const usd = (v?: string | number | null) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n === 0) return '$0.00';
  const abs = Math.abs(n);
  const s = abs < 0.01 ? '<0.01' : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '−' : ''}$${s}`;
};

export default function BridgeTxPage() {
  const { id = '' } = useParams();
  const { data: chains = [] } = useBridgeChains();
  const q = useQuery({
    queryKey: ['bridge', 'request', id.toLowerCase()],
    queryFn: () => fetchRequest(id),
    refetchInterval: (query) => {
      const r = query.state.data?.requests[0];
      return r && isTerminal(r.status) ? false : 4_000;
    },
    retry: 1,
  });
  const r = q.data?.requests[0];
  const chainOf = (cid?: number) => chains.find((c) => c.id === cid);

  return (
    <PageShell maxW="container.md">
      <PageHeading mark="§ II" eyebrow="The passage" title="Bridge details" subtitle="Every step of a crossing, recorded. This page refreshes on its own until the bridge settles." />

      <Box mb={5}>
        <Button as={RouterLink} to="/bridge" size="sm" variant="ghost" leftIcon={<FaArrowLeft size={10} />} color={palette.muted}>
          Back to the bridge
        </Button>
      </Box>

      {q.isLoading ? (
        <Panel>
          <VStack align="stretch" spacing={4}>
            {[40, 120, 200].map((h) => (
              <Skeleton key={h} h={`${h}px`} borderRadius="xl" startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />
            ))}
          </VStack>
        </Panel>
      ) : q.error ? (
        <Panel textAlign="center" py={14}>
          <Text color={palette.danger}>{(q.error as Error).message}</Text>
        </Panel>
      ) : !r ? (
        <Panel textAlign="center" py={14}>
          <Text fontFamily={fonts.display} fontSize="2xl" color={palette.text}>
            No bridge found
          </Text>
          <Text fontSize="sm" color={palette.muted} mt={2} maxW="420px" mx="auto">
            Nothing matches this bridge ID yet. A new deposit can take a few seconds to be picked up, so try again shortly.
          </Text>
        </Panel>
      ) : (
        <RequestDetail r={r} chainOf={chainOf} />
      )}
    </PageShell>
  );
}

function RequestDetail({ r, chainOf }: { r: BridgeRequest; chainOf: (id?: number) => BridgeChain | undefined }) {
  const st = requestStatus(r.status);
  const reason = humanReason(r.failReason) ?? humanReason(r.refundFailReason);
  const fromChain = chainOf(r.from?.chainId);
  const toChain = chainOf(r.to?.chainId);
  const deposit = r.inTxs[0];
  const fill = r.outTxs[r.outTxs.length - 1];
  const fillSeconds = deposit?.timestamp && fill?.timestamp ? Math.max(0, fill.timestamp - deposit.timestamp) : undefined;
  const rate = r.from?.amount && r.to?.amount && Number(r.from.amount) > 0 ? Number(r.to.amount) / Number(r.from.amount) : undefined;
  const originGas = r.inTxs.reduce((s, t) => s + Number(t.feeUsd ?? 0), 0);
  const f = r.feesUsd;
  const relayCost = Number(f.execution ?? 0) + Number(f.service ?? 0) + Number(f.swap ?? 0) + Number(f.app ?? 0);
  const valueDelta = r.from?.amountUsd && r.to?.amountUsd ? Number(r.to.amountUsd) - Number(r.from.amountUsd) : undefined;

  return (
    <VStack align="stretch" spacing={5}>
      <Panel>
        <Flex justify="space-between" align={{ base: 'flex-start', sm: 'center' }} gap={3} direction={{ base: 'column', sm: 'row' }} mb={6}>
          <HStack spacing={3}>
            <StatusBadge status={r.status} />
            {r.type && (
              <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase" color={palette.faint}>
                {r.type}
              </Text>
            )}
          </HStack>
          <Text fontSize="xs" color={palette.muted}>
            {new Date(r.createdAt).toLocaleString()}
          </Text>
        </Flex>

        <SimpleGrid columns={{ base: 1, sm: 7 }} spacing={3} alignItems="center">
          <Box gridColumn={{ sm: 'span 3' }}>
            <AmountCard label="Sent" a={r.from} chain={fromChain} />
          </Box>
          <Center color={palette.gilt} transform={{ base: 'rotate(90deg)', sm: 'none' }}>
            <FaArrowRight />
          </Center>
          <Box gridColumn={{ sm: 'span 3' }}>
            <AmountCard label={r.status === 'success' ? 'Received' : 'Receiving'} a={r.to} chain={toChain} />
          </Box>
        </SimpleGrid>

        <Text mt={5} fontSize="sm" color={st.tone === 'danger' ? palette.danger : st.tone === 'warning' ? palette.warning : palette.soft}>
          {st.text}
          {reason ? ` Reason: ${reason}.` : ''}
        </Text>
      </Panel>

      <Panel>
        <Eyebrow mark="✦">Summary</Eyebrow>
        <VStack align="stretch" spacing={0}>
          <Row k="Bridge ID" v={<CopyValue value={r.id} left={10} right={8} />} />
          <Row k="Sender" v={<CopyValue value={r.user} left={8} right={6} />} />
          <Row k="Recipient" v={<CopyValue value={r.recipient} left={8} right={6} />} />
          {rate !== undefined && <Row k="Rate" v={`1 ${r.from?.symbol} = ${fmtNumber(rate, 6)} ${r.to?.symbol}`} />}
          <Row k="Time to arrive" v={fillSeconds !== undefined && r.status === 'success' ? duration(fillSeconds) : r.timeEstimate ? `est. ${duration(r.timeEstimate)}` : '—'} />
          {r.slippageBps && <Row k="Price protection" v={`${Number(r.slippageBps) / 100}%`} />}
          <Row k="Last update" v={new Date(r.updatedAt).toLocaleString()} />
        </VStack>
      </Panel>

      <Panel>
        <Eyebrow mark="✦">Costs</Eyebrow>
        <VStack align="stretch" spacing={0}>
          <Row k="Network fee (sending side)" v={usd(originGas)} />
          <Row k="Network fee (receiving side)" v={usd(f.execution)} />
          <Row k="Bridge fee" v={usd(f.service)} />
          {Number(f.swap ?? 0) !== 0 && <Row k="Swap impact" v={usd(f.swap)} hint={Number(f.swap) < 0 ? 'Negative means the swap came out better than quoted.' : undefined} />}
          {Number(f.app ?? 0) > 0 && <Row k="Service fee" v={usd(f.app)} />}
          <Row k="Total cost" v={usd(relayCost + originGas)} strong />
          {valueDelta !== undefined && <Row k="Value in → out" v={`${usd(r.from?.amountUsd)} → ${usd(r.to?.amountUsd)}`} />}
        </VStack>
      </Panel>

      <Panel>
        <Eyebrow mark="✦">Transactions</Eyebrow>
        {r.inTxs.length + r.outTxs.length === 0 ? (
          <Text fontSize="sm" color={palette.muted}>
            No transactions recorded yet.
          </Text>
        ) : (
          <VStack align="stretch" spacing={3}>
            {r.inTxs.map((t) => (
              <TxRow key={t.hash} label="Deposit" t={t} chain={chainOf(t.chainId)} />
            ))}
            {r.outTxs.map((t) => (
              <TxRow key={t.hash} label={r.status.startsWith('refund') ? 'Refund' : 'Delivery'} t={t} chain={chainOf(t.chainId)} />
            ))}
          </VStack>
        )}
      </Panel>

      <Flex justify="center" pt={2} flexShrink={0}>
        <Button as={RouterLink} to="/bridge" rightIcon={<FaArrowRight size={11} />}>
          Bridge again
        </Button>
      </Flex>
    </VStack>
  );
}

function AmountCard({ label, a, chain }: { label: string; a?: RequestAmount; chain?: BridgeChain }) {
  return (
    <Box p={4} borderRadius="xl" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.5)">
      <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={3}>
        {label}
      </Text>
      {a ? (
        <HStack spacing={3} align="center">
          <TokenLogo logo={a.logoURI} symbol={a.symbol} chainIcon={chain?.iconUrl} chainName={chain?.name ?? String(a.chainId)} size={40} />
          <Box minW={0}>
            <Text fontSize="xl" fontWeight={600} color={palette.text} noOfLines={1}>
              {fmtNumber(a.amount ?? 0, 6)} {a.symbol}
            </Text>
            <Text fontSize="xs" color={palette.muted} noOfLines={1}>
              {chain?.name ?? `Chain ${a.chainId}`}
              {a.amountUsd ? ` · ${usd(a.amountUsd)}` : ''}
            </Text>
          </Box>
        </HStack>
      ) : (
        <Text color={palette.faint}>—</Text>
      )}
    </Box>
  );
}

function TxRow({ label, t, chain }: { label: string; t: RequestTx; chain?: BridgeChain }) {
  return (
    <Flex p={3.5} borderRadius="xl" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.4)" gap={3} align={{ base: 'flex-start', sm: 'center' }} direction={{ base: 'column', sm: 'row' }}>
      <HStack spacing={3} flex={1} minW={0}>
        <TokenLogo symbol={chain?.name ?? '?'} logo={chain?.iconUrl} size={28} />
        <Box minW={0}>
          <HStack spacing={2}>
            <Text fontSize="sm" fontWeight={600} color={palette.text}>
              {label}
            </Text>
            <Text fontSize="xs" color={palette.muted}>
              on {chain?.name ?? `chain ${t.chainId}`}
            </Text>
          </HStack>
          <Text fontSize="xs" color={palette.faint}>
            {t.block ? `Block ${t.block.toLocaleString()}` : ''}
            {t.timestamp ? ` · ${new Date(t.timestamp * 1000).toLocaleString()}` : ''}
            {t.feeUsd && Number(t.feeUsd) > 0 ? ` · gas ${usd(t.feeUsd)}` : ''}
          </Text>
        </Box>
      </HStack>
      <HStack spacing={3}>
        {t.status && <StatusBadge status={t.status} label={t.status === 'success' ? 'Confirmed' : undefined} />}
        <CopyValue value={t.hash} />
      </HStack>
    </Flex>
  );
}

function Row({ k, v, hint, strong }: { k: string; v: ReactNode; hint?: string; strong?: boolean }) {
  return (
    <Flex py={3} gap={4} justify="space-between" align="center" borderBottom="1px solid" borderColor={palette.border} _last={{ borderBottom: 'none' }}>
      <Text fontSize="sm" color={palette.muted} title={hint}>
        {k}
      </Text>
      {typeof v === 'string' ? (
        <Text fontFamily={fonts.mono} fontSize="sm" color={strong ? palette.text : palette.soft} fontWeight={strong ? 600 : 400} textAlign="right">
          {v}
        </Text>
      ) : (
        v
      )}
    </Flex>
  );
}
