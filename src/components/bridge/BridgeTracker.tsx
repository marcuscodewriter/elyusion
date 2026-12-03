import { useEffect, useState, type FormEvent } from 'react';
import { Box, Button, Flex, HStack, Input, InputGroup, InputLeftElement, Skeleton, Text, VStack } from '@chakra-ui/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import { FaArrowRight, FaChevronRight, FaSearch, FaSignature } from 'react-icons/fa';
import { useAccount, useSignMessage } from 'wagmi';
import { errorStatus, fetchHistory, historyMessage, type BridgeChain, type BridgeRequest, type HistoryProof } from '../../lib/bridge';
import { fmtNumber, timeAgo } from '../../lib/format';
import { storage } from '../../lib/storage';
import { fonts, palette } from '../../theme';
import Panel from '../ui/Panel';
import { Eyebrow } from '../ui/Reveal';
import { StatusBadge } from './bits';
import { useBridgeChains } from './hooks';
import TokenLogo from './TokenLogo';

const BRIDGE_ID = /^0x[0-9a-fA-F]{64}$/;
// The server accepts a proof for 24 h; refresh a little early.
const PROOF_TTL_MS = 23 * 60 * 60 * 1000;
const proofKey = (address: string) => `ely:bridge-history:${address.toLowerCase()}`;

function loadProof(address?: string): HistoryProof | undefined {
  if (!address) return undefined;
  try {
    const p = JSON.parse(storage.get(proofKey(address)) ?? 'null') as HistoryProof | null;
    return p && p.address.toLowerCase() === address.toLowerCase() && Date.now() - Date.parse(p.issuedAt) < PROOF_TTL_MS ? p : undefined;
  } catch {
    return undefined;
  }
}

/** Look up a bridge by its ID, and list the connected wallet's own bridges once it proves ownership by signing. */
export default function BridgeTracker() {
  const { address } = useAccount();
  const navigate = useNavigate();
  const { data: chains = [] } = useBridgeChains();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const [term, setTerm] = useState('');
  const [inputError, setInputError] = useState<string>();
  const [proof, setProof] = useState(() => loadProof(address));
  const [signError, setSignError] = useState<string>();

  useEffect(() => {
    setProof(loadProof(address));
    setSignError(undefined);
  }, [address]);

  const history = useInfiniteQuery({
    queryKey: ['bridge', 'history', proof?.address.toLowerCase(), proof?.issuedAt],
    queryFn: ({ pageParam }) => fetchHistory(proof!, { limit: 8, continuation: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.continuation ?? undefined,
    enabled: !!proof && !!address && proof.address.toLowerCase() === address.toLowerCase(),
    refetchInterval: 15_000,
    retry: (n, err) => errorStatus(err) !== 401 && n < 2,
  });
  const rows = history.data?.pages.flatMap((p) => p.requests) ?? [];

  useEffect(() => {
    const err = history.error;
    if (address && errorStatus(err) === 401) {
      storage.remove(proofKey(address));
      setProof(undefined);
    }
  }, [history.error, address]);

  const unlock = async () => {
    if (!address) return;
    setSignError(undefined);
    try {
      const issuedAt = new Date().toISOString();
      const signature = await signMessageAsync({ message: historyMessage(address, issuedAt) });
      const next = { address, issuedAt, signature };
      storage.set(proofKey(address), JSON.stringify(next));
      setProof(next);
    } catch (e) {
      setSignError((e as { shortMessage?: string }).shortMessage ?? 'Signature cancelled');
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = term.trim();
    setInputError(undefined);
    if (BRIDGE_ID.test(q)) return navigate(`/bridge/tx/${q}`);
    setInputError('Paste a bridge ID: 0x followed by 64 characters.');
  };

  return (
    <Panel p={{ base: 5, md: 7 }}>
      <Flex justify="space-between" align={{ base: 'flex-start', md: 'center' }} direction={{ base: 'column', md: 'row' }} gap={4} mb={5}>
        <Box>
          <Eyebrow mark="✦">Ledger</Eyebrow>
          <Text fontFamily={fonts.display} fontSize="3xl" lineHeight={1} color={palette.text}>
            Track a bridge
          </Text>
        </Box>
        <Box as="form" onSubmit={submit} w={{ base: 'full', md: '420px' }}>
          <HStack spacing={2}>
            <InputGroup size="md">
              <InputLeftElement pointerEvents="none" color={palette.faint}>
                <FaSearch size={12} />
              </InputLeftElement>
              <Input fontFamily={fonts.mono} fontSize="sm" placeholder="Bridge ID" value={term} onChange={(e) => setTerm(e.target.value)} isInvalid={!!inputError} />
            </InputGroup>
            <Button type="submit" flexShrink={0}>
              Find
            </Button>
          </HStack>
          {inputError && (
            <Text mt={2} fontSize="xs" color={palette.danger}>
              {inputError}
            </Text>
          )}
        </Box>
      </Flex>

      {!address ? (
        <Text fontSize="sm" color={palette.muted}>
          Connect your wallet to see your own bridges, or paste a bridge ID above.
        </Text>
      ) : !proof ? (
        <Flex align={{ base: 'flex-start', sm: 'center' }} justify="space-between" direction={{ base: 'column', sm: 'row' }} gap={3} p={4} borderRadius="xl" border="1px dashed" borderColor={palette.borderStrong}>
          <Box>
            <Text fontSize="sm" color={palette.text}>
              Your bridges stay private.
            </Text>
            <Text fontSize="xs" color={palette.muted} mt={1}>
              Sign a message to prove this wallet is yours. It is free, sends no transaction, and lasts 24 hours.
            </Text>
            {signError && (
              <Text fontSize="xs" color={palette.danger} mt={1}>
                {signError}
              </Text>
            )}
          </Box>
          <Button size="sm" leftIcon={<FaSignature size={12} />} onClick={unlock} isLoading={signing} flexShrink={0}>
            View my bridges
          </Button>
        </Flex>
      ) : (
        <>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={3}>
            Your bridges
          </Text>
          {history.isLoading ? (
            <VStack align="stretch" spacing={2}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} h="64px" borderRadius="xl" startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />
              ))}
            </VStack>
          ) : history.error ? (
            <Text fontSize="sm" color={palette.danger}>
              {(history.error as Error).message}
            </Text>
          ) : rows.length === 0 ? (
            <Text fontSize="sm" color={palette.muted}>
              No bridges yet for this wallet.
            </Text>
          ) : (
            <VStack align="stretch" spacing={2}>
              {rows.map((r) => (
                <RequestRow key={r.id} r={r} chains={chains} />
              ))}
              {history.hasNextPage && (
                <Button size="sm" variant="ghost" color={palette.muted} onClick={() => history.fetchNextPage()} isLoading={history.isFetchingNextPage}>
                  Load more
                </Button>
              )}
            </VStack>
          )}
        </>
      )}
    </Panel>
  );
}

function RequestRow({ r, chains }: { r: BridgeRequest; chains: BridgeChain[] }) {
  const from = chains.find((c) => c.id === r.from?.chainId);
  const to = chains.find((c) => c.id === r.to?.chainId);
  return (
    <Flex
      as={RouterLink}
      to={`/bridge/tx/${r.id}`}
      align="center"
      gap={{ base: 3, md: 4 }}
      p={3.5}
      borderRadius="xl"
      border="1px solid"
      borderColor={palette.border}
      bg="rgba(4, 8, 18, 0.4)"
      transition="background .2s ease, border-color .2s ease"
      _hover={{ bg: 'rgba(140, 170, 230, 0.06)', borderColor: palette.borderStrong, textDecoration: 'none' }}
    >
      <HStack spacing={2.5} flex={1} minW={0}>
        {r.from && <TokenLogo logo={r.from.logoURI} symbol={r.from.symbol} chainIcon={from?.iconUrl} chainName={from?.name ?? String(r.from.chainId)} size={30} />}
        <Box minW={0}>
          <Text fontSize="sm" fontWeight={600} color={palette.text} noOfLines={1}>
            {r.from ? `${fmtNumber(r.from.amount ?? 0, 4)} ${r.from.symbol}` : '—'}
          </Text>
          <Text fontSize="xs" color={palette.faint} noOfLines={1}>
            {from?.name ?? '—'}
          </Text>
        </Box>
      </HStack>
      <Box color={palette.gilt} flexShrink={0}>
        <FaArrowRight size={11} />
      </Box>
      <HStack spacing={2.5} flex={1} minW={0}>
        {r.to && <TokenLogo logo={r.to.logoURI} symbol={r.to.symbol} chainIcon={to?.iconUrl} chainName={to?.name ?? String(r.to.chainId)} size={30} />}
        <Box minW={0}>
          <Text fontSize="sm" fontWeight={600} color={palette.text} noOfLines={1}>
            {r.to ? `${fmtNumber(r.to.amount ?? 0, 4)} ${r.to.symbol}` : '—'}
          </Text>
          <Text fontSize="xs" color={palette.faint} noOfLines={1}>
            {to?.name ?? '—'}
          </Text>
        </Box>
      </HStack>
      <VStack spacing={1} align="flex-end" flexShrink={0}>
        <StatusBadge status={r.status} />
        <Text fontSize="10px" color={palette.faint} display={{ base: 'none', sm: 'block' }}>
          {timeAgo(r.createdAt)}
        </Text>
      </VStack>
      <Box color={palette.faint} flexShrink={0}>
        <FaChevronRight size={10} />
      </Box>
    </Flex>
  );
}
