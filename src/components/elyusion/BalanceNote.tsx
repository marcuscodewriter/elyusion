import { Text } from '@chakra-ui/react';
import type { PoolConfig } from '../../config/contracts';
import { fmtUnits } from '../../lib/format';
import { fonts, palette } from '../../theme';

/**
 * "Available 1.25 HYPE (0.75 private + 0.5 in wallet)", plus a heads-up when part of the amount has to move from
 * the wallet into the vault first.
 */
export default function BalanceNote({ pool, vault, wallet, need, fromWalletText }: { pool: PoolConfig; vault: bigint; wallet: bigint; need: bigint; fromWalletText?: string }) {
  const f = (v: bigint) => fmtUnits(v, pool.decimals, 6);
  const topUp = need > vault && need <= vault + wallet ? need - vault : 0n;
  return (
    <>
      <Text fontSize="xs" color={palette.muted} mt={2}>
        Available{' '}
        <Text as="span" fontFamily={fonts.numeric} fontWeight={500} color={palette.soft}>
          {f(vault + wallet)} {pool.symbol}
        </Text>{' '}
        <Text as="span" color={palette.faint}>
          ({f(vault)} private + {f(wallet)} in wallet)
        </Text>
      </Text>
      {topUp > 0n && (
        <Text fontSize="xs" color={palette.gilt} mt={1}>
          {fromWalletText ?? `${f(topUp)} ${pool.symbol} will move from your wallet into your vault first. Your wallet asks you to confirm that step.`}
        </Text>
      )}
    </>
  );
}
