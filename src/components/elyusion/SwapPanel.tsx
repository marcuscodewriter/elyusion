import { useEffect, useState } from 'react';
import { Alert, AlertIcon, Button, FormControl, FormLabel, HStack, NumberInput, NumberInputField, Text, VStack } from '@chakra-ui/react';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import type { PublicClient } from 'viem';
import { FaArrowDown } from 'react-icons/fa';
import { contracts, type PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { NO_LIMIT, usePoolParams } from '../../hooks/usePoolData';
import { useTx } from '../../hooks/useTx';
import { errorMessage, fmtUnits, parseAmount } from '../../lib/format';
import { buildSwap, quoteSwap, submitDirect, submitRelayed, type SwapQuote } from '../../lib/shielded/ops';
import { syncPool } from '../../lib/shielded/sync';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import PoolPicker from './PoolPicker';
import RelayerToggle from './RelayerToggle';
import { useRelayerFee } from './useRelayerFee';

export default function SwapPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, pools, snapshots, refresh, relayer } = useShielded();
  const { run, pending, status } = useTx();

  const [poolIn, setPoolIn] = useState<PoolConfig | undefined>(pools[0]);
  const [poolOut, setPoolOut] = useState<PoolConfig | undefined>(pools[1]);
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState('0.5');
  const [useRelayer, setUseRelayer] = useState(true);
  const [quote, setQuote] = useState<SwapQuote>();
  const [quoteError, setQuoteError] = useState<string>();

  const { params: inParams } = usePoolParams(poolIn);
  const { params: outParams } = usePoolParams(poolOut);
  const amountWei = poolIn ? parseAmount(amount, poolIn.decimals) : undefined;
  const fee = useRelayerFee(poolIn, amountWei ?? 0n, useRelayer);
  const protocolFee = inParams && amountWei ? (amountWei * inParams.protocolFeeBps) / 10_000n : 0n;
  const netIn = amountWei ? amountWei - protocolFee : 0n;
  const slipBps = BigInt(Math.round(Math.max(0, Math.min(50, Number(slippage) || 0)) * 100));
  const minOut = quote ? (quote.amountOut * (10_000n - slipBps)) / 10_000n : 0n;

  // keep the two sides different
  useEffect(() => {
    if (poolIn && poolOut && poolIn.pool === poolOut.pool) setPoolOut(pools.find((p) => p.pool !== poolIn.pool));
  }, [poolIn, poolOut, pools]);

  // live quote
  useEffect(() => {
    setQuote(undefined);
    setQuoteError(undefined);
    if (!poolIn || !poolOut || !netIn || netIn <= 0n) return;
    let live = true;
    const t = setTimeout(() => {
      quoteSwap(publicClient, poolIn, poolOut, netIn)
        .then((q) => live && setQuote(q))
        .catch((e) => live && setQuoteError(errorMessage(e)));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [publicClient, poolIn, poolOut, netIn]);

  const balanceIn = poolIn ? snapshots[poolIn.pool.toLowerCase()]?.balance ?? 0n : 0n;

  const doSwap = () =>
    run('Private swap', async (step) => {
      if (!poolIn || !poolOut || !account || !amountWei || !quote) throw new Error('Enter an amount and wait for a quote');
      if (outParams?.depositsPaused) throw new Error('The output pool is not accepting deposits right now');
      if (outParams && outParams.depositLimit < NO_LIMIT && minOut > outParams.depositLimit) throw new Error(`Output exceeds the ${poolOut.symbol} pool deposit limit (${fmtUnits(outParams.depositLimit, poolOut.decimals)})`);
      const viaRelayer = useRelayer && !!relayer;
      step('Syncing pools…');
      const [snapIn, snapOut] = await Promise.all([syncPool(publicClient, poolIn, account), syncPool(publicClient, poolOut, account)]);
      // re-quote with fresh liquidity
      const fresh = await quoteSwap(publicClient, poolIn, poolOut, netIn);
      const freshMin = (fresh.amountOut * (10_000n - slipBps)) / 10_000n;
      step('Generating zero-knowledge proofs (2)…');
      const built = await buildSwap({
        snapIn,
        snapOut,
        account,
        amountIn: amountWei,
        minOut: freshMin,
        path: fresh.path,
        opts: viaRelayer ? { relayer: relayer!.address, fee } : {},
      });
      let hash;
      if (viaRelayer) {
        step('Relayer is submitting…');
        hash = await submitRelayed(publicClient, poolIn, built);
      } else {
        if (!walletClient || !address) throw new Error('Connect a wallet');
        step('Confirm in your wallet…');
        hash = await submitDirect(publicClient, walletClient, address, poolIn, built);
      }
      setAmount('');
      await refresh();
      return hash;
    }, { success: 'Swap complete - proceeds are in your shielded balance' });

  if (!contracts.swapRouter || pools.length < 2) {
    return <Alert status="warning" borderRadius="md"><AlertIcon />Private swaps need the swap router and at least two shielded pools.</Alert>;
  }

  return (
    <Panel>
      <VStack align="stretch" spacing={4}>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">From (private balance: {fmtUnits(balanceIn, poolIn?.decimals ?? 18, 6)} {poolIn?.symbol})</FormLabel>
          <PoolPicker value={poolIn} onChange={setPoolIn} />
          <AmountInput mt={3} value={amount} onChange={setAmount} decimals={poolIn?.decimals} onMax={() => poolIn && setAmount((Number(balanceIn - fee) / 10 ** poolIn.decimals).toString())} />
        </FormControl>
        <HStack justify="center" color="#9cc4ff"><FaArrowDown /></HStack>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">To</FormLabel>
          <PoolPicker value={poolOut} onChange={setPoolOut} exclude={poolIn} />
          <Text mt={3} fontSize="lg" fontWeight="semibold">
            {quote && poolOut ? `≈ ${fmtUnits(quote.amountOut, poolOut.decimals, 6)} ${poolOut.symbol}` : '—'}
          </Text>
          {quoteError && <Text fontSize="xs" color="#f2797b">{quoteError}</Text>}
        </FormControl>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Max slippage (%)</FormLabel>
          <NumberInput value={slippage} onChange={setSlippage} min={0} max={50} step={0.1} maxW="140px">
            <NumberInputField />
          </NumberInput>
          {quote && poolOut && <Text fontSize="xs" color="#56637f" mt={1}>You will receive at least {fmtUnits(minOut, poolOut.decimals, 6)} {poolOut.symbol}. Anything above that minimum goes to the protocol treasury, so keep slippage tight.</Text>}
        </FormControl>
        {poolIn && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={poolIn} />}
        <Button onClick={doSwap} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!quote || !amountWei}>
          Swap privately
        </Button>
        <Text fontSize="xs" color="#56637f">
          One transaction: withdraw from the {poolIn?.symbol} pool → swap on Elysium&apos;s Uniswap V2 → re-shield in the {poolOut?.symbol} pool. Nobody can link the two sides.
          Protocol fee {inParams ? Number(inParams.protocolFeeBps) / 100 : '…'}% applies to the amount leaving the pool.
        </Text>
      </VStack>
    </Panel>
  );
}
