import { useEffect, useState } from 'react';
import { Button, FormControl, FormLabel, Grid, Input, Text, VStack, Tabs, TabList, Tab, TabPanels, TabPanel } from '@chakra-ui/react';
import { useSearchParams } from 'react-router-dom';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import { isAddress, zeroAddress, type Address, type PublicClient } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { NO_LIMIT, usePoolParams, usePublicBalance } from '../../hooks/usePoolData';
import { useTx } from '../../hooks/useTx';
import { fmtUnits, parseAmount } from '../../lib/format';
import { buildShield, buildUnshield, ensureAllowance, submitDirect } from '../../lib/shielded/ops';
import { syncPool } from '../../lib/shielded/sync';
import { ensureSpendable, maxSpend, relayOpts, submit, usableWallet } from '../../lib/shielded/flow';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import PoolPicker from './PoolPicker';
import ReceivePanel from './ReceivePanel';
import RelayerToggle from './RelayerToggle';
import SendPanel from './SendPanel';
import VaultVisual from './VaultVisual';
import VaultFlowProvider from './VaultFlowProvider';
import { useFlowRun } from './vaultFlow';
import { useRelayerFee } from './useRelayerFee';
import { palette } from '../../theme';

const TABS = [
  { key: 'hide', label: 'Hide', blurb: 'Move tokens from your wallet into your vault. Once inside, nobody can see them.' },
  { key: 'reveal', label: 'Reveal', blurb: 'Take tokens out of your vault to any address. Nobody can tie it back to the deposit.' },
  { key: 'send', label: 'Send', blurb: 'Pay someone from your vault. Paste their wallet address; the most private route is picked for you.' },
  { key: 'receive', label: 'Receive', blurb: 'Let people pay your normal wallet address straight into your vault.' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

function HidePanel({ pool, setPool }: { pool?: PoolConfig; setPool: (p: PoolConfig) => void }) {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, afterTx } = useShielded();
  const { run, pending, status } = useTx();
  const [amt, setAmt] = useState('');
  const { params } = usePoolParams(pool);
  const { balance: publicBalance } = usePublicBalance(pool?.token);
  const wei = pool ? parseAmount(amt, pool.decimals) : undefined;

  const flowRun = useFlowRun();
  const doShield = () =>
    flowRun('hide', { symbol: pool?.symbol, amount: amt }, () => run('Hide', async (step) => {
      if (!pool || !account || !walletClient || !address || !wei || wei <= 0n) throw new Error('Enter an amount');
      if (params?.depositsPaused) throw new Error('Deposits for this token are paused right now');
      if (params && params.depositLimit < NO_LIMIT && wei > params.depositLimit) throw new Error(`Above the per-deposit limit of ${fmtUnits(params.depositLimit, pool.decimals)} ${pool.symbol}`);
      step('Updating your balance…');
      const fresh = await syncPool(publicClient, pool, account);
      if (pool.token !== zeroAddress) {
        step('Allow the vault to use this token in your wallet…');
        await ensureAllowance(publicClient, walletClient, pool.token, address, pool.pool, wei);
      }
      step('Preparing your private transaction… (a few seconds)');
      const built = await buildShield(fresh, account, wei);
      step('Confirm in your wallet…');
      const hash = await submitDirect(publicClient, walletClient, address, pool, built);
      setAmt('');
      step('Updating your balance…');
      await afterTx([pool.pool]);
      return hash;
    }, { success: 'Done. Those tokens are private now.' }));

  return (
    <VStack align="stretch" spacing={4}>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>Token</FormLabel>
        <PoolPicker value={pool} onChange={setPool} source="wallet" />
      </FormControl>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>
          Amount <Text as="span" color={palette.faint}>(in your wallet: {fmtUnits(publicBalance, pool?.decimals ?? 18, 6)} {pool?.symbol})</Text>
        </FormLabel>
        <AmountInput value={amt} onChange={setAmt} decimals={pool?.decimals} max={pool && publicBalance !== undefined ? usableWallet(pool, publicBalance) : undefined} />
        {params && pool && params.depositLimit < NO_LIMIT && (
          <Text fontSize="xs" color={palette.faint} mt={1}>
            Most you can hide at once: {fmtUnits(params.depositLimit, pool.decimals)} {pool.symbol}
          </Text>
        )}
      </FormControl>
      <Button onClick={doShield} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!wei || wei === 0n}>
        Hide {pool?.symbol}
      </Button>
    </VStack>
  );
}

function RevealPanel({ pool, setPool }: { pool?: PoolConfig; setPool: (p: PoolConfig) => void }) {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, snapshots, afterTx, relayer } = useShielded();
  const { run, pending, status } = useTx();
  const [amt, setAmt] = useState('');
  const [recipient, setRecipient] = useState('');
  const [useRelayer, setUseRelayer] = useState(true);
  const { params } = usePoolParams(pool);
  const snap = pool ? snapshots[pool.pool.toLowerCase()] : undefined;
  const wei = pool ? parseAmount(amt, pool.decimals) : undefined;
  const fee = useRelayerFee(pool, wei ?? 0n, useRelayer);
  const protocolFee = params && wei ? (wei * params.protocolFeeBps) / 10_000n : 0n;

  useEffect(() => {
    if (address && !recipient) setRecipient(address);
  }, [address, recipient]);

  const flowRun = useFlowRun();
  const doUnshield = () =>
    flowRun('reveal', { symbol: pool?.symbol, amount: amt, toSelf: !!address && recipient.toLowerCase() === address.toLowerCase() }, () => run('Reveal', async (step) => {
      if (!pool || !account || !wei || wei <= 0n) throw new Error('Enter an amount');
      if (!isAddress(recipient)) throw new Error('Enter a valid address');
      const ctx = { client: publicClient, account, pool, relayer, useRelayer, walletClient: walletClient ?? undefined, address, step };
      const opts = relayOpts(ctx, wei);
      const confirm = {
        title: 'Confirm a private withdrawal',
        lines: [
          `Reveal: ${fmtUnits(wei, pool.decimals, 6)} ${pool.symbol} from your vault`,
          `To: ${recipient.toLowerCase()}`,
          `Delivery fee: ${fmtUnits(opts.fee ?? 0n, pool.decimals, 6)} ${pool.symbol}`,
        ],
      };
      const fresh = await ensureSpendable({ ...ctx, confirm }, wei + (opts.fee ?? 0n));
      step('Preparing your private transaction… (a few seconds)');
      const built = await buildUnshield(fresh, account, recipient as Address, wei, opts);
      const hash = await submit(ctx, built);
      setAmt('');
      step('Updating your balance…');
      await afterTx([pool.pool]);
      return hash;
    }, { success: 'Done' }));

  return (
    <VStack align="stretch" spacing={4}>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>Token</FormLabel>
        <PoolPicker value={pool} onChange={setPool} source="vault" />
      </FormControl>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>
          Amount <Text as="span" color={palette.faint}>(private: {fmtUnits(snap?.balance ?? 0n, pool?.decimals ?? 18, 6)} {pool?.symbol})</Text>
        </FormLabel>
        <AmountInput value={amt} onChange={setAmt} decimals={pool?.decimals} max={pool && snap ? maxSpend(useRelayer ? relayer : null, pool, snap.unspent.map((n) => n.amount)) : undefined} />
      </FormControl>
      <FormControl>
        <FormLabel fontSize="sm" color={palette.muted}>To (your wallet by default; a fresh address is most private)</FormLabel>
        <Input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} fontFamily="mono" fontSize="sm" placeholder="0x…" />
      </FormControl>
      {pool && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={pool} />}
      {params && pool && wei ? (
        <Text fontSize="xs" color={palette.muted}>
          Fee {Number(params.protocolFeeBps) / 100}% ({fmtUnits(protocolFee, pool.decimals, 6)} {pool.symbol}) · arrives {fmtUnits(wei - protocolFee, pool.decimals, 6)} {pool.symbol}
          {useRelayer && relayer ? ` · delivery ${fmtUnits(fee, pool.decimals, 6)} ${pool.symbol}` : ''}
        </Text>
      ) : null}
      <Button onClick={doUnshield} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!wei || wei === 0n}>
        Reveal {pool?.symbol}
      </Button>
    </VStack>
  );
}

/** The whole vault on one page: the two pools side by side with hide, reveal, send and receive. The tab is kept in the URL. */
export default function VaultPanel() {
  const { pools } = useShielded();
  const [pool, setPool] = useState<PoolConfig | undefined>(pools[0]);
  const [params, setParams] = useSearchParams();
  const key = (params.get('tab') ?? 'hide') as TabKey;
  const index = Math.max(0, TABS.findIndex((t) => t.key === key));
  const select = (i: number) => setParams((p) => (p.set('tab', TABS[i]!.key), p), { replace: true });

  return (
    <VaultFlowProvider>
      <Grid templateColumns={{ base: '1fr', lg: 'minmax(0, 1.15fr) minmax(0, 1fr)' }} gap={{ base: 4, md: 6 }} alignItems="start">
        <Panel spotlight>
          <VaultVisual pool={pool} onSelect={setPool} />
        </Panel>
        <Panel position={{ lg: 'sticky' }} top={{ lg: '96px' }}>
          <Tabs variant="elyu" isFitted index={index} onChange={select} isLazy>
            <TabList>
              {TABS.map((t) => (
                <Tab key={t.key} px={{ base: 1, sm: 4 }} fontSize={{ base: 'sm', sm: 'md' }}>
                  {t.label}
                </Tab>
              ))}
            </TabList>
            <Text fontSize="xs" color={palette.faint} mt={4} lineHeight="1.6" minH={{ md: '2.6em' }}>
              {TABS[index]!.blurb}
            </Text>
            <TabPanels>
              <TabPanel px={0}>
                <HidePanel pool={pool} setPool={setPool} />
              </TabPanel>
              <TabPanel px={0}>
                <RevealPanel pool={pool} setPool={setPool} />
              </TabPanel>
              <TabPanel px={0}>
                <SendPanel />
              </TabPanel>
              <TabPanel px={0}>
                <ReceivePanel />
              </TabPanel>
            </TabPanels>
          </Tabs>
        </Panel>
      </Grid>
    </VaultFlowProvider>
  );
}
