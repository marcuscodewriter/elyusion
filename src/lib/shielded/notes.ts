import { x25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { bytesToHex, hexToBytes, type Hex } from 'viem';
import { FIELD_SIZE } from './constants';
import { hash } from './poseidon';

export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/** Random field element (31 bytes, always < FIELD_SIZE). */
export const randomField = (): bigint => BigInt(bytesToHex(randomBytes(31))) % FIELD_SIZE;

export const toBytes32 = (v: bigint): Uint8Array => hexToBytes(`0x${v.toString(16).padStart(64, '0')}` as Hex);
export const fromBytes = (b: Uint8Array): bigint => (b.length === 0 ? 0n : BigInt(bytesToHex(b)));

/**
 * A shielded note (UTXO).
 *   commitment = Poseidon(amount, Poseidon(privateKey), blinding)
 *   nullifier  = Poseidon(commitment, index, Poseidon(privateKey, commitment, index))
 */
export class Utxo {
  amount: bigint;
  privateKey: bigint;
  blinding: bigint;
  index: number;
  /** Set when this note has been seen on-chain and its nullifier is known to be used. */
  spent = false;

  /** Output notes addressed to somebody else only know the recipient's public key. */
  private pubKeyOverride?: bigint;

  constructor(init: { amount?: bigint; privateKey?: bigint; publicKey?: bigint; blinding?: bigint; index?: number }) {
    this.amount = init.amount ?? 0n;
    this.privateKey = init.privateKey ?? 0n;
    this.pubKeyOverride = init.publicKey;
    this.blinding = init.blinding ?? randomField();
    this.index = init.index ?? 0;
  }

  /** A zero-value filler note (used when a transaction has fewer than 2 real inputs / outputs). */
  static dummy(): Utxo {
    return new Utxo({ amount: 0n, privateKey: randomField() });
  }

  get publicKey(): bigint {
    return this.pubKeyOverride ?? hash([this.privateKey]);
  }
  get commitment(): bigint {
    return hash([this.amount, this.publicKey, this.blinding]);
  }
  get nullifier(): bigint {
    const c = this.commitment;
    return hash([c, BigInt(this.index), hash([this.privateKey, c, BigInt(this.index)])]);
  }
}

// ---------------------------------------------------------------------------------------------
// Note encryption: x25519 ECDH + ChaCha20-Poly1305. Layout: ephemeralPub(32) | nonce(12) | ciphertext(64) | tag(16)
// The recipient trial-decrypts every `encryptedOutput` emitted by the pool; the AEAD tag makes a wrong key fail.
// ---------------------------------------------------------------------------------------------

function deriveKey(shared: Uint8Array, ephPub: Uint8Array): Uint8Array {
  const buf = new Uint8Array(shared.length + ephPub.length + 8);
  buf.set(shared, 0);
  buf.set(ephPub, shared.length);
  buf.set(new TextEncoder().encode('elyusion'), shared.length + ephPub.length);
  return sha256(buf);
}

export function encryptNote(recipientEncPub: Uint8Array, amount: bigint, blinding: bigint): Hex {
  const eph = randomBytes(32);
  const ephPub = x25519.getPublicKey(eph);
  const key = deriveKey(x25519.getSharedSecret(eph, recipientEncPub), ephPub);
  const nonce = randomBytes(12);
  const plaintext = new Uint8Array(64);
  plaintext.set(toBytes32(amount), 0);
  plaintext.set(toBytes32(blinding), 32);
  const ct = chacha20poly1305(key, nonce).encrypt(plaintext);
  const out = new Uint8Array(32 + 12 + ct.length);
  out.set(ephPub, 0);
  out.set(nonce, 32);
  out.set(ct, 44);
  return bytesToHex(out);
}

export function decryptNote(encSecret: Uint8Array, data: Hex): { amount: bigint; blinding: bigint } | null {
  try {
    const bytes = hexToBytes(data);
    if (bytes.length !== 32 + 12 + 64 + 16) return null;
    const ephPub = bytes.slice(0, 32);
    const nonce = bytes.slice(32, 44);
    const ct = bytes.slice(44);
    const key = deriveKey(x25519.getSharedSecret(encSecret, ephPub), ephPub);
    const pt = chacha20poly1305(key, nonce).decrypt(ct);
    return { amount: fromBytes(pt.slice(0, 32)), blinding: fromBytes(pt.slice(32, 64)) };
  } catch {
    return null;
  }
}
