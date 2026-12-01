import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Flex,
  HStack,
  IconButton,
  Input,
  InputGroup,
  InputLeftElement,
  Link,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalHeader,
  ModalOverlay,
  Skeleton,
  Text,
  Tooltip,
  VStack,
  useClipboard,
} from '@chakra-ui/react';
import { FaCheck, FaCopy, FaExternalLinkAlt, FaSearch } from 'react-icons/fa';
import { formatUnits } from 'viem';
import { activeChain } from '../../config/chains';
import { explorerAddress, isNative, tokenKey, type BridgeChain, type BridgeCurrency } from '../../lib/bridge';
import { fmtNumber, shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';
import { useBalances, useChainTokens } from './hooks';
import TokenLogo, { RoundImage } from './TokenLogo';

const POPULAR = [activeChain.id, 1, 8453, 42161, 999, 10, 56, 137, 43114];

interface Props {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  chains: BridgeChain[];
  chainId?: number;
  selected?: { chainId: number; address: string };
  owner?: string;
  onSelect: (chain: BridgeChain, token: BridgeCurrency) => void;
}

export default function TokenSelectModal({ isOpen, onClose, title, chains, chainId, selected, owner, onSelect }: Props) {
  const [activeId, setActiveId] = useState<number | undefined>(chainId);
  const [chainTerm, setChainTerm] = useState('');
  const [term, setTerm] = useState('');

  useEffect(() => {
    if (isOpen) {
      setActiveId(chainId ?? chains[0]?.id);
      setTerm('');
      setChainTerm('');
    }
  }, [isOpen, chainId, chains]);

  const orderedChains = useMemo(() => {
    const rank = (id: number) => {
      const i = POPULAR.indexOf(id);
      return i === -1 ? 999 : i;
    };
    const t = chainTerm.trim().toLowerCase();
    return chains
      .filter((c) => !t || c.name.toLowerCase().includes(t) || String(c.id) === t)
      .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
  }, [chains, chainTerm]);

  const chain = chains.find((c) => c.id === activeId);
  const { tokens, isLoading, isFetching } = useChainTokens(chain, term);
  const balances = useBalances(chain, owner, tokens);

  const sorted = useMemo(() => {
    if (!chain || !balances.data) return tokens;
    const amount = (t: BridgeCurrency) => {
      const b = balances.data?.[tokenKey(chain.id, t.address)];
      return b ? Number(formatUnits(b, t.decimals)) : 0;
    };
    const held = tokens.filter((t) => amount(t) > 0);
    const rest = tokens.filter((t) => amount(t) <= 0);
    return [...held, ...rest];
  }, [tokens, balances.data, chain]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} size={{ base: 'full', md: '3xl' }} scrollBehavior="inside" motionPreset="slideInBottom">
      <ModalOverlay bg="rgba(2, 4, 10, 0.72)" backdropFilter="blur(6px)" />
      <ModalContent bg="linear-gradient(180deg, #0c1630, #070e1f)" maxH={{ md: '78vh' }} overflow="hidden">
        <ModalHeader pb={3}>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.24em" textTransform="uppercase" color={palette.gilt} mb={1}>
            ✦ Select
          </Text>
          <Text fontFamily={fonts.display} fontSize="3xl" fontWeight={500} lineHeight={1}>
            {title}
          </Text>
        </ModalHeader>
        <ModalCloseButton top={5} right={5} />
        <ModalBody p={0} display="flex" flexDirection={{ base: 'column', md: 'row' }} minH={0} overflow="hidden">
          {/* networks */}
          <Flex
            direction="column"
            w={{ base: 'full', md: '240px' }}
            flexShrink={0}
            borderRight={{ md: '1px solid' }}
            borderBottom={{ base: '1px solid', md: 'none' }}
            borderColor={palette.border}
            minH={0}
          >
            <Box px={4} pb={3}>
              <InputGroup size="sm">
                <InputLeftElement pointerEvents="none" color={palette.faint}>
                  <FaSearch size={11} />
                </InputLeftElement>
                <Input placeholder="Search networks" value={chainTerm} onChange={(e) => setChainTerm(e.target.value)} />
              </InputGroup>
            </Box>
            <Box
              overflowX={{ base: 'auto', md: 'hidden' }}
              overflowY={{ base: 'hidden', md: 'auto' }}
              px={{ base: 4, md: 2 }}
              pb={3}
              display={{ base: 'flex', md: 'block' }}
              gap={2}
              sx={{ scrollbarWidth: 'thin' }}
            >
              {orderedChains.map((c) => {
                const on = c.id === activeId;
                return (
                  <HStack
                    key={c.id}
                    as="button"
                    type="button"
                    onClick={() => {
                      setActiveId(c.id);
                      setTerm('');
                    }}
                    spacing={3}
                    w={{ base: 'auto', md: 'full' }}
                    flexShrink={0}
                    px={3}
                    py={2}
                    mb={{ md: 0.5 }}
                    borderRadius="lg"
                    border="1px solid"
                    borderColor={on ? palette.borderStrong : { base: palette.border, md: 'transparent' }}
                    bg={on ? 'rgba(91, 140, 255, 0.12)' : 'transparent'}
                    transition="background .2s, border-color .2s"
                    _hover={{ bg: on ? 'rgba(91, 140, 255, 0.14)' : 'rgba(140, 170, 230, 0.06)' }}
                    textAlign="left"
                  >
                    <RoundImage src={c.iconUrl} label={c.name} size={22} />
                    <Text fontSize="sm" color={on ? palette.text : palette.soft} noOfLines={1} flex={1} whiteSpace="nowrap">
                      {c.name}
                    </Text>
                    {c.id === activeChain.id && (
                      <Badge display={{ base: 'none', md: 'inline-flex' }} bg="transparent" border="1px solid" borderColor="rgba(201,169,110,0.4)" color={palette.gilt} fontSize="9px">
                        Home
                      </Badge>
                    )}
                  </HStack>
                );
              })}
              {orderedChains.length === 0 && (
                <Text fontSize="sm" color={palette.faint} px={3} py={4}>
                  No network matches.
                </Text>
              )}
            </Box>
          </Flex>

          {/* tokens */}
          <Flex direction="column" flex={1} minH={0} minW={0}>
            <Box px={{ base: 4, md: 5 }} pb={3} pt={{ base: 3, md: 0 }}>
              <InputGroup>
                <InputLeftElement pointerEvents="none" color={palette.faint}>
                  <FaSearch size={13} />
                </InputLeftElement>
                <Input placeholder={`Search ${chain?.name ?? ''} tokens or paste an address`} value={term} onChange={(e) => setTerm(e.target.value)} autoFocus />
              </InputGroup>
            </Box>
            <Box flex={1} overflowY="auto" px={{ base: 2, md: 3 }} pb={4} minH={{ base: '50vh', md: '420px' }}>
              {isLoading &&
                tokens.length === 0 &&
                Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} h="56px" borderRadius="xl" mb={2} mx={2} startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />)}
              {!isLoading && sorted.length === 0 && (
                <VStack py={14} spacing={2}>
                  <Text color={palette.soft}>{isFetching ? 'Searching…' : 'No tokens found'}</Text>
                  <Text fontSize="sm" color={palette.faint}>
                    Try the symbol, name or the contract address.
                  </Text>
                </VStack>
              )}
              {chain &&
                sorted.map((t) => (
                  <TokenRow
                    key={tokenKey(t.chainId, t.address)}
                    chain={chain}
                    token={t}
                    balance={balances.data?.[tokenKey(chain.id, t.address)]}
                    balanceLoading={!!owner && balances.isLoading}
                    active={!!selected && selected.chainId === chain.id && selected.address.toLowerCase() === t.address.toLowerCase()}
                    onPick={() => {
                      onSelect(chain, t);
                      onClose();
                    }}
                  />
                ))}
            </Box>
          </Flex>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

function TokenRow({ chain, token, balance, balanceLoading, active, onPick }: { chain: BridgeChain; token: BridgeCurrency; balance?: bigint; balanceLoading: boolean; active: boolean; onPick: () => void }) {
  const native = isNative(chain, token.address);
  const { hasCopied, onCopy } = useClipboard(token.address);
  const amount = balance !== undefined ? Number(formatUnits(balance, token.decimals)) : undefined;
  const link = native ? undefined : explorerAddress(chain, token.address);
  return (
    <Flex
      role="button"
      tabIndex={0}
      onClick={onPick}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPick()}
      align="center"
      gap={3}
      px={3}
      py={2.5}
      borderRadius="xl"
      cursor="pointer"
      border="1px solid"
      borderColor={active ? palette.borderStrong : 'transparent'}
      bg={active ? 'rgba(91, 140, 255, 0.10)' : 'transparent'}
      transition="background .18s ease"
      _hover={{ bg: 'rgba(140, 170, 230, 0.07)' }}
      _focusVisible={{ outline: 'none', borderColor: palette.primary }}
    >
      <TokenLogo logo={token.logoURI} symbol={token.symbol} chainIcon={chain.iconUrl} chainName={chain.name} size={36} />
      <Box flex={1} minW={0}>
        <HStack spacing={2}>
          <Text fontWeight={600} color={palette.text} noOfLines={1}>
            {token.symbol}
          </Text>
          {token.verified === false && (
            <Tooltip label="Not verified by Relay. Check the contract address before you trade." hasArrow>
              <Badge colorScheme="orange" variant="subtle" fontSize="9px">
                Unverified
              </Badge>
            </Tooltip>
          )}
        </HStack>
        <HStack spacing={2} fontSize="xs" color={palette.muted} minW={0}>
          <Text noOfLines={1} maxW="45%">
            {token.name}
          </Text>
          <Text color={palette.faint}>·</Text>
          {native ? (
            <Text fontFamily={fonts.mono} fontSize="11px" color={palette.faint}>
              Native
            </Text>
          ) : (
            <HStack spacing={1} onClick={(e) => e.stopPropagation()}>
              <Text fontFamily={fonts.mono} fontSize="11px" color={palette.faint}>
                {shortAddress(token.address, 6, 4)}
              </Text>
              <Tooltip label={hasCopied ? 'Copied' : 'Copy address'} hasArrow>
                <IconButton aria-label="Copy address" icon={hasCopied ? <FaCheck size={9} /> : <FaCopy size={9} />} size="xs" variant="ghost" minW="20px" h="20px" onClick={onCopy} color={palette.faint} />
              </Tooltip>
              {link && (
                <IconButton as={Link} href={link} isExternal aria-label="View on explorer" icon={<FaExternalLinkAlt size={9} />} size="xs" variant="ghost" minW="20px" h="20px" color={palette.faint} />
              )}
            </HStack>
          )}
        </HStack>
      </Box>
      <Box textAlign="right" flexShrink={0}>
        {balanceLoading && amount === undefined ? (
          <Skeleton h="14px" w="48px" startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />
        ) : amount !== undefined ? (
          <Text fontFamily={fonts.mono} fontSize="sm" color={amount > 0 ? palette.text : palette.faint}>
            {amount > 0 ? fmtNumber(amount, 4) : '0'}
          </Text>
        ) : null}
      </Box>
    </Flex>
  );
}
