import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AlertIcon, Box, Button, FormControl, FormLabel, HStack, Input, Table, Tbody, Td, Text, Th, Thead, Tr, VStack } from '@chakra-ui/react';
import { useAccount, usePublicClient, useSignMessage, useWalletClient } from 'wagmi';
import { getAbiItem, isAddress, type Address, type Hex, type PublicClient } from 'viem';
import { contracts } from '../../config/contracts';
import { scanHead } from '../../config/chains';
import { useShielded } from '../../context/ShieldedContext';
import { stealthAbi } from '../../abi';
import { useTx } from '../../hooks/useTx';
import { fmtUnits } from '../../lib/format';
import { signIntent } from '../../lib/shielded/flow';
import { collectAll, dustLimit, findHoldings, type Holding } from '../../lib/stealthCollect';
import { checkAnnouncement, deriveStealthKeys, SCHEME_ID, STEALTH_SIGN_MESSAGE, type ScannedPayment } from '../../lib/stealth';
import { fonts, palette } from '../../theme';

interface Found extends ScannedPayment {
  announcementTx: Hex;
  /** HYPE */
  balance: bigint;
  tokens: Holding[];
}

const announcementEvent = getAbiItem({ abi: stealthAbi, name: 'Announcement' });

/**
 * Payments that went to one-time addresses (senders who used an older receiving code, or wallets that set up
 * one-time receiving before vault receiving existed). Finds them with a separate signature and collects them.
 */
export default function OneTimePayments() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { signMessageAsync } = useSignMessage();
  const { data: walletClient } = useWalletClient();
  const { run, pending, status } = useTx();
  const { pools, stealth: session, setStealth } = useShielded();
  const keys = session.keys;
  const stealth = contracts.stealth;

  const [found, setFound] = useState<Found[]>([]);
  const [dust, setDust] = useState(0n);
  const [scanned, setScanned] = useState(false);
  const [sweepTo, setSweepTo] = useState('');
  const [copiedKey, setCopiedKey] = useState<string>();

  const unlock = () =>
    run('Check for payments', async () => {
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

  const scan = useCallback(
    (quiet = false) =>
      run('Check for payments', async (step) => {
        if (!stealth || !keys) throw new Error('Unlock first');
        step('Checking for payments…');
        const latest = await scanHead(publicClient);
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

  const autoScanned = useRef(false);
  useEffect(() => {
    if (keys && !autoScanned.current) {
      autoScanned.current = true;
      scan(true);
    }
  }, [keys, scan]);

  const open = found.filter((f) => !(f.tokens.length === 0 && f.balance <= dust));

  const collectOne = async (f: Found, step: (s: string) => void) => {
    const to = (sweepTo || address) as Address;
    if (!isAddress(to)) throw new Error('Enter where the funds should go');
    const hash = await collectAll({ client: publicClient, privateKey: f.privateKey, announcementTx: f.announcementTx, to, tokens: f.tokens, step });
    const left = await publicClient.getBalance({ address: f.stealthAddress });
    setFound((cur) => cur.map((c) => (c.stealthAddress === f.stealthAddress ? { ...c, balance: left, tokens: [] } : c)));
    return hash;
  };
  const confirmCollect = (list: Found[], step: (s: string) => void) => {
    const to = (sweepTo || address) as Address;
    if (!isAddress(to)) throw new Error('Enter where the funds should go');
    return signIntent({
      client: publicClient,
      walletClient: walletClient ?? undefined,
      address,
      step,
      intent: {
        title: list.length === 1 ? 'Confirm collecting a one-time payment' : `Confirm collecting ${list.length} one-time payments`,
        lines: [...list.slice(0, 8).map((f) => `From: ${f.stealthAddress.toLowerCase()}`), ...(list.length > 8 ? [`…and ${list.length - 8} more`] : []), `To: ${to.toLowerCase()}`],
      },
    });
  };
  const sweep = (f: Found) =>
    run('Collect', async (step) => {
      await confirmCollect([f], step);
      return collectOne(f, step);
    }, { success: 'Collected' });
  const sweepAll = () =>
    run('Collect all', async (step) => {
      await confirmCollect(open, step);
      let last: Hex | undefined;
      for (let i = 0; i < open.length; i++) last = (await collectOne(open[i]!, (s) => step(`Payment ${i + 1} of ${open.length}: ${s}`))) ?? last;
      return last;
    }, { success: 'Everything collected' });

  const copyKey = (f: Found) =>
    navigator.clipboard.writeText(f.privateKey).then(() => {
      setCopiedKey(f.stealthAddress);
      setTimeout(() => setCopiedKey(undefined), 2000);
    });

  if (!stealth) return null;
  if (!keys) {
    return (
      <VStack align="stretch" spacing={2}>
        <Button variant="subtle" onClick={unlock} isLoading={pending} loadingText={status}>
          Check for one-time payments
        </Button>
        <Text fontSize="xs" color={palette.faint}>
          One free signature. Nothing is sent and the keys stay in this browser.
        </Text>
      </VStack>
    );
  }
  return (
    <VStack align="stretch" spacing={3}>
      <Button variant="subtle" onClick={() => scan()} isLoading={pending} loadingText={status}>
        Check again
      </Button>
      {scanned && open.length === 0 && (
        <Text fontSize="sm" color={palette.muted}>
          {found.length ? 'Everything has been collected.' : 'No one-time payments waiting.'}
        </Text>
      )}
      {open.length > 0 && (
        <>
          <FormControl>
            <FormLabel fontSize="sm" color={palette.muted}>
              Collect to (your wallet by default; a fresh address is most private)
            </FormLabel>
            <Input value={sweepTo} onChange={(e) => setSweepTo(e.target.value.trim())} placeholder={address} fontFamily="mono" fontSize="sm" />
          </FormControl>
          {open.length > 1 && (
            <Button onClick={sweepAll} isLoading={pending} loadingText={status}>
              Collect all {open.length} payments
            </Button>
          )}
          <Box overflowX="auto">
            <Table size="sm">
              <Thead>
                <Tr>
                  <Th>Payment</Th>
                  <Th>Holds</Th>
                  <Th />
                </Tr>
              </Thead>
              <Tbody>
                {open.map((f) => (
                  <Tr key={f.stealthAddress}>
                    <Td fontFamily="mono" fontSize="xs">
                      {f.stealthAddress.slice(0, 8)}…{f.stealthAddress.slice(-4)}
                    </Td>
                    <Td fontSize="xs" fontFamily={fonts.numeric}>
                      {holdsText(f)}
                    </Td>
                    <Td isNumeric>
                      <HStack justify="flex-end" spacing={1}>
                        <Button size="xs" variant="subtle" isDisabled={pending} onClick={() => sweep(f)}>
                          Collect
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => copyKey(f).catch(() => undefined)}>
                          {copiedKey === f.stealthAddress ? 'Copied' : 'Key'}
                        </Button>
                      </HStack>
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </Box>
          <Alert status="info" borderRadius="md" bg="rgba(91, 140, 255,0.1)">
            <AlertIcon />
            <Text fontSize="xs">
              Collect moves everything a payment holds. If it has no HYPE for the network fee, Elyusion covers it. Key copies the payment's private key as a backup; treat it like a password.
            </Text>
          </Alert>
        </>
      )}
    </VStack>
  );
}

function holdsText(f: Found): string {
  const parts = [...(f.balance > 0n ? [`${fmtUnits(f.balance, 18, 6)} HYPE`] : []), ...f.tokens.map((t) => `${fmtUnits(t.balance, t.decimals, 6)} ${t.symbol}`)];
  return parts.length ? parts.join(' · ') : 'Collected';
}
