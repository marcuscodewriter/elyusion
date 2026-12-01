import { useState } from 'react';
import { Box, Button, ButtonGroup, HStack, Input, Text, VStack } from '@chakra-ui/react';
import { isAddress, type Address } from 'viem';
import type { PoolConfig } from '../../config/contracts';
import { contracts } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { useTx } from '../../hooks/useTx';
import { errorMessage } from '../../lib/format';

/** Asset buttons plus an "Other token" box: paste any ERC-20 address and use (or open) its shielded pool. */
export default function PoolPicker({ pools: override, value, onChange, exclude, allowCustom = true }: { pools?: PoolConfig[]; value?: PoolConfig; onChange: (p: PoolConfig) => void; exclude?: PoolConfig; allowCustom?: boolean }) {
  const { pools: shieldedPools, addToken, createPool } = useShielded();
  const pools = override ?? shieldedPools;
  const { run, pending, status } = useTx();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [missing, setMissing] = useState<Address>();
  const [error, setError] = useState<string>();
  const [looking, setLooking] = useState(false);

  const lookup = async () => {
    setError(undefined);
    setMissing(undefined);
    if (!isAddress(input)) return setError('Enter a valid token contract address');
    setLooking(true);
    try {
      const found = await addToken(input as Address);
      if (found) {
        onChange(found);
        setInput('');
        setOpen(false);
      } else {
        setMissing(input as Address);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLooking(false);
    }
  };

  const create = () =>
    run('Open pool', async (step) => {
      if (!missing) return undefined;
      step('Confirm pool creation in your wallet…');
      const cfg = await createPool(missing);
      onChange(cfg);
      setMissing(undefined);
      setInput('');
      setOpen(false);
      return undefined;
    }, { success: 'Pool opened. You can deposit this token now.' });

  return (
    <VStack align="stretch" spacing={2}>
      <HStack flexWrap="wrap" gap={2}>
        <ButtonGroup size="sm" isAttached variant="outline" flexWrap="wrap">
          {pools
            .filter((p) => !exclude || p.pool !== exclude.pool)
            .map((p) => (
              <Button key={p.pool} onClick={() => onChange(p)} variant={value?.pool === p.pool ? 'solid' : 'outline'}>
                {p.symbol}
              </Button>
            ))}
        </ButtonGroup>
        {allowCustom && contracts.poolFactory && (
          <Button size="sm" variant="subtle" onClick={() => setOpen((v) => !v)}>
            {open ? 'Close' : '+ Other token'}
          </Button>
        )}
      </HStack>
      {open && (
        <Box>
          <HStack>
            <Input size="sm" value={input} onChange={(e) => setInput(e.target.value.trim())} placeholder="Token contract address (0x…)" fontFamily="mono" fontSize="xs" />
            <Button size="sm" onClick={lookup} isLoading={looking}>Find</Button>
          </HStack>
          {error && <Text fontSize="xs" color="#f2797b" mt={1}>{error}</Text>}
          {missing && (
            <Box mt={2}>
              <Text fontSize="xs" color="#8a98b8" mb={2}>
                No shielded pool exists for this token yet. Opening it costs one transaction (gas only) and anyone can use it afterwards. Fee-on-transfer and rebasing tokens are not supported.
              </Text>
              <Button size="sm" onClick={create} isLoading={pending} loadingText={status || 'Working…'}>Open pool</Button>
            </Box>
          )}
        </Box>
      )}
    </VStack>
  );
}
