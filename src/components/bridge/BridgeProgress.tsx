import { Box, Button, Center, Flex, HStack, Spinner, Text, Tooltip, VStack, useClipboard } from '@chakra-ui/react';
import { Link as RouterLink } from 'react-router-dom';
import { FaArrowRight, FaCheck, FaCopy, FaTimes } from 'react-icons/fa';
import type { BridgeChain, ItemState, Progress } from '../../lib/bridge';
import { CopyValue } from './bits';
import { shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';

const STATE_TEXT: Record<ItemState, string> = {
  idle: 'Queued',
  wallet: 'Confirm in your wallet',
  confirming: 'Confirming on-chain',
  waiting: 'On its way',
  done: 'Done',
  failed: 'Stopped',
};

const STATUS_TEXT: Record<string, string> = {
  waiting: 'Deposit seen, waiting for confirmation',
  depositing: 'Deposit confirming',
  pending: 'Delivering on the other side',
  submitted: 'Delivery sent, confirming',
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
  const chainName = (id?: number) => (id === destination?.id ? destination?.name : origin?.name);
  return (
    <VStack align="stretch" spacing={0}>
      {progress.requestId && <BridgeId id={progress.requestId} />}
      {progress.steps.map((s, si) =>
        s.items.map((it, ii) => {
          const label = s.id === 'approve' ? 'Approve token' : s.id === 'deposit' ? 'Deposit' : s.id === 'authorize' || s.kind === 'signature' ? 'Sign authorization' : s.action;
          const last = si === progress.steps.length - 1 && ii === s.items.length - 1;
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
                {it.txHash && (
                  <HStack spacing={2} mt={1}>
                    <Text fontSize="10px" color={palette.faint}>
                      {chainName(it.chainId)}
                    </Text>
                    <CopyValue value={it.txHash} />
                  </HStack>
                )}
              </Box>
            </Flex>
          );
        }),
      )}

      {progress.fillTxHashes.length > 0 && (
        <HStack mt={5} spacing={2} fontSize="xs" color={palette.muted} flexWrap="wrap">
          <Text>Delivery on {destination?.name}</Text>
          {progress.fillTxHashes.map((h) => (
            <CopyValue key={h} value={h} />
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
        <Button as={RouterLink} to={`/bridge/tx/${progress.requestId}`} mt={4} size="sm" variant="ghost" alignSelf="flex-start" px={0} color={palette.muted} rightIcon={<FaArrowRight size={9} />} _hover={{ color: palette.moon }}>
          Full bridge details
        </Button>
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

/** The bridge ID, shortened; one click copies the full ID so it can be looked up later. */
function BridgeId({ id }: { id: string }) {
  const { hasCopied, onCopy } = useClipboard(id);
  return (
    <Flex align="center" justify="space-between" gap={3} mb={5} px={3} py={2} borderRadius="lg" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.5)">
      <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted}>
        Bridge ID
      </Text>
      <Tooltip label={hasCopied ? 'Copied' : 'Click to copy the full ID. Keep it to look this bridge up later.'} hasArrow closeOnClick={false}>
        <Button
          size="xs"
          variant="ghost"
          onClick={onCopy}
          rightIcon={hasCopied ? <FaCheck size={9} /> : <FaCopy size={9} />}
          fontFamily={fonts.mono}
          fontWeight={500}
          color={hasCopied ? palette.success : palette.soft}
          aria-label={`Copy bridge ID ${id}`}
        >
          {shortAddress(id, 8, 6)}
        </Button>
      </Tooltip>
    </Flex>
  );
}
