import { useCallback, useEffect, useState } from 'react';
import { Badge, Box, Button, Collapse, HStack, Spinner, Text, useClipboard, useDisclosure, VStack } from '@chakra-ui/react';
import { FaCheck, FaCopy } from 'react-icons/fa';
import { useAccount, usePublicClient, useWalletClient } from 'wagmi';
import type { Hex, PublicClient } from 'viem';
import { contracts } from '../../config/contracts';
import { stealthAbi } from '../../abi';
import { useShielded } from '../../context/ShieldedContext';
import { useTx } from '../../hooks/useTx';
import { registeredVault, VAULT_SCHEME_ID, vaultKeyBytes } from '../../lib/receiving';
import { SCHEME_ID } from '../../lib/stealth';
import { palette } from '../../theme';
import OneTimePayments from './OneTimePayments';

/** One switch: publish this vault's key against the wallet, so anyone can pay the plain wallet address into the vault. */
export default function ReceivePanel() {
  const { address } = useAccount();
  const publicClient = usePublicClient() as PublicClient;
  const { data: walletClient } = useWalletClient();
  const { account } = useShielded();
  const { run, pending, status } = useTx();
  const advanced = useDisclosure();
  const [on, setOn] = useState<boolean>();
  const [oneTime, setOneTime] = useState(false);

  const check = useCallback(async () => {
    if (!address || !account) return;
    const [vault, meta] = await Promise.all([
      registeredVault(publicClient, address),
      contracts.stealth ? (publicClient.readContract({ address: contracts.stealth, abi: stealthAbi, functionName: 'registered', args: [address, SCHEME_ID] }) as Promise<Hex>) : Promise.resolve('0x' as Hex),
    ]);
    setOn(vault === account.address);
    setOneTime(!!meta && meta !== '0x');
  }, [address, account, publicClient]);

  useEffect(() => {
    void check().catch(() => setOn(false));
  }, [check]);

  const turnOn = () =>
    run('Turn on private receiving', async (step) => {
      if (!contracts.stealth || !walletClient || !address || !account) throw new Error('Connect your wallet');
      step('Confirm in your wallet…');
      const hash = await walletClient.writeContract({ address: contracts.stealth, abi: stealthAbi, functionName: 'registerKey', args: [VAULT_SCHEME_ID, vaultKeyBytes(account)], account: address, chain: walletClient.chain });
      await publicClient.waitForTransactionReceipt({ hash });
      setOn(true);
      return hash;
    }, { success: 'Private receiving is on' });

  if (!contracts.stealth) {
    return (
      <VStack align="stretch" spacing={3}>
        <Text fontSize="sm" color={palette.muted}>
          Share your private address. Anything sent to it lands in your vault.
        </Text>
        {account && <CopyBox value={account.address} label="Copy your private address" small />}
      </VStack>
    );
  }

  return (
    <VStack align="stretch" spacing={4}>
      {on === undefined ? (
        <HStack spacing={2} color={palette.muted}>
          <Spinner size="xs" />
          <Text fontSize="sm">Checking…</Text>
        </HStack>
      ) : on ? (
        <>
          <Badge alignSelf="start" colorScheme="green" whiteSpace="normal" px={2} py={0.5}>
            Private receiving is on
          </Badge>
          <Text fontSize="sm" color={palette.muted}>
            Share your normal wallet address. When someone pays it on Elyusion, the money goes straight into your vault. Nobody can see the amount or tie it to you.
          </Text>
          {address && <CopyBox value={address} label="Copy your wallet address" />}
        </>
      ) : (
        <>
          <Text fontSize="sm" color={palette.muted}>
            Turn this on once and people can pay your normal wallet address privately. The money goes straight into your vault, with nothing to collect.
          </Text>
          <Button onClick={turnOn} isLoading={pending} loadingText={status || 'Working…'}>
            Turn on private receiving
          </Button>
          <Text fontSize="xs" color={palette.faint}>
            One transaction (just the network fee). It publishes your vault's public receiving key for this wallet. It cannot be used to see or spend your funds.
          </Text>
        </>
      )}

      <Box pt={2} borderTop="1px solid" borderColor={palette.border}>
        <Button size="xs" variant="ghost" px={0} onClick={advanced.onToggle}>
          {advanced.isOpen ? 'Hide more options' : 'More options'}
        </Button>
        <Collapse in={advanced.isOpen} animateOpacity>
          <VStack align="stretch" spacing={4} pt={3}>
            {account && (
              <Box>
                <Text fontSize="sm" color={palette.soft} mb={1}>
                  Your private address
                </Text>
                <Text fontSize="xs" color={palette.faint} mb={2}>
                  Does the same job as your wallet address without the setup above, so nothing about your wallet is published. It is long, and it never changes.
                </Text>
                <CopyBox value={account.address} label="Copy your private address" small />
              </Box>
            )}
            {!oneTime && (
              <Box>
                <Text fontSize="sm" color={palette.soft} mb={1}>
                  One-time payments
                </Text>
                <Text fontSize="xs" color={palette.faint} mb={2}>
                  Only needed if someone paid you with an older receiving code. Those payments wait at their own addresses until you collect them.
                </Text>
                <OneTimePayments />
              </Box>
            )}
          </VStack>
        </Collapse>
      </Box>

      {oneTime && (
        <Box p={4} borderRadius="lg" border="1px solid" borderColor={palette.border} bg="rgba(4,8,18,0.4)">
          <Text fontSize="sm" color={palette.soft} mb={1}>
            One-time payments
          </Text>
          <Text fontSize="xs" color={palette.faint} mb={3}>
            {on
              ? 'This wallet also used the older one-time receiving. Anything paid that way waits at its own address until you collect it. New payments go straight to your vault.'
              : 'This wallet uses the older one-time receiving, so payments wait at their own addresses until you collect them. Turn on private receiving above and new payments go straight to your vault instead.'}
          </Text>
          <OneTimePayments />
        </Box>
      )}
    </VStack>
  );
}

function CopyBox({ value, label, small }: { value: string; label: string; small?: boolean }) {
  const { hasCopied, onCopy } = useClipboard(value);
  return (
    <Box
      as="button"
      type="button"
      onClick={onCopy}
      w="100%"
      textAlign="left"
      px={3}
      py={2.5}
      borderRadius="md"
      border="1px solid"
      borderColor={hasCopied ? palette.success : palette.border}
      bg="rgba(4, 8, 18, 0.5)"
      _hover={{ borderColor: palette.borderStrong }}
      aria-label={label}
    >
      <HStack justify="space-between" align="start" spacing={3}>
        <Text fontFamily="mono" fontSize={small ? '10px' : 'sm'} wordBreak="break-all" color={palette.soft}>
          {value}
        </Text>
        <HStack spacing={1} flexShrink={0} color={hasCopied ? palette.success : palette.muted} fontSize="xs">
          {hasCopied ? <FaCheck size={10} /> : <FaCopy size={10} />}
          <Text>{hasCopied ? 'Copied' : 'Copy'}</Text>
        </HStack>
      </HStack>
    </Box>
  );
}
