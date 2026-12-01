import { useCallback, useState } from 'react';
import {
  Alert, AlertIcon, Badge, Box, Button, FormControl, FormLabel, HStack, Input, Table, Tbody, Td, Text, Th, Thead, Tr, VStack, Tabs, TabList, Tab, TabPanels, TabPanel,
} from '@chakra-ui/react';
import { useAccount, usePublicClient, useSignMessage, useWalletClient } from 'wagmi';
import { createWalletClient, getAbiItem, http, isAddress, zeroAddress, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { activeChain } from '../../config/chains';
import { contracts } from '../../config/contracts';
import { stealthAbi } from '../../abi';
import { useTx } from '../../hooks/useTx';
import { fmtUnits, parseAmount } from '../../lib/format';
import { checkAnnouncement, deriveStealthKeys, generateStealthAddress, SCHEME_ID, STEALTH_SIGN_MESSAGE, type ScannedPayment, type StealthKeys } from '../../lib/stealth';
import { ensureAllowance } from '../../lib/shielded/ops';
import AmountInput from '../ui/AmountInput';
import Panel from '../ui/Panel';
import { NotDeployed } from '../ui/WalletGate';
import PoolPicker from './PoolPicker';
import type { PoolConfig } from '../../config/contracts';

interface Found extends ScannedPayment {
  balance: bigint;
}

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
  const [asset, setAsset] = useState<PoolConfig | undefined>(contracts.pools[0]);
  const [amount, setAmount] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [scanned, setScanned] = useState(false);
  const [sweepTo, setSweepTo] = useState('');

  const stealth = contracts.stealth;
  const options: PoolConfig[] = contracts.pools.length
    ? contracts.pools
    : [{ symbol: 'HYPE', name: 'HYPE', token: zeroAddress, decimals: 18, pool: zeroAddress }];

  const unlock = () =>
    run('Unlock stealth keys', async () => {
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
    run('Register stealth address', async (step) => {
      if (!stealth || !keys || !walletClient || !address) throw new Error('Unlock your keys first');
      step('Confirm in your wallet…');
      const hash = await walletClient.writeContract({ address: stealth, abi: stealthAbi, functionName: 'registerKey', args: [SCHEME_ID, keys.metaAddress], account: address, chain: walletClient.chain });
      await publicClient.waitForTransactionReceipt({ hash });
      setRegistered(keys.metaAddress);
      return hash;
    }, { success: 'Stealth meta-address registered' });

  const send = () =>
    run('Stealth payment', async (step) => {
      if (!stealth || !walletClient || !address || !asset) throw new Error('Connect a wallet');
      const wei = parseAmount(amount, asset.decimals);
      if (!wei || wei <= 0n) throw new Error('Enter an amount');
      let meta = metaInput.trim() as Hex;
      if (!meta) {
        if (!isAddress(recipient)) throw new Error('Enter a recipient address or paste their stealth meta-address');
        step('Looking up recipient…');
        meta = (await publicClient.readContract({ address: stealth, abi: stealthAbi, functionName: 'registered', args: [recipient as Address, SCHEME_ID] })) as Hex;
        if (!meta || meta === '0x') throw new Error('That address has not registered a stealth meta-address');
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
    }, { success: 'Sent to a fresh one-time address' });

  const scan = useCallback(
    () =>
      run('Scan', async (step) => {
        if (!stealth || !keys) throw new Error('Unlock your keys first');
        step('Scanning announcements…');
        const latest = await publicClient.getBlockNumber();
        let start = BigInt(contracts.startBlock);
        let span = 500_000n;
        const hits: ScannedPayment[] = [];
        while (start <= latest) {
          const end = start + span - 1n > latest ? latest : start + span - 1n;
          try {
            const logs = await publicClient.getLogs({ address: stealth, event: announcementEvent, args: { schemeId: SCHEME_ID }, fromBlock: start, toBlock: end });
            for (const l of logs) {
              const hit = checkAnnouncement(keys, l.args.stealthAddress!, l.args.ephemeralPubKey as Hex, l.args.metadata as Hex);
              if (hit) hits.push(hit);
            }
            start = end + 1n;
          } catch (e) {
            if (span <= 1_000n) throw e;
            span /= 4n;
          }
        }
        const unique = [...new Map(hits.map((h) => [h.stealthAddress.toLowerCase(), h])).values()];
        const withBalance = await Promise.all(unique.map(async (h) => ({ ...h, balance: await publicClient.getBalance({ address: h.stealthAddress }) })));
        setFound(withBalance);
        setScanned(true);
        return undefined;
      }, { quiet: true }),
    [keys, publicClient, run, stealth],
  );

  const sweep = (f: Found) =>
    run('Sweep', async (step) => {
      const to = (sweepTo || address) as Address;
      if (!isAddress(to)) throw new Error('Enter a destination address');
      const acct = privateKeyToAccount(f.privateKey);
      const wc = createWalletClient({ account: acct, chain: activeChain, transport: http(activeChain.rpcUrls.default.http[0]) });
      step('Estimating gas…');
      const gas = await publicClient.estimateGas({ account: acct.address, to, value: 1n });
      const price = await publicClient.getGasPrice();
      const bal = await publicClient.getBalance({ address: acct.address });
      const cost = (gas * price * 15n) / 10n; // generous buffer: Orbit chains also charge an L1 data component
      if (bal <= cost) throw new Error('Balance too small to cover gas');
      step('Sending…');
      const hash = await wc.sendTransaction({ to, value: bal - cost, gas: (gas * 12n) / 10n, gasPrice: price });
      await publicClient.waitForTransactionReceipt({ hash });
      setFound((cur) => cur.map((c) => (c.stealthAddress === f.stealthAddress ? { ...c, balance: 0n } : c)));
      return hash;
    }, { success: 'Swept to your destination address' });

  if (!stealth) return <NotDeployed what="The stealth registry" />;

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
                Stealth addresses let people pay you at a fresh one-time address every time, so your main address never shows who paid you. Keys are derived from a wallet signature and stay in your browser.
              </Text>
              {!keys ? (
                <Button onClick={unlock} isLoading={pending} loadingText={status}>Generate / unlock stealth keys</Button>
              ) : (
                <>
                  <Box>
                    <Text fontSize="xs" color="#8a98b8" mb={1}>Your stealth meta-address</Text>
                    <Input readOnly value={keys.metaAddress} fontFamily="mono" fontSize="xs" />
                  </Box>
                  {registered ? (
                    <Badge alignSelf="start" colorScheme="green">Registered on-chain: anyone can pay your wallet address privately</Badge>
                  ) : (
                    <Button variant="subtle" onClick={register} isLoading={pending} loadingText={status}>Register on-chain (one transaction)</Button>
                  )}
                  <Button onClick={scan} isLoading={pending} loadingText={status}>Scan for payments</Button>
                  {scanned && found.length === 0 && <Text fontSize="sm" color="#8a98b8">No payments found.</Text>}
                  {found.length > 0 && (
                    <>
                      <FormControl>
                        <FormLabel fontSize="sm" color="#8a98b8">Sweep destination (defaults to your wallet; a fresh address is best)</FormLabel>
                        <Input value={sweepTo} onChange={(e) => setSweepTo(e.target.value.trim())} placeholder={address} fontFamily="mono" fontSize="sm" />
                      </FormControl>
                      <Box overflowX="auto">
                        <Table size="sm">
                          <Thead><Tr><Th>Stealth address</Th><Th isNumeric>HYPE</Th><Th /></Tr></Thead>
                          <Tbody>
                            {found.map((f) => (
                              <Tr key={f.stealthAddress}>
                                <Td fontFamily="mono" fontSize="xs">{f.stealthAddress.slice(0, 10)}…{f.stealthAddress.slice(-6)}</Td>
                                <Td isNumeric>{fmtUnits(f.balance, 18, 6)}</Td>
                                <Td isNumeric><Button size="xs" variant="subtle" isDisabled={f.balance === 0n || pending} onClick={() => sweep(f)}>Sweep</Button></Td>
                              </Tr>
                            ))}
                          </Tbody>
                        </Table>
                      </Box>
                      <Alert status="info" borderRadius="md" bg="rgba(91, 140, 255,0.1)"><AlertIcon /><Text fontSize="xs">Only native HYPE is swept automatically. ERC-20 balances held at a stealth address can be recovered by importing the one-time key into a wallet.</Text></Alert>
                    </>
                  )}
                </>
              )}
            </VStack>
          </TabPanel>
          <TabPanel px={0}>
            <VStack align="stretch" spacing={4}>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">Asset</FormLabel>
                <PoolPicker pools={options} value={asset} onChange={setAsset} allowCustom={false} />
              </FormControl>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">Recipient wallet address (must have registered)</FormLabel>
                <Input value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} placeholder="0x…" fontFamily="mono" fontSize="sm" />
              </FormControl>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">…or paste a stealth meta-address</FormLabel>
                <Input value={metaInput} onChange={(e) => setMetaInput(e.target.value.trim())} placeholder="0x… (66 bytes)" fontFamily="mono" fontSize="xs" />
              </FormControl>
              <FormControl>
                <FormLabel fontSize="sm" color="#8a98b8">Amount</FormLabel>
                <AmountInput value={amount} onChange={setAmount} decimals={asset?.decimals} />
              </FormControl>
              <Button onClick={send} isLoading={pending} loadingText={status} isDisabled={!amount}>Send to stealth address</Button>
              <HStack><Text fontSize="xs" color="#56637f">Funds go to a one-time address only the recipient can derive.</Text></HStack>
            </VStack>
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Panel>
  );
}
