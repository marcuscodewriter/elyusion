import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { createPublicClient, createWalletClient, type Hex, type PublicClient, type WalletClient } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { activeChain, rpcTransport } from '../../src/config/chains';
import { botConfig } from './config';
import type { BotUser, EncryptedKey } from './store';

let master: Buffer | undefined;

function masterKey(): Buffer {
  if (master) return master;
  const raw = botConfig.walletSecret.trim();
  const buf = /^(0x)?[0-9a-fA-F]{64,}$/.test(raw) ? Buffer.from(raw.replace(/^0x/, ''), 'hex') : Buffer.from(raw, 'base64');
  if (buf.length < 32) throw new Error('BOT_WALLET_SECRET must be at least 32 random bytes (64 hex characters)');
  master = buf;
  return buf;
}

/** Each user's key is sealed with its own key derived from the master secret, bound to their Telegram id. */
function userKey(userId: number): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey(), Buffer.from('elyusion-bot-wallet-v1'), Buffer.from(String(userId)), 32));
}

export function sealKey(userId: number, privateKey: Hex): EncryptedKey {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', userKey(userId), iv);
  cipher.setAAD(Buffer.from(String(userId)));
  const data = Buffer.concat([cipher.update(privateKey.slice(2), 'hex'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function openKey(userId: number, sealed: EncryptedKey): Hex {
  const decipher = createDecipheriv('aes-256-gcm', userKey(userId), Buffer.from(sealed.iv, 'base64'));
  decipher.setAAD(Buffer.from(String(userId)));
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
  const out = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]);
  return `0x${out.toString('hex')}` as Hex;
}

/** Validates the secret at startup so a misconfiguration fails loudly instead of on the first wallet. */
export function checkWalletSecret() {
  const probe = sealKey(0, generatePrivateKey());
  openKey(0, probe);
}

export const newPrivateKey = (): Hex => generatePrivateKey();

/** Accepts a 64-hex-character key with or without 0x. Returns undefined when it is not a valid key. */
export function parsePrivateKey(input: string): Hex | undefined {
  const s = input.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(s)) return undefined;
  const key = `0x${s.toLowerCase()}` as Hex;
  try {
    privateKeyToAccount(key);
    return key;
  } catch {
    return undefined;
  }
}

export const publicClient = createPublicClient({ chain: activeChain, transport: rpcTransport() }) as PublicClient;

export function walletFor(user: BotUser): { key: Hex; client: WalletClient; address: Hex } {
  if (!user.wallet) throw new Error('Set up a wallet first with /wallet');
  const key = openKey(user.id, user.wallet.key);
  const account = privateKeyToAccount(key);
  const client = createWalletClient({ account, chain: activeChain, transport: rpcTransport() });
  return { key, client, address: account.address };
}
