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

/** `pct` percent of `max`, as a plain decimal string (exact; no floating point rounding). */
export function percentOf(max: bigint, pct: number, decimals: number): string {
  const v = pct >= 100 ? max : (max * BigInt(pct)) / 100n;
  const s = formatUnits(v, decimals);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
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
  if (/user (rejected|denied|cancel)|rejected the request|request rejected/i.test(msg)) return 'You cancelled the request in your wallet.';
  if (/insufficient funds/i.test(msg)) return 'Not enough HYPE in your wallet to cover the network fee.';
  if (/chain mismatch|does not match the target chain/i.test(msg)) return 'Your wallet is on a different network. Switch networks and try again.';
  // viem appends long "Request Arguments / Version" blocks; keep the first line only.
  return msg.split('\n')[0]!.slice(0, 300);
}

export const bigintReplacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

export const fmtDuration = (s: number) => (s < 1 ? 'under 1 second' : s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${(s / 3600).toFixed(1)} h`);

/** "just now", "5 min ago", "3 h ago", "2 d ago". */
export function timeAgo(date: string | number | Date): string {
  const s = Math.max(0, (Date.now() - new Date(date).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
