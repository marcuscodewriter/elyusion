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
    run('Deposit', async (step) => {
      if (!pool || !account || !walletClient || !address || !shieldWei) throw new Error('Enter an amount');
      if (shieldWei <= 0n) throw new Error('Enter an amount');
      if (params?.depositsPaused) throw new Error('Deposits for this token are paused right now');
      if (params && params.depositLimit < NO_LIMIT && shieldWei > params.depositLimit) throw new Error(`Above the per-deposit limit of ${fmtUnits(params.depositLimit, pool.decimals)} ${pool.symbol}`);
      step('Updating your balance…');
      const fresh = await syncPool(publicClient, pool, account);
      if (pool.token !== zeroAddress) {
        step('Allow the vault to use this token in your wallet…');
        await ensureAllowance(publicClient, walletClient, pool.token, address, pool.pool, shieldWei);
      }
      step('Preparing your private transaction… (a few seconds)');
      const built = await buildShield(fresh, account, shieldWei);
      step('Confirm the deposit in your wallet…');
      const hash = await submitDirect(publicClient, walletClient, address, pool, built);
      setShieldAmt('');
      await Promise.all([refresh(pool.pool), reloadPublic()]);
      return hash;
    }, { success: 'Deposited. Your tokens are now private.' });

  const doUnshield = () =>
    run('Withdraw', async (step) => {
      if (!pool || !account || !unshieldWei || unshieldWei <= 0n) throw new Error('Enter an amount');
      if (!isAddress(recipient)) throw new Error('Enter a valid recipient address');
      const viaRelayer = useRelayer && !!relayer;
      step('Updating your balance…');
      const fresh = await syncPool(publicClient, pool, account);
      step('Preparing your private transaction… (a few seconds)');
      const built = await buildUnshield(fresh, account, recipient as Address, unshieldWei, viaRelayer ? { relayer: relayer!.address, fee } : {});
      let hash;
      if (viaRelayer) {
        step('Sending privately…');
        hash = await submitRelayed(publicClient, pool, built);
      } else {
        if (!walletClient || !address) throw new Error('Connect a wallet');
        step('Confirm in your wallet…');
        hash = await submitDirect(publicClient, walletClient, address, pool, built);
      }
      setUnshieldAmt('');
      await Promise.all([refresh(pool.pool), reloadPublic()]);
      return hash;
    }, { success: 'Withdrawn' });

  const doConsolidate = () =>
    run('Combine balance', async (step) => {
      if (!pool || !account || !walletClient || !address) throw new Error('Connect a wallet');
      step('Updating your balance…');
      const fresh = await syncPool(publicClient, pool, account);
      step('Preparing your private transaction… (a few seconds)');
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
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.25em" textTransform="uppercase" color={palette.gilt} mb={1}>Your vault</Text>
            <Heading fontSize="2xl">Private balances</Heading>
          </Box>
          <Button size="sm" variant="subtle" leftIcon={<FaSync />} isLoading={syncing} onClick={() => refresh().catch(() => undefined)}>
            Refresh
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
            </Stat>
          ))}
        </SimpleGrid>
        {account && (
          <Box mt={4}>
            <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={2}>Your private address · share it so others can send to you</Text>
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
            <Tab>Deposit</Tab>
            <Tab>Withdraw</Tab>
          </TabList>
          <TabPanels>
            <TabPanel px={0}>
              <VStack align="stretch" spacing={4}>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Token</FormLabel>
                  <PoolPicker value={pool} onChange={setPool} source="wallet" />
                </FormControl>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">
                    Amount <Text as="span" color="#56637f">(in your wallet: {fmtUnits(publicBalance, pool?.decimals ?? 18, 6)} {pool?.symbol})</Text>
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
                  {params && pool && params.depositLimit < NO_LIMIT && <Text fontSize="xs" color="#56637f" mt={1}>Most you can deposit at once: {fmtUnits(params.depositLimit, pool.decimals)} {pool.symbol}</Text>}
                </FormControl>
                <Button onClick={doShield} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!shieldWei || shieldWei === 0n}>
                  Deposit {pool?.symbol}
                </Button>
                <Text fontSize="xs" color="#56637f">
                  Others can see that you made a deposit. Everything you do after that stays private.
                </Text>
              </VStack>
            </TabPanel>
            <TabPanel px={0}>
              <VStack align="stretch" spacing={4}>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Token</FormLabel>
                  <PoolPicker value={pool} onChange={setPool} source="vault" />
                </FormControl>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Amount <Text as="span" color="#56637f">(in your vault: {fmtUnits(snap?.balance ?? 0n, pool?.decimals ?? 18, 6)} {pool?.symbol})</Text></FormLabel>
                  <AmountInput value={unshieldAmt} onChange={setUnshieldAmt} decimals={pool?.decimals} />
                </FormControl>
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Send to (a brand-new address keeps you most private)</FormLabel>
                  <Input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} fontFamily="mono" fontSize="sm" placeholder="0x…" />
                </FormControl>
                {pool && <RelayerToggle available={!!relayer} checked={useRelayer} onChange={setUseRelayer} fee={fee} pool={pool} />}
                {params && pool && unshieldWei ? (
                  <Text fontSize="xs" color="#8a98b8">
                    Fee {Number(params.protocolFeeBps) / 100}% ({fmtUnits(protocolFee, pool.decimals, 6)} {pool.symbol}) · they receive{' '}
                    {fmtUnits(unshieldWei - protocolFee, pool.decimals, 6)} {pool.symbol}
                    {useRelayer && relayer ? ` · delivery ${fmtUnits(fee, pool.decimals, 6)} ${pool.symbol}` : ''}
                  </Text>
                ) : null}
                <Button onClick={doUnshield} isLoading={pending} loadingText={status || 'Working…'} isDisabled={!unshieldWei || unshieldWei === 0n}>
                  Withdraw {pool?.symbol}
                </Button>
                {snap && snap.unspent.length > 1 && (
                  <Button size="sm" variant="subtle" onClick={doConsolidate} isDisabled={pending}>
                    Large withdrawal not going through? Combine your balance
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

