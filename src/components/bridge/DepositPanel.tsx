import { useEffect, useState } from 'react';
import { Box, Button, Center, Flex, HStack, Image, Spinner, Text, VStack, useClipboard } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { Link as RouterLink } from 'react-router-dom';
import { FaArrowRight, FaCheck, FaCopy, FaExclamationTriangle } from 'react-icons/fa';
import { fetchDeposits, humanReason, isTerminal, requestStatus, type BridgeChain, type DepositOrder } from '../../lib/bridge';
import { fmtNumber, shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';
import { StatusBadge } from './bits';
import TokenLogo from './TokenLogo';

interface Props {
  order: DepositOrder;
  chains: BridgeChain[];
  onReset: () => void;
}

/** Send-from-anywhere flow: show the deposit address, then follow the bridge Relay opens when funds land. */
export default function DepositPanel({ order, chains, onReset }: Props) {
  const fromChain = chains.find((c) => c.id === order.fromChainId);
  const toChain = chains.find((c) => c.id === order.toChainId);
  const { hasCopied, onCopy } = useClipboard(order.depositAddress);
  const amountCopy = useClipboard(order.amount);
  const [qr, setQr] = useState<string>();

  useEffect(() => {
    QRCode.toDataURL(order.depositAddress, { margin: 1, width: 360, color: { dark: '#03060d', light: '#e8eefb' } }).then(setQr, () => setQr(undefined));
  }, [order.depositAddress]);

  const deposits = useQuery({
    queryKey: ['bridge', 'deposit', order.depositAddress.toLowerCase()],
    queryFn: () => fetchDeposits(order.depositAddress),
    refetchInterval: (q) => {
      const r = q.state.data?.requests[0];
      return r && isTerminal(r.status) ? 20_000 : 5_000;
    },
  });
  const latest = deposits.data?.requests[0];
  const st = latest ? requestStatus(latest.status) : undefined;
  const reason = humanReason(latest?.failReason) ?? humanReason(latest?.refundFailReason);

  return (
    <VStack align="stretch" spacing={4}>
      {latest ? (
        <Box p={4} borderRadius="xl" border="1px solid" borderColor={palette.borderStrong} bg="rgba(14, 26, 51, 0.5)">
          <Flex justify="space-between" align="center" mb={2}>
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted}>
              Deposit received
            </Text>
            <StatusBadge status={latest.status} />
          </Flex>
          <Text fontSize="sm" color={st?.tone === 'danger' ? palette.danger : st?.tone === 'warning' ? palette.warning : palette.soft}>
            {latest.from && latest.to ? `${fmtNumber(latest.from.amount ?? 0, 6)} ${latest.from.symbol} → ${fmtNumber(latest.to.amount ?? 0, 6)} ${latest.to.symbol}. ` : ''}
            {st?.text}
            {reason ? ` Reason: ${reason}.` : ''}
          </Text>
          <Button as={RouterLink} to={`/bridge/tx/${latest.id}`} mt={3} size="sm" variant="outline" rightIcon={<FaArrowRight size={9} />}>
            Full bridge details
          </Button>
        </Box>
      ) : (
        <HStack spacing={3} p={4} borderRadius="xl" border="1px dashed" borderColor={palette.borderStrong}>
          <Spinner size="sm" color={palette.moon} speed="0.9s" />
          <Box>
            <Text fontSize="sm" color={palette.text}>
              Waiting for your deposit
            </Text>
            <Text fontSize="xs" color={palette.muted}>
              This updates on its own once the transfer lands. You can leave this page and come back.
            </Text>
          </Box>
        </HStack>
      )}

      <Flex gap={5} direction={{ base: 'column', sm: 'row' }} align={{ base: 'center', sm: 'stretch' }}>
        <Center flexShrink={0} p={2} borderRadius="xl" bg="#e8eefb" w="172px" h="172px">
          {qr ? <Image src={qr} alt="Deposit address QR code" w="156px" h="156px" /> : <Spinner color={palette.bg} />}
        </Center>
        <VStack align="stretch" spacing={3} flex={1} minW={0} w="full">
          <Box>
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={1.5}>
              Send exactly
            </Text>
            <HStack spacing={2.5}>
              <TokenLogo logo={order.fromToken.logoURI} symbol={order.fromToken.symbol} chainIcon={fromChain?.iconUrl} chainName={fromChain?.name ?? ''} size={30} />
              <Box minW={0}>
                <HStack spacing={1.5}>
                  <Text fontSize="lg" fontWeight={600} color={palette.text}>
                    {order.amount} {order.fromToken.symbol}
                  </Text>
                  <Button size="xs" variant="ghost" minW="20px" h="20px" p={0} aria-label="Copy amount" color={amountCopy.hasCopied ? palette.success : palette.faint} onClick={amountCopy.onCopy}>
                    {amountCopy.hasCopied ? <FaCheck size={9} /> : <FaCopy size={9} />}
                  </Button>
                </HStack>
                <Text fontSize="xs" color={palette.muted}>
                  on {fromChain?.name ?? `chain ${order.fromChainId}`}
                </Text>
              </Box>
            </HStack>
          </Box>
          <Box>
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={1.5}>
              To this address
            </Text>
            <Box
              as="button"
              type="button"
              onClick={onCopy}
              w="full"
              textAlign="left"
              p={3}
              borderRadius="lg"
              border="1px solid"
              borderColor={hasCopied ? 'rgba(95, 211, 160, 0.45)' : palette.borderStrong}
              bg="rgba(4, 8, 18, 0.6)"
              _hover={{ borderColor: palette.primary }}
              transition="border-color .2s ease"
            >
              <Text fontFamily={fonts.mono} fontSize="sm" color={palette.text} wordBreak="break-all" lineHeight="1.5">
                {order.depositAddress}
              </Text>
              <HStack mt={1.5} spacing={1.5} fontSize="xs" color={hasCopied ? palette.success : palette.moon}>
                {hasCopied ? <FaCheck size={10} /> : <FaCopy size={10} />}
                <Text>{hasCopied ? 'Copied' : 'Copy address'}</Text>
              </HStack>
            </Box>
          </Box>
        </VStack>
      </Flex>

      <Box fontSize="xs" color={palette.muted} px={1}>
        <Row k="You receive" v={order.expectedOut ? `≈ ${fmtNumber(order.expectedOut, 6)} ${order.toToken.symbol} on ${toChain?.name ?? ''}` : `${order.toToken.symbol} on ${toChain?.name ?? ''}`} />
        <Row k="Delivered to" v={shortAddress(order.recipient, 8, 6)} />
        <Row k="If it can't complete" v="Refunded to the sending address" />
      </Box>

      <HStack align="flex-start" spacing={2.5} p={3} borderRadius="lg" bg="rgba(230, 180, 92, 0.07)" border="1px solid" borderColor="rgba(230, 180, 92, 0.25)">
        <Box color={palette.warning} pt="2px">
          <FaExclamationTriangle size={11} />
        </Box>
        <Text fontSize="xs" color={palette.soft} lineHeight="1.6">
          Only send {order.fromToken.symbol} on {fromChain?.name ?? 'the origin chain'} to this address. Other tokens or networks may be lost. A different amount is still bridged, at the rate when it arrives.
        </Text>
      </HStack>

      <Button variant="ghost" size="sm" color={palette.muted} onClick={onReset} alignSelf="center">
        {latest && isTerminal(latest.status) ? 'Start a new bridge' : 'Cancel and start over'}
      </Button>
    </VStack>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <Flex justify="space-between" gap={4} py={1}>
      <Text>{k}</Text>
      <Text fontFamily={fonts.mono} color={palette.soft} textAlign="right">
        {v}
      </Text>
    </Flex>
  );
}
