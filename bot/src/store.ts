import fs from 'node:fs';
import path from 'node:path';
import { botConfig } from './config';
import type { Delivery } from '../../src/lib/shielded/trade';

export interface EncryptedKey {
  iv: string;
  tag: string;
  data: string;
}

export interface UserSettings {
  /** price protection, percent */
  slippage: number;
  delivery: Delivery;
  /** ask before every trade */
  confirm: boolean;
  /** HYPE amounts on the buy buttons */
  buyPresets: number[];
}

export interface StoredWallet {
  address: `0x${string}`;
  key: EncryptedKey;
  imported: boolean;
  createdAt: number;
}

export interface BotUser {
  id: number;
  username?: string;
  createdAt: number;
  termsAcceptedAt?: number;
  wallet?: StoredWallet;
  /** wallets replaced by a newer one; kept so their funds stay recoverable */
  previousWallets?: StoredWallet[];
  settings: UserSettings;
}

export type OrderStatus = 'waiting' | 'depositing' | 'pending' | 'submitted' | 'success' | 'failure' | 'refund' | 'refunded' | 'expired' | 'unknown';

export interface BridgeOrder {
  id: string;
  userId: number;
  /** wallet: sent by the bot wallet; deposit: the user sends to a deposit address */
  mode: 'wallet' | 'deposit';
  requestId?: string;
  depositAddress?: string;
  fromChainId: number;
  fromChain: string;
  fromSymbol: string;
  toChainId: number;
  toChain: string;
  toSymbol: string;
  amountIn: string;
  expectedOut?: string;
  recipient: string;
  status: OrderStatus;
  txHashes: string[];
  error?: string;
  createdAt: number;
  updatedAt: number;
  /** message to edit when the status changes */
  chatId?: number;
  messageId?: number;
}

export interface TradeRecord {
  id: string;
  userId: number;
  side: 'buy' | 'sell';
  token: string;
  symbol: string;
  amountIn: string;
  received: string;
  delivery: Delivery;
  swapHash: string;
  withdrawHash?: string;
  createdAt: number;
}

export const DEFAULT_SETTINGS: UserSettings = { slippage: 3, delivery: 'wallet', confirm: true, buyPresets: [0.1, 0.5, 1, 5] };

function load<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(path.join(botConfig.dataDir, name), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** One JSON file, kept in memory and written atomically shortly after each change. */
class JsonTable<T> {
  private data: Record<string, T>;
  private timer?: NodeJS.Timeout;
  constructor(private readonly file: string) {
    this.data = load<Record<string, T>>(file, {});
  }
  get(id: string | number): T | undefined {
    return this.data[String(id)];
  }
  set(id: string | number, value: T) {
    this.data[String(id)] = value;
    this.schedule();
  }
  values(): T[] {
    return Object.values(this.data);
  }
  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush();
    }, 250);
  }
  flush() {
    fs.mkdirSync(botConfig.dataDir, { recursive: true, mode: 0o700 });
    const file = path.join(botConfig.dataDir, this.file);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
}

export const users = new JsonTable<BotUser>('users.json');
export const orders = new JsonTable<BridgeOrder>('orders.json');
export const trades = new JsonTable<TradeRecord>('trades.json');

export function flushAll() {
  for (const t of [users, orders, trades]) t.flush();
}

export function getUser(id: number, username?: string): BotUser {
  let u = users.get(id);
  if (!u) {
    u = { id, username, createdAt: Date.now(), settings: { ...DEFAULT_SETTINGS } };
    users.set(id, u);
  } else if (username && u.username !== username) {
    u.username = username;
    users.set(id, u);
  }
  u.settings = { ...DEFAULT_SETTINGS, ...u.settings };
  return u;
}

export const saveUser = (u: BotUser) => users.set(u.id, u);

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
