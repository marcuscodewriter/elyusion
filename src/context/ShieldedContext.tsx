import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccount, usePublicClient, useSignMessage, useWalletClient } from 'wagmi';
import { erc20Abi, getAddress, isAddress, zeroAddress, type Address, type PublicClient } from 'viem';
import { poolFactoryAbi, shieldedPoolAbi } from '../abi';
import { contracts, type PoolConfig } from '../config/contracts';
import { ACCOUNT_SIGN_MESSAGE } from '../lib/shielded/constants';
import { deriveAccount, type ShieldedAccount } from '../lib/shielded/account';
import { initPoseidon } from '../lib/shielded/poseidon';
import { clearAccountCache, syncPool, type PoolSnapshot } from '../lib/shielded/sync';
import { getRelayerInfo, type RelayerInfo } from '../lib/shielded/relayer';
import { errorMessage } from '../lib/format';
import { storage } from '../lib/storage';
import { activeChain } from '../config/chains';
import { useQueryClient } from '@tanstack/react-query';
import type { Hex } from 'viem';
import type { StealthKeys } from '../lib/stealth';

const CUSTOM_KEY = `elyusion.pools.${activeChain.id}`;

function loadCustomPools(): PoolConfig[] {
  try {
    const raw = JSON.parse(storage.get(CUSTOM_KEY) ?? '[]') as PoolConfig[];
    return raw.filter((p) => isAddress(p.pool) && isAddress(p.token) && !contracts.pools.some((d) => d.pool.toLowerCase() === p.pool.toLowerCase()));
  } catch {
    return [];
  }
}

interface ShieldedContextValue {
  /** unlocked shielded account (derived from a wallet signature), if any */
  account?: ShieldedAccount;
  unlocking: boolean;
  unlock: () => Promise<ShieldedAccount | undefined>;
  lock: () => void;
  pools: PoolConfig[];
  snapshots: Record<string, PoolSnapshot>;
  syncing: boolean;
  syncError?: string;
  /** Re-sync one pool (or all). Resolves with fresh snapshots. */
  refresh: (poolAddress?: string, acct?: ShieldedAccount) => Promise<Record<string, PoolSnapshot>>;
  relayer: RelayerInfo | null;
  /** Finds the shielded pool for any ERC-20 and adds it to the asset list. Resolves to undefined when no pool exists yet. */
  addToken: (token: Address) => Promise<PoolConfig | undefined>;
  /** Opens the shielded pool for an ERC-20 through the factory (one wallet transaction), then adds it. */
  createPool: (token: Address) => Promise<PoolConfig>;
  /**
   * Reloads vault and wallet balances after a transaction. Never throws: the indexer can trail the chain for a
   * moment, so it retries a few times and otherwise leaves the regular background refresh to catch up.
   */
  afterTx: (poolAddresses?: string[]) => Promise<void>;
  /** Stealth receiving keys, kept for as long as the same wallet stays connected. */
  stealth: StealthSession;
  setStealth: (s: StealthSession) => void;
}

export interface StealthSession {
  keys?: StealthKeys;
  /** the meta-address registered on-chain for this wallet, if any */
  registered?: Hex;
}

const Ctx = createContext<ShieldedContextValue | null>(null);

export function ShieldedProvider({ children }: { children: ReactNode }) {
  const { address, isConnected } = useAccount();
  const publicClient = usePublicClient() as PublicClient | undefined;
  const { signMessageAsync } = useSignMessage();
  const { data: walletClient } = useWalletClient();

  const [account, setAccount] = useState<ShieldedAccount>();
  const [unlocking, setUnlocking] = useState(false);
  const [snapshots, setSnapshots] = useState<Record<string, PoolSnapshot>>({});
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string>();
  const [relayer, setRelayer] = useState<RelayerInfo | null>(null);
  const [custom, setCustom] = useState<PoolConfig[]>(loadCustomPools);
  const [opened, setOpened] = useState<PoolConfig[]>([]);
  const [stealth, setStealth] = useState<StealthSession>({});
  const queryClient = useQueryClient();
  const pools = useMemo(
    () => [...contracts.pools, ...custom, ...opened].filter((p, i, all) => all.findIndex((x) => x.pool.toLowerCase() === p.pool.toLowerCase()) === i),
    [custom, opened],
  );
  const poolsRef = useRef(pools);
  poolsRef.current = pools;
  const accountRef = useRef<ShieldedAccount>();
  accountRef.current = account;

  useEffect(() => {
    getRelayerInfo().then(setRelayer);
  }, []);

  // Every pool anyone has opened through the factory, so all supported tokens show up in the pickers.
  useEffect(() => {
    const factory = contracts.poolFactory;
    if (!factory || !publicClient) return;
    let cancelled = false;
    (async () => {
      const count = await publicClient.readContract({ address: factory, abi: poolFactoryAbi, functionName: 'poolCount' });
      if (count === 0n) return;
      const list = await publicClient.readContract({ address: factory, abi: poolFactoryAbi, functionName: 'listPools', args: [0n, count > 500n ? 500n : count] });
      const tokens = await publicClient.multicall({ allowFailure: true, contracts: list.map((pool) => ({ address: pool, abi: shieldedPoolAbi, functionName: 'token' }) as const) });
      const found = list.map((pool, i) => ({ pool, token: tokens[i]?.status === 'success' ? (tokens[i]!.result as Address) : undefined })).filter((x): x is { pool: Address; token: Address } => !!x.token);
      const erc20s = found.filter((f) => f.token !== zeroAddress);
      const meta = await publicClient.multicall({
        allowFailure: true,
        contracts: erc20s.flatMap((f) => [
          { address: f.token, abi: erc20Abi, functionName: 'symbol' } as const,
          { address: f.token, abi: erc20Abi, functionName: 'name' } as const,
          { address: f.token, abi: erc20Abi, functionName: 'decimals' } as const,
        ]),
      });
      const cfgs: PoolConfig[] = found.map((f) => {
        if (f.token === zeroAddress) return { symbol: 'HYPE', name: 'HYPE', token: zeroAddress, decimals: 18, pool: f.pool };
        const i = erc20s.indexOf(f) * 3;
        const val = (k: number) => (meta[i + k]?.status === 'success' ? meta[i + k]!.result : undefined);
        return { symbol: String(val(0) ?? 'TOKEN').slice(0, 12), name: String(val(1) ?? 'Token'), token: f.token, decimals: Number(val(2) ?? 18), pool: f.pool };
      });
      if (!cancelled) setOpened(cfgs);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [publicClient]);

  // Lock everything (vault, stealth keys, cached wallet data) when the wallet changes or disconnects.
  const lastAddress = useRef<string | undefined>(address);
  useEffect(() => {
    if (lastAddress.current !== address) {
      lastAddress.current = address;
      clearAccountCache(accountRef.current);
      accountRef.current = undefined;
      setAccount(undefined);
      setSnapshots({});
      setSyncError(undefined);
      setStealth({});
      queryClient.removeQueries({ queryKey: ['vault'] });
    }
  }, [address, isConnected, queryClient]);

  const refresh = useCallback(
    async (poolAddress?: string, acct?: ShieldedAccount) => {
      const a = acct ?? accountRef.current;
      if (!a || !publicClient) return {};
      setSyncing(true);
      setSyncError(undefined);
      try {
        await initPoseidon();
        const targets = poolsRef.current.filter((p) => !poolAddress || p.pool.toLowerCase() === poolAddress.toLowerCase());
        const results = await Promise.all(targets.map((p) => syncPool(publicClient, p, a)));
        const next: Record<string, PoolSnapshot> = {};
        results.forEach((s) => (next[s.pool.pool.toLowerCase()] = s));
        // a wallet switch while this was loading must not bring the previous wallet's balances back
        if (accountRef.current === a) setSnapshots((prev) => ({ ...prev, ...next }));
        return next;
      } catch (e) {
        if (accountRef.current === a) setSyncError(errorMessage(e));
        throw e;
      } finally {
        setSyncing(false);
      }
    },
    [publicClient],
  );

  const afterTx = useCallback(
    async (poolAddresses?: string[]) => {
      queryClient.invalidateQueries({ queryKey: ['vault'] });
      const targets = poolAddresses?.length ? poolAddresses : [undefined];
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          for (const p of targets) await refresh(p);
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      setSyncError(undefined);
    },
    [refresh, queryClient],
  );

  // Keep balances current while the vault is open (payments from others, other tabs, a slow indexer).
  useEffect(() => {
    if (!account) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh().catch(() => undefined);
    }, 30_000);
    return () => clearInterval(t);
  }, [account, refresh]);

  useEffect(() => {
    if (accountRef.current && opened.length) refresh().catch(() => undefined);
  }, [opened, refresh]);

  const unlock = useCallback(async () => {
    if (!isConnected) return undefined;
    setUnlocking(true);
    try {
      await initPoseidon();
      const signature = await signMessageAsync({ message: ACCOUNT_SIGN_MESSAGE });
      const acct = deriveAccount(signature);
      setAccount(acct);
      accountRef.current = acct;
      await refresh(undefined, acct).catch(() => undefined);
      return acct;
    } finally {
      setUnlocking(false);
    }
  }, [isConnected, signMessageAsync, refresh]);

  const addToken = useCallback(
    async (tokenInput: Address): Promise<PoolConfig | undefined> => {
      if (!publicClient || !isAddress(tokenInput)) throw new Error('Enter a valid token address');
      const token = getAddress(tokenInput);
      const existing = poolsRef.current.find((p) => p.token.toLowerCase() === token.toLowerCase());
      if (existing) return existing;
      const factory = contracts.poolFactory;
      if (!factory) throw new Error('Adding tokens is not available yet');
      const pool = await publicClient.readContract({ address: factory, abi: poolFactoryAbi, functionName: 'poolFor', args: [token] });
      if (pool === zeroAddress) return undefined;
      const read = (functionName: 'symbol' | 'name' | 'decimals') => publicClient.readContract({ address: token, abi: erc20Abi, functionName });
      const [symbol, name, decimals] = await Promise.all([
        read('symbol').catch(() => 'TOKEN'),
        read('name').catch(() => 'Token'),
        read('decimals'),
      ]);
      const cfg: PoolConfig = { symbol: String(symbol).slice(0, 12), name: String(name), token, decimals: Number(decimals), pool };
      setCustom((prev) => {
        const next = [...prev, cfg];
        try {
          storage.set(CUSTOM_KEY, JSON.stringify(next));
        } catch {
          /* private mode: the token simply is not remembered */
        }
        return next;
      });
      poolsRef.current = [...poolsRef.current, cfg];
      if (accountRef.current) refresh(cfg.pool).catch(() => undefined);
      return cfg;
    },
    [publicClient, refresh],
  );

  const createPool = useCallback(
    async (token: Address): Promise<PoolConfig> => {
      const factory = contracts.poolFactory;
      if (!factory || !publicClient || !walletClient || !walletClient.account) throw new Error('Connect a wallet first');
      const { request } = await publicClient.simulateContract({ account: walletClient.account, address: factory, abi: poolFactoryAbi, functionName: 'createPool', args: [token] });
      const hash = await walletClient.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash });
      const cfg = await addToken(token);
      if (!cfg) throw new Error('Adding the token did not go through. Please try again.');
      return cfg;
    },
    [publicClient, walletClient, addToken],
  );

  const lock = useCallback(() => {
    clearAccountCache(accountRef.current);
    setAccount(undefined);
    setSnapshots({});
  }, []);

  const value = useMemo<ShieldedContextValue>(
    () => ({ account, unlocking, unlock, lock, pools, snapshots, syncing, syncError, refresh, relayer, addToken, createPool, afterTx, stealth, setStealth }),
    [account, unlocking, unlock, lock, pools, snapshots, syncing, syncError, refresh, relayer, addToken, createPool, afterTx, stealth],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useShielded(): ShieldedContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useShielded must be used inside <ShieldedProvider>');
  return v;
}
