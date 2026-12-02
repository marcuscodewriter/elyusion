import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, AlertIcon, Badge, Box, Button, FormControl, FormLabel, HStack, Input, Table, Tbody, Td, Text, Th, Thead, Tr, VStack, Tabs, TabList, Tab, TabPanels, TabPanel, useClipboard,
} from '@chakra-ui/react';
import { FaCheck, FaCopy } from 'react-icons/fa';
import { useAccount, usePublicClient, useSignMessage, useWalletClient } from 'wagmi';
import { getAbiItem, isAddress, zeroAddress, type Address, type Hex, type PublicClient } from 'viem';
import { contracts } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { stealthAbi } from '../../abi';
import { usePoolParams } from '../../hooks/usePoolData';
import { useTx } from '../../hooks/useTx';
import { api } from '../../lib/api';
import { fmtUnits, parseAmount } from '../../lib/format';
import { collectAll, dustLimit, findHoldings, type Holding } from '../../lib/stealthCollect';
import { checkAnnouncement, deriveStealthKeys, generateStealthAddress, SCHEME_ID, STEALTH_SIGN_MESSAGE, type ScannedPayment } from '../../lib/stealth';
import { ensureAllowance, buildUnshield } from '../../lib/shielded/ops';
import { ensureSpendable, grossForNet, maxSpend, relayOpts, submit } from '../../lib/shielded/flow';
import { fonts, palette } from '../../theme';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import { NotDeployed } from '../ui/WalletGate';
import BalanceNote from './BalanceNote';
import PoolPicker from './PoolPicker';
import { useBalances } from './useBalances';
import type { PoolConfig } from '../../config/contracts';

/** A stealth meta-address: two compressed public keys, 66 bytes. */
const RECEIVING_CODE = /^0x[0-9a-fA-F]{132}$/;

interface Found extends ScannedPayment {
  announcementTx: Hex;
  /** HYPE */
  balance: bigint;
  tokens: Holding[];
}

const HYPE: PoolConfig = { symbol: 'HYPE', name: 'HYPE', token: zeroAddress, decimals: 18, pool: zeroAddress };

const announcementEvent = getAbiItem({ abi: stealthAbi, name: 'Announcement' });

export default function StealthPanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { signMessageAsync } = useSignMessage();
  const { run, pending, status } = useTx();
  const { pools, account, unlock: unlockVault, unlocking, relayer, afterTx, stealth: session, setStealth } = useShielded();
  const keys = session.keys;
  const registered = session.registered;

  const [dest, setDest] = useState('');
  const [asset, setAsset] = useState<PoolConfig | undefined>(contracts.pools[0] ?? HYPE);
  const [amount, setAmount] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [dust, setDust] = useState(0n);
  const [scanned, setScanned] = useState(false);
  const [sweepTo, setSweepTo] = useState('');
  const [copiedKey, setCopiedKey] = useState<string>();

  const stealth = contracts.stealth;

  // vault side of the payment (any token with a vault pool)
  const vaultPool = useMemo(
    () => (asset ? pools.find((p) => p.token.toLowerCase() === asset.token.toLowerCase()) : undefined),
    [asset, pools],
  );
  const bal = useBalances(asset ? { ...asset, pool: vaultPool?.pool ?? zeroAddress } : undefined);
  const { params: vaultParams } = usePoolParams(vaultPool);
  const bps = vaultParams?.protocolFeeBps ?? 0n;
  // a payment from the vault always goes through the relayer, so the sender's wallet never shows up
  const vaultGrossMax = vaultPool && relayer && account ? maxSpend(relayer, vaultPool, bal.notes) : 0n;
  const vaultNetMax = vaultGrossMax - (vaultGrossMax * bps) / 10_000n;
  const available = vaultNetMax + bal.walletUsable;
  const wei = asset ? parseAmount(amount, asset.decimals) : undefined;
  const tooMuch = !!wei && wei > available;
  const destKind = !dest ? 'empty' : isAddress(dest) ? 'wallet' : RECEIVING_CODE.test(dest) ? 'code' : 'invalid';

  const copyKey = (f: Found) =>
    navigator.clipboard.writeText(f.privateKey).then(() => {
      setCopiedKey(f.stealthAddress);
      setTimeout(() => setCopiedKey(undefined), 2000);
    });

  const unlock = () =>
    run('Unlock private receiving', async () => {
      const sig = await signMessageAsync({ message: STEALTH_SIGN_MESSAGE });
      const k = deriveStealthKeys(sig);
      let reg: Hex | undefined;
      if (stealth && address) {
        const r = (await publicClient.readContract({ address: stealth, abi: stealthAbi, functionName: 'registered', args: [address, SCHEME_ID] })) as Hex;
        reg = r && r !== '0x' ? r : undefined;
      }
      setStealth({ keys: k, registered: reg });
      return undefined;
    }, { quiet: true });

  const register = () =>
    run('Turn on private receiving', async (step) => {
      if (!stealth || !keys || !walletClient || !address) throw new Error('Unlock your keys first');
      step('Confirm in your wallet…');
      const hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'registerKey', args: [SCHEME_ID, keys.metaAddress], account: address, chain: walletClient.chain });
      await publicClient.waitForTransactionReceipt({ hash });
      setStealth({ keys, registered: keys.metaAddress });
      return hash;
    }, { success: 'Private receiving is on' });

  const send = () =>
    run('Private payment', async (step) => {
      if (!stealth || !walletClient || !address || !asset) throw new Error('Connect a wallet');
      if (!wei || wei <= 0n) throw new Error('Enter an amount');
      if (wei > available) throw new Error(`Not enough ${asset.symbol}`);
      let meta = dest as Hex;
      if (destKind !== 'code') {
        if (destKind !== 'wallet') throw new Error('Enter their wallet address or private receiving code');
        step('Checking the recipient…');
        meta = (await publicClient.readContract({ address: stealth, abi: stealthAbi, functionName: 'registered', args: [dest as Address, SCHEME_ID] })) as Hex;
        if (!meta || meta === '0x') throw new Error('That wallet has not turned on private receiving yet. Ask them to open the Stealth page once.');
      }
      const p = generateStealthAddress(meta);
      const fromVault = wei < vaultNetMax ? wei : vaultNetMax;
      const fromWallet = wei - fromVault;

      // 1) the private part, straight from the vault to the one-time address through the relayer
      let vaultTx: Hex | undefined;
      if (fromVault > 0n && vaultPool && account) {
        const ctx = { client: publicClient, account, pool: vaultPool, relayer, useRelayer: true, walletClient, address, step };
        const gross = grossForNet(fromVault, bps);
        const opts = relayOpts(ctx, gross);
        const snap = await ensureSpendable(ctx, gross + (opts.fee ?? 0n));
        step('Preparing your private payment… (a few seconds)');
        const built = await buildUnshield(snap, account, p.stealthAddress, gross, opts);
        vaultTx = await submit(ctx, built);
      }
      const announceVault = async () => {
        step('Letting the recipient know…');
        await api.post('/stealth/announce', { withdrawTx: vaultTx, stealthAddress: p.stealthAddress, ephemeralPubKey: p.ephemeralPubKey, metadata: p.viewTag }, { timeout: 60_000 }).catch((e) => {
          throw new Error(e?.response?.data?.error ?? 'The payment arrived but could not be announced. Try again in a moment.');
        });
      };

      // 2) the rest from the wallet; this transaction also announces the payment
      let hash: Hex | undefined = vaultTx;
      if (fromWallet > 0n) {
        try {
          step('Confirm in your wallet…');
          if (asset.token === zeroAddress) {
            hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'sendNative', args: [p.stealthAddress, p.ephemeralPubKey, p.viewTag], value: fromWallet, account: address, chain: walletClient.chain });
          } else {
            await ensureAllowance(publicClient, walletClient, asset.token, address, stealth, fromWallet);
            hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'sendERC20', args: [asset.token, p.stealthAddress, fromWallet, p.ephemeralPubKey, p.viewTag], account: address, chain: walletClient.chain });
          }
          await publicClient.waitForTransactionReceipt({ hash });
        } catch (e) {
          // the vault part already landed: make sure the recipient can still find it
          if (vaultTx) await announceVault().catch(() => undefined);
          throw e;
        }
      } else if (vaultTx) {
        await announceVault();
      }
      setAmount('');
      await afterTx(vaultPool ? [vaultPool.pool] : []);
      return hash;
    }, { success: 'Sent privately' });

  const scan = useCallback(
    (quiet = false) =>
      run('Check for payments', async (step) => {
        if (!stealth || !keys) throw new Error('Unlock your keys first');
        step('Checking for payments…');
        const latest = await publicClient.getBlockNumber();
        let start = BigInt(contracts.startBlock);
        let span = 500_000n;
        const hits: (ScannedPayment & { announcementTx: Hex })[] = [];
        while (start <= latest) {
          const end = start + span - 1n > latest ? latest : start + span - 1n;
          try {
            const logs = await publicClient.getLogs({ address: stealth, event: announcementEvent, args: { schemeId: SCHEME_ID }, fromBlock: start, toBlock: end });
            for (const l of logs) {
              const hit = checkAnnouncement(keys, l.args.stealthAddress!, l.args.ephemeralPubKey as Hex, l.args.metadata as Hex);
              if (hit) hits.push({ ...hit, announcementTx: l.transactionHash });
            }
            start = end + 1n;
            if (span < 500_000n) span *= 2n;
          } catch (e) {
            if (span <= 50n) throw e;
            span /= 4n;
          }
        }
        const unique = [...new Map(hits.map((h) => [h.stealthAddress.toLowerCase(), h])).values()];
        step('Looking up what each payment holds…');
        const [holdings, limit] = await Promise.all([findHoldings(publicClient, unique.map((h) => h.stealthAddress), pools.map((p) => p.token), BigInt(contracts.startBlock)), dustLimit(publicClient)]);
        const withBalance = await Promise.all(
          unique.map(async (h) => ({ ...h, balance: await publicClient.getBalance({ address: h.stealthAddress }), tokens: holdings[h.stealthAddress.toLowerCase()] ?? [] })),
        );
        setDust(limit);
        setFound(withBalance);
        setScanned(true);
        return undefined;
      }, { quiet: true, silentErrors: quiet }),
    [keys, publicClient, run, stealth, pools],
  );

  // pick up where the session left off: keys are kept while this wallet stays connected
  const autoScanned = useRef(false);
  useEffect(() => {
    if (keys && !autoScanned.current) {
      autoScanned.current = true;
      scan(true);
    }
  }, [keys, scan]);

  const isEmpty = (f: Found) => f.tokens.length === 0 && f.balance <= dust;
  const open = found.filter((f) => !isEmpty(f));

  const collectOne = async (f: Found, step: (s: string) => void) => {
    const to = (sweepTo || address) as Address;
    if (!isAddress(to)) throw new Error('Enter where the funds should go');
    const hash = await collectAll({ client: publicClient, privateKey: f.privateKey, announcementTx: f.announcementTx, to, tokens: f.tokens, step });
    const left = await publicClient.getBalance({ address: f.stealthAddress });
    setFound((cur) => cur.map((c) => (c.stealthAddress === f.stealthAddress ? { ...c, balance: left, tokens: [] } : c)));
    return hash;
  };

  const sweep = (f: Found) => run('Collect', (step) => collectOne(f, step), { success: 'Collected' });

  const sweepAll = () =>
    run('Collect all', async (step) => {
      let last: Hex | undefined;
      for (let i = 0; i < open.length; i++) {
        last = (await collectOne(open[i]!, (s) => step(`Payment ${i + 1} of ${open.length}: ${s}`))) ?? last;
      }
      return last;
    }, { success: 'Everything collected' });

  if (!stealth) return <NotDeployed what="Private receiving" />;

  return (
    <Panel>
      <Tabs variant="elyu" isFitted>
        <TabList>
          <Tab>Receive</Tab>
          <Tab>Send</Tab>
        </TabList>
        <TabPanels>
          <TabPanel px={0}>
            <VStack align="stretch" spacing={4}>
              <Text fontSize="sm" color="#8a98b8">
                People can pay you at a brand-new address every time, so no one can see who paid you or add up what you receive. Sign once to get started; nothing leaves this browser.
              </Text>
              {!keys ? (
                <Button onClick={unlock} isLoading={pending} loadingText={status}>Unlock private receiving</Button>
              ) : (
                <>
                  <Box>
                    <Text fontSize="xs" color="#8a98b8" mb={1}>Your private receiving code (optional, for people who prefer it to your wallet address)</Text>
                    <ReceivingCode code={keys.metaAddress} />
                  </Box>
                  {registered ? (
                    <Badge alignSelf="start" colorScheme="green" whiteSpace="normal">On: anyone can now pay your wallet address privately</Badge>
                  ) : (
                    <Button variant="subtle" onClick={register} isLoading={pending} loadingText={status}>Turn on for my wallet (one transaction)</Button>
                  )}
                  <Button onClick={() => scan()} isLoading={pending} loadingText={status}>Check for payments</Button>
                  {scanned && open.length === 0 && (
                    <Text fontSize="sm" color="#8a98b8">{found.length ? 'Everything has been collected.' : 'No payments yet.'}</Text>
                  )}
                  {open.length > 0 && (
                    <>
                      <FormControl>
                        <FormLabel fontSize="sm" color="#8a98b8">Collect to (your wallet by default; a brand-new address is most private)</FormLabel>
                        <Input value={sweepTo} onChange={(e) => setSweepTo(e.target.value.trim())} placeholder={address} fontFamily="mono" fontSize="sm" />
                      </FormControl>
                      {open.length > 1 && (
                        <Button onClick={sweepAll} isLoading={pending} loadingText={status}>
                          Collect all {open.length} payments
                        </Button>
                      )}
                      <Box overflowX="auto">
                        <Table size="sm">
                          <Thead><Tr><Th>Payment</Th><Th>Holds</Th><Th /></Tr></Thead>
                          <Tbody>
                            {open.map((f) => (
                              <Tr key={f.stealthAddress}>
                                <Td fontFamily="mono" fontSize="xs">{f.stealthAddress.slice(0, 10)}…{f.stealthAddress.slice(-6)}</Td>
                                <Td fontSize="xs" fontFamily={fonts.numeric}>{holdsText(f)}</Td>
                                <Td isNumeric>
                                  <HStack justify="flex-end" spacing={1}>
                                    <Button size="xs" variant="subtle" isDisabled={pending} onClick={() => sweep(f)}>Collect</Button>
                                    <Button size="xs" variant="ghost" onClick={() => copyKey(f).catch(() => undefined)}>{copiedKey === f.stealthAddress ? 'Copied' : 'Copy key'}</Button>
                                  </HStack>
                                </Td>
                              </Tr>
                            ))}
                          </Tbody>
                        </Table>
                      </Box>
                      <Alert status="info" borderRadius="md" bg="rgba(91, 140, 255,0.1)"><AlertIcon /><Text fontSize="xs">Collect moves everything a payment holds, HYPE and any other token. If it has no HYPE for the network fee, Elyusion covers it. Copy key is a backup for opening a payment in another wallet; treat it like a password.</Text></Alert>
                    </>
                  )}
                </>
              )}
            </VStack>
          </TabPanel>
          <TabPanel px={0}>
            <VStack align="stretch" spacing={4}>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">Token</FormLabel>
                <PoolPicker value={asset} onChange={setAsset} source="combined" tokenOnly />
              </FormControl>
              <FormControl isInvalid={destKind === 'invalid'}>
                <FormLabel fontSize="sm" color="#8a98b8">Their wallet address or private receiving code</FormLabel>
                <Input value={dest} onChange={(e) => setDest(e.target.value.trim())} placeholder="0x…" fontFamily="mono" fontSize={destKind === 'code' ? 'xs' : 'sm'} />
                <Text fontSize="xs" color={destKind === 'invalid' ? 'red.300' : '#56637f'} mt={1}>
                  {destKind === 'invalid'
                    ? 'That is neither a wallet address nor a receiving code.'
                    : destKind === 'code'
                      ? 'Receiving code: paid straight to them, no lookup needed.'
                      : 'A wallet address works once they have turned on private receiving.'}
                </Text>
              </FormControl>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">Amount</FormLabel>
                <AmountInput value={amount} onChange={setAmount} decimals={asset?.decimals} max={asset ? available : undefined} isInvalid={tooMuch} />
                {asset && (
                  <BalanceNote
                    pool={asset}
                    vault={vaultNetMax}
                    wallet={bal.walletUsable}
                    need={0n}
                  />
                )}
                {asset && !!wei && wei > 0n && !tooMuch && (
                  <Text fontSize="xs" color={palette.faint} mt={1}>
                    {wei <= vaultNetMax
                      ? 'Paid from your vault: nothing links it to your wallet.'
                      : vaultNetMax > 0n
                        ? `${fmtUnits(vaultNetMax, asset.decimals, 6)} ${asset.symbol} comes from your vault, the rest from your wallet.`
                        : 'Paid from your wallet.'}
                  </Text>
                )}
                {vaultPool && !account && (
                  <Button size="xs" variant="ghost" mt={1} px={0} isLoading={unlocking} onClick={() => unlockVault().catch(() => undefined)}>
                    Unlock your vault to also pay from your private balance
                  </Button>
                )}
              </FormControl>
              <Button onClick={send} isLoading={pending} loadingText={status} isDisabled={!wei || tooMuch || destKind === 'empty' || destKind === 'invalid'}>
                {tooMuch ? `Not enough ${asset?.symbol}` : 'Send privately'}
              </Button>
              <HStack><Text fontSize="xs" color="#56637f">Your payment lands at a brand-new address that only they can open.</Text></HStack>
            </VStack>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Panel>
  );
}

function holdsText(f: Found): string {
  const parts = [...(f.balance > 0n ? [`${fmtUnits(f.balance, 18, 6)} HYPE`] : []), ...f.tokens.map((t) => `${fmtUnits(t.balance, t.decimals, 6)} ${t.symbol}`)];
  return parts.length ? parts.join(' · ') : 'Collected';
}

function ReceivingCode({ code }: { code: Hex }) {
  const { hasCopied, onCopy } = useClipboard(code);
  return (
    <Box
      as="button"
      type="button"
      onClick={onCopy}
      w="100%"
      textAlign="left"
      px={3}
      py={2}
      borderRadius="md"
      border="1px solid"
      borderColor={hasCopied ? palette.success : palette.border}
      bg="rgba(4, 8, 18, 0.5)"
      _hover={{ borderColor: palette.borderStrong }}
      aria-label="Copy your private receiving code"
    >
      <HStack justify="space-between" align="start" spacing={3}>
        <Text fontFamily="mono" fontSize="xs" wordBreak="break-all" color={palette.soft}>{code}</Text>
        <HStack spacing={1} flexShrink={0} color={hasCopied ? palette.success : palette.muted} fontSize="xs">
          {hasCopied ? <FaCheck size={10} /> : <FaCopy size={10} />}
          <Text>{hasCopied ? 'Copied' : 'Copy'}</Text>
        </HStack>
      </HStack>
    </Box>
  );
}
