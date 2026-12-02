import { useEffect, useState } from 'react';
import { Alert, AlertIcon, Box, Button, Collapse, FormControl, FormLabel, HStack, Text, useDisclosure, VStack } from '@chakra-ui/react';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import type { PublicClient } from 'viem';
import { FaArrowDown } from 'react-icons/fa';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { NO_LIMIT, usePoolParams } from '../../hooks/usePoolData';
import { useTx } from '../../hooks/useTx';
import { errorMessage, fmtUnits, parseAmount } from '../../lib/format';
import { buildSwap, quoteSwap, swapMode, type SwapQuote } from '../../lib/shielded/ops';
import { ensureSpendable, maxSpend, relayOpts, submit } from '../../lib/shielded/flow';
import { syncPool } from '../../lib/shielded/sync';
import { fonts, palette } from '../../theme';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import BalanceNote from './BalanceNote';
import PoolPicker from './PoolPicker';
import RelayerToggle from './RelayerToggle';
import { useBalances } from './useBalances';
import { useRelayerFee } from './useRelayerFee';

const SOURCE_NAMES: Record<string, string> = { 'uniswap-v4': 'Uniswap V4', 'uniswap-v4-fee': 'Uniswap V4', 'uniswap-v3': 'Uniswap V3', 'uniswap-v2': 'Uniswap V2', uniswapv3: 'Uniswap V3', uniswap: 'Uniswap', 'kyberswap-elastic': 'KyberSwap', sushiswap: 'SushiSwap', 'sushiswap-v3': 'SushiSwap V3' };
const sourceName = (s: string) => SOURCE_NAMES[s] ?? s.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export default function SwapPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, pools, afterTx, relayer } = useShielded();
  const { run, pending, status } = useTx();

  const [poolIn, setPoolIn] = useState<PoolConfig | undefined>(pools[0]);
  const [poolOut, setPoolOut] = useState<PoolConfig | undefined>(pools[1]);
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState('0.5');
  const protection = useDisclosure();
  const [useRelayer, setUseRelayer] = useState(true);
  const [quote, setQuote] = useState<SwapQuote>();
  const [quoteError, setQuoteError] = useState<string>();
  const [quoting, setQuoting] = useState(false);

  const { params: inParams } = usePoolParams(poolIn);
  const { params: outParams } = usePoolParams(poolOut);
  const bal = useBalances(poolIn);
  const amountWei = poolIn ? parseAmount(amount, poolIn.decimals) : undefined;
  const fee = useRelayerFee(poolIn, amountWei ?? 0n, useRelayer);
  const protocolFee = inParams && amountWei ? (amountWei * inParams.protocolFeeBps) / 10_000n : 0n;
  const netIn = amountWei ? amountWei - protocolFee : 0n;
  const slipBps = BigInt(Math.round(Math.max(0, Math.min(50, Number(slippage) || 0)) * 100));
  const minOut = quote ? (quote.amountOut * (10_000n - slipBps)) / 10_000n : 0n;
  const maxIn = poolIn ? maxSpend(useRelayer ? relayer : null, poolIn, bal.notes, bal.walletUsable) : undefined;
  const tooMuch = !!amountWei && maxIn !== undefined && amountWei > maxIn;

  // keep the two sides different
  useEffect(() => {
    if (poolIn && poolOut && poolIn.pool === poolOut.pool) setPoolOut(pools.find((p) => p.pool !== poolIn.pool));
  }, [poolIn, poolOut, pools]);

  // live quote, refreshed every 15 s while the form is open
  useEffect(() => {
    setQuote(undefined);
    setQuoteError(undefined);
    if (!poolIn || !poolOut || !netIn || netIn <= 0n) return;
    let live = true;
    const load = () => {
      setQuoting(true);
      quoteSwap(publicClient, poolIn, poolOut, netIn)
        .then((q) => live && (setQuote(q), setQuoteError(undefined)))
        .catch((e) => live && (setQuote(undefined), setQuoteError(errorMessage(e))))
        .finally(() => live && setQuoting(false));
    };
    const t = setTimeout(load, 350);
    const i = setInterval(load, 15_000);
    return () => {
      live = false;
      clearTimeout(t);
      clearInterval(i);
    };
  }, [publicClient, poolIn, poolOut, netIn]);

  const doSwap = () =>
    run('Private swap', async (step) => {
      if (!poolIn || !poolOut || !account || !amountWei || !quote) throw new Error('Enter an amount and wait for a price');
      if (outParams?.depositsPaused) throw new Error('That token is not accepting deposits right now');
      if (outParams && outParams.depositLimit < NO_LIMIT && minOut > outParams.depositLimit) throw new Error(`Output exceeds the ${poolOut.symbol} pool deposit limit (${fmtUnits(outParams.depositLimit, poolOut.decimals)})`);
      const ctx = { client: publicClient, account, pool: poolIn, relayer, useRelayer, walletClient: walletClient ?? undefined, address, step };
      const opts = relayOpts(ctx, amountWei);
      const snapIn = await ensureSpendable(ctx, amountWei + (opts.fee ?? 0n), bal.walletUsable);
      const snapOut = await syncPool(publicClient, poolOut, account);
      step('Getting the latest price…');
      const fresh = await quoteSwap(publicClient, poolIn, poolOut, netIn);
      const freshMin = (fresh.amountOut * (10_000n - slipBps)) / 10_000n;
      step('Preparing your private swap… (a few seconds)');
      const built = await buildSwap({ snapIn, snapOut, account, amountIn: amountWei, minOut: freshMin, quote: fresh, slippageBps: slipBps, opts });
      const hash = await submit(ctx, built);
      setAmount('');
      step('Updating your balances…');
      await afterTx([poolIn.pool, poolOut.pool]);
      return hash;
    }, { success: 'Swapped. The new tokens are in your vault.' });

  if (!swapMode() || pools.length < 2) {
    return <Alert status="warning" borderRadius="md"><AlertIcon />Private swaps are not available yet.</Alert>;
  }

  return (
    <Panel>
      <VStack align="stretch" spacing={4}>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">From</FormLabel>
          <PoolPicker value={poolIn} onChange={setPoolIn} source="combined" />
          <Box mt={3}>
            <AmountInput value={amount} onChange={setAmount} decimals={poolIn?.decimals} max={maxIn} isInvalid={tooMuch} />
          </Box>
          {poolIn && <BalanceNote pool={poolIn} vault={bal.vault} wallet={bal.walletUsable} need={amountWei ? amountWei + fee : 0n} />}
        </FormControl>
        <HStack justify="center" color="#9cc4ff"><FaArrowDown /></HStack>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">To (lands in your vault)</FormLabel>
          <PoolPicker value={poolOut} onChange={setPoolOut} exclude={poolIn} />
          <Text mt={3} fontFamily={fonts.numeric} fontWeight={500} fontSize="2xl" lineHeight={1.2} color={quote ? palette.text : palette.faint} sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {quote && poolOut ? `≈ ${fmtUnits(quote.amountOut, poolOut.decimals, 6)} ${poolOut.symbol}` : quoting ? 'Finding the best price…' : '—'}
          </Text>
          {quote && quote.sources.length > 0 && (
            <Text fontSize="xs" color={palette.faint} mt={1}>
              Best price via {quote.sources.map(sourceName).join(', ')}
            </Text>
          )}
          {quoteError && <Text fontSize="xs" color="#f2797b" mt={1}>{quoteError}</Text>}
        </FormControl>
        <Box>
          <HStack justify="space-between" fontSize="xs" color="#8a98b8">
            <Text>{quote && poolOut ? `You will get at least ${fmtUnits(minOut, poolOut.decimals, 6)} ${poolOut.symbol}` : `Price protection ${slippage}%`}</Text>
            <Button size="xs" variant="ghost" onClick={protection.onToggle}>{protection.isOpen ? 'Done' : `${slippage}% · Change`}</Button>
          </HStack>
          <Collapse in={protection.isOpen} animateOpacity>
            <Text fontSize="xs" color="#56637f" mt={2} mb={2}>
              How far the price may move before the swap is cancelled. Anything you get above the minimum goes to the Elyusion treasury, so lower is usually better.
            </Text>
            <HStack spacing={1.5}>
              {['0.1', '0.5', '1', '3'].map((v) => (
                <Button key={v} size="xs" flex={1} variant={slippage === v ? 'solid' : 'outline'} onClick={() => setSlippage(v)}>{v}%</Button>
              ))}
            </HStack>
          </Collapse>
        </Box>
        {poolIn && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={poolIn} />}
        <Button onClick={doSwap} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!quote || !amountWei || tooMuch}>
          {tooMuch ? `Not enough ${poolIn?.symbol}` : 'Swap privately'}
        </Button>
        <Text fontSize="xs" color="#56637f">
          Your swap happens in one private step, routed across every market on Elysium, and the new tokens land straight in your vault. No one can link what you sold to what you bought.
          Fee: {inParams ? Number(inParams.protocolFeeBps) / 100 : '…'}% of the amount swapped.
        </Text>
      </VStack>
    </Panel>
  );
}
