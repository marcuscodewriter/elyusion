import type { Hex } from 'viem';
import { api } from './api';
import { storage } from './storage';
import type { PaymentNotice } from './shielded/relayer';

/**
 * Vault stealth payments the recipient cannot find until their notice is announced. The server queues the notice
 * itself; this copy survives a server restart, so the browser that sent the payment keeps asking until it lands.
 */
export interface PendingNotice extends PaymentNotice {
  withdrawTx: Hex;
  at: number;
}

const KEY = 'ely:stealth-notices';
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const load = (): PendingNotice[] => {
  try {
    const list = JSON.parse(storage.get(KEY) ?? '[]') as PendingNotice[];
    return Array.isArray(list) ? list.filter((n) => Date.now() - n.at < MAX_AGE_MS) : [];
  } catch {
    return [];
  }
};
const save = (list: PendingNotice[]) => (list.length ? storage.set(KEY, JSON.stringify(list)) : storage.remove(KEY));

export function rememberNotice(n: PendingNotice) {
  save([...load().filter((x) => x.withdrawTx.toLowerCase() !== n.withdrawTx.toLowerCase()), n]);
}

const forget = (withdrawTx: Hex) => save(load().filter((x) => x.withdrawTx.toLowerCase() !== withdrawTx.toLowerCase()));

/** Asks the server to announce (or confirm) one notice. Resolves true once it has landed. */
export async function announceNotice(n: PendingNotice): Promise<boolean> {
  try {
    const { data } = await api.post<{ txHash?: Hex | null; pending?: boolean }>(
      '/stealth/announce',
      { withdrawTx: n.withdrawTx, stealthAddress: n.stealthAddress, ephemeralPubKey: n.ephemeralPubKey, metadata: n.metadata },
      { timeout: 60_000 },
    );
    if (data.pending) return false;
    forget(n.withdrawTx);
    return true;
  } catch (e) {
    const status = (e as { response?: { status?: number } })?.response?.status;
    // 409: announced already. 400 for anything but "not landed yet" means it can never be announced from here.
    const msg = String((e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? '');
    if (status === 409 || (status === 400 && !/not landed/i.test(msg))) forget(n.withdrawTx);
    return false;
  }
}

/** Retries every notice still waiting. Safe to call often. */
export async function flushNotices(): Promise<number> {
  const list = load();
  let left = 0;
  for (const n of list) if (!(await announceNotice(n))) left++;
  return left;
}
