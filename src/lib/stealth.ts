import { secp256k1 } from '@noble/curves/secp256k1';
import { bytesToHex, hexToBytes, keccak256, type Address, type Hex } from 'viem';
import { publicKeyToAddress } from 'viem/utils';

/** ERC-5564 scheme 1: secp256k1 with view tags. */
export const SCHEME_ID = 1n;

const N = secp256k1.CURVE.n;
const G = secp256k1.ProjectivePoint.BASE;

export interface StealthKeys {
  spendPriv: bigint;
  viewPriv: bigint;
  /** compressed spending key (33 bytes) || compressed viewing key (33 bytes), what gets registered on-chain */
  metaAddress: Hex;
}

const toScalar = (h: Hex): bigint => (BigInt(h) % (N - 1n)) + 1n;
const scalarHex = (k: bigint): string => k.toString(16).padStart(64, '0');
const compressed = (p: typeof G): Uint8Array => p.toRawBytes(true);

/** Deterministic stealth keys from a wallet signature, so the recipient can always recover them. */
export function deriveStealthKeys(signature: Hex): StealthKeys {
  const spendPriv = toScalar(keccak256(`${signature}00` as Hex));
  const viewPriv = toScalar(keccak256(`${signature}01` as Hex));
  const meta = new Uint8Array(66);
  meta.set(compressed(G.multiply(spendPriv)), 0);
  meta.set(compressed(G.multiply(viewPriv)), 33);
  return { spendPriv, viewPriv, metaAddress: bytesToHex(meta) };
}

export const STEALTH_SIGN_MESSAGE =
  'Elyusion stealth keys (v1)\n\nSign to generate your stealth receiving keys. Free, no transaction.\nOnly sign on the official Elyusion site.';

function pointToAddress(p: typeof G): Address {
  return publicKeyToAddress(bytesToHex(p.toRawBytes(false)));
}

function parseMeta(meta: Hex) {
  const bytes = hexToBytes(meta);
  if (bytes.length !== 66) throw new Error('That wallet has not turned on private receiving yet');
  return {
    spend: secp256k1.ProjectivePoint.fromHex(bytes.slice(0, 33)),
    view: secp256k1.ProjectivePoint.fromHex(bytes.slice(33)),
  };
}

export interface StealthPayment {
  stealthAddress: Address;
  ephemeralPubKey: Hex;
  viewTag: Hex;
}

/** Sender side: derive a fresh one-time address for the recipient's meta-address. */
export function generateStealthAddress(metaAddress: Hex): StealthPayment {
  const { spend, view } = parseMeta(metaAddress);
  const ephPriv = toScalar(bytesToHex(secp256k1.utils.randomPrivateKey()));
  const ephPub = G.multiply(ephPriv);
  const shared = view.multiply(ephPriv);
  const sh = keccak256(bytesToHex(compressed(shared)));
  const stealthPub = spend.add(G.multiply(BigInt(sh) % N));
  return {
    stealthAddress: pointToAddress(stealthPub),
    ephemeralPubKey: bytesToHex(compressed(ephPub)),
    viewTag: `0x${sh.slice(2, 4)}`,
  };
}

export interface ScannedPayment {
  stealthAddress: Address;
  privateKey: Hex;
}

/** Recipient side: returns the one-time private key if the announcement is for us. */
export function checkAnnouncement(keys: StealthKeys, stealthAddress: Address, ephemeralPubKey: Hex, metadata: Hex): ScannedPayment | null {
  try {
    const eph = secp256k1.ProjectivePoint.fromHex(hexToBytes(ephemeralPubKey));
    const shared = eph.multiply(keys.viewPriv);
    const sh = keccak256(bytesToHex(compressed(shared)));
    // the first metadata byte is the view tag; skip the (cheap) comparison failure early
    if (metadata.length >= 4 && `0x${metadata.slice(2, 4)}` !== `0x${sh.slice(2, 4)}`) return null;
    const stealthPriv = (keys.spendPriv + (BigInt(sh) % N)) % N;
    const addr = pointToAddress(G.multiply(stealthPriv));
    if (addr.toLowerCase() !== stealthAddress.toLowerCase()) return null;
    return { stealthAddress: addr, privateKey: `0x${scalarHex(stealthPriv)}` };
  } catch {
    return null;
  }
}
