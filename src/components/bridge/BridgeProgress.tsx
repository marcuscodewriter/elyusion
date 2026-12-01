import { Box, Button, Center, Flex, HStack, Link, Spinner, Text, VStack } from '@chakra-ui/react';
import { FaCheck, FaExternalLinkAlt, FaTimes } from 'react-icons/fa';
import { explorerTx, type BridgeChain, type ItemState, type Progress } from '../../lib/bridge';
import { shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';

const STATE_TEXT: Record<ItemState, string> = {
  idle: 'Queued',
  wallet: 'Confirm in your wallet',
  confirming: 'Confirming on-chain',
  waiting: 'Crossing to the destination',
  done: 'Done',
  failed: 'Stopped',
};

const STATUS_TEXT: Record<string, string> = {
  waiting: 'Deposit seen, waiting for confirmation',
  depositing: 'Deposit confirming',
  pending: 'Relay is filling on the destination',
  submitted: 'Fill submitted on the destination',
  success: 'Arrived',
  failure: 'Failed',
  refund: 'Refunded',
};

function Dot({ state }: { state: ItemState }) {
  const done = state === 'done';
  const failed = state === 'failed';
  const busy = state === 'wallet' || state === 'confirming' || state === 'waiting';
  return (
    <Center
      w="28px"
      h="28px"
      borderRadius="full"
      flexShrink={0}
      border="1px solid"
      borderColor={done ? 'rgba(95, 211, 160, 0.5)' : failed ? 'rgba(242, 121, 123, 0.5)' : busy ? palette.primary : palette.border}
      bg={done ? 'rgba(95, 211, 160, 0.12)' : failed ? 'rgba(242, 121, 123, 0.12)' : busy ? 'rgba(91, 140, 255, 0.12)' : 'transparent'}
      color={done ? palette.success : failed ? palette.danger : palette.moon}
      boxShadow={busy ? '0 0 18px rgba(91, 140, 255, 0.35)' : 'none'}
      transition="all .3s ease"
    >
      {done ? <FaCheck size={11} /> : failed ? <FaTimes size={11} /> : busy ? <Spinner size="xs" speed="0.8s" /> : <Box w="6px" h="6px" borderRadius="full" bg={palette.faint} />}
    </Center>
  );
}

interface Props {
  progress: Progress;
  origin?: BridgeChain;
  destination?: BridgeChain;
  received?: string;
  onReset: () => void;
  onSwitchHome?: () => void;
  homeName: string;
}

export default function BridgeProgress({ progress, origin, destination, received, onReset, onSwitchHome, homeName }: Props) {
  const finished = progress.done || !!progress.error;
  const chainOf = (id?: number) => (id === destination?.id ? destination : id === origin?.id ? origin : origin);
  return (
    <VStack align="stretch" spacing={0}>
      {progress.steps.map((s, si) =>
        s.items.map((it, ii) => {
          const label = s.id === 'approve' ? 'Approve token' : s.id === 'deposit' ? 'Deposit' : s.id === 'authorize' || s.kind === 'signature' ? 'Sign authorization' : s.action;
          const last = si === progress.steps.length - 1 && ii === s.items.length - 1;
          const link = it.txHash ? explorerTx(chainOf(it.chainId), it.txHash) : undefined;
          return (
            <Flex key={`${s.id}-${ii}`} gap={4} position="relative" pb={last ? 0 : 5}>
              {!last && <Box position="absolute" left="13.5px" top="30px" bottom="2px" w="1px" bg={it.state === 'done' ? 'rgba(95, 211, 160, 0.35)' : palette.border} />}
              <Dot state={it.state} />
              <Box flex={1} minW={0} pt="3px">
                <Text fontSize="sm" fontWeight={600} color={palette.text}>
                  {label}
                </Text>
                <Text fontSize="xs" color={palette.muted}>
                  {it.state === 'waiting' && progress.status ? STATUS_TEXT[progress.status] ?? STATE_TEXT.waiting : it.state === 'idle' ? s.description : STATE_TEXT[it.state]}
                </Text>
                {link && (
                  <Link href={link} isExternal fontFamily={fonts.mono} fontSize="11px" color={palette.moon} display="inline-flex" alignItems="center" gap={1.5} mt={1}>
                    {shortAddress(it.txHash, 8, 6)} <FaExternalLinkAlt size={8} />
                  </Link>
                )}
              </Box>
            </Flex>
          );
        }),
      )}

      {progress.fillTxHashes.length > 0 && (
        <HStack mt={5} spacing={2} fontSize="xs" color={palette.muted} flexWrap="wrap">
          <Text>Destination tx</Text>
          {progress.fillTxHashes.map((h) => (
            <Link key={h} href={explorerTx(destination, h)} isExternal fontFamily={fonts.mono} color={palette.moon} display="inline-flex" alignItems="center" gap={1.5}>
              {shortAddress(h, 8, 6)} <FaExternalLinkAlt size={8} />
            </Link>
          ))}
        </HStack>
      )}

      {progress.done && !progress.error && (
        <Box mt={6} p={4} borderRadius="xl" border="1px solid" borderColor="rgba(95, 211, 160, 0.28)" bg="rgba(95, 211, 160, 0.06)">
          <Text fontFamily={fonts.display} fontSize="2xl" lineHeight={1.1} color={palette.text}>
            The passage is complete.
          </Text>
          {received && (
            <Text fontSize="sm" color={palette.soft} mt={1}>
              {received} arrived on {destination?.name}.
            </Text>
          )}
        </Box>
      )}

      {progress.error && (
        <Box mt={6} p={4} borderRadius="xl" border="1px solid" borderColor="rgba(242, 121, 123, 0.3)" bg="rgba(242, 121, 123, 0.06)">
          <Text fontSize="sm" color={palette.danger}>
            {progress.error}
          </Text>
        </Box>
      )}

      {progress.requestId && (
        <Link href={`https://relay.link/transaction/${progress.requestId}`} isExternal mt={4} fontSize="xs" color={palette.muted} display="inline-flex" alignItems="center" gap={1.5} _hover={{ color: palette.moon }}>
          Full status on relay.link <FaExternalLinkAlt size={8} />
        </Link>
      )}

      {finished && (
        <HStack mt={6} spacing={3} flexWrap="wrap">
          <Button flex={1} onClick={onReset}>
            {progress.error ? 'Try again' : 'Bridge again'}
          </Button>
          {progress.done && onSwitchHome && (
            <Button flex={1} variant="outline" onClick={onSwitchHome}>
              Switch wallet to {homeName}
            </Button>
          )}
        </HStack>
      )}
    </VStack>
  );
}
