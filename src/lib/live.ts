import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { env } from '../config/env';
import type { LiveTick, TokenInfo, TrendingToken } from './market';

// One EventSource for the whole page. Components subscribe to tokens (and the trending list); the connection
// is reopened with the new set whenever that set changes. The browser reconnects on its own after a drop.

type TickListener = (t: LiveTick) => void;
type TrendingListener = (list: TrendingToken[]) => void;
export type LiveStatus = 'idle' | 'connecting' | 'live' | 'reconnecting';

const tokenSubs = new Map<string, Set<TickListener>>();
const trendingSubs = new Set<TrendingListener>();
const lastTick = new Map<string, LiveTick>();
let source: EventSource | undefined;
let sourceKey = '';
let pending: ReturnType<typeof setTimeout> | undefined;

let status: LiveStatus = 'idle';
const statusSubs = new Set<() => void>();
const setStatus = (s: LiveStatus) => {
  if (s === status) return;
  status = s;
  statusSubs.forEach((f) => f());
};

const keyOf = (token: string) => token.toLowerCase();

function reconnect() {
  pending = undefined;
  const tokens = [...tokenSubs.keys()].sort();
  const trending = trendingSubs.size > 0;
  const key = `${tokens.join(',')}|${trending ? 1 : 0}`;
  if (key === sourceKey && source) return;
  source?.close();
  source = undefined;
  sourceKey = key;
  if (!tokens.length && !trending) return setStatus('idle');
  if (typeof EventSource === 'undefined') return;
  const params = new URLSearchParams();
  if (tokens.length) params.set('tokens', tokens.join(','));
  if (trending) params.set('trending', '1');
  const es = new EventSource(`${env.apiUrl}/api/live?${params}`);
  source = es;
  setStatus('connecting');
  es.onopen = () => setStatus('live');
  es.onerror = () => setStatus(es.readyState === EventSource.CLOSED ? 'idle' : 'reconnecting');
  es.addEventListener('tick', (e) => {
    const t = JSON.parse((e as MessageEvent<string>).data) as LiveTick;
    lastTick.set(t.token, t);
    tokenSubs.get(t.token)?.forEach((f) => f(t));
  });
  es.addEventListener('trending', (e) => {
    const list = JSON.parse((e as MessageEvent<string>).data) as TrendingToken[];
    trendingSubs.forEach((f) => f(list));
  });
}

const scheduleReconnect = () => {
  if (pending) clearTimeout(pending);
  // batches the subscribe/unsubscribe burst of a page change into one connection
  pending = setTimeout(reconnect, 60);
};

/** Calls `fn` on every live tick of `token` (and once with the newest known tick). Returns an unsubscribe. */
export function subscribeTick(token: string, fn: TickListener) {
  const k = keyOf(token);
  let set = tokenSubs.get(k);
  if (!set) tokenSubs.set(k, (set = new Set()));
  set.add(fn);
  const known = lastTick.get(k);
  if (known) fn(known);
  scheduleReconnect();
  return () => {
    set!.delete(fn);
    if (!set!.size) tokenSubs.delete(k);
    scheduleReconnect();
  };
}

export function subscribeTrending(fn: TrendingListener) {
  trendingSubs.add(fn);
  scheduleReconnect();
  return () => {
    trendingSubs.delete(fn);
    scheduleReconnect();
  };
}

/** A fetched token with any newer live numbers laid over it, so a slower refetch never steps the page back. */
export function withLatestTick(info: TokenInfo, token: string): TokenInfo {
  const t = lastTick.get(keyOf(token));
  if (!t || t.updatedAt <= (info.updatedAt ?? 0)) return info;
  return { ...info, ...t };
}

export function useLiveStatus(): LiveStatus {
  return useSyncExternalStore(
    (f) => (statusSubs.add(f), () => statusSubs.delete(f)),
    () => status,
    () => 'idle',
  );
}

/** Keeps the cached token info current from the live feed, so every figure on the page moves together. */
export function useLiveToken(token?: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!token) return;
    const key = ['token', token.toLowerCase()];
    return subscribeTick(token, (tick) => {
      qc.setQueryData<TokenInfo>(key, (old) => (old && tick.updatedAt >= (old.updatedAt ?? 0) ? { ...old, ...tick } : old));
    });
  }, [token, qc]);
}

/** Keeps the cached trending list current from the live feed. */
export function useLiveTrending(enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return subscribeTrending((list) => qc.setQueryData(['trending'], list));
  }, [enabled, qc]);
}
