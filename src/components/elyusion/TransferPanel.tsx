import { useState } from 'react';
import { Box, Button, FormControl, FormLabel, Input, Text, VStack } from '@chakra-ui/react';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import type { PublicClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { useTx } from '../../hooks/useTx';
import { parseAmount } from '../../lib/format';
import { parseAddress } from '../../lib/shielded/account';
import { buildTransfer } from '../../lib/shielded/ops';
import { ensureSpendable, relayOpts, submit } from '../../lib/shielded/flow';
import { maxBeforeFee } from '../../lib/shielded/relayer';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import BalanceNote from './BalanceNote';
import PoolPicker from './PoolPicker';
import RelayerToggle from './RelayerToggle';
import { useBalances } from './useBalances';
import { useRelayerFee } from './useRelayerFee';

export default function TransferPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, pools, afterTx, relayer } = useShielded();
  const { run, pending, status } = useTx();
  const [pool, setPool] = useState<PoolConfig | undefined>(pools[0]);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [useRelayer, setUseRelayer] = useState(true);

  const bal = useBalances(pool);
  const amountWei = pool ? parseAmount(amount, pool.decimals) : undefined;
  const fee = useRelayerFee(pool, amountWei ?? 0n, useRelayer);
  const validTo = !!parseAddress(to);
  const tooMuch = !!amountWei && amountWei + fee > bal.total;

  const send = () =>
    run('Private transfer', async (step) => {
      if (!pool || !account || !amountWei || amountWei <= 0n) throw new Error('Enter an amount');
      if (!validTo) throw new Error('Enter the recipient\'s private address (it starts with "ely1")');
      const ctx = { client: publicClient, account, pool, relayer, useRelayer, walletClient: walletClient ?? undefined, address, step };
      const opts = relayOpts(ctx, amountWei);
      const fresh = await ensureSpendable(ctx, amountWei + (opts.fee ?? 0n), bal.walletUsable);
      step('Preparing your private transaction… (a few seconds)');
      const built = await buildTransfer(fresh, account, to, amountWei, opts);
      const hash = await submit(ctx, built);
      setAmount('');
      step('Updating your balance…');
      await afterTx([pool.pool]);
      return hash;
    }, { success: 'Private transfer sent' });

  return (
    <Panel>
      <VStack align="stretch" spacing={4}>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Token</FormLabel>
          <PoolPicker value={pool} onChange={setPool} source="combined" />
        </FormControl>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Their private address</FormLabel>
          <Input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="ely1…" fontFamily="mono" fontSize="xs" isInvalid={!!to && !validTo} />
        </FormControl>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Amount</FormLabel>
          <Box>
            <AmountInput value={amount} onChange={setAmount} decimals={pool?.decimals} max={pool ? maxBeforeFee(useRelayer ? relayer : null, pool.pool, bal.total) : undefined} isInvalid={tooMuch} />
          </Box>
          {pool && <BalanceNote pool={pool} vault={bal.vault} wallet={bal.walletUsable} need={amountWei ? amountWei + fee : 0n} />}
        </FormControl>
        {pool && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={pool} />}
        <Button onClick={send} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!amountWei || !validTo || tooMuch}>
          {tooMuch ? `Not enough ${pool?.symbol}` : 'Send privately'}
        </Button>
        <Text fontSize="xs" color="#56637f">
          The amount and both sides stay hidden. They will see the funds next time they open their vault. Ask them for the private address shown at the top of their vault.
        </Text>
      </VStack>
    </Panel>
  );
}
