import { x25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, keccak256, type Hex } from 'viem';
import { FIELD_SIZE } from './constants';
import { hash } from './poseidon';
import { toBytes32 } from './notes';

/** Prefix + 32-byte Poseidon public key + 32-byte x25519 encryption key (hex). */
export const ADDRESS_PREFIX = 'ely1';

export interface ShieldedAccount {
  /** Spending key (field element). Never leaves the browser. */
  privateKey: bigint;
  /** Poseidon(privateKey) - notes sent to this account commit to it. */
  publicKey: bigint;
  /** x25519 secret used to decrypt incoming notes. */
  encSecret: Uint8Array;
  encPublic: Uint8Array;
  /** Shareable shielded address: `ely1<publicKey><encPublic>`. */
  address: string;
}

const domain = (seed: Uint8Array, label: string): Uint8Array => sha256(new Uint8Array([...seed, ...new TextEncoder().encode(label)]));

/** Derives the shielded account deterministically from a wallet signature over `ACCOUNT_SIGN_MESSAGE`. */
export function deriveAccount(signature: Hex): ShieldedAccount {
  const seed = hexToBytes(keccak256(signature));
  const privateKey = BigInt(bytesToHex(domain(seed, 'spend'))) % FIELD_SIZE;
  const encSecret = domain(seed, 'encrypt');
  const encPublic = x25519.getPublicKey(encSecret);
  const publicKey = hash([privateKey]);
  return { privateKey, publicKey, encSecret, encPublic, address: formatAddress(publicKey, encPublic) };
}

export function formatAddress(publicKey: bigint, encPublic: Uint8Array): string {
  return `${ADDRESS_PREFIX}${bytesToHex(toBytes32(publicKey)).slice(2)}${bytesToHex(encPublic).slice(2)}`;
}

export function parseAddress(addr: string): { publicKey: bigint; encPublic: Uint8Array } | null {
  const s = addr.trim();
  if (!s.startsWith(ADDRESS_PREFIX) || s.length !== ADDRESS_PREFIX.length + 128) return null;
  const hex = s.slice(ADDRESS_PREFIX.length);
  if (!/^[0-9a-fA-F]{128}$/.test(hex)) return null;
  const publicKey = BigInt(`0x${hex.slice(0, 64)}`);
  if (publicKey >= FIELD_SIZE) return null;
  return { publicKey, encPublic: hexToBytes(`0x${hex.slice(64)}`) };
}
