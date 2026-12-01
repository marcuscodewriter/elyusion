import { useCallback, useState } from 'react';
import {
  Alert, AlertIcon, Badge, Box, Button, FormControl, FormLabel, HStack, Input, Table, Tbody, Td, Text, Th, Thead, Tr, VStack, Tabs, TabList, Tab, TabPanels, TabPanel,
} from '@chakra-ui/react';
import { useAccount, usePublicClient, useSignMessage, useWalletClient } from 'wagmi';
import { getAbiItem, isAddress, zeroAddress, type Address, type Hex, type PublicClient } from 'viem';
import { contracts } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { stealthAbi } from '../../abi';
import { useTx } from '../../hooks/useTx';
import { fmtUnits, parseAmount } from '../../lib/format';
import { collectAll, findHoldings, type Holding } from '../../lib/stealthCollect';
import { checkAnnouncement, deriveStealthKeys, generateStealthAddress, SCHEME_ID, STEALTH_SIGN_MESSAGE, type ScannedPayment, type StealthKeys } from '../../lib/stealth';
import { ensureAllowance } from '../../lib/shielded/ops';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import { NotDeployed } from '../ui/WalletGate';
import PoolPicker from './PoolPicker';
import type { PoolConfig } from '../../config/contracts';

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

  const [keys, setKeys] = useState<StealthKeys>();
  const [registered, setRegistered] = useState<Hex>();
  const [recipient, setRecipient] = useState('');
  const [metaInput, setMetaInput] = useState('');
  const [asset, setAsset] = useState<PoolConfig | undefined>(contracts.pools[0] ?? HYPE);
  const [amount, setAmount] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [scanned, setScanned] = useState(false);
  const [sweepTo, setSweepTo] = useState('');
  const [useCode, setUseCode] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string>();

  const stealth = contracts.stealth;
  const { pools } = useShielded();

  const copyKey = (f: Found) =>
    navigator.clipboard.writeText(f.privateKey).then(() => {
      setCopiedKey(f.stealthAddress);
      setTimeout(() => setCopiedKey(undefined), 2000);
    });

  const unlock = () =>
    run('Set up private receiving', async () => {
      const sig = await signMessageAsync({ message: STEALTH_SIGN_MESSAGE });
      const k = deriveStealthKeys(sig);
      setKeys(k);
      if (stealth && address) {
        const reg = (await publicClient.readContract({ address: stealth, abi: stealthAbi, functionName: 'registered', args: [address, SCHEME_ID] })) as Hex;
        setRegistered(reg && reg !== '0x' ? reg : undefined);
      }
      return undefined;
    }, { quiet: true });

  const register = () =>
    run('Turn on private receiving', async (step) => {
      if (!stealth || !keys || !walletClient || !address) throw new Error('Unlock your keys first');
      step('Confirm in your wallet…');
      const hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'registerKey', args: [SCHEME_ID, keys.metaAddress], account: address, chain: walletClient.chain });
      await publicClient.waitForTransactionReceipt({ hash });
      setRegistered(keys.metaAddress);
      return hash;
    }, { success: 'Private receiving is on' });

  const send = () =>
    run('Private payment', async (step) => {
      if (!stealth || !walletClient || !address || !asset) throw new Error('Connect a wallet');
      const wei = parseAmount(amount, asset.decimals);
      if (!wei || wei <= 0n) throw new Error('Enter an amount');
      let meta = metaInput.trim() as Hex;
      if (!meta) {
        if (!isAddress(recipient)) throw new Error('Enter the recipient\'s wallet address');
        step('Checking the recipient…');
        meta = (await publicClient.readContract({ address: stealth, abi: stealthAbi, functionName: 'registered', args: [recipient as Address, SCHEME_ID] })) as Hex;
        if (!meta || meta === '0x') throw new Error('That wallet has not turned on private receiving yet. Ask them to open the Stealth page once.');
      }
      const p = generateStealthAddress(meta);
      step('Confirm in your wallet…');
      let hash: Hex;
      if (asset.token === zeroAddress) {
        hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'sendNative', args: [p.stealthAddress, p.ephemeralPubKey, p.viewTag], value: wei, account: address, chain: walletClient.chain });
      } else {
        await ensureAllowance(publicClient, walletClient, asset.token, address, stealth, wei);
        hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'sendERC20', args: [asset.token, p.stealthAddress, wei, p.ephemeralPubKey, p.viewTag], account: address, chain: walletClient.chain });
      }
      await publicClient.waitForTransactionReceipt({ hash });
      setAmount('');
      return hash;
    }, { success: 'Sent privately' });

  const scan = useCallback(
    () =>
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
          } catch (e) {
            if (span <= 1_000n) throw e;
            span /= 4n;
          }
        }
        const unique = [...new Map(hits.map((h) => [h.stealthAddress.toLowerCase(), h])).values()];
        step('Looking up what each payment holds…');
        const holdings = await findHoldings(publicClient, unique.map((h) => h.stealthAddress), pools.map((p) => p.token), BigInt(contracts.startBlock));
        const withBalance = await Promise.all(
          unique.map(async (h) => ({ ...h, balance: await publicClient.getBalance({ address: h.stealthAddress }), tokens: holdings[h.stealthAddress.toLowerCase()] ?? [] })),
        );
        setFound(withBalance);
        setScanned(true);
        return undefined;
      }, { quiet: true }),
    [keys, publicClient, run, stealth, pools],
  );

  const sweep = (f: Found) =>
    run('Collect', async (step) => {
      const to = (sweepTo || address) as Address;
      if (!isAddress(to)) throw new Error('Enter where the funds should go');
      const hash = await collectAll({ client: publicClient, privateKey: f.privateKey, announcementTx: f.announcementTx, to, tokens: f.tokens, hype: f.balance, step });
      setFound((cur) => cur.map((c) => (c.stealthAddress === f.stealthAddress ? { ...c, balance: 0n, tokens: [] } : c)));
      return hash;
    }, { success: 'Collected' });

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
                <Button onClick={unlock} isLoading={pending} loadingText={status}>Set up private receiving</Button>
              ) : (
                <>
                  <Box>
                    <Text fontSize="xs" color="#8a98b8" mb={1}>Your private receiving code (optional, for people who prefer it to your wallet address)</Text>
                    <Input readOnly value={keys.metaAddress} fontFamily="mono" fontSize="xs" />
                  </Box>
                  {registered ? (
                    <Badge alignSelf="start" colorScheme="green" whiteSpace="normal">On: anyone can now pay your wallet address privately</Badge>
                  ) : (
                    <Button variant="subtle" onClick={register} isLoading={pending} loadingText={status}>Turn on for my wallet (one transaction)</Button>
                  )}
                  <Button onClick={scan} isLoading={pending} loadingText={status}>Check for payments</Button>
                  {scanned && found.length === 0 && <Text fontSize="sm" color="#8a98b8">No payments yet.</Text>}
                  {found.length > 0 && (
                    <>
                      <FormControl>
                        <FormLabel fontSize="sm" color="#8a98b8">Collect to (your wallet by default; a brand-new address is most private)</FormLabel>
                        <Input value={sweepTo} onChange={(e) => setSweepTo(e.target.value.trim())} placeholder={address} fontFamily="mono" fontSize="sm" />
                      </FormControl>
                      <Box overflowX="auto">
                        <Table size="sm">
                          <Thead><Tr><Th>Payment</Th><Th>Holds</Th><Th /></Tr></Thead>
                          <Tbody>
                            {found.map((f) => (
                              <Tr key={f.stealthAddress}>
                                <Td fontFamily="mono" fontSize="xs">{f.stealthAddress.slice(0, 10)}…{f.stealthAddress.slice(-6)}</Td>
                                <Td fontSize="xs">{holdsText(f)}</Td>
                                <Td isNumeric>
                                  <HStack justify="flex-end" spacing={1}>
                                    <Button size="xs" variant="subtle" isDisabled={(f.balance === 0n && f.tokens.length === 0) || pending} onClick={() => sweep(f)}>Collect</Button>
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
                <PoolPicker value={asset} onChange={setAsset} source="wallet" tokenOnly />
              </FormControl>
              {useCode ? (
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Their private receiving code</FormLabel>
                  <Input value={metaInput} onChange={(e) => setMetaInput(e.target.value.trim())} placeholder="0x…" fontFamily="mono" fontSize="xs" />
                </FormControl>
              ) : (
                <FormControl>
                  <FormLabel fontSize="sm" color="#8a98b8">Their wallet address</FormLabel>
                  <Input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} placeholder="0x…" fontFamily="mono" fontSize="sm" />
                  <Text fontSize="xs" color="#56637f" mt={1}>They need to have turned on private receiving on this page.</Text>
                </FormControl>
              )}
              <Button size="xs" variant="ghost" alignSelf="start" onClick={() => { setUseCode((v) => !v); setRecipient(''); setMetaInput(''); }}>
                {useCode ? 'Use a wallet address instead' : 'Have a receiving code instead?'}
              </Button>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">Amount</FormLabel>
                <AmountInput value={amount} onChange={setAmount} decimals={asset?.decimals} />
              </FormControl>
              <Button onClick={send} isLoading={pending} loadingText={status} isDisabled={!amount}>Send privately</Button>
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
