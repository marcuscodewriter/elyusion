import { useEffect, useState } from 'react';
import { Box, Button, Checkbox, FormControl, FormLabel, HStack, Input, Spinner, Text, VStack } from '@chakra-ui/react';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import type { Address, Hex, PublicClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { usePoolParams } from '../../hooks/usePoolData';
import { useTx } from '../../hooks/useTx';
import { fmtUnits, parseAmount } from '../../lib/format';
import { resolveRecipient, type Recipient } from '../../lib/receiving';
import { buildTransfer, buildUnshield } from '../../lib/shielded/ops';
import { ensureSpendable, grossForNet, maxSpend, relayOpts, submit } from '../../lib/shielded/flow';
import { generateStealthAddress } from '../../lib/stealth';
import { announceNotice, rememberNotice } from '../../lib/stealthNotices';
import { palette } from '../../theme';
import AmountInput from '../ui/AmountInput';
import BalanceNote from './BalanceNote';
import PoolPicker from './PoolPicker';
import RelayerToggle from './RelayerToggle';
import { useBalances } from './useBalances';
import { useRelayerFee } from './useRelayerFee';
import { useFlowRun } from './vaultFlow';

const HINT: Record<Recipient['kind'] | 'checking' | 'empty', string> = {
  empty: 'Paste their wallet address (0x…) or their private address (ely1…).',
  checking: 'Checking the recipient…',
  vault: 'Goes straight into their vault. Nobody can see the amount, who sent it or who got it.',
  stealth: 'Lands at a brand-new address that only they can open. Nobody can tie it to you or to their wallet.',
  public: 'This wallet has not turned on private receiving. You stay hidden, but the payment shows up openly in their wallet.',
  invalid: 'That is not a wallet address or a private address.',
};

/** Pay anyone from the vault. Works out the most private way to reach the recipient from what they have set up. */
export default function SendPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, pools, afterTx, relayer } = useShielded();
  const { run, pending, status } = useTx();
  const flowRun = useFlowRun();
  const [pool, setPool] = useState<PoolConfig | undefined>(pools[0]);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [useRelayer, setUseRelayer] = useState(true);
  const [openOk, setOpenOk] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | 'checking'>();

  useEffect(() => {
    setOpenOk(false);
    if (!to) return setRecipient(undefined);
    setRecipient('checking');
    let live = true;
    const t = setTimeout(() => {
      resolveRecipient(publicClient, to)
        .then((r) => live && setRecipient(r))
        .catch(() => live && setRecipient({ kind: 'invalid' }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [to, publicClient]);

  const r = recipient === 'checking' ? undefined : recipient;
  const inVault = r?.kind === 'vault';
  // payments that leave the vault always go through the relayer, so the sender's wallet never appears
  const relayed = inVault ? useRelayer : true;
  const { params } = usePoolParams(pool);
  const bps = inVault ? 0n : (params?.protocolFeeBps ?? 0n);
  const bal = useBalances(pool);
  const amountWei = pool ? parseAmount(amount, pool.decimals) : undefined;
  const gross = amountWei ? grossForNet(amountWei, bps) : 0n;
  const fee = useRelayerFee(pool, gross, relayed);
  const grossMax = pool ? maxSpend(relayed ? relayer : null, pool, bal.notes, bal.walletUsable) : 0n;
  const maxAmount = grossMax - (grossMax * bps) / 10_000n;
  const tooMuch = !!amountWei && amountWei > maxAmount;
  const self = !!address && r?.kind === 'public' && r.wallet.toLowerCase() === address.toLowerCase();
  const ready = !!r && r.kind !== 'invalid' && (r.kind !== 'public' || openOk) && !!amountWei && !tooMuch && (inVault || !!relayer);

  const send = () =>
    flowRun('send', { symbol: pool?.symbol, amount }, () => run('Send', async (step) => {
      if (!pool || !account || !amountWei || amountWei <= 0n || !r) throw new Error('Enter an amount');
      if (r.kind === 'invalid') throw new Error(HINT.invalid);
      const ctx = { client: publicClient, account, pool, relayer, useRelayer: relayed, walletClient: walletClient ?? undefined, address, step };
      const intent = (fee: bigint) => ({
        title: 'Confirm a private send',
        lines: [
          `Send: ${fmtUnits(amountWei, pool.decimals, 6)} ${pool.symbol}`,
          `To: ${r.kind === 'vault' ? `vault ${to.trim()}` : r.kind === 'stealth' ? `${to.trim()} (stealth address)` : r.wallet.toLowerCase()}`,
          `Delivery fee: ${fmtUnits(fee, pool.decimals, 6)} ${pool.symbol}`,
          `Paid from your vault`,
        ],
      });
      let hash: Hex;
      if (r.kind === 'vault') {
        const opts = relayOpts(ctx, amountWei);
        const fresh = await ensureSpendable({ ...ctx, confirm: intent(opts.fee ?? 0n) }, amountWei + (opts.fee ?? 0n), bal.walletUsable);
        step('Preparing your private transaction… (a few seconds)');
        hash = await submit(ctx, await buildTransfer(fresh, account, r.ely, amountWei, opts));
      } else {
        if (!relayer) throw new Error('Private delivery is offline for a moment. Try again shortly.');
        const opts = relayOpts(ctx, gross);
        const fresh = await ensureSpendable({ ...ctx, confirm: intent(opts.fee ?? 0n) }, gross + (opts.fee ?? 0n), bal.walletUsable);
        step('Preparing your private transaction… (a few seconds)');
        if (r.kind === 'stealth') {
          const p = generateStealthAddress(r.meta);
          const notice = { stealthAddress: p.stealthAddress, ephemeralPubKey: p.ephemeralPubKey, metadata: p.viewTag };
          hash = await submit({ ...ctx, announce: notice }, await buildUnshield(fresh, account, p.stealthAddress, gross, opts));
          const pendingNotice = { ...notice, withdrawTx: hash, at: Date.now() };
          rememberNotice(pendingNotice);
          step('Letting them know…');
          let told = false;
          for (let i = 0; i < 3 && !told; i++) {
            told = await announceNotice(pendingNotice);
            if (!told) await new Promise((res) => setTimeout(res, 3000));
          }
          if (!told) {
            setAmount('');
            await afterTx([pool.pool]).catch(() => undefined);
            throw new Error('Sent. The notice that lets them find it is still on its way and is retried automatically while this site is open. Do not send it again.');
          }
        } else {
          hash = await submit(ctx, await buildUnshield(fresh, account, r.wallet as Address, gross, opts));
        }
      }
      setAmount('');
      step('Updating your balance…');
      await afterTx([pool.pool]);
      return hash;
    }, { success: 'Sent' }));

  const hintKind = !to ? 'empty' : recipient === 'checking' ? 'checking' : (r?.kind ?? 'empty');
  return (
    <VStack align="stretch" spacing={4}>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>
          To
        </FormLabel>
        <Input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x… or ely1…" fontFamily="mono" fontSize={to.length > 42 ? 'xs' : 'sm'} isInvalid={r?.kind === 'invalid'} />
        <HStack mt={1.5} spacing={2} align="start">
          {hintKind === 'checking' && <Spinner size="xs" mt="3px" color={palette.moon} />}
          <Text fontSize="xs" color={r?.kind === 'invalid' ? palette.danger : r?.kind === 'public' ? palette.warning : r ? palette.success : palette.faint}>
            {self ? 'That is your own wallet. Use Reveal to move funds there.' : HINT[hintKind]}
          </Text>
        </HStack>
        {r?.kind === 'public' && !self && (
          <Checkbox mt={2} size="sm" isChecked={openOk} onChange={(e) => setOpenOk(e.target.checked)} colorScheme="blue">
            <Text fontSize="xs" color={palette.muted}>
              Send it to their wallet anyway
            </Text>
          </Checkbox>
        )}
      </FormControl>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>
          Token
        </FormLabel>
        <PoolPicker value={pool} onChange={setPool} source="combined" />
      </FormControl>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>
          Amount
        </FormLabel>
        <Box>
          <AmountInput value={amount} onChange={setAmount} decimals={pool?.decimals} max={pool ? maxAmount : undefined} isInvalid={tooMuch} />
        </Box>
        {pool && <BalanceNote pool={pool} vault={bal.vault} wallet={bal.walletUsable} need={gross ? gross + fee : 0n} />}
        {pool && !inVault && !!amountWei && bps > 0n && (
          <Text fontSize="xs" color={palette.faint} mt={1}>
            They get exactly {fmtUnits(amountWei, pool.decimals, 6)} {pool.symbol}. Vault fee {Number(bps) / 100}% ({fmtUnits(gross - amountWei, pool.decimals, 6)}){relayer ? ` + delivery ${fmtUnits(fee, pool.decimals, 6)}` : ''} {pool.symbol}.
          </Text>
        )}
      </FormControl>
      {pool && inVault && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={pool} />}
      <Button onClick={send} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!ready || self}>
        {tooMuch ? `Not enough ${pool?.symbol}` : 'Send'}
      </Button>
    </VStack>
  );
}
