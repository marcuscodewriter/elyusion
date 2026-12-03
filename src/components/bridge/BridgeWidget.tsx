import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  Collapse,
  Flex,
  HStack,
  IconButton,
  Input,
  Popover,
  PopoverArrow,
  PopoverBody,
  PopoverContent,
  PopoverTrigger,
  Skeleton,
  Text,
  Tooltip,
  VStack,
  useDisclosure,
} from '@chakra-ui/react';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FaArrowDown, FaChevronDown, FaCog, FaQrcode, FaRegClock, FaWallet } from 'react-icons/fa';
import { formatUnits, type EIP1193Provider } from 'viem';
import { useAccount } from 'wagmi';
import { activeChain } from '../../config/chains';
import { addressLabel, executeQuote, fetchQuote, isNative, isValidAddressFor, takesEvmAddress, loadDepositOrder, saveDepositOrder, switchWalletChain, tokenKey, type BridgeChain, type BridgeCurrency, type DepositOrder, type Progress, type Quote } from '../../lib/bridge';
import { fmtNumber, parseAmount, shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';
import AmountInput from '../ui/AmountInput';
import PercentButtons from '../ui/PercentButtons';
import Panel from '../ui/Panel';
import BridgeProgress from './BridgeProgress';
import DepositPanel from './DepositPanel';
import { useBalances, useBridgeChains, useDebounced } from './hooks';
import TokenLogo from './TokenLogo';
import TokenSelectModal from './TokenSelectModal';

// Relay needs a user for previews before a wallet is connected.
const PREVIEW_USER = '0x000000000000000000000000000000000000dEaD';
const FALLBACK_ORIGIN = 8453;

interface Side {
  chainId: number;
  token: BridgeCurrency;
}

const nativeOf = (c: BridgeChain): BridgeCurrency => ({ ...c.currency, chainId: c.id, verified: true });
const usd = (v?: string | number | null) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `$${n < 0.01 ? '<0.01' : n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
};
const eta = (s?: number) => (!s ? '—' : s < 60 ? `~${Math.max(1, Math.round(s))}s` : `~${Math.round(s / 60)} min`);

const SLIPPAGE = [
  { label: 'Auto', bps: '' },
  { label: '0.5%', bps: '50' },
  { label: '1%', bps: '100' },
  { label: '3%', bps: '300' },
];

export default function BridgeWidget() {
  const { address, isConnected, chainId: walletChainId, connector } = useAccount();
  const { openConnectModal } = useConnectModal();
  const queryClient = useQueryClient();
  const { data: chains = [], isLoading: chainsLoading, error: chainsError } = useBridgeChains();

  const [from, setFrom] = useState<Side>();
  const [to, setTo] = useState<Side>();
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState('');
  const [customRecipient, setCustomRecipient] = useState('');
  const recipientEdit = useDisclosure();
  const details = useDisclosure();
  const fromModal = useDisclosure();
  const toModal = useDisclosure();
  const [progress, setProgress] = useState<Progress>();
  const [executing, setExecuting] = useState(false);
  const [preferDeposit, setPreferDeposit] = useState(false);
  const [refundAddress, setRefundAddress] = useState('');
  const [order, setOrder] = useState<DepositOrder | undefined>(loadDepositOrder);
  const [creating, setCreating] = useState(false);
  const [orderError, setOrderError] = useState<string>();
  const cancelRef = useRef({ cancelled: false });

  const chainById = (id?: number) => chains.find((c) => c.id === id);
  const fromChain = chainById(from?.chainId);
  const toChain = chainById(to?.chainId);
  // Wallets from other chain families don't connect here, so those sends always go through a deposit address.
  const originNative = !!fromChain && fromChain.vmType !== 'evm';
  const depositMode = !isConnected || preferDeposit || originNative;
  const destTakesWallet = takesEvmAddress(toChain);

  // Addresses from one chain family are never valid on another.
  useEffect(() => setCustomRecipient(''), [toChain?.vmType]);
  useEffect(() => setRefundAddress(''), [fromChain?.vmType]);

  // Defaults: wallet's current chain (or Base) into Elysium HYPE.
  useEffect(() => {
    if (!chains.length || from) return;
    const home = chains.find((c) => c.id === activeChain.id);
    const originCandidate = chains.find((c) => c.id === walletChainId && c.id !== activeChain.id) ?? chains.find((c) => c.id === FALLBACK_ORIGIN) ?? chains[0]!;
    setFrom({ chainId: originCandidate.id, token: nativeOf(originCandidate) });
    const dest = home ?? chains.find((c) => c.id !== originCandidate.id)!;
    setTo({ chainId: dest.id, token: nativeOf(dest) });
  }, [chains, from, walletChainId]);

  useEffect(() => () => void (cancelRef.current.cancelled = true), []);

  const typedRecipient = customRecipient.trim();
  const ownWallet = destTakesWallet ? address : undefined;
  const recipient = depositMode || !destTakesWallet ? typedRecipient || ownWallet : recipientEdit.isOpen && typedRecipient ? typedRecipient : ownWallet;
  const recipientInvalid = (depositMode || recipientEdit.isOpen || !destTakesWallet) && typedRecipient !== '' && !isValidAddressFor(toChain, typedRecipient);
  const typedRefund = refundAddress.trim();
  const refundInvalid = originNative && typedRefund !== '' && !isValidAddressFor(fromChain, typedRefund);

  const fromBal = useBalances(fromChain, address, from ? [from.token] : []);
  // Destination balances are only shown for the connected wallet, never for a typed-in address.
  const ownRecipient = recipient && address && recipient.toLowerCase() === address.toLowerCase() ? address : undefined;
  const toBal = useBalances(toChain, ownRecipient, to ? [to.token] : []);
  const fromBalance = from && fromBal.data?.[tokenKey(from.chainId, from.token.address)];
  const toBalance = to && toBal.data?.[tokenKey(to.chainId, to.token.address)];

  const amountUnits = from ? parseAmount(amount, from.token.decimals) : undefined;
  const debouncedUnits = useDebounced(amountUnits, 450);
  const samePair = !!from && !!to && from.chainId === to.chainId && from.token.address.toLowerCase() === to.token.address.toLowerCase();

  const request = useMemo(() => {
    if (!from || !to || !debouncedUnits || debouncedUnits <= 0n || samePair || recipientInvalid || refundInvalid) return undefined;
    return {
      user: depositMode ? PREVIEW_USER : (address ?? PREVIEW_USER),
      recipient: recipient && isValidAddressFor(toChain, recipient) ? recipient : undefined,
      refundTo: originNative && typedRefund ? typedRefund : undefined,
      originChainId: from.chainId,
      destinationChainId: to.chainId,
      originCurrency: from.token.address,
      destinationCurrency: to.token.address,
      amount: debouncedUnits.toString(),
      slippageTolerance: slippage || undefined,
    };
  }, [from, to, debouncedUnits, samePair, recipientInvalid, refundInvalid, address, recipient, slippage, depositMode, toChain, originNative, typedRefund]);

  const quoteQuery = useQuery({
    queryKey: ['bridge', 'quote', request],
    queryFn: ({ signal }) => fetchQuote(request!, signal),
    enabled: !!request && !executing && !progress && !order,
    refetchInterval: 25_000,
    staleTime: 15_000,
    retry: false,
    placeholderData: (prev, prevQuery) => {
      const prevReq = prevQuery?.queryKey[2] as typeof request;
      return prevReq && request && prevReq.originCurrency === request.originCurrency && prevReq.destinationCurrency === request.destinationCurrency && prevReq.originChainId === request.originChainId && prevReq.destinationChainId === request.destinationChainId ? prev : undefined;
    },
  });
  const quote: Quote | undefined = amountUnits && amountUnits > 0n ? quoteQuery.data : undefined;
  const typing = amountUnits !== debouncedUnits;
  const quoting = !!amountUnits && amountUnits > 0n && !samePair && (typing || (quoteQuery.isFetching && !quoteQuery.data));

  const out = quote?.details.currencyOut;
  const insufficient = !depositMode && isConnected && amountUnits !== undefined && fromBalance !== undefined && amountUnits > fromBalance;

  const flip = () => {
    if (!from || !to) return;
    setFrom(to);
    setTo(from);
    setAmount(out?.amountFormatted ? trimDecimals(out.amountFormatted, 8) : amount);
  };

  const setPercent = (pct: number) => {
    if (!from || fromBalance === undefined || !fromChain) return;
    let v = fromBalance;
    if (isNative(fromChain, from.token.address)) {
      const gas = quote?.originGas?.amount ? BigInt(quote.originGas.amount) : 0n;
      const reserve = gas > 0n ? (gas * 3n) / 2n : fromBalance / 100n;
      v = fromBalance > reserve ? fromBalance - reserve : 0n;
    }
    if (pct < 100) v = (fromBalance * BigInt(pct)) / 100n;
    setAmount(trimDecimals(formatUnits(v, from.token.decimals), Math.min(from.token.decimals, 8)));
  };

  const run = async () => {
    if (!address || !connector) return openConnectModal?.();
    setExecuting(true);
    cancelRef.current = { cancelled: false };
    try {
      const fresh = await quoteQuery.refetch();
      if (!fresh.data) throw new Error(fresh.error?.message ?? 'Could not refresh the quote');
      if (!fresh.data.steps.length) throw new Error(`Enter your ${addressLabel(toChain)} first`);
      const provider = (await connector.getProvider()) as EIP1193Provider;
      await executeQuote({ quote: fresh.data, provider, account: address, chains, onProgress: setProgress, signal: cancelRef.current });
    } catch (e) {
      const p = (e as { progress?: Progress }).progress;
      setProgress(p ?? { steps: [], fillTxHashes: [], done: false, error: (e as Error).message });
    } finally {
      setExecuting(false);
      queryClient.invalidateQueries({ queryKey: ['bridge', 'balances'] });
    }
  };

  const createOrder = async () => {
    if (!from || !to || !amountUnits || !recipient || (originNative && !typedRefund)) return;
    setCreating(true);
    setOrderError(undefined);
    try {
      const q = await fetchQuote({
        user: PREVIEW_USER,
        recipient,
        refundTo: originNative ? typedRefund : undefined,
        originChainId: from.chainId,
        destinationChainId: to.chainId,
        originCurrency: from.token.address,
        destinationCurrency: to.token.address,
        amount: amountUnits.toString(),
        slippageTolerance: slippage || undefined,
        useDepositAddress: true,
      });
      const step = q.steps.find((st) => st.depositAddress);
      if (!step?.depositAddress) throw new Error(originNative ? `This token can't be sent from ${fromChain?.name} with a deposit address. Try its native coin or USDC.` : 'This pair can only be sent from a connected wallet. Try another token, or connect a wallet.');
      const next: DepositOrder = {
        depositAddress: step.depositAddress.address,
        requestId: q.requestId,
        fromChainId: from.chainId,
        toChainId: to.chainId,
        fromToken: from.token,
        toToken: to.token,
        amount: formatUnits(amountUnits, from.token.decimals),
        expectedOut: q.details.currencyOut?.amountFormatted,
        recipient,
        createdAt: Date.now(),
      };
      saveDepositOrder(next);
      setOrder(next);
    } catch (e) {
      setOrderError((e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const closeOrder = () => {
    saveDepositOrder(undefined);
    setOrder(undefined);
    setAmount('');
  };

  const reset = () => {
    setProgress(undefined);
    if (progress?.done) setAmount('');
  };

  const switchHome = async () => {
    const home = chainById(activeChain.id);
    if (!home || !connector) return;
    await switchWalletChain((await connector.getProvider()) as EIP1193Provider, home).catch(() => undefined);
  };

  let cta = { label: 'Bridge', disabled: false };
  if (!from || !to) cta = { label: 'Loading networks…', disabled: true };
  else if (fromChain && !fromChain.canSend) cta = { label: `${fromChain.name} can only receive`, disabled: true };
  else if (samePair) cta = { label: 'Pick a different token', disabled: true };
  else if (!amountUnits || amountUnits <= 0n) cta = { label: 'Enter an amount', disabled: true };
  else if (insufficient) cta = { label: `Not enough ${from.token.symbol}`, disabled: true };
  else if (recipientInvalid) cta = { label: `That isn't a valid ${addressLabel(toChain)}`, disabled: true };
  else if (refundInvalid) cta = { label: `That isn't a valid ${addressLabel(fromChain)}`, disabled: true };
  else if (!recipient) cta = { label: `Enter the ${addressLabel(toChain)} to receive`, disabled: true };
  else if (originNative && !typedRefund) cta = { label: `Enter your ${addressLabel(fromChain)} for refunds`, disabled: true };
  else if (quoting) cta = { label: 'Finding the best route…', disabled: true };
  else if (quoteQuery.error && !quote) cta = { label: 'No route available', disabled: true };
  else if (!quote) cta = { label: 'Finding the best route…', disabled: true };
  else if (depositMode) cta = { label: 'Get deposit address', disabled: false };
  else cta = { label: from.chainId === to.chainId ? `Swap to ${to.token.symbol}` : `Bridge to ${toChain?.name ?? 'destination'}`, disabled: false };

  if (chainsError) {
    return (
      <Panel textAlign="center" py={12}>
        <Text color={palette.danger} mb={2}>
          The bridge is unavailable right now.
        </Text>
        <Text fontSize="sm" color={palette.muted}>
          {(chainsError as Error).message}
        </Text>
      </Panel>
    );
  }

  const fees = quote?.fees;
  // Fee components report costs as negative USD.
  const cost = (...ks: ('execution' | 'platform' | 'app')[]) => ks.reduce((s, k) => s - Number(fees?.[k]?.usd ?? 0), 0);
  const gasFee = quote?.originGas;
  const bridgeFeeUsd = cost('execution', 'platform');
  const appFeeUsd = cost('app');
  const totalFeeUsd = Number(gasFee?.amountUsd ?? 0) + bridgeFeeUsd + appFeeUsd;
  const minOut = out?.minimumAmount && out.currency?.decimals !== undefined ? formatUnits(BigInt(out.minimumAmount), out.currency.decimals) : undefined;
  const impact = Number(quote?.details.totalImpact?.percent ?? 0);

  return (
    <Panel p={{ base: 4, md: 6 }} maxW="520px" mx="auto" w="full" position="relative">
      <Flex justify="space-between" align="center" mb={4}>
        <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.24em" textTransform="uppercase" color={palette.gilt}>
          ✦ {from && to && from.chainId === to.chainId ? 'Swap' : 'Bridge'}
        </Text>
        <Popover placement="bottom-end">
          <PopoverTrigger>
            <Button size="xs" variant="ghost" leftIcon={<FaCog size={11} />} color={palette.muted} fontWeight={500}>
              Price protection · {slippage ? `${Number(slippage) / 100}%` : 'Auto'}
            </Button>
          </PopoverTrigger>
          <PopoverContent bg={palette.surfaceSolid} borderColor={palette.border} w="260px">
            <PopoverArrow bg={palette.surfaceSolid} />
            <PopoverBody p={4}>
              <Text fontSize="xs" color={palette.muted} mb={3}>
                How far the price may move before your transfer is cancelled and refunded. Auto picks a safe amount for you.
              </Text>
              <HStack spacing={1.5}>
                {SLIPPAGE.map((s) => (
                  <Button key={s.label} size="xs" flex={1} variant={slippage === s.bps ? 'solid' : 'outline'} onClick={() => setSlippage(s.bps)}>
                    {s.label}
                  </Button>
                ))}
              </HStack>
            </PopoverBody>
          </PopoverContent>
        </Popover>
      </Flex>

      {!progress && !order && (
        <HStack spacing={1} p={1} mb={4} borderRadius="full" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.5)">
          <ModeButton
            active={!depositMode}
            icon={<FaWallet size={11} />}
            disabled={originNative}
            hint={originNative ? `Sending from ${fromChain?.name} works through a deposit address` : undefined}
            onClick={() => {
              setPreferDeposit(false);
              setCustomRecipient('');
              if (!isConnected) openConnectModal?.();
            }}
          >
            Use my wallet
          </ModeButton>
          <ModeButton
            active={depositMode}
            icon={<FaQrcode size={11} />}
            onClick={() => {
              setPreferDeposit(true);
              recipientEdit.onClose();
              setCustomRecipient('');
            }}
          >
            Send from anywhere
          </ModeButton>
        </HStack>
      )}

      {order && !progress ? (
        <DepositPanel order={order} chains={chains} onReset={closeOrder} />
      ) : progress ? (
        <BridgeProgress
          progress={progress}
          origin={fromChain}
          destination={toChain}
          received={out?.amountFormatted ? `${fmtNumber(out.amountFormatted, 6)} ${to?.token.symbol}` : undefined}
          onReset={reset}
          onSwitchHome={walletChainId !== activeChain.id && chainById(activeChain.id) ? switchHome : undefined}
          homeName={activeChain.name}
        />
      ) : (
        <>
          <SideBox
            label="From"
            chain={fromChain}
            side={from}
            loading={chainsLoading}
            onPick={fromModal.onOpen}
            footerLeft={usd(quote?.details.currencyIn?.amountUsd)}
            balance={!depositMode && from && fromBalance !== undefined ? fmtNumber(formatUnits(fromBalance, from.token.decimals), 6) : undefined}
            onPercent={!depositMode && fromBalance ? setPercent : undefined}
            danger={insufficient}
          >
            <AmountInput
              value={amount}
              onChange={setAmount}
              decimals={from?.token.decimals ?? 18}
              variant="unstyled"
              fontSize={{ base: '2xl', md: '3xl' }}
              fontWeight={500}
              h="48px"
              px={0}
              placeholder="0"
              color={insufficient ? palette.danger : palette.text}
              aria-label="Amount to send"
            />
          </SideBox>

          <Flex justify="center" my="-14px" position="relative" zIndex={2}>
            <IconButton
              aria-label="Swap direction"
              icon={<FaArrowDown size={12} />}
              onClick={flip}
              size="sm"
              borderRadius="full"
              bg={palette.surfaceSolid}
              border="1px solid"
              borderColor={palette.borderStrong}
              color={palette.moon}
              _hover={{ bg: palette.surfaceAlt, transform: 'rotate(180deg)' }}
              transition="transform .35s ease, background .2s"
            />
          </Flex>

          <SideBox
            label="To"
            chain={toChain}
            side={to}
            loading={chainsLoading}
            onPick={toModal.onOpen}
            footerLeft={usd(out?.amountUsd)}
            balance={ownRecipient && to && toBalance !== undefined ? fmtNumber(formatUnits(toBalance, to.token.decimals), 6) : undefined}
          >
            {quoting ? (
              <Skeleton h="34px" w="60%" my="7px" borderRadius="md" startColor="rgba(140,170,230,0.06)" endColor="rgba(140,170,230,0.16)" />
            ) : (
              <Text fontSize={{ base: '2xl', md: '3xl' }} fontWeight={500} h="48px" lineHeight="48px" color={out ? palette.text : palette.faint} noOfLines={1}>
                {out?.amountFormatted ? fmtNumber(out.amountFormatted, 6) : '0'}
              </Text>
            )}
          </SideBox>

          {/* recipient */}
          {depositMode || !destTakesWallet ? (
            <VStack mt={3} px={1} spacing={3} align="stretch">
              <Box>
                <Text fontSize="xs" color={palette.muted} mb={1.5}>
                  Deliver to
                </Text>
                <Input
                  size="sm"
                  fontFamily={fonts.mono}
                  placeholder={ownWallet ? `${shortAddress(ownWallet)} (your wallet) or another ${addressLabel(toChain)}` : `Your ${addressLabel(toChain)}`}
                  value={customRecipient}
                  onChange={(e) => setCustomRecipient(e.target.value)}
                  isInvalid={recipientInvalid}
                  aria-label="Recipient address"
                />
                {toChain?.vmType === 'lvm' && (
                  <Text mt={1} fontSize="xs" color={palette.faint}>
                    Your account number is shown in your {toChain.name} account settings.
                  </Text>
                )}
              </Box>
              {originNative && (
                <Box>
                  <Text fontSize="xs" color={palette.muted} mb={1.5}>
                    Refund to
                  </Text>
                  <Input
                    size="sm"
                    fontFamily={fonts.mono}
                    placeholder={`Your ${addressLabel(fromChain)}`}
                    value={refundAddress}
                    onChange={(e) => setRefundAddress(e.target.value)}
                    isInvalid={refundInvalid}
                    aria-label="Refund address"
                  />
                  <Text mt={1} fontSize="xs" color={palette.faint}>
                    If the transfer can't complete, your {from?.token.symbol} is returned here.
                  </Text>
                </Box>
              )}
            </VStack>
          ) : (
            <Box mt={3} px={1}>
              <Flex justify="space-between" align="center" fontSize="xs" color={palette.muted}>
                <Text>
                  Receive at{' '}
                  <Text as="span" fontFamily={fonts.mono} color={palette.soft}>
                    {recipientEdit.isOpen ? 'another address' : address ? `${shortAddress(address)} (you)` : 'your wallet'}
                  </Text>
                </Text>
                <Button
                  size="xs"
                  variant="link"
                  color={palette.moon}
                  fontWeight={500}
                  onClick={() => {
                    recipientEdit.onToggle();
                    setCustomRecipient('');
                  }}
                >
                  {recipientEdit.isOpen ? 'Use my wallet' : 'Change'}
                </Button>
              </Flex>
              <Collapse in={recipientEdit.isOpen} animateOpacity>
                <Input
                  mt={2}
                  size="sm"
                  fontFamily={fonts.mono}
                  placeholder={`Recipient ${addressLabel(toChain)}`}
                  value={customRecipient}
                  onChange={(e) => setCustomRecipient(e.target.value)}
                  isInvalid={recipientInvalid}
                />
              </Collapse>
            </Box>
          )}

          {/* quote summary */}
          {quote && !quoting && (
            <Box mt={4} borderRadius="xl" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.35)" overflow="hidden">
              <Flex as="button" type="button" w="full" px={4} py={3} align="center" justify="space-between" onClick={details.onToggle} fontSize="xs" color={palette.soft} _hover={{ bg: 'rgba(140,170,230,0.04)' }}>
                <Text fontFamily={fonts.mono} noOfLines={1}>
                  1 {from?.token.symbol} = {fmtNumber(quote.details.rate ?? 0, 6)} {to?.token.symbol}
                </Text>
                <HStack spacing={3} color={palette.muted} flexShrink={0}>
                  <HStack spacing={1}>
                    <FaRegClock size={10} />
                    <Text>{fromChain?.vmType === 'bvm' ? '~10–30 min' : eta(quote.details.timeEstimate)}</Text>
                  </HStack>
                  <Text>{usd(totalFeeUsd) || '$0.00'} fees</Text>
                  <Box transform={details.isOpen ? 'rotate(180deg)' : 'none'} transition="transform .2s">
                    <FaChevronDown size={10} />
                  </Box>
                </HStack>
              </Flex>
              <Collapse in={details.isOpen} animateOpacity>
                <VStack align="stretch" spacing={2} px={4} pb={4} pt={1} fontSize="xs">
                  <Detail k="Network fee" v={gasFee ? `${usd(gasFee.amountUsd) || '$0.00'} · ${fmtNumber(gasFee.amountFormatted ?? 0, 6)} ${gasFee.currency?.symbol ?? ''}` : '—'} />
                  <Detail k="Bridge fee" v={usd(bridgeFeeUsd) || '$0.00'} hint="Covers delivering your tokens on the other side." />
                  {appFeeUsd > 0 && <Detail k="Service fee" v={usd(appFeeUsd)} />}
                  <Detail k="Price impact" v={`${impact.toFixed(2)}%`} warn={impact < -3} />
                  <Detail k="Price protection" v={quote.details.slippageTolerance?.destination?.percent ? `${quote.details.slippageTolerance.destination.percent}%` : 'Auto'} />
                  {minOut && <Detail k="Minimum received" v={`${fmtNumber(minOut, 6)} ${to?.token.symbol}`} />}
                  <Detail k="Route" v={`${fromChain?.name} → ${toChain?.name}`} />
                </VStack>
              </Collapse>
            </Box>
          )}

          {quoteQuery.error && !quoting && !quote && request && (
            <Text mt={4} fontSize="sm" color={palette.danger} px={1}>
              {(quoteQuery.error as Error).message}
            </Text>
          )}
          {impact < -5 && quote && (
            <Text mt={3} fontSize="xs" color={palette.warning} px={1}>
              High price impact. You will receive noticeably less than you send; try a smaller amount or another token.
            </Text>
          )}

          {orderError && (
            <Text mt={4} fontSize="sm" color={palette.danger} px={1}>
              {orderError}
            </Text>
          )}

          <Button mt={5} w="full" size="lg" h="56px" isDisabled={cta.disabled} isLoading={executing || creating} loadingText={creating ? 'Opening a deposit address…' : 'Starting…'} onClick={depositMode ? createOrder : run}>
            {cta.label}
          </Button>
          {depositMode && (
            <Text mt={3} fontSize="xs" color={palette.faint} textAlign="center">
              No wallet connection needed. Send from any {originNative ? `${fromChain?.name} ` : ''}wallet or exchange.
            </Text>
          )}
        </>
      )}

      {chains.length > 0 && (
        <>
          <TokenSelectModal
            isOpen={fromModal.isOpen}
            onClose={fromModal.onClose}
            title="Send from"
            chains={chains.filter((c) => c.canSend)}
            chainId={from?.chainId}
            selected={from && { chainId: from.chainId, address: from.token.address }}
            owner={address}
            onSelect={(c, t) => setFrom({ chainId: c.id, token: { ...t, chainId: c.id } })}
          />
          <TokenSelectModal
            isOpen={toModal.isOpen}
            onClose={toModal.onClose}
            title="Receive on"
            chains={chains}
            chainId={to?.chainId}
            selected={to && { chainId: to.chainId, address: to.token.address }}
            owner={ownRecipient}
            onSelect={(c, t) => setTo({ chainId: c.id, token: { ...t, chainId: c.id } })}
          />
        </>
      )}
    </Panel>
  );
}

function ModeButton({ active, icon, onClick, disabled, hint, children }: { active: boolean; icon: React.ReactElement; onClick: () => void; disabled?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <Tooltip label={hint} isDisabled={!hint} hasArrow>
    <Button
      isDisabled={disabled}
      flex={1}
      size="sm"
      h="34px"
      borderRadius="full"
      variant="unstyled"
      display="flex"
      alignItems="center"
      justifyContent="center"
      gap={2}
      fontSize="sm"
      fontWeight={500}
      color={active ? palette.text : palette.muted}
      bg={active ? 'rgba(91, 140, 255, 0.16)' : 'transparent'}
      border="1px solid"
      borderColor={active ? 'rgba(156, 196, 255, 0.35)' : 'transparent'}
      _hover={{ color: palette.text }}
      transition="all .2s ease"
      onClick={onClick}
      aria-pressed={active}
    >
      {icon}
      {children}
    </Button>
    </Tooltip>
  );
}

function trimDecimals(v: string, max: number) {
  const [i, f = ''] = v.split('.');
  const frac = f.slice(0, max).replace(/0+$/, '');
  return frac ? `${i}.${frac}` : i!;
}

function Detail({ k, v, hint, warn }: { k: string; v: string; hint?: string; warn?: boolean }) {
  return (
    <Flex justify="space-between" gap={4}>
      <Tooltip label={hint} isDisabled={!hint} hasArrow placement="top-start">
        <Text color={palette.muted} borderBottom={hint ? `1px dotted ${palette.faint}` : undefined} cursor={hint ? 'help' : undefined}>
          {k}
        </Text>
      </Tooltip>
      <Text fontFamily={fonts.mono} color={warn ? palette.warning : palette.soft} textAlign="right">
        {v}
      </Text>
    </Flex>
  );
}

interface SideBoxProps {
  label: string;
  chain?: BridgeChain;
  side?: Side;
  loading: boolean;
  onPick: () => void;
  footerLeft?: string;
  balance?: string;
  onPercent?: (pct: number) => void;
  danger?: boolean;
  children: React.ReactNode;
}

function SideBox({ label, chain, side, loading, onPick, footerLeft, balance, onPercent, danger, children }: SideBoxProps) {
  return (
    <Box
      borderRadius="xl"
      border="1px solid"
      borderColor={danger ? 'rgba(242, 121, 123, 0.35)' : palette.border}
      bg="rgba(4, 8, 18, 0.5)"
      px={4}
      pt={3}
      pb={3}
      transition="border-color .25s ease"
      _focusWithin={{ borderColor: danger ? 'rgba(242, 121, 123, 0.5)' : palette.borderStrong }}
    >
      <Flex justify="space-between" align="center" mb={1}>
        <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted}>
          {label}
        </Text>
        <Text fontSize="xs" color={palette.faint} noOfLines={1}>
          {chain?.name}
        </Text>
      </Flex>
      <Flex align="center" gap={3}>
        <Box flex={1} minW={0}>
          {children}
        </Box>
        {loading || !side || !chain ? (
          <Skeleton h="44px" w="140px" borderRadius="full" startColor="rgba(140,170,230,0.06)" endColor="rgba(140,170,230,0.16)" />
        ) : (
          <Button
            onClick={onPick}
            variant="unstyled"
            display="flex"
            alignItems="center"
            gap={2.5}
            h="44px"
            pl={1.5}
            pr={3}
            borderRadius="full"
            border="1px solid"
            borderColor={palette.borderStrong}
            bg="rgba(14, 26, 51, 0.85)"
            _hover={{ bg: palette.surfaceAlt, borderColor: palette.primary }}
            transition="all .2s ease"
            flexShrink={0}
          >
            <TokenLogo logo={side.token.logoURI} symbol={side.token.symbol} chainIcon={chain.iconUrl} chainName={chain.name} size={30} />
            <Text fontWeight={600} color={palette.text} maxW="96px" noOfLines={1}>
              {side.token.symbol}
            </Text>
            <FaChevronDown size={10} color={palette.muted} />
          </Button>
        )}
      </Flex>
      <Flex justify="space-between" align="center" mt={1} minH="20px" fontSize="xs" color={palette.muted} gap={2} flexWrap="wrap">
        <Text>{footerLeft}</Text>
        {balance !== undefined && (
          <HStack spacing={2} flexWrap="wrap" justify="flex-end" rowGap={1} ml="auto">
            <Text color={danger ? palette.danger : palette.muted}>
              Balance <Text as="span" fontFamily={fonts.mono} color={danger ? palette.danger : palette.soft}>{balance}</Text>
            </Text>
            {onPercent && <PercentButtons onPick={onPercent} />}
          </HStack>
        )}
      </Flex>
    </Box>
  );
}
