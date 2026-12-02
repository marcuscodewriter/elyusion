import { useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Flex,
  HStack,
  Input,
  InputGroup,
  InputLeftElement,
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
  useDisclosure,
} from '@chakra-ui/react';
import { FaChevronDown, FaSearch } from 'react-icons/fa';
import { erc20Abi, formatUnits, getAddress, isAddress, zeroAddress, type Address, type PublicClient } from 'viem';
import { useAccount, usePublicClient } from 'wagmi';
import type { PoolConfig } from '../../config/contracts';
import { contracts } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { useTx } from '../../hooks/useTx';
import { errorMessage, fmtNumber, shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';
import { RoundImage } from '../bridge/TokenLogo';
import { toPoolConfig, useTokenOptions, type TokenOption, type TokenSource } from './useTokenOptions';

const SOURCE_LABEL: Record<TokenSource, string> = { wallet: 'In your wallet', vault: 'In your vault', combined: 'Available', all: '' };

/**
 * Token selector for the vault tools. `source` decides which balance is shown: the connected wallet (deposits),
 * the private vault (withdrawals), wallet and vault together (swaps, transfers, stealth payments) or none.
 * With `tokenOnly` any token works and no vault pool is needed.
 */
export default function PoolPicker({
  value,
  onChange,
  exclude,
  source = 'all',
  allowCustom = true,
  tokenOnly = false,
}: {
  value?: PoolConfig;
  onChange: (p: PoolConfig) => void;
  exclude?: PoolConfig;
  source?: TokenSource;
  allowCustom?: boolean;
  tokenOnly?: boolean;
}) {
  const { address } = useAccount();
  const { addToken, createPool } = useShielded();
  const publicClient = usePublicClient() as PublicClient | undefined;
  const modal = useDisclosure();
  const { options, loading, walletLookupFailed } = useTokenOptions(source, address);
  const { run, pending, status } = useTx();
  const [missing, setMissing] = useState<TokenOption>();
  const [error, setError] = useState<string>();

  const visible = useMemo(() => options.filter((o) => !exclude || o.token.toLowerCase() !== exclude.token.toLowerCase()), [options, exclude]);
  const current = value && options.find((o) => o.token.toLowerCase() === value.token.toLowerCase());

  const choose = async (t: TokenOption) => {
    setError(undefined);
    setMissing(undefined);
    modal.onClose();
    if (tokenOnly) return onChange(toPoolConfig(t));
    try {
      if (t.token === zeroAddress && !t.pool) return setError('HYPE is not available in the vault yet');
      const cfg = await addToken(t.token);
      if (cfg) onChange(cfg);
      else setMissing(t);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const lookup = async (input: string) => {
    const token = getAddress(input);
    const known = options.find((o) => o.token.toLowerCase() === token.toLowerCase());
    if (known) return choose(known);
    const t = await readToken(publicClient, token);
    return choose(t);
  };

  const create = () =>
    run('Add token', async (step) => {
      if (!missing) return undefined;
      step('Confirm in your wallet…');
      const cfg = await createPool(missing.token);
      onChange(cfg);
      setMissing(undefined);
      return undefined;
    }, { success: 'Token added. You can deposit it now.' });

  const shown = current ?? (value ? { ...value, listed: true, logoURI: undefined } : undefined);

  return (
    <VStack align="stretch" spacing={2}>
      <Button
        onClick={modal.onOpen}
        variant="outline"
        justifyContent="space-between"
        h="52px"
        px={3}
        fontWeight={500}
        rightIcon={<FaChevronDown size={10} />}
        borderColor={palette.border}
        _hover={{ borderColor: palette.borderStrong, bg: 'rgba(140, 170, 230, 0.06)' }}
      >
        {shown ? (
          <HStack spacing={3} minW={0}>
            <RoundImage src={shown.logoURI} label={shown.symbol} size={28} />
            <Box textAlign="left" minW={0}>
              <Text fontWeight={600} color={palette.text} lineHeight={1.2}>
                {shown.symbol}
              </Text>
              {current?.balance !== undefined && SOURCE_LABEL[source] && (
                <Text fontSize="xs" color={palette.muted} lineHeight={1.2}>
                  {SOURCE_LABEL[source]}: {fmtNumber(formatUnits(current.balance, current.decimals), 4)}
                </Text>
              )}
            </Box>
          </HStack>
        ) : (
          <Text color={palette.muted}>Choose a token</Text>
        )}
      </Button>

      {error && (
        <Text fontSize="xs" color={palette.danger}>
          {error}
        </Text>
      )}
      {missing && (
        <Box p={3} borderRadius="lg" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.5)">
          <Text fontSize="xs" color={palette.muted} mb={2}>
            {missing.symbol} has not been added to Elyusion yet. Adding it takes one transaction (just the network fee), and then anyone can use it. Tokens that take a cut on every transfer will not work.
          </Text>
          <Button size="sm" onClick={create} isLoading={pending} loadingText={status || 'Working…'}>
            Add {missing.symbol}
          </Button>
        </Box>
      )}

      <TokenModal
        isOpen={modal.isOpen}
        onClose={modal.onClose}
        options={visible}
        loading={loading}
        source={source}
        selected={value?.token}
        tokenOnly={tokenOnly}
        walletLookupFailed={walletLookupFailed}
        allowCustom={allowCustom && (tokenOnly || !!contracts.poolFactory)}
        onPick={choose}
        onLookup={lookup}
      />
    </VStack>
  );
}

function TokenModal({
  isOpen,
  onClose,
  options,
  loading,
  source,
  selected,
  tokenOnly,
  walletLookupFailed,
  allowCustom,
  onPick,
  onLookup,
}: {
  isOpen: boolean;
  onClose: () => void;
  options: TokenOption[];
  loading: boolean;
  source: TokenSource;
  selected?: Address;
  tokenOnly: boolean;
  walletLookupFailed: boolean;
  allowCustom: boolean;
  onPick: (t: TokenOption) => void;
  onLookup: (address: string) => Promise<void>;
}) {
  const [term, setTerm] = useState('');
  const [custom, setCustom] = useState(false);
  const [input, setInput] = useState('');
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string>();

  const q = term.trim().toLowerCase();
  const filtered = q ? options.filter((o) => o.symbol.toLowerCase().includes(q) || o.name.toLowerCase().includes(q) || o.token.toLowerCase() === q) : options;
  const pastedUnknown = isAddress(term.trim()) && filtered.length === 0;

  const find = async (addr: string) => {
    setError(undefined);
    if (!isAddress(addr)) return setError('That does not look like a token address');
    setLooking(true);
    try {
      await onLookup(addr);
      setInput('');
      setTerm('');
      setCustom(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLooking(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} size={{ base: 'full', md: 'md' }} scrollBehavior="inside" motionPreset="slideInBottom">
      <ModalOverlay bg="rgba(2, 4, 10, 0.72)" backdropFilter="blur(6px)" />
      <ModalContent bg="linear-gradient(180deg, #0c1630, #070e1f)" maxH={{ md: '78vh' }}>
        <ModalHeader pb={3}>
          <Text fontFamily={fonts.display} fontSize="2xl" fontWeight={500} lineHeight={1}>
            Choose a token
          </Text>
          {SOURCE_LABEL[source] && (
            <Text fontSize="xs" color={palette.muted} mt={1} fontWeight={400}>
              Balances shown are {source === 'wallet' ? 'in your wallet' : source === 'combined' ? 'your wallet and vault together' : 'in your private vault'}.
            </Text>
          )}
        </ModalHeader>
        <ModalCloseButton top={5} right={5} />
        <Box px={5} pb={3}>
          <InputGroup>
            <InputLeftElement pointerEvents="none" color={palette.faint}>
              <FaSearch size={13} />
            </InputLeftElement>
            <Input placeholder="Search by name or paste an address" value={term} onChange={(e) => setTerm(e.target.value)} autoFocus />
          </InputGroup>
        </Box>
        <ModalBody px={3} pb={4} pt={0}>
          {loading && options.length === 0 &&
            Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} h="52px" borderRadius="xl" mb={2} mx={2} startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />)}
          {walletLookupFailed && (
            <Text fontSize="xs" color={palette.faint} px={3} pb={2}>
              Could not list every token in your wallet right now. If yours is missing, add it below.
            </Text>
          )}
          {filtered.map((t) => (
            <Row key={t.token} t={t} source={source} tokenOnly={tokenOnly} active={!!selected && selected.toLowerCase() === t.token.toLowerCase()} onPick={() => onPick(t)} />
          ))}
          {pastedUnknown && (
            <Button w="full" variant="subtle" mt={1} isLoading={looking} onClick={() => find(term.trim())}>
              Use token {shortAddress(term.trim())}
            </Button>
          )}
          {!loading && !pastedUnknown && filtered.length === 0 && (
            <Text fontSize="sm" color={palette.faint} textAlign="center" py={8}>
              No tokens match. Paste the token address instead.
            </Text>
          )}
          {allowCustom && (
            <Box mt={3} px={2} pt={3} borderTop="1px solid" borderColor={palette.border}>
              {custom ? (
                <HStack>
                  <Input size="sm" value={input} onChange={(e) => setInput(e.target.value.trim())} placeholder="Paste the token address (0x…)" fontFamily="mono" fontSize="xs" />
                  <Button size="sm" onClick={() => find(input)} isLoading={looking}>
                    Find
                  </Button>
                </HStack>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setCustom(true)}>
                  + Another token
                </Button>
              )}
              {error && (
                <Text fontSize="xs" color={palette.danger} mt={1}>
                  {error}
                </Text>
              )}
            </Box>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

function Row({ t, source, tokenOnly, active, onPick }: { t: TokenOption; source: TokenSource; tokenOnly: boolean; active: boolean; onPick: () => void }) {
  const amount = t.balance !== undefined ? Number(formatUnits(t.balance, t.decimals)) : undefined;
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
      _hover={{ bg: 'rgba(140, 170, 230, 0.07)' }}
      _focusVisible={{ outline: 'none', borderColor: palette.primary }}
    >
      <RoundImage src={t.logoURI} label={t.symbol} size={32} />
      <Box flex={1} minW={0}>
        <HStack spacing={2}>
          <Text fontWeight={600} color={palette.text} noOfLines={1}>
            {t.symbol}
          </Text>
          {!t.listed && !t.pool && (
            <Tooltip label="This token is not on the common token list. Make sure it is the one you expect." hasArrow>
              <Badge colorScheme="orange" variant="subtle" fontSize="9px">
                Unlisted
              </Badge>
            </Tooltip>
          )}
        </HStack>
        <Text fontSize="xs" color={palette.muted} noOfLines={1}>
          {t.name}
          {!tokenOnly && !t.pool && t.token !== zeroAddress ? ' · not added yet' : ''}
        </Text>
      </Box>
      {source !== 'all' && amount !== undefined && (
        <Text fontFamily={fonts.mono} fontSize="sm" color={amount > 0 ? palette.text : palette.faint}>
          {amount > 0 ? fmtNumber(amount, 4) : '0'}
        </Text>
      )}
    </Flex>
  );
}

async function readToken(publicClient: PublicClient | undefined, input: Address): Promise<TokenOption> {
  if (!publicClient) throw new Error('Connect a wallet first');
  const token = getAddress(input);
  const read = (functionName: 'symbol' | 'name' | 'decimals') => publicClient.readContract({ address: token, abi: erc20Abi, functionName });
  const [symbol, name, decimals] = await Promise.all([read('symbol').catch(() => 'TOKEN'), read('name').catch(() => 'Token'), read('decimals').catch(() => undefined)]);
  if (decimals === undefined) throw new Error('That address is not a token on this network');
  return { symbol: String(symbol).slice(0, 12), name: String(name), token, decimals: Number(decimals), listed: false };
}
