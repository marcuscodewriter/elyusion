import { formatUnits, parseUnits } from 'viem';

export const shortAddress = (addr?: string, left = 6, right = 4): string =>
  !addr ? '' : addr.length <= left + right + 2 ? addr : `${addr.slice(0, left)}…${addr.slice(-right)}`;

/** Human friendly number: `1,234.56`, `0.000123`, `1.2M`. */
export function fmtNumber(value: number | string, maxDecimals = 4): string {
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n)) return '0';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e4) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (abs < 1 / 10 ** maxDecimals) return n.toExponential(2);
  return n.toLocaleString('en-US', { maximumFractionDigits: abs < 1 ? Math.max(maxDecimals, 6) : maxDecimals });
}

export function fmtUnits(value: bigint | undefined, decimals: number, maxDecimals = 4): string {
  if (value === undefined) return '0';
  return fmtNumber(formatUnits(value, decimals), maxDecimals);
}

/** Parse a user-typed decimal string. Returns `undefined` for empty / invalid input. */
export function parseAmount(input: string, decimals: number): bigint | undefined {
  const s = input.trim().replace(/,/g, '');
  if (!s || !/^\d*\.?\d*$/.test(s) || s === '.') return undefined;
  try {
    return parseUnits(s, decimals);
  } catch {
    return undefined;
  }
}

export function errorMessage(e: unknown): string {
  if (!e) return 'Unknown error';
  const err = e as { shortMessage?: string; message?: string; details?: string; reason?: string };
  const msg = err.shortMessage || err.reason || err.details || err.message || String(e);
  // viem appends long "Request Arguments / Version" blocks; keep the first line only.
  return msg.split('\n')[0]!.slice(0, 300);
}

export const bigintReplacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
