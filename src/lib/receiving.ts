import { isAddress, type Address, type Hex, type PublicClient } from 'viem';
import { stealthAbi } from '../abi';
import { contracts } from '../config/contracts';
import { ADDRESS_PREFIX, formatAddress, parseAddress, type ShieldedAccount } from './shielded/account';
import { SCHEME_ID } from './stealth';

/**
 * Key-registry slot holding a wallet's vault receiving key (its `ely1` address as 64 raw bytes). The same registry
 * keeps the one-time-address key under SCHEME_ID 1; this id ("ely1" in ASCII) keeps the two apart.
 */
export const VAULT_SCHEME_ID = 0x656c7931n;

/** A legacy receiving code: two compressed public keys, 66 bytes. */
export const RECEIVING_CODE = /^0x[0-9a-fA-F]{132}$/;

export function vaultKeyBytes(account: ShieldedAccount): Hex {
  return `0x${account.address.slice(ADDRESS_PREFIX.length)}`;
}

function keyToElyAddress(key: Hex): string | null {
  if (!/^0x[0-9a-fA-F]{128}$/.test(key)) return null;
  const s = `${ADDRESS_PREFIX}${key.slice(2)}`;
  const parsed = parseAddress(s);
  return parsed ? formatAddress(parsed.publicKey, parsed.encPublic) : null;
}

const read = (client: PublicClient, wallet: Address, scheme: bigint) =>
  client.readContract({ address: contracts.stealth!, abi: stealthAbi, functionName: 'registered', args: [wallet, scheme] }) as Promise<Hex>;

/** The vault address a wallet has published, if any. */
export async function registeredVault(client: PublicClient, wallet: Address): Promise<string | null> {
  if (!contracts.stealth) return null;
  const key = await read(client, wallet, VAULT_SCHEME_ID);
  return key && key !== '0x' ? keyToElyAddress(key) : null;
}

export type Recipient =
  | { kind: 'vault'; ely: string; via: 'address' | 'wallet' }
  | { kind: 'stealth'; meta: Hex; via: 'code' | 'wallet' }
  | { kind: 'public'; wallet: Address }
  | { kind: 'invalid' };

/**
 * Works out where a payment to `input` should go, best first:
 * a vault address (or a wallet that published one) is paid inside the vault; a wallet with an older one-time-address
 * key, or a receiving code, is paid at a fresh one-time address; any other wallet can only be paid in the open.
 */
export async function resolveRecipient(client: PublicClient, input: string): Promise<Recipient> {
  const s = input.trim();
  if (parseAddress(s)) return { kind: 'vault', ely: s, via: 'address' };
  if (RECEIVING_CODE.test(s)) return { kind: 'stealth', meta: s as Hex, via: 'code' };
  if (!isAddress(s, { strict: false })) return { kind: 'invalid' };
  const wallet = s as Address;
  if (!contracts.stealth) return { kind: 'public', wallet };
  const [vault, meta] = await Promise.all([registeredVault(client, wallet), read(client, wallet, SCHEME_ID)]);
  if (vault) return { kind: 'vault', ely: vault, via: 'wallet' };
  if (meta && meta !== '0x') return { kind: 'stealth', meta, via: 'wallet' };
  return { kind: 'public', wallet };
}
