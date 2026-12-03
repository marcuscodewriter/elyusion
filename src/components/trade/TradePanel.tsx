import { useEffect, useMemo, useState } from 'react';
import { Alert, AlertIcon, Box, Button, Collapse, Flex, HStack, Text, Tooltip, useDisclosure, VStack } from '@chakra-ui/react';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import { zeroAddress, type PublicClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { useTx } from '../../hooks/useTx';
import { errorMessage, fmtUnits, parseAmount } from '../../lib/format';
import { maxSpend } from '../../lib/shielded/flow';
import { NO_LIMIT } from '../../hooks/usePoolData';
import { findPool, hypePool, openPool, poolLimits, type PoolLimits } from '../../lib/shielded/pools';
import { executeTrade, planTrade, type Delivery, type TradePlan } from '../../lib/shielded/trade';
import { swapMode } from '../../lib/shielded/ops';
import type { TokenInfo } from '../../lib/tokens';
import { fonts, palette } from '../../theme';
import AmountInput from '../ui/AmountInput';
import { useBalances } from '../elyusion/useBalances';

const BUY_PRESETS = ['0.1', '0.5', '1', '5'];
const SLIPPAGES = ['1', '3', '5', '10'];

function Row({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <Flex justify="space-between" fontSize="xs" color={palette.muted} gap={3}>
      <Tooltip label={hint} isDisabled={!hint} hasArrow placement="left">
        <Text borderBottom={hint ? '1px dotted' : undefined} borderColor={palette.faint}>
          {k}
        </Text>
      </Tooltip>
      <Text fontFamily={fonts.mono} color={palette.text} textAlign="right">
        {v}
      </Text>
    </Flex>
  );
}

/** Buy or sell `token` against HYPE through the vault. Needs a connected wallet and an unlocked vault. */
export default function TradePanel({ token }: { token: TokenInfo }) {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, relayer, pools, addToken, afterTx } = useShielded();
  const { run, pending, status } = useTx();
  const hype = hypePool();

  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [slippage, setSlippage] = useState('3');
  const [delivery, setDelivery] = useState<Delivery>('wallet');
  const settings = useDisclosure();
  const [tokenPool, setTokenPool] = useState<PoolConfig | null>();
  const [limits, setLimits] = useState<{ hype: PoolLimits; token: PoolLimits }>();
  const [plan, setPlan] = useState<TradePlan>();
  const [quoteError, setQuoteError] = useState<string>();
  const [quoting, setQuoting] = useState(false);

  // vault pool for the token (null = not opened yet; the first trade opens it)
  useEffect(() => {
    let live = true;
    setTokenPool(undefined);
    if (token.native) return;
    findPool(publicClient, token.address, pools)
      .then(async (p) => {
        if (p && !pools.some((x) => x.pool === p.pool)) await addToken(p.token).catch(() => undefined);
        if (live) setTokenPool(p ?? null);
      })
      .catch(() => live && setTokenPool(null));
    return () => {
      live = false;
    };
  }, [publicClient, token.address, token.native, pools, addToken]);

  const placeholder: PoolConfig = useMemo(
    () => tokenPool ?? { symbol: token.symbol, name: token.name, token: token.address, decimals: token.decimals, pool: zeroAddress },
    [tokenPool, token],
  );

  useEffect(() => {
    if (!hype || tokenPool === undefined) return;
    let live = true;
    (async () => {
      const h = await poolLimits(publicClient, hype);
      const t = tokenPool ? await poolLimits(publicClient, tokenPool) : { protocolFeeBps: h.protocolFeeBps, depositLimit: NO_LIMIT, depositsPaused: false };
      if (live) setLimits({ hype: h, token: t });
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [publicClient, hype, tokenPool]);

  const poolIn = side === 'buy' ? hype : placeholder;
  const poolOut = side === 'buy' ? placeholder : hype;
  const limitsIn = side === 'buy' ? limits?.hype : limits?.token;
  const limitsOut = side === 'buy' ? limits?.token : limits?.hype;
  const bal = useBalances(poolIn);
  const outBal = useBalances(poolOut);
  const amountWei = poolIn ? parseAmount(amount, poolIn.decimals) : undefined;
  const maxIn = poolIn && relayer ? maxSpend(relayer, poolIn, bal.notes, bal.walletUsable) : 0n;
  const tooMuch = !!amountWei && amountWei > maxIn;
  const slipBps = BigInt(Math.round(Math.max(0, Math.min(50, Number(slippage) || 0)) * 100));

  useEffect(() => {
    setAmount('');
  }, [side, token.address]);

  // live quote, refreshed every 15 s
  useEffect(() => {
    setPlan(undefined);
    setQuoteError(undefined);
    if (!poolIn || !poolOut || !relayer || !limitsIn || !limitsOut || !amountWei || amountWei <= 0n) return;
    let live = true;
    const load = () => {
      setQuoting(true);
      planTrade({ client: publicClient, relayer, poolIn, poolOut, amountIn: amountWei, slippageBps: slipBps, delivery, limitsIn, limitsOut })
        .then((p) => live && (setPlan(p), setQuoteError(undefined)))
        .catch((e) => live && (setPlan(undefined), setQuoteError(errorMessage(e))))
        .finally(() => live && setQuoting(false));
    };
    const t = setTimeout(load, 400);
    const i = setInterval(load, 15_000);
    return () => {
      live = false;
      clearTimeout(t);
      clearInterval(i);
    };
  }, [publicClient, relayer, poolIn, poolOut, limitsIn, limitsOut, amountWei, slipBps, delivery]);

  const doTrade = () =>
    run(
      side === 'buy' ? `Buy ${token.symbol}` : `Sell ${token.symbol}`,
      async (step) => {
        if (!plan || !relayer || !account || !poolIn || !poolOut || !hype) throw new Error('Enter an amount and wait for a price');
        let real = plan;
        if (!tokenPool) {
          if (!walletClient || !address) throw new Error('Connect a wallet');
          step(`Opening the vault for ${token.symbol}… confirm in your wallet`);
          const cfg = await openPool(publicClient, walletClient, address, token.address);
          await addToken(cfg.token).catch(() => undefined);
          setTokenPool(cfg);
          step('Getting the latest price…');
          real = await planTrade({
            client: publicClient,
            relayer,
            poolIn: side === 'buy' ? hype : cfg,
            poolOut: side === 'buy' ? cfg : hype,
            amountIn: plan.amountIn,
            slippageBps: plan.slippageBps,
            delivery: plan.delivery,
          });
          if (real.receiveMin < plan.receiveMin) throw new Error(`The vault for ${token.symbol} is open now, but the price moved. Check the new price and try again.`);
        }
        try {
          const confirm = {
            title: `Confirm a private ${side === 'buy' ? 'buy' : 'sell'}`,
            lines: [
              `Pay: ${fmtUnits(real.amountIn, real.poolIn.decimals, 6)} ${real.poolIn.symbol} from your vault`,
              `Receive at least: ${fmtUnits(real.receiveMin, real.poolOut.decimals, 6)} ${real.poolOut.symbol}`,
              `Token: ${token.address.toLowerCase()}`,
              `Delivered to: ${real.delivery === 'wallet' ? `your wallet (${address?.toLowerCase()})` : 'your vault'}`,
              `Price protection: ${Number(real.slippageBps) / 100}%`,
            ],
          };
          const res = await executeTrade({ client: publicClient, walletClient: walletClient ?? undefined, address, account, relayer, step, confirm }, real, bal.walletUsable);
          setAmount('');
          return res.withdrawHash ?? res.swapHash;
        } finally {
          step('Updating your balances…');
          await afterTx([real.poolIn.pool, real.poolOut.pool]).catch(() => undefined);
          bal.reloadWallet();
          outBal.reloadWallet();
        }
      },
      { success: delivery === 'wallet' ? `Done. ${side === 'buy' ? token.symbol : 'HYPE'} is in your wallet.` : `Done. ${side === 'buy' ? token.symbol : 'HYPE'} is in your vault.` },
    );

  if (token.native) {
    return (
      <Text fontSize="sm" color={palette.muted}>
        HYPE is what you pay with. Paste or pick another token to trade it.
      </Text>
    );
  }
  if (!swapMode() || !hype) return <Alert status="warning" borderRadius="md"><AlertIcon />Private trading is not available yet.</Alert>;
  if (!relayer) return <Alert status="warning" borderRadius="md"><AlertIcon />Private trading is offline for a moment. Your funds are safe; try again shortly.</Alert>;

  const outSym = poolOut?.symbol ?? '';
  const pct = (b?: bigint) => (b === undefined ? '…' : `${Number(b) / 100}%`);
  return (
    <VStack align="stretch" spacing={4}>
      <HStack spacing={1} p={1} borderRadius="full" border="1px solid" borderColor={palette.border}>
        {(['buy', 'sell'] as const).map((s) => (
          <Button key={s} flex={1} size="sm" borderRadius="full" variant={side === s ? 'solid' : 'ghost'} colorScheme={side === s && s === 'sell' ? 'red' : undefined} onClick={() => setSide(s)}>
            {s === 'buy' ? 'Buy' : 'Sell'}
          </Button>
        ))}
      </HStack>

      <Box>
        <Flex justify="space-between" fontSize="xs" color={palette.muted} mb={2}>
          <Text>{side === 'buy' ? 'You pay (HYPE)' : `You sell (${token.symbol})`}</Text>
          <Text fontFamily={fonts.mono}>
            Wallet {fmtUnits(bal.walletUsable, poolIn!.decimals, 4)} · Vault {fmtUnits(bal.vault, poolIn!.decimals, 4)}
          </Text>
        </Flex>
        <AmountInput value={amount} onChange={setAmount} decimals={poolIn?.decimals} max={maxIn} isInvalid={tooMuch} />
        {side === 'buy' && (
          <HStack spacing={1.5} mt={2}>
            {BUY_PRESETS.map((v) => (
              <Button key={v} size="xs" flex={1} variant="outline" onClick={() => setAmount(v)}>
                {v} HYPE
              </Button>
            ))}
          </HStack>
        )}
      </Box>

      <Box>
        <Text fontSize="xs" color={palette.muted} mb={1}>
          You get ({outSym})
        </Text>
        <Text fontFamily={fonts.numeric} fontSize="2xl" lineHeight={1.2} color={plan ? palette.text : palette.faint} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {plan ? `≈ ${fmtUnits(plan.receiveExpected, poolOut!.decimals, 6)}` : quoting ? 'Finding the best price…' : '—'}
        </Text>
        {quoteError && (
          <Text fontSize="xs" color={palette.danger} mt={1}>
            {quoteError}
          </Text>
        )}
      </Box>

      <Box>
        <Text fontSize="xs" color={palette.muted} mb={2}>
          Send to
        </Text>
        <HStack spacing={1.5}>
          <Button size="sm" flex={1} variant={delivery === 'wallet' ? 'solid' : 'outline'} onClick={() => setDelivery('wallet')}>
            My wallet
          </Button>
          <Button size="sm" flex={1} variant={delivery === 'vault' ? 'solid' : 'outline'} onClick={() => setDelivery('vault')}>
            My vault (most private)
          </Button>
        </HStack>
      </Box>

      <Box>
        <HStack justify="space-between" fontSize="xs" color={palette.muted}>
          <Text>Price protection {slippage}%</Text>
          <Button size="xs" variant="ghost" onClick={settings.onToggle}>
            {settings.isOpen ? 'Done' : 'Change'}
          </Button>
        </HStack>
        <Collapse in={settings.isOpen} animateOpacity>
          <Text fontSize="xs" color={palette.faint} my={2}>
            How far the price may move before the trade is cancelled.{' '}
            {delivery === 'wallet' ? 'Anything filled above the minimum is sent to your wallet too.' : 'With vault delivery, anything filled above the minimum goes to the Elyusion treasury, so keep this low.'}
          </Text>
          <HStack spacing={1.5}>
            {SLIPPAGES.map((v) => (
              <Button key={v} size="xs" flex={1} variant={slippage === v ? 'solid' : 'outline'} onClick={() => setSlippage(v)}>
                {v}%
              </Button>
            ))}
          </HStack>
        </Collapse>
      </Box>

      {plan && (
        <VStack align="stretch" spacing={1.5} p={3} borderRadius="md" border="1px solid" borderColor={palette.border} bg="rgba(4,8,18,0.4)">
          <Row k="At least" v={`${fmtUnits(plan.receiveMin, poolOut!.decimals, 6)} ${outSym}`} hint="The least you can get. If the price moves further, the trade is cancelled and nothing is spent." />
          <Row k={`Vault fee (${pct(limitsIn?.protocolFeeBps)})`} v={`${fmtUnits(plan.protocolFeeIn, poolIn!.decimals, 6)} ${poolIn!.symbol}`} />
          <Row k="Private delivery" v={`${fmtUnits(plan.swapFee, poolIn!.decimals, 6)} ${poolIn!.symbol}`} hint="Paid to the relayer that sends the trade, so your wallet never touches it." />
          {plan.delivery === 'wallet' && (
            <>
              <Row k="Delivery to wallet" v={`${fmtUnits(plan.withdrawFee, poolOut!.decimals, 6)} ${outSym}`} />
              <Row k={`Vault fee on the way out (${pct(limitsOut?.protocolFeeBps)})`} v={`${fmtUnits(plan.protocolFeeOut, poolOut!.decimals, 6)} ${outSym}`} />
            </>
          )}
        </VStack>
      )}

      {tokenPool === null && (
        <Text fontSize="xs" color={palette.warning}>
          This is the first private trade of {token.symbol}. Your wallet will open its vault first (one extra transaction, paid in HYPE).
        </Text>
      )}

      <Button size="lg" onClick={doTrade} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!plan || tooMuch || tokenPool === undefined} colorScheme={side === 'sell' ? 'red' : undefined}>
        {tooMuch ? `Not enough ${poolIn?.symbol}` : side === 'buy' ? `Buy ${token.symbol} privately` : `Sell ${token.symbol} privately`}
      </Button>
      <Text fontSize="xs" color={palette.faint} lineHeight="1.6">
        {delivery === 'wallet'
          ? 'Your funds go into your vault, the trade runs privately, and the result comes back to your wallet. Anyone watching sees your wallet put funds in and get tokens back, so for full privacy keep the result in your vault and withdraw it later to a fresh address.'
          : 'Your funds go into your vault and the trade runs privately. The result stays in your vault, where nobody can see it, until you withdraw or trade it.'}
      </Text>
    </VStack>
  );
}
