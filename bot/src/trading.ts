import { zeroAddress, type Address, type Hex } from 'viem';
import type { PoolConfig } from '../../src/config/contracts';
import { maxSpend, usableWallet } from '../../src/lib/shielded/flow';
import { findPool, hypePool, openPool, poolLimits, type PoolLimits } from '../../src/lib/shielded/pools';
import { syncPool } from '../../src/lib/shielded/sync';
import { executeTrade, planTrade, type TradePlan, type TradeResult } from '../../src/lib/shielded/trade';
import type { TokenInfo } from '../../src/lib/market';
import { botConfig } from './config';
import { newId, trades, type BotUser } from './store';
import { relayer, vaultAccount, walletBalances } from './vault';
import { publicClient, walletFor } from './wallet';

export type Side = 'buy' | 'sell';

/** a pool that does not exist yet opens without a deposit limit */
const NO_LIMIT_VALUE = 2n ** 128n;

/** Buy: HYPE amount. Sell: percent of the token held (wallet + vault), or an exact token amount. */
export type AmountSpec = { kind: 'hype'; wei: bigint } | { kind: 'percent'; pct: number } | { kind: 'tokens'; wei: bigint };

export interface PreparedTrade {
  side: Side;
  token: TokenInfo;
  plan: TradePlan;
  /** the token has no vault pool yet; the trade opens it first */
  needsPool: boolean;
  walletAvailable: bigint;
  createdAt: number;
}

// ---- concurrency ---------------------------------------------------------------------------------------
const busy = new Set<number>();
let running = 0;
const waiting: (() => void)[] = [];

async function acquire() {
  if (running < botConfig.maxConcurrentTrades) {
    running++;
    return;
  }
  await new Promise<void>((r) => waiting.push(r));
  running++;
}

function release() {
  running--;
  waiting.shift()?.();
}

export const isBusy = (userId: number) => busy.has(userId);

// ---- pricing -------------------------------------------------------------------------------------------
async function tokenSide(token: TokenInfo): Promise<{ pool: PoolConfig; exists: boolean }> {
  const existing = await findPool(publicClient, token.address);
  if (existing) return { pool: existing, exists: true };
  return { pool: { symbol: token.symbol, name: token.name, token: token.address, decimals: token.decimals, pool: zeroAddress }, exists: false };
}

export async function prepareTrade(user: BotUser, token: TokenInfo, side: Side, amount: AmountSpec): Promise<PreparedTrade> {
  if (token.native) throw new Error('HYPE is what you pay with. Paste another token to trade it.');
  const hype = hypePool();
  if (!hype) throw new Error('Private trading is not available yet');
  const { key, address } = walletFor(user);
  const r = await relayer();
  const { pool: tokPool, exists } = await tokenSide(token);
  const hypeLimits = await poolLimits(publicClient, hype);
  const tokLimits: PoolLimits = exists ? await poolLimits(publicClient, tokPool) : { protocolFeeBps: hypeLimits.protocolFeeBps, depositLimit: NO_LIMIT_VALUE, depositsPaused: false };
  const poolIn = side === 'buy' ? hype : tokPool;
  const poolOut = side === 'buy' ? tokPool : hype;

  const bal = await walletBalances(address, side === 'sell' ? token.address : undefined);
  const walletAvailable = side === 'buy' ? usableWallet(hype, bal.hype) : bal.token;
  // vault balance of the input side counts too
  let vaultNotes: bigint[] = [];
  if (poolIn.pool !== zeroAddress) {
    const account = await vaultAccount(user, key);
    const snap = await syncPool(publicClient, poolIn, account).catch(() => undefined);
    vaultNotes = snap?.unspent.map((n) => n.amount) ?? [];
  }
  const max = maxSpend(r, poolIn, vaultNotes, walletAvailable);

  let amountIn: bigint;
  if (amount.kind === 'percent') amountIn = (max * BigInt(Math.round(amount.pct * 100))) / 10_000n;
  else amountIn = amount.wei;
  if (amountIn <= 0n) throw new Error(side === 'buy' ? 'You have no HYPE to spend. Deposit some to your bot wallet first.' : `You have no ${token.symbol} to sell.`);
  if (amountIn > max) throw new Error(`Not enough ${poolIn.symbol}. You can use up to ${formatAmount(max, poolIn.decimals)} ${poolIn.symbol} (wallet and vault, after fees).`);
  if (!exists && side === 'sell') throw new Error(`Nobody has traded ${token.symbol} privately yet. Buy first, or sell from the website.`);

  const plan = await planTrade({
    client: publicClient,
    relayer: r,
    poolIn,
    poolOut,
    amountIn,
    slippageBps: BigInt(Math.round(user.settings.slippage * 100)),
    delivery: user.settings.delivery,
    limitsIn: side === 'buy' ? hypeLimits : tokLimits,
    limitsOut: side === 'buy' ? tokLimits : hypeLimits,
  });
  return { side, token, plan, needsPool: !exists, walletAvailable, createdAt: Date.now() };
}

/** Runs a prepared trade with the user's bot wallet. One trade per user at a time. */
export async function runTrade(user: BotUser, prepared: PreparedTrade, step: (s: string) => void): Promise<TradeResult> {
  if (busy.has(user.id)) throw new Error('You already have a trade running. Wait for it to finish.');
  busy.add(user.id);
  try {
    if (running >= botConfig.maxConcurrentTrades) step('Waiting for a free slot… (busy right now)');
    await acquire();
    try {
      const { key, client, address } = walletFor(user);
      const account = await vaultAccount(user, key);
      const r = await relayer();
      let plan = prepared.plan;
      if (prepared.needsPool) {
        step(`Opening the vault for ${prepared.token.symbol}… (one transaction from your wallet)`);
        const cfg = await openPool(publicClient, client, address, prepared.token.address as Address);
        const hype = hypePool()!;
        const fresh = await planTrade({
          client: publicClient,
          relayer: r,
          poolIn: prepared.side === 'buy' ? hype : cfg,
          poolOut: prepared.side === 'buy' ? cfg : hype,
          amountIn: plan.amountIn,
          slippageBps: plan.slippageBps,
          delivery: plan.delivery,
        });
        if (fresh.receiveMin < plan.receiveMin) throw new Error(`The vault for ${prepared.token.symbol} is open now, but the price moved. Check the new price and try again.`);
        plan = fresh;
      }
      const result = await executeTrade({ client: publicClient, walletClient: client, address, account, relayer: r, step }, plan, prepared.walletAvailable);
      const id = newId();
      trades.set(id, {
        id,
        userId: user.id,
        side: prepared.side,
        token: prepared.token.address,
        symbol: prepared.token.symbol,
        amountIn: plan.amountIn.toString(),
        received: result.received.toString(),
        delivery: result.delivery,
        swapHash: result.swapHash,
        withdrawHash: result.withdrawHash,
        createdAt: Date.now(),
      });
      return result;
    } finally {
      release();
    }
  } finally {
    busy.delete(user.id);
  }
}

/** Records the token for vault lookups even when the trade failed after the swap. */
export function rememberToken(user: BotUser, token: TokenInfo, side: Side, swapHash: Hex) {
  const id = newId();
  trades.set(id, { id, userId: user.id, side, token: token.address, symbol: token.symbol, amountIn: '0', received: '0', delivery: 'vault', swapHash, createdAt: Date.now() });
}

export function formatAmount(v: bigint, decimals: number, max = 6): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  let frac = (a % base).toString().padStart(decimals, '0').slice(0, max).replace(/0+$/, '');
  if (whole === 0n && !frac && a > 0n) frac = '0'.repeat(Math.max(0, max - 1)) + '1';
  return `${neg ? '-' : ''}${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}
