import { useState } from 'react';
import { Button, FormControl, FormLabel, Input, Text, VStack } from '@chakra-ui/react';
import { usePublicClient } from 'wagmi';
import type { PublicClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { useTx } from '../../hooks/useTx';
import { fmtUnits, parseAmount } from '../../lib/format';
import { parseAddress } from '../../lib/shielded/account';
import { buildTransfer, submitRelayed, submitDirect } from '../../lib/shielded/ops';
import { syncPool } from '../../lib/shielded/sync';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import PoolPicker from './PoolPicker';
import RelayerToggle from './RelayerToggle';
import { useRelayerFee } from './useRelayerFee';
import { useAccount, useWalletClient } from 'wagmi';

export default function TransferPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, pools, snapshots, refresh, relayer } = useShielded();
  const { run, pending, status } = useTx();
  const [pool, setPool] = useState<PoolConfig | undefined>(pools[0]);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [useRelayer, setUseRelayer] = useState(true);

  const amountWei = pool ? parseAmount(amount, pool.decimals) : undefined;
  const fee = useRelayerFee(pool, amountWei ?? 0n, useRelayer);
  const balance = pool ? snapshots[pool.pool.toLowerCase()]?.balance ?? 0n : 0n;
  const validTo = !!parseAddress(to);

  const send = () =>
    run('Private transfer', async (step) => {
      if (!pool || !account || !amountWei || amountWei <= 0n) throw new Error('Enter an amount');
      if (!validTo) throw new Error('Enter the recipient\'s private address (it starts with "ely1")');
      const viaRelayer = useRelayer && !!relayer;
      step('Updating your balance…');
      const fresh = await syncPool(publicClient, pool, account);
      step('Preparing your private transaction… (a few seconds)');
      const built = await buildTransfer(fresh, account, to, amountWei, viaRelayer ? { relayer: relayer!.address, fee } : {});
      let hash;
      if (viaRelayer) {
        step('Sending privately…');
        hash = await submitRelayed(publicClient, pool, built);
      } else {
        if (!walletClient || !address) throw new Error('Connect a wallet');
        step('Confirm in your wallet…');
        hash = await submitDirect(publicClient, walletClient, address, pool, built);
      }
      setAmount('');
      await refresh(pool.pool);
      return hash;
    }, { success: 'Private transfer sent' });

  return (
    <Panel>
      <VStack align="stretch" spacing={4}>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Token</FormLabel>
          <PoolPicker value={pool} onChange={setPool} source="vault" />
        </FormControl>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Their private address</FormLabel>
          <Input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="ely1…" fontFamily="mono" fontSize="xs" isInvalid={!!to && !validTo} />
        </FormControl>
        <FormControl>
          <FormLabel fontSize="sm" color="#8a98b8">Amount (in your vault: {fmtUnits(balance, pool?.decimals ?? 18, 6)} {pool?.symbol})</FormLabel>
          <AmountInput value={amount} onChange={setAmount} decimals={pool?.decimals} onMax={() => pool && setAmount((Number(balance - fee) / 10 ** pool.decimals).toString())} />
        </FormControl>
        {pool && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={pool} />}
        <Button onClick={send} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!amountWei || !validTo}>
          Send privately
        </Button>
        <Text fontSize="xs" color="#56637f">
          The amount and both sides stay hidden. They will see the funds next time they open their vault. Ask them for the private address shown at the top of their vault.
        </Text>
      </VStack>
    </Panel>
  );
}
