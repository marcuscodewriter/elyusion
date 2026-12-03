import { useEffect, useState, type FormEvent } from 'react';
import { Avatar, Box, Button, Flex, Grid, GridItem, HStack, IconButton, Input, InputGroup, InputRightElement, Link, SimpleGrid, Text, Tooltip, useClipboard, VisuallyHidden, VStack } from '@chakra-ui/react';
import { keyframes } from '@emotion/react';
import { useNavigate, useParams } from 'react-router-dom';
import { isAddress } from 'viem';
import { FaCopy, FaDiscord, FaGlobe, FaTelegram, FaXTwitter } from 'react-icons/fa6';
import ShieldedGate from '../components/elyusion/ShieldedGate';
import PriceChart, { type ChartMode } from '../components/trade/PriceChart';
import TradePanel from '../components/trade/TradePanel';
import PageShell from '../components/ui/PageShell';
import Panel from '../components/ui/Panel';
import Shimmer from '../components/ui/Shimmer';
import LiveBadge from '../components/ui/LiveBadge';
import LiveValue from '../components/ui/LiveValue';
import { env } from '../config/env';
import { explorerAddress } from '../config/chains';
import { shortAddress } from '../lib/format';
import { useLiveToken, useLiveTrending } from '../lib/live';
import { fmtPct, fmtPrice, fmtUsd, useTokenInfo, useTrending, type TokenInfo, type TrendingToken } from '../lib/tokens';
import { fonts, palette } from '../theme';

const STAT_LABEL = { fontFamily: fonts.mono, fontSize: '10px', letterSpacing: '0.18em', textTransform: 'uppercase', color: palette.faint, mb: 1 } as const;

function Stat({ label, value, hint, loading, live }: { label: string; value: string; hint?: string; loading?: boolean; live?: number | null }) {
  return (
    <Box minW={0}>
      <Tooltip label={hint} isDisabled={!hint} hasArrow>
        <Text {...STAT_LABEL} cursor={hint ? 'help' : undefined} textDecoration={hint ? 'underline dotted rgba(140,170,230,0.3)' : undefined} textUnderlineOffset="3px">
          {label}
        </Text>
      </Tooltip>
      {loading ? (
        <Shimmer h="22px" w="70%" mt={1} />
      ) : (
        <Text fontFamily={fonts.numeric} fontSize="lg" color={palette.text} sx={{ fontVariantNumeric: 'tabular-nums' }} noOfLines={1}>
          {live === undefined ? value : <LiveValue value={live}>{value}</LiveValue>}
        </Text>
      )}
    </Box>
  );
}

function TitleSkeleton() {
  return (
    <Flex align="center" gap={4} mb={4}>
      <Shimmer boxSize="48px" borderRadius="full" flexShrink={0} />
      <Box flex={1}>
        <Shimmer h="22px" w="40%" mb={2} />
        <Shimmer h="12px" w="28%" />
      </Box>
      <Box w="30%" display={{ base: 'none', sm: 'block' }}>
        <Shimmer h="28px" mb={2} ml="auto" />
        <Shimmer h="12px" w="60%" ml="auto" />
      </Box>
    </Flex>
  );
}

function TradeSkeleton() {
  return (
    <VStack align="stretch" spacing={4}>
      <HStack spacing={2}>
        <Shimmer h="40px" borderRadius="full" />
        <Shimmer h="40px" borderRadius="full" />
      </HStack>
      <Shimmer h="12px" w="35%" />
      <Shimmer h="56px" borderRadius="lg" />
      <HStack spacing={2}>
        {[0, 1, 2, 3].map((i) => (
          <Shimmer key={i} h="30px" borderRadius="full" />
        ))}
      </HStack>
      <Shimmer h="88px" borderRadius="lg" />
      <Shimmer h="48px" borderRadius="full" />
    </VStack>
  );
}

function DetailsSkeleton() {
  return (
    <Panel>
      <SimpleGrid columns={{ base: 2, md: 3, lg: 6 }} spacing={5}>
        {['Market cap', 'Liquidity', 'Volume 24h', 'Holders', 'Top 10 hold', 'Circulating'].map((l) => (
          <Stat key={l} label={l} value="" loading />
        ))}
      </SimpleGrid>
      <Box mt={6} pt={5} borderTop="1px solid" borderColor={palette.border}>
        <HStack spacing={2} mb={4}>
          <Shimmer h="32px" w="110px" borderRadius="full" />
          <Shimmer h="32px" w="70px" borderRadius="full" />
          <Shimmer h="32px" w="96px" borderRadius="full" />
        </HStack>
        <Shimmer h="12px" mb={2} />
        <Shimmer h="12px" w="80%" />
      </Box>
    </Panel>
  );
}

function TokenSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const { data: trending, isLoading: trendingLoading } = useTrending();
  const go = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (isAddress(v, { strict: false })) {
      setErr('');
      setQ('');
      navigate(`/trade/${v}`);
      return;
    }
    const hit = trending?.find((t) => t.symbol.toLowerCase() === v.toLowerCase().replace(/^\$/, ''));
    if (hit) {
      setQ('');
      navigate(`/trade/${hit.address}`);
    } else setErr('Paste a token contract address (0x…)');
  };
  return (
    <Box mb={5}>
      <form onSubmit={go}>
        <InputGroup size="lg">
          <Input value={q} onChange={(e) => (setQ(e.target.value), setErr(''))} placeholder="Paste a token address (0x…)" fontFamily={fonts.mono} fontSize={{ base: 'xs', md: 'sm' }} pr="88px" />
          <InputRightElement w="80px">
            <Button size="sm" type="submit">
              Open
            </Button>
          </InputRightElement>
        </InputGroup>
      </form>
      {err && (
        <Text fontSize="xs" color={palette.danger} mt={1}>
          {err}
        </Text>
      )}
      {trendingLoading && (
        <HStack mt={3} spacing={2} overflow="hidden" pb={1}>
          <Text fontSize="xs" color={palette.faint} flexShrink={0}>
            Trending
          </Text>
          {[64, 80, 56, 72, 60, 84].map((w, i) => (
            <Shimmer key={i} h="24px" w={`${w}px`} borderRadius="md" flexShrink={0} />
          ))}
        </HStack>
      )}
      {!!trending?.length && <TrendingStrip list={trending.slice(0, 12)} onOpen={(a) => navigate(`/trade/${a}`)} />}
    </Box>
  );
}

const marquee = keyframes`
  from { transform: translate3d(0, 0, 0); }
  to { transform: translate3d(-50%, 0, 0); }
`;

function TrendChip({ t, rank, hidden, onOpen }: { t: TrendingToken; rank: number; hidden?: boolean; onOpen: (a: string) => void }) {
  const up = (t.priceChange24h ?? 0) >= 0;
  return (
    <Button
      size="sm"
      variant="outline"
      flexShrink={0}
      onClick={() => onOpen(t.address)}
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : 0}
      h="34px"
      px={3}
      gap={2}
      fontWeight={600}
      borderColor={rank <= 3 ? 'rgba(201,169,110,0.35)' : undefined}
    >
      <Text as="span" fontFamily={fonts.mono} fontSize="10px" color={rank <= 3 ? palette.gilt : palette.faint}>
        #{rank}
      </Text>
      <Text as="span">{t.symbol}</Text>
      {t.priceUsd ? (
        <Text as="span" fontFamily={fonts.numeric} fontSize="xs" color={palette.muted} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          <LiveValue value={t.priceUsd}>{fmtPrice(t.priceUsd)}</LiveValue>
        </Text>
      ) : null}
      <Text as="span" fontSize="xs" color={up ? palette.success : palette.danger} sx={{ fontVariantNumeric: 'tabular-nums' }}>
        <LiveValue value={t.priceChange24h}>
          {up ? '▲' : '▼'} {fmtPct(t.priceChange24h).replace(/^[+-]/, '')}
        </LiveValue>
      </Text>
    </Button>
  );
}

/** The most active tokens, gliding past as a ticker that pauses under the pointer. Numbers update live. */
function TrendingStrip({ list, onOpen }: { list: TrendingToken[]; onOpen: (a: string) => void }) {
  return (
    <HStack mt={3} spacing={3} align="center">
      <HStack spacing={2} flexShrink={0}>
        <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.22em" textTransform="uppercase" color={palette.faint}>
          Trending
        </Text>
        <LiveBadge display={{ base: 'none', sm: 'flex' }} />
      </HStack>
      <Box
        flex={1}
        minW={0}
        overflow="hidden"
        py={1}
        sx={{
          maskImage: 'linear-gradient(90deg, transparent, #000 4%, #000 96%, transparent)',
          '&:hover > div, &:focus-within > div': { animationPlayState: 'paused' },
          '@media (prefers-reduced-motion: reduce)': { overflowX: 'auto', '& > div': { animation: 'none' } },
        }}
      >
        <HStack spacing={2} w="max-content" animation={`${marquee} ${Math.max(30, list.length * 5)}s linear infinite`}>
          {list.map((t, i) => (
            <TrendChip key={t.address} t={t} rank={i + 1} onOpen={onOpen} />
          ))}
          {list.map((t, i) => (
            <TrendChip key={`dup-${t.address}`} t={t} rank={i + 1} hidden onOpen={onOpen} />
          ))}
        </HStack>
      </Box>
    </HStack>
  );
}

/** Tokens the market cap counts, so price × this = the market cap shown (null for native HYPE). */
function capSupply(t: TokenInfo) {
  if (t.native) return null;
  return t.circulatingSupply ?? (t.marketCapUsd && t.priceUsd ? t.marketCapUsd / t.priceUsd : t.totalSupply);
}

const compactNum = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function socialLinks(t: TokenInfo) {
  return [
    ...t.socials.websites.slice(0, 2).map((url) => ({ url, icon: FaGlobe, label: url.replace(/^https?:\/\//, '').replace(/\/$/, '') })),
    t.socials.twitter && { url: t.socials.twitter, icon: FaXTwitter, label: 'X' },
    t.socials.telegram && { url: t.socials.telegram, icon: FaTelegram, label: 'Telegram' },
    t.socials.discord && { url: t.socials.discord, icon: FaDiscord, label: 'Discord' },
  ].filter(Boolean) as { url: string; icon: typeof FaGlobe; label: string }[];
}

function TokenTitle({ t, mode }: { t: TokenInfo; mode: ChartMode }) {
  const { onCopy, hasCopied } = useClipboard(t.native ? '' : t.address);
  const up = (t.priceChange24h ?? 0) >= 0;
  const mcap = mode === 'mcap' && capSupply(t) !== null;
  const links = socialLinks(t);
  return (
    <Flex align="center" gap={4} flexWrap="wrap" mb={5}>
      <Box position="relative" flexShrink={0}>
        <Avatar src={t.image ?? undefined} name={t.symbol} size="md" bg={palette.surfaceAlt} boxShadow={`0 0 0 1px ${palette.borderStrong}, 0 8px 24px -8px rgba(91,140,255,0.5)`} />
      </Box>
      <Box minW={0}>
        <HStack spacing={2} flexWrap="wrap" rowGap={1}>
          <Text fontSize="2xl" fontWeight={700} lineHeight={1.1} letterSpacing="-0.01em">
            {t.symbol}
          </Text>
          <Text color={palette.muted} noOfLines={1}>
            {t.name}
          </Text>
          {links.length > 0 && (
            <HStack spacing={1} pl={{ base: 0, sm: 1 }}>
              {links.map((l) => (
                <Tooltip key={l.url} label={l.label} hasArrow openDelay={200}>
                  <IconButton
                    as={Link}
                    href={l.url}
                    isExternal
                    aria-label={l.label}
                    icon={<l.icon size={12} />}
                    size="xs"
                    variant="outline"
                    borderRadius="full"
                    color={palette.soft}
                    _hover={{ color: palette.text, borderColor: 'rgba(156,196,255,0.45)', transform: 'translateY(-1px)' }}
                  />
                </Tooltip>
              ))}
            </HStack>
          )}
        </HStack>
        {!t.native && (
          <HStack spacing={2} mt={1}>
            <Link href={explorerAddress(t.address)} isExternal fontFamily={fonts.mono} fontSize="xs" color={palette.moon}>
              {shortAddress(t.address)}
            </Link>
            <Button size="xs" variant="ghost" onClick={onCopy} leftIcon={<FaCopy size={10} />}>
              {hasCopied ? 'Copied' : 'Copy'}
            </Button>
          </HStack>
        )}
      </Box>
      <Box ml={{ md: 'auto' }} textAlign={{ md: 'right' }}>
        <HStack spacing={2} justify={{ md: 'flex-end' }} mb={0.5}>
          <Text {...STAT_LABEL} mb={0}>
            {mcap ? 'Market cap' : 'Price'}
          </Text>
        </HStack>
        <Text fontFamily={fonts.numeric} fontSize="3xl" lineHeight={1.1} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          <LiveValue value={mcap ? t.marketCapUsd : t.priceUsd}>{mcap ? fmtUsd(t.marketCapUsd) : fmtPrice(t.priceUsd)}</LiveValue>
        </Text>
        <Text fontSize="sm" color={up ? palette.success : palette.danger} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {up ? '▲' : '▼'} {fmtPct(t.priceChange24h).replace(/^[+-]/, '')} today
        </Text>
      </Box>
    </Flex>
  );
}

function TokenDetails({ t }: { t: TokenInfo }) {
  const burned = t.totalSupply !== null && t.circulatingSupply !== null ? t.totalSupply - t.circulatingSupply : 0;
  return (
    <Panel>
      <SimpleGrid columns={{ base: 2, md: 3, lg: 6 }} spacing={5}>
        <Stat label="Market cap" value={fmtUsd(t.marketCapUsd)} live={t.marketCapUsd} hint={t.native ? undefined : 'Price × circulating supply (total minus burned tokens)'} />
        <Stat label="Liquidity" value={fmtUsd(t.liquidityUsd)} live={t.liquidityUsd} />
        <Stat label="Volume 24h" value={fmtUsd(t.volume24hUsd)} live={t.volume24hUsd} hint="Across every Elysium pool" />
        <Stat label="Holders" value={t.holders === null ? '—' : t.holders.toLocaleString('en-US')} loading={t.partial && t.holders === null} />
        <Stat label="Top 10 hold" value={t.topHoldersPct === null ? '—' : `${t.topHoldersPct.toFixed(1)}%`} loading={t.partial && t.topHoldersPct === null} />
        <Stat
          label="Circulating"
          value={t.native ? '—' : capSupply(t) === null ? '—' : compactNum.format(capSupply(t)!)}
          hint={t.totalSupply !== null ? `Total ${compactNum.format(t.totalSupply)}${burned > 0 ? `, ${compactNum.format(burned)} burned` : ''}` : undefined}
        />
      </SimpleGrid>
      {t.description && (
        <Box mt={6} pt={5} borderTop="1px solid" borderColor={palette.border}>
          <Text {...STAT_LABEL}>About</Text>
          <Text fontSize="sm" color={palette.muted} lineHeight="1.75" noOfLines={5} maxW="80ch">
            {t.description}
          </Text>
        </Box>
      )}
      {!t.tracked && (
        <Text mt={4} fontSize="xs" color={palette.warning}>
          Market sites have not picked this token up yet, so price and holder figures may be missing. Check the contract carefully before buying.
        </Text>
      )}
    </Panel>
  );
}

export default function TradePage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { data: trending } = useTrending();
  const { data: info, isLoading, error } = useTokenInfo(token);
  const [chartMode, setChartMode] = useState<ChartMode>('price');
  useLiveToken(token);
  useLiveTrending();

  useEffect(() => {
    if (token) return;
    const first = env.tokenAddress || trending?.[0]?.address;
    if (first) navigate(`/trade/${first}`, { replace: true });
  }, [token, trending, navigate]);

  return (
    <PageShell maxW="1440px" pt={{ base: 6, md: 10 }}>
      <TokenSearch />
      {error && !info ? (
        <Panel>
          <Text color={palette.danger}>{(error as Error).message}</Text>
        </Panel>
      ) : (
        <VStack align="stretch" spacing={{ base: 4, md: 5 }}>
          <Grid templateColumns={{ base: '1fr', lg: '2fr 1fr' }} gap={{ base: 4, md: 5 }} alignItems="start">
            <GridItem minW={0}>
              <Panel>
                {info ? <TokenTitle t={info} mode={chartMode} /> : <TitleSkeleton />}
                {token ? (
                  <PriceChart token={token} mode={chartMode} onModeChange={setChartMode} supply={info ? capSupply(info) : null} />
                ) : (
                  <Shimmer h={{ base: '360px', md: '500px' }} borderRadius="lg" />
                )}
              </Panel>
            </GridItem>
            <GridItem minW={0}>
              <Panel>
                {info ? (
                  <ShieldedGate>
                    <TradePanel token={info} />
                  </ShieldedGate>
                ) : (
                  <TradeSkeleton />
                )}
              </Panel>
            </GridItem>
          </Grid>
          {info ? <TokenDetails t={info} /> : <DetailsSkeleton />}
        </VStack>
      )}
      {isLoading && <VisuallyHidden role="status">Loading token</VisuallyHidden>}
    </PageShell>
  );
}
