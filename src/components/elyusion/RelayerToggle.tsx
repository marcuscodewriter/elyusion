import { FormControl, FormLabel, HStack, Switch, Text, Tooltip } from '@chakra-ui/react';
import { FaInfoCircle } from 'react-icons/fa';
import type { PoolConfig } from '../../config/contracts';
import { fmtUnits } from '../../lib/format';

export default function RelayerToggle({
  available,
  checked,
  onChange,
  fee,
  pool,
}: {
  available: boolean;
  checked: boolean;
  onChange: (v: boolean) => void;
  fee: bigint;
  pool: PoolConfig;
}) {
  return (
    <FormControl display="flex" alignItems="center" justifyContent="space-between" gap={4}>
      <FormLabel mb={0} fontSize="sm" color="#c3cde3">
        <HStack spacing={2}>
          <Text>Use relayer (hides your wallet)</Text>
          <Tooltip label="A relayer submits the transaction so your public address never touches the pool. It charges a small fee taken from your shielded balance. Without it, your wallet sends the transaction itself." hasArrow>
            <span><FaInfoCircle /></span>
          </Tooltip>
        </HStack>
      </FormLabel>
      <HStack>
        {available && checked && (
          <Text fontSize="xs" color="#8a98b8">fee {fmtUnits(fee, pool.decimals, 6)} {pool.symbol}</Text>
        )}
        <Switch isChecked={available && checked} isDisabled={!available} onChange={(e) => onChange(e.target.checked)} />
      </HStack>
    </FormControl>
  );
}
