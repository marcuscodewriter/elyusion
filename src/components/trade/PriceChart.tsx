import { useEffect, useRef, useState } from 'react';
import { Box, Button, Center, HStack, Spinner, Text } from '@chakra-ui/react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import Shimmer from '../ui/Shimmer';
import LiveBadge from '../ui/LiveBadge';
import { subscribeTick } from '../../lib/live';
import { FRAMES, fmtUsd, useCandles, type Frame } from '../../lib/tokens';
import { fonts, palette } from '../../theme';

export type ChartMode = 'price' | 'mcap';

const UP = '#4fd1a5';
const DOWN = '#f2797b';
const UP_VOL = 'rgba(79,209,165,0.32)';
const DOWN_VOL = 'rgba(242,121,123,0.32)';
const FRAME_SECONDS: Record<Frame, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3_600, '4h': 14_400, '1d': 86_400 };

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

const toCandle = (b: Bar, k: number): CandlestickData => ({ time: b.time as UTCTimestamp, open: b.open * k, high: b.high * k, low: b.low * k, close: b.close * k });
const toVolume = (b: Bar) => ({ time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? UP_VOL : DOWN_VOL });

function precisionFor(price: number) {
  if (!price || price >= 1) return 4;
  return Math.min(12, Math.max(4, Math.ceil(-Math.log10(price)) + 3));
}

/**
 * Candlestick chart (USD) of the pool the token's price comes from, with volume underneath. The newest candle
 * follows the live feed tick by tick. In market cap mode every candle is multiplied by `supply` (the same
 * circulating supply the page's market cap uses), so the chart and the figures above it always agree.
 */
export default function PriceChart({
  token,
  height = { base: '320px', md: '460px' },
  mode = 'price',
  onModeChange,
  supply,
}: {
  token: string;
  height?: string | Record<string, string>;
  mode?: ChartMode;
  onModeChange?: (m: ChartMode) => void;
  supply?: number | null;
}) {
  const [frame, setFrame] = useState<Frame>('15m');
  const { data, isLoading, isPlaceholderData, isFetching, error } = useCandles(token, frame);
  const canMcap = !!onModeChange && !!supply && supply > 0;
  const scale = mode === 'mcap' && canMcap ? supply : 1;
  const bucket = data?.bucket ?? FRAME_SECONDS[frame];

  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi>();
  const candles = useRef<ISeriesApi<'Candlestick'>>();
  const volume = useRef<ISeriesApi<'Histogram'>>();
  const lastBar = useRef<Bar>();
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8a98b8', fontFamily: fonts.mono, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(156,196,255,0.04)' }, horzLines: { color: 'rgba(156,196,255,0.05)' } },
      rightPriceScale: { borderColor: 'rgba(156,196,255,0.10)', scaleMargins: { top: 0.08, bottom: 0.22 } },
      timeScale: { borderColor: 'rgba(156,196,255,0.10)', timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(156,196,255,0.35)', style: LineStyle.Dashed, labelBackgroundColor: '#1a2a52' },
        horzLine: { color: 'rgba(156,196,255,0.35)', style: LineStyle.Dashed, labelBackgroundColor: '#1a2a52' },
      },
    });
    candles.current = c.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      borderVisible: false,
      wickUpColor: UP,
      wickDownColor: DOWN,
      priceLineStyle: LineStyle.Dotted,
      priceLineWidth: 1,
    });
    volume.current = c.addSeries(HistogramSeries, { priceScaleId: '', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    volume.current.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = undefined;
    };
  }, []);

  useEffect(() => {
    const list = data?.candles ?? [];
    if (!candles.current || !volume.current) return;
    if (scale === 1) {
      const precision = precisionFor(list.at(-1)?.[4] ?? 0);
      candles.current.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });
    } else {
      candles.current.applyOptions({ priceFormat: { type: 'custom', formatter: (v: number) => fmtUsd(v), minMove: 0.01 } });
    }
    const bars: Bar[] = list.map(([time, open, high, low, close, vol]) => ({ time, open, high, low, close, volume: vol }));
    candles.current.setData(bars.map((b) => toCandle(b, scale)));
    volume.current.setData(bars.map(toVolume));
    lastBar.current = bars.at(-1);
    candles.current.priceScale().applyOptions({ autoScale: true });
  }, [data, scale]);

  // live ticks move the newest candle, or open the next one when its time comes
  useEffect(
    () =>
      subscribeTick(token, (t) => {
        const prev = lastBar.current;
        const price = t.priceUsd;
        if (!prev || !price || !candles.current || !volume.current) return;
        const now = Math.floor(t.updatedAt / 1000);
        const start = now - (now % bucket);
        if (start < prev.time) return;
        const bar: Bar =
          start === prev.time
            ? { ...prev, high: Math.max(prev.high, price), low: Math.min(prev.low, price), close: price }
            : { time: start, open: prev.close, high: Math.max(prev.close, price), low: Math.min(prev.close, price), close: price, volume: 0 };
        lastBar.current = bar;
        candles.current.update(toCandle(bar, scaleRef.current));
        volume.current.update(toVolume(bar));
      }),
    [token, bucket],
  );

  useEffect(() => {
    chart.current?.timeScale().fitContent();
  }, [frame, token, data?.pool]);

  const loading = isLoading || (isFetching && !data);
  const empty = !loading && !error && (data?.candles.length ?? 0) === 0;
  return (
    <Box>
      <HStack spacing={1} mb={3} flexWrap="wrap" rowGap={2}>
        <HStack spacing={0.5} p="2px" borderRadius="full" bg="rgba(4, 8, 18, 0.5)" border="1px solid" borderColor={palette.border}>
          {FRAMES.map((f) => (
            <Button
              key={f}
              size="xs"
              variant={f === frame ? 'solid' : 'ghost'}
              onClick={() => setFrame(f)}
              fontFamily={fonts.mono}
              minW={{ base: '36px', md: '40px' }}
              borderRadius="full"
              aria-pressed={f === frame}
            >
              {f}
            </Button>
          ))}
        </HStack>
        {isPlaceholderData && isFetching ? <Spinner size="xs" color={palette.moon} ml={2} /> : <LiveBadge ml={2} />}
        {canMcap && (
          <HStack spacing={0.5} ml="auto" p="2px" borderRadius="full" bg="rgba(4, 8, 18, 0.5)" border="1px solid" borderColor={palette.border} role="group" aria-label="Chart values">
            {(['price', 'mcap'] as const).map((m) => (
              <Button key={m} size="xs" variant={m === mode ? 'solid' : 'ghost'} onClick={() => onModeChange?.(m)} aria-pressed={m === mode} fontFamily={fonts.mono} borderRadius="full">
                {m === 'price' ? 'Price' : 'MCap'}
              </Button>
            ))}
          </HStack>
        )}
      </HStack>
      <Box position="relative" h={height}>
        <Box ref={el} position="absolute" inset={0} />
        {loading && (
          <Box position="absolute" inset={0} pointerEvents="none">
            <Shimmer h="100%" borderRadius="lg" />
            <Center position="absolute" inset={0}>
              <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.3em" textTransform="uppercase" color={palette.faint}>
                Loading chart
              </Text>
            </Center>
          </Box>
        )}
        {!loading && (empty || error) && (
          <Center position="absolute" inset={0} pointerEvents="none">
            <Text fontSize="sm" color={palette.faint} textAlign="center" px={6}>
              {error ? `${(error as Error & { response?: { data?: { error?: string } } }).response?.data?.error ?? 'The chart could not load.'} It will retry on its own.` : 'No price history yet. New tokens show up here once they have traded for a while.'}
            </Text>
          </Center>
        )}
      </Box>
    </Box>
  );
}
