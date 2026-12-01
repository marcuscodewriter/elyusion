import { Box, type BoxProps } from '@chakra-ui/react';

const TICKS = Array.from({ length: 72 }, (_, i) => i);
const GLYPHS = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ', 'Ⅺ', 'Ⅻ'];

/**
 * The Elyusion seal: concentric rings, a ring of numerals, an inscribed hexagram and the shield mark.
 * Purely decorative; rings turn slowly when `animated` is on.
 */
export default function Sigil({ animated = true, detail = true, mark = true, ...rest }: { animated?: boolean; detail?: boolean; mark?: boolean } & BoxProps) {
  const spin = (cls: string) => (animated ? cls : undefined);
  return (
    <Box aria-hidden pointerEvents="none" {...rest}>
      <svg viewBox="0 0 400 400" width="100%" height="100%" fill="none">
        <defs>
          <linearGradient id="sg-line" x1="0" y1="0" x2="400" y2="400" gradientUnits="userSpaceOnUse">
            <stop stopColor="#9cc4ff" stopOpacity="0.9" />
            <stop offset="0.55" stopColor="#5b8cff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#c9a96e" stopOpacity="0.8" />
          </linearGradient>
          <radialGradient id="sg-core" cx="0.5" cy="0.5" r="0.5">
            <stop stopColor="#5b8cff" stopOpacity="0.35" />
            <stop offset="1" stopColor="#5b8cff" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="200" cy="200" r="120" fill="url(#sg-core)" className={spin('ely-breathe')} />

        {detail && (
          <g className={spin('ely-spin-slow')}>
            <circle cx="200" cy="200" r="194" stroke="url(#sg-line)" strokeOpacity="0.35" strokeWidth="0.6" />
            {TICKS.map((i) => (
              <line
                key={i}
                x1="200"
                y1={i % 6 === 0 ? 8 : 12}
                x2="200"
                y2="18"
                stroke={i % 6 === 0 ? '#c9a96e' : '#9cc4ff'}
                strokeOpacity={i % 6 === 0 ? 0.7 : 0.3}
                strokeWidth={i % 6 === 0 ? 1.2 : 0.6}
                transform={`rotate(${i * 5} 200 200)`}
              />
            ))}
          </g>
        )}

        {detail && (
          <g className={spin('ely-spin-rev')}>
            <circle cx="200" cy="200" r="160" stroke="url(#sg-line)" strokeOpacity="0.45" strokeWidth="0.8" strokeDasharray="2 6" />
            {GLYPHS.map((g, i) => (
              <text
                key={g}
                x="200"
                y="52"
                textAnchor="middle"
                fontFamily="'Cormorant Garamond', serif"
                fontSize="13"
                fill="#9cc4ff"
                fillOpacity="0.55"
                transform={`rotate(${i * 30} 200 200)`}
              >
                {g}
              </text>
            ))}
            <circle cx="200" cy="200" r="138" stroke="url(#sg-line)" strokeOpacity="0.4" strokeWidth="0.6" />
          </g>
        )}

        <g className={spin('ely-spin-mid')}>
          <polygon points="200,82 302,259 98,259" stroke="url(#sg-line)" strokeOpacity="0.55" strokeWidth="0.9" />
          <polygon points="200,318 98,141 302,141" stroke="url(#sg-line)" strokeOpacity="0.55" strokeWidth="0.9" />
          <circle cx="200" cy="82" r="3" fill="#c9a96e" fillOpacity="0.8" />
          <circle cx="200" cy="318" r="3" fill="#9cc4ff" fillOpacity="0.7" />
        </g>

        <circle cx="200" cy="200" r="102" stroke="url(#sg-line)" strokeOpacity="0.6" strokeWidth="1" />

        {mark && (
          <g transform="translate(152 148) scale(1.5)">
            <path d="M32 6 52 14v16c0 13-8.5 22.5-20 28C20.5 52.5 12 43 12 30V14L32 6Z" stroke="url(#sg-line)" strokeWidth="1.6" fill="rgba(5,10,22,0.85)" />
            <path d="M24 22h16M24 32h12M24 42h16M24 22v20" stroke="#dbe3f4" strokeOpacity="0.9" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        )}
      </svg>
    </Box>
  );
}
