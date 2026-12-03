import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AlertIcon, Box, Button, Grid, HStack, Text, Tooltip, VisuallyHidden } from '@chakra-ui/react';
import { keyframes } from '@emotion/react';
import { motion, useReducedMotion } from 'framer-motion';
import { FaEye, FaEyeSlash, FaSync } from 'react-icons/fa';
import type { PoolConfig } from '../../config/contracts';
import { useShielded } from '../../context/ShieldedContext';
import { formatUnits } from 'viem';
import { fmtUnits } from '../../lib/format';
import { fonts, palette } from '../../theme';
import LiveValue from '../ui/LiveValue';
import Shimmer from '../ui/Shimmer';
import { useBalances } from './useBalances';
import { useVaultFlow, type Flow } from './vaultFlow';

// ---- geometry (SVG user units; the picture scales with its container) ----------------------------
const W = 640;
const H = 280;
const R = 72;
const WALLET = { x: 140, y: 140 };
const VAULT = { x: 400, y: 140 };
const PORTAL = { x: 578, y: 140, r: 24 };

type Route = 'in' | 'out' | 'away' | 'arrive';
const ROUTES: Record<Route, string> = {
  in: `M ${WALLET.x + R - 4} 122 C 255 62, 285 62, ${VAULT.x - R + 4} 122`,
  out: `M ${VAULT.x - R + 4} 158 C 285 218, 255 218, ${WALLET.x + R - 4} 158`,
  away: `M ${VAULT.x + R - 2} 126 C 500 98, 528 98, ${PORTAL.x - PORTAL.r + 2} 130`,
  arrive: `M ${PORTAL.x - PORTAL.r + 2} 150 C 528 182, 500 182, ${VAULT.x + R - 2} 154`,
};
const routeOf = (f: Flow): Route => (f.kind === 'hide' ? 'in' : f.kind === 'receive' ? 'arrive' : f.kind === 'reveal' && f.toSelf ? 'out' : 'away');
const DEST: Record<Route, 'wallet' | 'vault' | 'portal'> = { in: 'vault', out: 'wallet', away: 'portal', arrive: 'vault' };
const SOURCE: Record<Route, 'wallet' | 'vault' | 'portal'> = { in: 'wallet', out: 'vault', away: 'vault', arrive: 'portal' };

const toNum = (v: bigint | undefined, dec: number) => (v === undefined ? 0 : Number(formatUnits(v, dec)));
const pct = (v: number, of: number) => `${(v / of) * 100}%`;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const drift = keyframes`from { transform: translateX(0); } to { transform: translateX(-${R}px); }`;
const flowDash = keyframes`to { stroke-dashoffset: -28; }`;
const spin = keyframes`to { transform: rotate(360deg); }`;

interface Particle {
  id: number;
  route: Route;
  born: number;
  dur: number;
  size: number;
  alpha: number;
  jitter: number;
}

/** Wavy liquid surface inside a vessel, filled to `level` (0…1). */
function Liquid({ cx, cy, level, id, colors, speed }: { cx: number; cy: number; level: number; id: string; colors: [string, string]; speed: number }) {
  const top = cy + R - 2 * R * level;
  const wave = (amp: number, phase: number) => {
    let d = `M ${cx - 3 * R} ${top}`;
    for (let x = -3 * R; x <= 3 * R; x += R / 2) d += ` Q ${cx + x + R / 4} ${top + (((x / (R / 2)) % 2 === 0 ? -amp : amp) * (phase ? -1 : 1))} ${cx + x + R / 2} ${top}`;
    return `${d} L ${cx + 3 * R} ${cy + R + 20} L ${cx - 3 * R} ${cy + R + 20} Z`;
  };
  return (
    <g clipPath={`url(#clip-${id})`}>
      <defs>
        <linearGradient id={`liq-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colors[0]} stopOpacity="0.85" />
          <stop offset="100%" stopColor={colors[1]} stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <g>
        <motion.path
          d={wave(4, 1)}
          fill={`url(#liq-${id})`}
          opacity={0.45}
          initial={false}
          animate={{ d: wave(4, 1) }}
          transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
          style={{ animation: `${drift} ${speed * 1.6}s linear infinite reverse` }}
        />
        <motion.path
          d={wave(5, 0)}
          fill={`url(#liq-${id})`}
          initial={false}
          animate={{ d: wave(5, 0) }}
          transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
          style={{ animation: `${drift} ${speed}s linear infinite` }}
        />
      </g>
    </g>
  );
}

function Vessel({
  id,
  cx,
  cy,
  level,
  colors,
  ring,
  active,
  failed,
  ripple,
  veiled,
}: {
  id: string;
  cx: number;
  cy: number;
  level: number;
  colors: [string, string];
  ring: string;
  active: boolean;
  failed: boolean;
  ripple: number;
  veiled?: boolean;
}) {
  return (
    <g>
      <defs>
        <clipPath id={`clip-${id}`}>
          <circle cx={cx} cy={cy} r={R - 3} />
        </clipPath>
        <radialGradient id={`glass-${id}`} cx="35%" cy="28%" r="80%">
          <stop offset="0%" stopColor="rgba(255,255,255,0.10)" />
          <stop offset="55%" stopColor="rgba(14,25,50,0.35)" />
          <stop offset="100%" stopColor="rgba(3,6,13,0.75)" />
        </radialGradient>
      </defs>
      {/* aura */}
      <motion.circle
        cx={cx}
        cy={cy}
        r={R + 14}
        fill="none"
        stroke={failed ? palette.danger : ring}
        strokeWidth={1}
        initial={false}
        animate={{ opacity: active || failed ? [0.15, 0.7, 0.15] : 0.12, scale: active ? [1, 1.04, 1] : 1 }}
        transition={{ duration: 1.6, repeat: active || failed ? Infinity : 0, ease: 'easeInOut' }}
        style={{ transformOrigin: `${cx}px ${cy}px` }}
      />
      <circle cx={cx} cy={cy} r={R} fill={`url(#glass-${id})`} />
      <Liquid cx={cx} cy={cy} level={level} id={id} colors={colors} speed={veiled ? 5 : 3.6} />
      {veiled && <circle cx={cx} cy={cy} r={R - 3} fill="url(#veil)" opacity={0.3} />}
      <circle cx={cx} cy={cy} r={R} fill="none" stroke={ring} strokeOpacity={0.55} strokeWidth={1.25} />
      {/* slow orbit */}
      <g style={{ transformOrigin: `${cx}px ${cy}px`, animation: `${spin} ${veiled ? 38 : 52}s linear infinite` }}>
        <circle cx={cx} cy={cy} r={R + 6} fill="none" stroke={ring} strokeOpacity={0.28} strokeDasharray="2 9" />
        <circle cx={cx} cy={cy - R - 6} r={2} fill={ring} opacity={0.8} />
      </g>
      {/* glint */}
      <ellipse cx={cx - R * 0.38} cy={cy - R * 0.5} rx={R * 0.22} ry={R * 0.1} fill="rgba(255,255,255,0.12)" transform={`rotate(-28 ${cx - R * 0.38} ${cy - R * 0.5})`} />
      {ripple > 0 && (
        <motion.circle
          key={ripple}
          cx={cx}
          cy={cy}
          r={R}
          fill="none"
          stroke={ring}
          strokeWidth={2}
          initial={{ scale: 1, opacity: 0.9 }}
          animate={{ scale: 1.45, opacity: 0 }}
          transition={{ duration: 1.1, ease: 'easeOut' }}
          style={{ transformOrigin: `${cx}px ${cy}px` }}
        />
      )}
    </g>
  );
}

function SplitBar({ vault, wallet }: { vault: number; wallet: number }) {
  const total = vault + wallet;
  const v = total > 0 ? (vault / total) * 100 : 0;
  return (
    <Box h="4px" borderRadius="full" bg="rgba(140,170,230,0.10)" overflow="hidden" display="flex">
      <motion.div initial={false} animate={{ width: `${v}%` }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} style={{ background: `linear-gradient(90deg, #a8813f, ${palette.gilt})`, height: '100%' }} />
      <motion.div initial={false} animate={{ width: `${total > 0 ? 100 - v : 0}%` }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }} style={{ background: `linear-gradient(90deg, ${palette.primary}, ${palette.moon})`, height: '100%', opacity: 0.8 }} />
    </Box>
  );
}

function TokenRow({ pool, selected, onSelect, always }: { pool: PoolConfig; selected: boolean; onSelect: () => void; always?: boolean }) {
  const { vault, wallet } = useBalances(pool);
  if (!always && vault === 0n && !wallet) return null;
  const v = toNum(vault, pool.decimals);
  const w = toNum(wallet, pool.decimals);
  return (
    <Box
      as="button"
      type="button"
      onClick={onSelect}
      w="100%"
      textAlign="left"
      px={3}
      py={2.5}
      borderRadius="lg"
      border="1px solid"
      borderColor={selected ? 'rgba(156,196,255,0.35)' : 'transparent'}
      bg={selected ? 'rgba(91,140,255,0.08)' : 'transparent'}
      transition="background .2s ease, border-color .2s ease"
      _hover={{ bg: 'rgba(156,196,255,0.05)' }}
      aria-pressed={selected}
    >
      <Grid templateColumns="1fr auto auto" gap={4} alignItems="baseline" mb={2}>
        <Text fontWeight={600} noOfLines={1}>
          {pool.symbol}
        </Text>
        <Text fontFamily={fonts.numeric} fontSize="sm" color={vault > 0n ? palette.gilt : palette.faint} sx={{ fontVariantNumeric: 'tabular-nums' }} textAlign="right">
          <LiveValue value={v}>{fmtUnits(vault, pool.decimals, 4)}</LiveValue>
        </Text>
        <Text fontFamily={fonts.numeric} fontSize="sm" color={wallet ? palette.moon : palette.faint} sx={{ fontVariantNumeric: 'tabular-nums' }} textAlign="right" minW="72px">
          {wallet === undefined ? '…' : <LiveValue value={w}>{fmtUnits(wallet, pool.decimals, 4)}</LiveValue>}
        </Text>
      </Grid>
      <SplitBar vault={v} wallet={w} />
    </Box>
  );
}

const FLOW_TEXT: Record<Route, [(a: string) => string, (a: string) => string]> = {
  in: [(a) => `Sealing ${a} into your vault…`, (a) => `Hidden ${a}. Only you can see it now.`],
  out: [(a) => `Bringing ${a} back to your wallet…`, (a) => `${a} is back in your wallet.`],
  away: [(a) => `Sending ${a} out of your vault…`, (a) => `Sent ${a}. Nothing ties it back to you.`],
  arrive: [(a) => `${a} arriving in your vault…`, (a) => `Received ${a} into your vault.`],
};

/**
 * Wallet and vault as two glass vessels filled to their share of the selected token, joined by channels that
 * coins travel along whenever something moves: in when you hide, back out when you reveal, off through the
 * portal when you send, and in from it when someone pays you.
 */
export default function VaultVisual({ pool, onSelect }: { pool?: PoolConfig; onSelect: (p: PoolConfig) => void }) {
  const { account, pools, snapshots, refresh, syncing, syncError } = useShielded();
  const { flow } = useVaultFlow();
  const reduce = useReducedMotion();
  const [focus, setFocus] = useState<PoolConfig | undefined>(pool);
  useEffect(() => setFocus(pool), [pool]);
  // a flow for another token (Send has its own picker) brings that token into view
  useEffect(() => {
    if (!flow?.symbol) return;
    const p = pools.find((x) => x.symbol === flow.symbol);
    if (p) setFocus(p);
  }, [flow?.id, flow?.symbol, pools]);

  const shown = focus ?? pools[0];
  const { vault, wallet } = useBalances(shown);
  const dec = shown?.decimals ?? 18;
  const v = toNum(vault, dec);
  const w = toNum(wallet, dec);
  const total = v + w;
  const level = (x: number) => (total > 0 ? Math.max(x > 0 ? 0.06 : 0, Math.min(0.94, x / total)) : 0.03);
  const loaded = pools.some((p) => snapshots[p.pool.toLowerCase()]);

  // ---- particle engine: React only adds and removes coins; a frame loop moves them ----
  const [particles, setParticles] = useState<Particle[]>([]);
  const live = useRef<Particle[]>([]);
  live.current = particles;
  const els = useRef(new Map<number, SVGGElement>());
  const paths = useRef<Partial<Record<Route, SVGPathElement>>>({});
  const seq = useRef(0);
  const [ripples, setRipples] = useState({ wallet: 0, vault: 0, portal: 0 });

  const emit = useCallback(
    (route: Route, count: number, spread: number, dur: number, size: number, alpha: number) => {
      if (reduce) return;
      const now = performance.now();
      const fresh = Array.from({ length: count }, (_, i) => ({
        id: ++seq.current,
        route,
        born: now + (count > 1 ? (i / count) * spread + Math.random() * 60 : 0),
        dur: dur * (0.85 + Math.random() * 0.3),
        size: size * (0.75 + Math.random() * 0.5),
        alpha,
        jitter: (Math.random() - 0.5) * 22,
      }));
      setParticles((ps) => [...ps.filter((p) => now - p.born < p.dur + 200), ...fresh]);
    },
    [reduce],
  );

  useEffect(() => {
    let raf = 0;
    const loop = (now: number) => {
      for (const p of live.current) {
        const el = els.current.get(p.id);
        const path = paths.current[p.route];
        if (!el || !path) continue;
        const t = (now - p.born) / p.dur;
        if (t <= 0 || t >= 1) {
          el.setAttribute('opacity', '0');
          continue;
        }
        const len = path.getTotalLength();
        const pt = path.getPointAtLength(len * ease(t));
        const lift = Math.sin(t * Math.PI) * p.jitter;
        el.setAttribute('transform', `translate(${pt.x} ${pt.y + lift})`);
        el.setAttribute('opacity', String(Math.min(1, t * 8, (1 - t) * 5) * p.alpha));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // pending: a thin trickle; done: a stream of coins and a ripple where they land
  const route = flow ? routeOf(flow) : undefined;
  useEffect(() => {
    if (!flow || !route) return;
    if (flow.phase === 'pending') {
      emit(route, 1, 0, 1700, 3, 0.5);
      const t = setInterval(() => emit(route, 1, 0, 1700, 3, 0.5), 380);
      return () => clearInterval(t);
    }
    if (flow.phase === 'done') {
      emit(route, 18, 1100, 1500, 5, 1);
      const dest = DEST[route];
      const hits = [900, 1500, 2100].map((ms) => setTimeout(() => setRipples((r) => ({ ...r, [dest]: r[dest] + 1 })), reduce ? 0 : ms));
      return () => hits.forEach(clearTimeout);
    }
  }, [flow, route, emit, reduce]);

  // payments that land while nobody here started anything (Receive) still get their moment
  const lastVault = useRef<Record<string, bigint>>({});
  useEffect(() => {
    for (const p of pools) {
      const k = p.pool.toLowerCase();
      const bal = snapshots[k]?.balance;
      if (bal === undefined) continue;
      const before = lastVault.current[k];
      lastVault.current[k] = bal;
      if (before !== undefined && bal > before && !flow) {
        setFocus(p);
        emit('arrive', 14, 1000, 1500, 5, 1);
        setTimeout(() => setRipples((r) => ({ ...r, vault: r.vault + 1 })), 1200);
      }
    }
  }, [snapshots, pools, flow, emit]);

  const source = route ? SOURCE[route] : undefined;
  const pending = flow?.phase === 'pending';
  const failed = flow?.phase === 'failed';
  const what = flow?.amount && flow.symbol ? `${flow.amount} ${flow.symbol}` : (flow?.symbol ?? 'funds');
  const message = flow && route ? (flow.phase === 'failed' ? 'Nothing moved.' : FLOW_TEXT[route][flow.phase === 'done' ? 1 : 0](what)) : undefined;

  return (
    <Box>
      <HStack justify="space-between" mb={2} flexWrap="wrap" gap={2}>
        <Box>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.25em" textTransform="uppercase" color={palette.gilt} mb={1}>
            Your funds
          </Text>
          <Text fontFamily={fonts.display} fontSize="2xl" fontWeight={500} lineHeight={1.1}>
            {shown?.symbol ?? 'Balances'}
          </Text>
        </Box>
        <Tooltip label="Re-read your balances from the chain" hasArrow>
          <Button size="sm" variant="subtle" leftIcon={<FaSync />} isLoading={syncing} onClick={() => refresh().catch(() => undefined)}>
            Refresh
          </Button>
        </Tooltip>
      </HStack>

      {syncError && (
        <Alert status="error" mb={3}>
          <AlertIcon />
          <Text fontSize="sm">{syncError}</Text>
        </Alert>
      )}
      <Box position="relative" mx={{ base: -2, md: -3 }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block', overflow: 'visible' }} aria-hidden>
          <defs>
            <radialGradient id="coin-gold" cx="35%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#fff3d1" />
              <stop offset="45%" stopColor="#e2c27f" />
              <stop offset="100%" stopColor="#9a7432" />
            </radialGradient>
            <radialGradient id="coin-moon" cx="35%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="45%" stopColor="#b4d2ff" />
              <stop offset="100%" stopColor="#4a77f0" />
            </radialGradient>
            <filter id="glow" x="-200%" y="-200%" width="500%" height="500%">
              <feGaussianBlur stdDeviation="2.4" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <pattern id="veil" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
              <rect width="6" height="6" fill="transparent" />
              <circle cx="1.5" cy="1.5" r="0.7" fill="rgba(3,6,13,0.85)" />
            </pattern>
          </defs>

          {/* channels */}
          {(Object.keys(ROUTES) as Route[]).map((r) => {
            const on = route === r && (pending || flow?.phase === 'done');
            return (
              <g key={r}>
                <path d={ROUTES[r]} fill="none" stroke="rgba(140,170,230,0.10)" strokeWidth={1} strokeDasharray="3 6" />
                <path
                  ref={(el) => {
                    if (el) paths.current[r] = el;
                  }}
                  d={ROUTES[r]}
                  fill="none"
                  stroke={r === 'in' || r === 'arrive' ? palette.gilt : palette.moon}
                  strokeWidth={1.4}
                  strokeDasharray="10 18"
                  strokeLinecap="round"
                  style={{ opacity: on ? 0.7 : 0, transition: 'opacity .5s ease', animation: on ? `${flowDash} 0.9s linear infinite` : undefined }}
                />
              </g>
            );
          })}

          <Vessel id="wallet" cx={WALLET.x} cy={WALLET.y} level={level(w)} colors={['#9cc4ff', '#3a63e0']} ring={palette.moon} active={pending && source === 'wallet'} failed={failed && source === 'wallet'} ripple={ripples.wallet} />
          <Vessel id="vault" cx={VAULT.x} cy={VAULT.y} level={level(v)} colors={['#f0d9a4', '#7b5a2a']} ring={palette.gilt} active={pending && source === 'vault'} failed={failed && source === 'vault'} ripple={ripples.vault} veiled />

          {/* the outside world */}
          <g>
            <motion.circle
              cx={PORTAL.x}
              cy={PORTAL.y}
              r={PORTAL.r}
              fill="rgba(4,8,18,0.6)"
              stroke={palette.muted}
              strokeOpacity={0.5}
              strokeDasharray="3 4"
              initial={false}
              animate={{ rotate: pending && (source === 'portal' || DEST[route!] === 'portal') ? 360 : 0 }}
              transition={{ duration: 6, repeat: pending ? Infinity : 0, ease: 'linear' }}
              style={{ transformOrigin: `${PORTAL.x}px ${PORTAL.y}px` }}
            />
            <circle cx={PORTAL.x} cy={PORTAL.y} r={PORTAL.r - 9} fill="none" stroke={palette.muted} strokeOpacity={0.25} />
            {ripples.portal > 0 && (
              <motion.circle
                key={ripples.portal}
                cx={PORTAL.x}
                cy={PORTAL.y}
                r={PORTAL.r}
                fill="none"
                stroke={palette.moon}
                strokeWidth={1.5}
                initial={{ scale: 1, opacity: 0.9 }}
                animate={{ scale: 1.9, opacity: 0 }}
                transition={{ duration: 1, ease: 'easeOut' }}
                style={{ transformOrigin: `${PORTAL.x}px ${PORTAL.y}px` }}
              />
            )}
          </g>

          {/* coins */}
          <g filter="url(#glow)">
            {particles.map((p) => (
              <g
                key={p.id}
                opacity={0}
                ref={(el) => {
                  if (el) els.current.set(p.id, el);
                  else els.current.delete(p.id);
                }}
              >
                <circle r={p.size} fill={p.route === 'in' || p.route === 'arrive' ? 'url(#coin-gold)' : 'url(#coin-moon)'} />
              </g>
            ))}
          </g>
        </svg>

        {/* labels over the picture, placed in the same coordinates */}
        {[
          { at: WALLET, label: 'Wallet', note: 'Public', icon: FaEye, color: palette.moon, amount: wallet === undefined ? '…' : fmtUnits(wallet, dec, 4), value: w },
          { at: VAULT, label: 'Vault', note: 'Private', icon: FaEyeSlash, color: palette.gilt, amount: fmtUnits(vault, dec, 4), value: v },
        ].map((x) => (
          <Box key={x.label} position="absolute" left={pct(x.at.x, W)} top={pct(x.at.y + R + 14, H)} transform="translateX(-50%)" textAlign="center" pointerEvents="none" whiteSpace="nowrap">
            <HStack spacing={1.5} justify="center" color={x.color} mb={0.5}>
              <x.icon size={10} />
              <Text fontFamily={fonts.mono} fontSize={{ base: '8px', sm: '10px' }} letterSpacing="0.22em" textTransform="uppercase">
                {x.label} · {x.note}
              </Text>
            </HStack>
            {!account || (!loaded && syncing) ? (
              <Shimmer h="20px" w="90px" mx="auto" />
            ) : (
              <Text fontFamily={fonts.numeric} fontSize={{ base: 'md', sm: 'xl' }} color={palette.text} sx={{ fontVariantNumeric: 'tabular-nums' }} lineHeight={1.1}>
                <LiveValue value={x.value}>{x.amount}</LiveValue>
              </Text>
            )}
          </Box>
        ))}
        <Text
          position="absolute"
          left={pct(PORTAL.x, W)}
          top={pct(PORTAL.y + PORTAL.r + 10, H)}
          transform="translateX(-50%)"
          fontFamily={fonts.mono}
          fontSize={{ base: '7px', sm: '9px' }}
          letterSpacing="0.2em"
          textTransform="uppercase"
          color={palette.faint}
          pointerEvents="none"
        >
          Outside
        </Text>
      </Box>

      <Box h="24px" mt={{ base: 3, sm: 2 }} textAlign="center">
        <motion.div key={`${flow?.id}-${flow?.phase}`} initial={{ opacity: 0, y: 4 }} animate={{ opacity: message ? 1 : 0, y: 0 }} transition={{ duration: 0.35 }}>
          <Text fontSize="sm" color={failed ? palette.danger : flow?.phase === 'done' ? palette.success : palette.soft}>
            {message}
          </Text>
        </motion.div>
        <VisuallyHidden role="status" aria-live="polite">
          {message}
        </VisuallyHidden>
      </Box>

      <Box mt={4} pt={4} borderTop="1px solid" borderColor={palette.border}>
        <Grid templateColumns="1fr auto auto" gap={4} px={3} pb={2}>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase" color={palette.faint}>
            Token
          </Text>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase" color={palette.gilt} textAlign="right">
            Private
          </Text>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.18em" textTransform="uppercase" color={palette.moon} textAlign="right" minW="72px">
            Wallet
          </Text>
        </Grid>
        {!account || (!loaded && syncing) ? (
          <Box px={3}>
            <Shimmer h="22px" mb={3} />
            <Shimmer h="22px" w="85%" />
          </Box>
        ) : (
          pools.map((p, i) => (
            <TokenRow
              key={p.pool}
              pool={p}
              always={i === 0}
              selected={shown?.pool === p.pool}
              onSelect={() => {
                setFocus(p);
                onSelect(p);
              }}
            />
          ))
        )}
      </Box>
    </Box>
  );
}
