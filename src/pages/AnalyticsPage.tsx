import type { ReactNode } from 'react';
import { Box, Flex, Heading, HStack, SimpleGrid, Skeleton, Text, Tooltip, VStack } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import { FaInfoCircle } from 'react-icons/fa';
import PageHeading from '../components/ui/PageHeading';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import TokenContract from '../components/ui/TokenContract';
import { Eyebrow, Reveal } from '../components/ui/Reveal';
import { api } from '../lib/api';
import { fmtNumber } from '../lib/format';
import { fonts, palette } from '../theme';

interface TokenStats {
  configured: boolean;
  error?: boolean;
  symbol?: string;
  priceUsd?: number | null;
  change24h?: number | null;
  marketCapUsd?: number | null;
  fdvUsd?: number | null;
  totalSupply?: number;
  circulatingSupply?: number;
  burned?: number;
  burnedPct?: number;
  holders?: number | null;
  liquidityUsd?: number | null;
  priceHistory?: { t: number; p: number }[];
}

interface Analytics {
  updatedAt: string;
  token: TokenStats;
  privacy: {
    live: boolean;
    tvlUsd: number;
    volumeUsd: number;
    volume24hUsd: number;
    depositVolumeUsd: number;
    withdrawVolumeUsd: number;
    swapVolumeUsd: number;
    stealthVolumeUsd: number;
    deposits: number;
    withdrawals: number;
    swaps: number;
    transfers: number;
    privateTxs: number;
    deliveredPrivately: number;
    stealthPayments: number;
    stealthReceivers: number;
    tokensSupported: number;
    uniqueDepositors: number;
    byToken: { symbol: string; address: string; tvl: number; tvlUsd: number; volumeUsd: number }[];
  };
  bridge: { live: boolean; volumeUsd: number; volume24hUsd: number; transfers: number; uniqueWallets: number; topRoutes: { from: string; to: string; count: number; usd: number }[] };
  treasury: { hype: number; usd: number | null };
  daily: { date: string; privacyUsd: number; bridgeUsd: number; privateTxs: number; bridges: number }[];
}

const usd = (n?: number | null) => {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—';
  if (n === 0) return '$0';
  if (Math.abs(n) < 0.01) return '<$0.01';
  if (Math.abs(n) >= 1e4) return `$${fmtNumber(n, 0)}`;
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: n < 1000 ? 2 : 0 })}`;
};
const price = (n?: number | null) => (n === undefined || n === null ? '—' : n >= 1 ? usd(n) : `$${n.toPrecision(4)}`);
const count = (n?: number | null) => (n === undefined || n === null ? '—' : n.toLocaleString('en-US'));
const amount = (n?: number) => (n === undefined ? '—' : fmtNumber(n, 2));

export default function AnalyticsPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['analytics'],
    queryFn: async () => (await api.get<Analytics>('/analytics')).data,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  return (
    <PageShell maxW="container.lg">
      <PageHeading mark="§ III" eyebrow="Open books" title="Analytics" subtitle="Live totals for Elyusion, refreshed every minute. Only totals are shown, never who did what." />

      {isError && !data ? (
        <Panel textAlign="center" py={12}>
          <Text color={palette.muted}>The numbers are unavailable right now. Please check back in a moment.</Text>
        </Panel>
      ) : (
        <VStack align="stretch" spacing={{ base: 6, md: 8 }}>
          <SimpleGrid columns={{ base: 2, md: 4 }} spacing={{ base: 3, md: 4 }}>
            <Headline label="Private volume" value={usd(data?.privacy.volumeUsd)} loading={isLoading} />
            <Headline label="Bridge volume" value={usd(data?.bridge.volumeUsd)} loading={isLoading} />
            <Headline label="Held in the vault" value={usd(data?.privacy.tvlUsd)} loading={isLoading} />
            <Headline
              label={data?.token.configured && data.token.symbol ? `${data.token.symbol} price` : 'Token price'}
              value={data?.token.configured ? price(data.token.priceUsd) : 'Soon'}
              sub={data?.token.change24h !== undefined && data?.token.change24h !== null ? <Change v={data.token.change24h} /> : undefined}
              loading={isLoading}
            />
          </SimpleGrid>

          <Reveal>
            <TokenSection token={data?.token} loading={isLoading} />
          </Reveal>

          <Reveal>
            <Section mark="✦" title="Privacy tools" note="Vault, private swaps, private transfers and stealth payments together.">
              <SimpleGrid columns={{ base: 2, md: 4 }} spacing={3}>
                <Stat label="Volume, all time" value={usd(data?.privacy.volumeUsd)} loading={isLoading} />
                <Stat label="Volume, last 24h" value={usd(data?.privacy.volume24hUsd)} loading={isLoading} />
                <Stat label="Deposits" value={usd(data?.privacy.depositVolumeUsd)} sub={`${count(data?.privacy.deposits)} deposits`} loading={isLoading} />
                <Stat label="Withdrawals" value={usd(data?.privacy.withdrawVolumeUsd)} sub={`${count(data?.privacy.withdrawals)} withdrawals`} loading={isLoading} />
                <Stat label="Private swaps" value={usd(data?.privacy.swapVolumeUsd)} sub={`${count(data?.privacy.swaps)} swaps`} loading={isLoading} />
                <Stat label="Stealth payments" value={usd(data?.privacy.stealthVolumeUsd)} sub={`${count(data?.privacy.stealthPayments)} payments`} loading={isLoading} />
                <Stat label="Private transfers" value={count(data?.privacy.transfers)} sub="Amounts stay hidden" hint="Transfer amounts are hidden by design, so they are counted here but not added to volume." loading={isLoading} />
                <Stat label="Private transactions" value={count(data?.privacy.privateTxs)} sub={`${count(data?.privacy.deliveredPrivately)} delivered privately`} loading={isLoading} />
                <Stat label="Tokens supported" value={count(data?.privacy.tokensSupported)} loading={isLoading} />
                <Stat label="Members who deposited" value={count(data?.privacy.uniqueDepositors)} loading={isLoading} />
                <Stat label="Private receiving on" value={count(data?.privacy.stealthReceivers)} sub="wallets" loading={isLoading} />
                <Stat label="Fees to treasury" value={data ? `${fmtNumber(data.treasury.hype, 4)} HYPE` : '—'} sub={data?.treasury.usd ? usd(data.treasury.usd) : undefined} loading={isLoading} />
              </SimpleGrid>
              {!!data?.privacy.byToken.length && <TokenTable rows={data.privacy.byToken} />}
            </Section>
          </Reveal>

          <Reveal>
            <Section mark="✦" title="Bridge" note="Transfers between any chains.">
              <SimpleGrid columns={{ base: 2, md: 4 }} spacing={3}>
                <Stat label="Volume, all time" value={usd(data?.bridge.volumeUsd)} loading={isLoading} />
                <Stat label="Volume, last 24h" value={usd(data?.bridge.volume24hUsd)} loading={isLoading} />
                <Stat label="Transfers" value={count(data?.bridge.transfers)} loading={isLoading} />
                <Stat label="Wallets served" value={count(data?.bridge.uniqueWallets)} loading={isLoading} />
              </SimpleGrid>
              {!!data?.bridge.topRoutes.length && (
                <Box mt={5}>
                  <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={2}>
                    Busiest routes
                  </Text>
                  {data.bridge.topRoutes.map((r) => (
                    <Flex key={`${r.from}-${r.to}`} justify="space-between" py={2.5} borderBottom="1px solid" borderColor={palette.border} _last={{ borderBottom: 'none' }} fontSize="sm">
                      <Text color={palette.soft}>
                        {r.from} → {r.to}
                      </Text>
                      <Text fontFamily={fonts.mono} color={palette.muted}>
                        {usd(r.usd)} · {count(r.count)}
                      </Text>
                    </Flex>
                  ))}
                </Box>
              )}
            </Section>
          </Reveal>

          <Reveal>
            <Section mark="✦" title="Last 30 days" note="Daily volume across the privacy tools and the bridge.">
              {data ? <ActivityChart days={data.daily} /> : <Skeleton h="180px" borderRadius="xl" startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />}
            </Section>
          </Reveal>

          <Text fontSize="xs" color={palette.faint} textAlign="center" maxW="620px" mx="auto" lineHeight="1.7">
            Volume for the privacy tools is valued at today&apos;s token prices. Private transfer amounts are hidden by design and are not part of any total.
            {data && ` Updated ${new Date(data.updatedAt).toLocaleTimeString()}.`}
          </Text>
        </VStack>
      )}
    </PageShell>
  );
}

function TokenSection({ token, loading }: { token?: TokenStats; loading: boolean }) {
  if (!loading && token && !token.configured) {
    return (
      <Section mark="✦" title="The token">
        <Text color={palette.muted}>Price, market cap, supply, holders and burns will appear here once the token is live.</Text>
      </Section>
    );
  }
  return (
    <Section mark="✦" title={token?.symbol ? `$${token.symbol.replace(/^\$/, '')}` : 'The token'} action={<TokenContract compact />}>
      <SimpleGrid columns={{ base: 2, md: 4 }} spacing={3}>
        <Stat label="Price" value={price(token?.priceUsd)} sub={token?.change24h !== undefined && token?.change24h !== null ? <Change v={token.change24h} /> : undefined} loading={loading} />
        <Stat label="Market cap" value={usd(token?.marketCapUsd)} hint="Price times the tokens in circulation." loading={loading} />
        <Stat label="Fully diluted value" value={usd(token?.fdvUsd)} hint="Price times every token that exists, minus burned tokens." loading={loading} />
        <Stat label="Holders" value={count(token?.holders)} loading={loading} />
        <Stat label="Total supply" value={amount(token?.totalSupply)} loading={loading} />
        <Stat label="In circulation" value={amount(token?.circulatingSupply)} loading={loading} />
        <Stat label="Burned" value={amount(token?.burned)} sub={token?.burnedPct !== undefined ? `${token.burnedPct.toFixed(2)}% of supply` : undefined} hint="Tokens sent to burn addresses or destroyed, gone for good." loading={loading} />
        <Stat label="Liquidity" value={usd(token?.liquidityUsd)} hint="Value in the main HYPE trading pool." loading={loading} />
      </SimpleGrid>
      {token?.priceHistory && token.priceHistory.length > 2 && (
        <Box mt={5}>
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} mb={2}>
            Price, last 7 days
          </Text>
          <Sparkline points={token.priceHistory.map((s) => s.p)} />
        </Box>
      )}
    </Section>
  );
}

function Section({ mark, title, note, action, children }: { mark: string; title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Panel>
      <Flex justify="space-between" align={{ base: 'flex-start', md: 'center' }} gap={3} mb={5} direction={{ base: 'column', md: 'row' }}>
        <Box>
          <Eyebrow mark={mark}>{title}</Eyebrow>
          {note && (
            <Text fontSize="sm" color={palette.muted} mt={-1}>
              {note}
            </Text>
          )}
        </Box>
        {action}
      </Flex>
      {children}
    </Panel>
  );
}

function Headline({ label, value, sub, loading }: { label: string; value: string; sub?: ReactNode; loading: boolean }) {
  return (
    <Panel p={{ base: 4, md: 5 }}>
      <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.gilt} mb={2}>
        {label}
      </Text>
      {loading ? (
        <Skeleton h="34px" w="70%" startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />
      ) : (
        <Heading fontSize={{ base: '2xl', md: '3xl' }} fontWeight={500} lineHeight={1.1}>
          {value}
        </Heading>
      )}
      {sub && <Box mt={1}>{sub}</Box>}
    </Panel>
  );
}

function Stat({ label, value, sub, hint, loading }: { label: string; value: string; sub?: ReactNode; hint?: string; loading: boolean }) {
  return (
    <Box p={4} borderRadius="xl" border="1px solid" borderColor={palette.border} bg="rgba(4, 8, 18, 0.5)">
      <HStack spacing={1.5} mb={1.5} color={palette.muted}>
        <Text fontSize="xs">{label}</Text>
        {hint && (
          <Tooltip label={hint} hasArrow>
            <span>
              <FaInfoCircle size={10} />
            </span>
          </Tooltip>
        )}
      </HStack>
      {loading ? (
        <Skeleton h="22px" w="60%" startColor="rgba(140,170,230,0.05)" endColor="rgba(140,170,230,0.12)" />
      ) : (
        <Text fontFamily={fonts.numeric} fontWeight={500} fontSize="xl" color={palette.text} lineHeight={1.2} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {value}
        </Text>
      )}
      {sub && !loading && (
        <Box fontSize="xs" color={palette.faint} mt={0.5}>
          {sub}
        </Box>
      )}
    </Box>
  );
}

function Change({ v }: { v: number }) {
  return (
    <Text as="span" fontSize="xs" color={v >= 0 ? palette.success : palette.danger}>
      {v >= 0 ? '▲' : '▼'} {Math.abs(v).toFixed(2)}% today
    </Text>
  );
}

function TokenTable({ rows }: { rows: Analytics['privacy']['byToken'] }) {
  return (
    <Box mt={5} overflowX="auto">
      <Flex fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.muted} pb={2} borderBottom="1px solid" borderColor={palette.border}>
        <Text flex={1}>Token</Text>
        <Text w="30%" textAlign="right">
          In the vault
        </Text>
        <Text w="25%" textAlign="right">
          Volume
        </Text>
      </Flex>
      {rows.map((r) => (
        <Flex key={r.address} py={2.5} borderBottom="1px solid" borderColor={palette.border} _last={{ borderBottom: 'none' }} fontSize="sm" align="center">
          <Text flex={1} color={palette.soft} fontWeight={600}>
            {r.symbol}
          </Text>
          <Box w="30%" textAlign="right">
            <Text fontFamily={fonts.mono} color={palette.text}>
              {usd(r.tvlUsd)}
            </Text>
            <Text fontSize="xs" color={palette.faint}>
              {fmtNumber(r.tvl, 4)} {r.symbol}
            </Text>
          </Box>
          <Text w="25%" textAlign="right" fontFamily={fonts.mono} color={palette.muted}>
            {usd(r.volumeUsd)}
          </Text>
        </Flex>
      ))}
    </Box>
  );
}

function ActivityChart({ days }: { days: Analytics['daily'] }) {
  const W = 600;
  const H = 160;
  const max = Math.max(1, ...days.map((d) => d.privacyUsd + d.bridgeUsd));
  const slot = W / days.length;
  const bar = slot * 0.62;
  const empty = days.every((d) => d.privacyUsd + d.bridgeUsd === 0);
  return (
    <Box>
      <Box position="relative">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="180" preserveAspectRatio="none" role="img" aria-label="Daily volume, last 30 days">
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="rgba(140,170,230,0.08)" strokeWidth={1} />
          ))}
          {days.map((d, i) => {
            const ph = (d.privacyUsd / max) * (H - 4);
            const bh = (d.bridgeUsd / max) * (H - 4);
            const x = i * slot + (slot - bar) / 2;
            return (
              <g key={d.date}>
                <title>{`${d.date}: private ${usd(d.privacyUsd)}, bridge ${usd(d.bridgeUsd)}`}</title>
                <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
                <rect x={x} y={H - ph} width={bar} height={ph} rx={2} fill={palette.primary} opacity={0.85} />
                <rect x={x} y={H - ph - bh} width={bar} height={bh} rx={2} fill={palette.gilt} opacity={0.85} />
              </g>
            );
          })}
        </svg>
        {empty && (
          <Flex position="absolute" inset={0} align="center" justify="center">
            <Text fontSize="sm" color={palette.faint}>
              Activity will show up here as it happens.
            </Text>
          </Flex>
        )}
      </Box>
      <Flex justify="space-between" mt={2} fontSize="xs" color={palette.faint} fontFamily={fonts.mono}>
        <Text>{days[0]?.date.slice(5)}</Text>
        <HStack spacing={4}>
          <HStack spacing={1.5}>
            <Box w="8px" h="8px" borderRadius="2px" bg={palette.primary} />
            <Text>Privacy tools</Text>
          </HStack>
          <HStack spacing={1.5}>
            <Box w="8px" h="8px" borderRadius="2px" bg={palette.gilt} />
            <Text>Bridge</Text>
          </HStack>
        </HStack>
        <Text>Today</Text>
      </Flex>
    </Box>
  );
}

function Sparkline({ points }: { points: number[] }) {
  const W = 600;
  const H = 60;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const d = points.map((p, i) => `${(i / (points.length - 1)) * W},${H - 4 - ((p - min) / span) * (H - 8)}`).join(' ');
  const up = points[points.length - 1]! >= points[0]!;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="60" preserveAspectRatio="none" aria-hidden>
      <polyline points={d} fill="none" stroke={up ? palette.success : palette.danger} strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
