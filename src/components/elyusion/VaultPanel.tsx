import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Heading,
  FormControl,
  FormLabel,
  HStack,
  Input,
  SimpleGrid,
  Stat,
  StatLabel,
  StatNumber,
  Text,
  VStack,
  Tabs,
  TabList,
  Tab,
  TabPanels,
  TabPanel,
  useClipboard,
  Alert,
  AlertIcon,
} from '@chakra-ui/react';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import { isAddress, zeroAddress, type Address, type PublicClient } from 'viem';
import { FaCopy, FaSync } from 'react-icons/fa';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { NO_LIMIT, usePoolParams, usePublicBalance } from '../../hooks/usePoolData';
import { useTx } from '../../hooks/useTx';
import { fmtUnits, parseAmount } from '../../lib/format';
import { buildConsolidate, buildShield, buildUnshield, ensureAllowance, submitDirect, submitRelayed } from '../../lib/shielded/ops';
import { syncPool } from '../../lib/shielded/sync';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import PoolPicker from './PoolPicker';
import RelayerToggle from './RelayerToggle';
import { useRelayerFee } from './useRelayerFee';
import { fonts, palette } from '../../theme';

export default function VaultPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account, pools, snapshots, refresh, syncing, syncError, relayer } = useShielded();
  const { run, pending, status } = useTx();
  const { onCopy, hasCopied } = useClipboard(account?.address ?? '');

  const [pool, setPool] = useState<PoolConfig | undefined>(pools[0]);
  const [shieldAmt, setShieldAmt] = useState('');
  const [unshieldAmt, setUnshieldAmt] = useState('');
  const [recipient, setRecipient] = useState('');
  const [useRelayer, setUseRelayer] = useState(true);

  const { params } = usePoolParams(pool);
  const { balance: publicBalance, reload: reloadPublic } = usePublicBalance(pool?.token);
  const snap = pool ? snapshots[pool.pool.toLowerCase()] : undefined;

  useEffect(() => {
    if (address && !recipient) setRecipient(address);
  }, [address, recipient]);

  const shieldWei = pool ? parseAmount(shieldAmt, pool.decimals) : undefined;
  const unshieldWei = pool ? parseAmount(unshieldAmt, pool.decimals) : undefined;
  const fee = useRelayerFee(pool, unshieldWei ?? 0n, useRelayer);
  const protocolFee = params && unshieldWei ? (unshieldWei * params.protocolFeeBps) / 10_000n : 0n;

  const totals = useMemo(() => pools.map((p) => ({ pool: p, snap: snapshots[p.pool.toLowerCase()] })), [pools, snapshots]);

  const doShield = () =>
    run('Shield', async (step) => {
      if (!pool || !account || !walletClient || !address || !shieldWei) throw new Error('Enter an amount');
      if (shieldWei <= 0n) throw new Error('Enter an amount');
      if (params?.depositsPaused) throw new Error('Deposits are paused for this pool');
      if (params && params.depositLimit < NO_LIMIT && shieldWei > params.depositLimit) throw new Error(`Above the per-deposit limit of ${fmtUnits(params.depositLimit, pool.decimals)} ${pool.symbol}`);
      step('Syncing pool…');
      const fresh = await syncPool(publicClient, pool, account);
      if (pool.token !== zeroAddress) {
        step('Approve token spend in your wallet…');
        await ensureAllowance(publicClient, walletClient, pool.token, address, pool.pool, shieldWei);
      }
      step('Generating zero-knowledge proof…');
      const built = await buildShield(fresh, account, shieldWei);
      step('Confirm the deposit in your wallet…');
      const hash = await submitDirect(publicClient, walletClient, address, pool, built);
      setShieldAmt('');
      await Promise.all([refresh(pool.pool), reloadPublic()]);
      return hash;
    }, { success: 'Shielded successfully' });

  const doUnshield = () =>
    run('Unshield', async (step) => {
      if (!pool || !account || !unshieldWei || unshieldWei <= 0n) throw new Error('Enter an amount');
      if (!isAddress(recipient)) throw new Error('Enter a valid recipient address');
      const viaRelayer = useRelayer && !!relayer;
      step('Syncing pool…');
      const fresh = await syncPool(publicClient, pool, account);
      step('Generating zero-knowledge proof…');
      const built = await buildUnshield(fresh, account, recipient as Address, unshieldWei, viaRelayer ? { relayer: relayer!.address, fee } : {});
      let hash;
      if (viaRelayer) {
        step('Relayer is submitting…');
        hash = await submitRelayed(publicClient, pool, built);
      } else {
        if (!walletClient || !address) throw new Error('Connect a wallet');
        step('Confirm in your wallet…');
        hash = await submitDirect(publicClient, walletClient, address, pool, built);
      }
      setUnshieldAmt('');
      await Promise.all([refresh(pool.pool), reloadPublic()]);
      return hash;
    }, { success: 'Withdrawn from the shielded pool' });

  const doConsolidate = () =>
    run('Merge notes', async (step) => {
      if (!pool || !account || !walletClient || !address) throw new Error('Connect a wallet');
      step('Syncing pool…');
      const fresh = await syncPool(publicClient, pool, account);
      step('Generating zero-knowledge proof…');
      const built = await buildConsolidate(fresh, account);
      step('Confirm in your wallet…');
      const hash = await submitDirect(publicClient, walletClient, address, pool, built);
      await refresh(pool.pool);
      return hash;
    });

  return (
    <VStack spacing={6} align="stretch">
      <Panel>
        <HStack justify="space-between" mb={4} flexWrap="wrap" gap={2}>
          <Box>
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.25em" textTransform="uppercase" color={palette.gilt} mb={1}>Sealed holdings</Text>
            <Heading fontSize="2xl">Private balances</Heading>
          </Box>
          <Button size="sm" variant="subtle" leftIcon={<FaSync />} isLoading={syncing} onClick={() => refresh().catch(() => undefined)}>
            Sync
          </Button>
        </HStack>
        {syncError && (
          <Alert status="error" mb={4}>
            <AlertIcon />
            <Text fontSize="sm">{syncError}</Text>
          </Alert>
        )}
        <SimpleGrid columns={{ base: 1, sm: Math.min(3, Math.max(1, totals.length)) }} spacing={4}>
          {totals.map(({ pool: p, snap: s }) => (
            <Stat key={p.pool} bg="rgba(4, 8, 18, 0.5)" border="1px solid" borderColor={palette.border} borderRadius="xl" p={4} transition="border-color .3s" _hover={{ borderColor: palette.borderStrong }}>
              <StatLabel fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" color={palette.muted}>{p.symbol}</StatLabel>
              <StatNumber fontFamily={fonts.display} fontWeight={500} fontSize="3xl" lineHeight="1.2">{fmtUnits(s?.balance ?? 0n, p.decimals, 6)}</StatNumber>
              <Text fontSize="xs" color={palette.faint}>{s ? `${s.unspent.length} note${s.unspent.length === 1 ? '' : 's'}` : 'not synced'}</Text>
            </Stat>
          ))}
        </SimpleGrid>
        {account && (
          <Box mt={4}>
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={2}>Your shielded address · share it to receive</Text>
            <HStack>
              <Input readOnly value={account.address} fontFamily="mono" fontSize="xs" />
              <Button size="sm" variant="subtle" onClick={onCopy} leftIcon={<FaCopy />}>{hasCopied ? 'Copied' : 'Copy'}</Button>
            </HStack>
          </Box>
        )}
      </Panel>

      <Panel>
        <Tabs variant="elyu" isFitted>
          <TabList>
            <Tab>Shield</Tab>
            <Tab>Unshield</Tab>
          </TabList>
          <TabPanels>
            <TabPanel px={0}>
              <VStack align="stretch" spacing={4}>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Asset</FormLabel>
                  <PoolPicker value={pool} onChange={setPool} />
                </FormControl>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">
                    Amount <Text as="span" color="#56637f">(wallet: {fmtUnits(publicBalance, pool?.decimals ?? 18, 6)} {pool?.symbol})</Text>
                  </FormLabel>
                  <AmountInput
                    value={shieldAmt}
                    onChange={setShieldAmt}
                    decimals={pool?.decimals}
                    onMax={() => {
                      if (publicBalance === undefined || !pool) return;
                      const gasReserve = pool.token === zeroAddress ? 10n ** 16n : 0n; // keep 0.01 HYPE for gas
                      const max = publicBalance > gasReserve ? publicBalance - gasReserve : 0n;
                      setShieldAmt((Number(max) / 10 ** pool.decimals).toString());
                    }}
                  />
                  {params && pool && params.depositLimit < NO_LIMIT && <Text fontSize="xs" color="#56637f" mt={1}>Per-deposit limit: {fmtUnits(params.depositLimit, pool.decimals)} {pool.symbol}</Text>}
                </FormControl>
                <Button onClick={doShield} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!shieldWei || shieldWei === 0n}>
                  Shield {pool?.symbol}
                </Button>
                <Text fontSize="xs" color="#56637f">
                  Deposits are public (everyone can see you deposited). Once inside, balances, transfers and swaps are private.
                </Text>
              </VStack>
            </TabPanel>
            <TabPanel px={0}>
              <VStack align="stretch" spacing={4}>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Asset</FormLabel>
                  <PoolPicker value={pool} onChange={setPool} />
                </FormControl>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Amount <Text as="span" color="#56637f">(private: {fmtUnits(snap?.balance ?? 0n, pool?.decimals ?? 18, 6)} {pool?.symbol})</Text></FormLabel>
                  <AmountInput value={unshieldAmt} onChange={setUnshieldAmt} decimals={pool?.decimals} />
                </FormControl>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Recipient (any address - a fresh one is best for privacy)</FormLabel>
                  <Input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} fontFamily="mono" fontSize="sm" placeholder="0x…" />
                </FormControl>
                {pool && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={pool} />}
                {params && pool && unshieldWei ? (
                  <Text fontSize="xs" color="#8a98b8">
                    Protocol fee {Number(params.protocolFeeBps) / 100}%: {fmtUnits(protocolFee, pool.decimals, 6)} {pool.symbol} · recipient receives{' '}
                    {fmtUnits(unshieldWei - protocolFee, pool.decimals, 6)} {pool.symbol}
                    {useRelayer && relayer ? ` · relayer fee ${fmtUnits(fee, pool.decimals, 6)} ${pool.symbol} (from your private balance)` : ''}
                  </Text>
                ) : null}
                <Button onClick={doUnshield} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!unshieldWei || unshieldWei === 0n}>
                  Unshield {pool?.symbol}
                </Button>
                {snap && snap.unspent.length > 1 && (
                  <Button size="sm" variant="subtle" onClick={doConsolidate} isDisabled={pending}>
                    Merge notes ({snap.unspent.length}) - needed if a large withdrawal fails
                  </Button>
                )}
              </VStack>
            </TabPanel>
          </TabPanels>
        </Tabs>
      </Panel>
    </VStack>
  );
}

