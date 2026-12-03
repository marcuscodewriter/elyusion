import { extendTheme, type ThemeConfig } from '@chakra-ui/react';

// Elyusion: midnight ink, moonlit blue, a trace of antique gold.
export const palette = {
  ink: '#03060d',
  bg: '#050a16',
  surface: 'rgba(12, 21, 42, 0.55)',
  surfaceSolid: '#0a1326',
  surfaceAlt: '#0e1a33',
  border: 'rgba(140, 170, 230, 0.10)',
  borderStrong: 'rgba(140, 170, 230, 0.22)',
  primary: '#5b8cff',
  primaryDeep: '#3a63e0',
  moon: '#9cc4ff',
  accent: '#7dd3fc',
  gilt: '#c9a96e',
  text: '#dbe3f4',
  soft: '#c3cde3',
  muted: '#8a98b8',
  faint: '#56637f',
  success: '#5fd3a0',
  danger: '#f2797b',
  warning: '#e6b45c',
} as const;

export const fonts = {
  display: `'Cormorant Garamond', 'Cormorant', Georgia, 'Times New Roman', serif`,
  body: `'Manrope', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`,
  mono: `'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, monospace`,
  /** Balances and amounts: geometric, slightly round and heavy, with tabular figures. */
  numeric: `'Outfit', 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`,
};

const config: ThemeConfig = { initialColorMode: 'dark', useSystemColorMode: false };

const blueScale = {
  50: '#eef3ff',
  100: '#dbe6ff',
  200: '#b4cbff',
  300: '#9cc4ff',
  400: '#7aa6ff',
  500: '#5b8cff',
  600: '#4a77f0',
  700: '#3a63e0',
  800: '#22377a',
  900: '#0a1326',
};

const focusRing = `0 0 0 1px ${palette.primary}, 0 0 0 4px rgba(91, 140, 255, 0.15)`;

const field = {
  bg: 'rgba(4, 8, 18, 0.6)',
  boxShadow: '0 1px 0 rgba(255,255,255,0.03), 0 1px 2px rgba(0,0,0,0.4) inset',
  border: '1px solid',
  borderColor: palette.border,
  borderRadius: 'xl',
  color: palette.text,
  transition: 'border-color .25s ease, box-shadow .25s ease, background .25s ease',
  _hover: { borderColor: palette.borderStrong },
  _focusVisible: { borderColor: palette.primary, boxShadow: focusRing, bg: 'rgba(4, 8, 18, 0.75)' },
  _placeholder: { color: palette.faint },
};

const theme = extendTheme({
  config,
  colors: {
    brand: { primary: palette.primary, accent: palette.accent, secondary: palette.moon, background: palette.bg, surface: palette.surfaceSolid, border: palette.border, gilt: palette.gilt },
    blue: blueScale,
    // Chakra's "purple" scheme is remapped to blue so any colorScheme="purple" stays on-brand.
    purple: blueScale,
    gray: {
      50: '#f3f6fc',
      100: '#dbe3f4',
      200: '#c3cde3',
      300: '#a3b0cc',
      400: '#8a98b8',
      500: '#56637f',
      600: '#34405a',
      700: '#1a2440',
      800: '#0a1326',
      900: '#050a16',
    },
  },
  fonts: { heading: fonts.display, body: fonts.body, mono: fonts.mono },
  radii: { lg: '14px', xl: '18px', '2xl': '24px' },
  styles: {
    global: {
      body: { bg: palette.ink, color: palette.text, fontFeatureSettings: '"ss01", "cv11"' },
      '*::placeholder': { color: palette.faint },
      '*, *::before, &::after': { borderColor: palette.border },
      a: { transition: 'color .2s ease' },
    },
  },
  components: {
    Heading: {
      baseStyle: { fontWeight: 500, letterSpacing: '-0.01em', color: palette.text },
    },
    Button: {
      baseStyle: {
        fontFamily: fonts.body,
        fontWeight: 600,
        borderRadius: 'full',
        letterSpacing: '0.01em',
        transition: 'transform .25s cubic-bezier(.2,.8,.2,1), box-shadow .3s ease, background .3s ease, border-color .3s ease, color .2s ease',
        _focusVisible: { boxShadow: focusRing },
      },
      sizes: {
        lg: { h: 14, px: 8, fontSize: 'md' },
        md: { h: '44px', px: 6 },
      },
      variants: {
        solid: {
          position: 'relative',
          overflow: 'hidden',
          color: 'white',
          bg: `linear-gradient(135deg, ${palette.primary} 0%, ${palette.primaryDeep} 100%)`,
          boxShadow: '0 1px 0 rgba(255,255,255,0.18) inset, 0 8px 28px -10px rgba(91, 140, 255, 0.7)',
          _before: {
            content: '""',
            position: 'absolute',
            top: 0,
            left: '-120%',
            w: '60%',
            h: '100%',
            bg: 'linear-gradient(100deg, transparent, rgba(255,255,255,0.28), transparent)',
            transform: 'skewX(-20deg)',
            transition: 'left .7s ease',
          },
          _hover: {
            bg: `linear-gradient(135deg, #6a97ff 0%, ${palette.primary} 100%)`,
            transform: 'translateY(-1px)',
            boxShadow: '0 1px 0 rgba(255,255,255,0.22) inset, 0 14px 36px -10px rgba(91, 140, 255, 0.85)',
            _before: { left: '160%' },
            _disabled: { bg: `linear-gradient(135deg, ${palette.primary} 0%, ${palette.primaryDeep} 100%)`, transform: 'none', boxShadow: 'none' },
          },
          _active: { transform: 'translateY(0) scale(.99)' },
        },
        outline: {
          border: '1px solid',
          borderColor: palette.borderStrong,
          color: palette.text,
          bg: 'rgba(10, 19, 38, 0.35)',
          backdropFilter: 'blur(8px)',
          _hover: { bg: 'rgba(91, 140, 255, 0.10)', borderColor: 'rgba(156, 196, 255, 0.45)', transform: 'translateY(-1px)' },
          _active: { bg: 'rgba(91, 140, 255, 0.16)' },
        },
        ghost: { color: palette.soft, _hover: { bg: 'rgba(156, 196, 255, 0.08)', color: palette.text }, _active: { bg: 'rgba(156, 196, 255, 0.12)' } },
        subtle: {
          bg: 'rgba(91, 140, 255, 0.10)',
          color: palette.moon,
          border: '1px solid rgba(91, 140, 255, 0.22)',
          _hover: { bg: 'rgba(91, 140, 255, 0.18)', borderColor: 'rgba(156, 196, 255, 0.4)' },
        },
      },
      defaultProps: { variant: 'solid' },
    },
    Input: {
      variants: { outline: { field } },
      sizes: { md: { field: { h: 12, px: 4 } } },
    },
    NumberInput: { variants: { outline: { field } } },
    Textarea: { variants: { outline: field } },
    Select: { variants: { outline: { field } } },
    FormLabel: {
      baseStyle: { fontFamily: fonts.mono, fontSize: '11px !important', letterSpacing: '0.12em', textTransform: 'uppercase', color: palette.muted, fontWeight: 500, mb: 2 },
    },
    Tabs: {
      variants: {
        elyu: {
          tablist: { p: 1, gap: 1, bg: 'rgba(4, 8, 18, 0.55)', border: '1px solid', borderColor: palette.border, borderRadius: 'full' },
          tab: {
            position: 'relative',
            borderRadius: 'full',
            color: palette.muted,
            fontWeight: 600,
            fontSize: 'sm',
            py: 2,
            transition: 'color .25s ease, background .3s ease',
            _selected: {
              color: palette.text,
              bg: 'linear-gradient(180deg, rgba(91, 140, 255, 0.24), rgba(58, 99, 224, 0.14))',
              boxShadow: '0 0 0 1px rgba(156,196,255,0.28) inset, 0 1px 0 rgba(255,255,255,0.08) inset, 0 6px 18px -8px rgba(91,140,255,0.55)',
            },
            _hover: { color: palette.text },
          },
          tabpanel: { px: 0, pt: 6 },
        },
      },
    },
    Switch: {
      baseStyle: {
        track: { bg: 'rgba(140,170,230,0.18)', _checked: { bg: palette.primary } },
      },
    },
    Alert: {
      variants: {
        subtle: (props: { status?: string }) => {
          const c = { warning: '230, 180, 92', error: '242, 121, 123', success: '95, 211, 160', info: '91, 140, 255' }[props.status ?? 'info'] ?? '91, 140, 255';
          return {
            container: { bg: `rgba(${c}, 0.07)`, border: '1px solid', borderColor: `rgba(${c}, 0.25)`, borderRadius: 'xl', color: palette.soft },
            icon: { color: `rgb(${c})` },
          };
        },
      },
    },
    Menu: {
      baseStyle: {
        list: { bg: 'rgba(8, 15, 31, 0.92)', backdropFilter: 'blur(18px)', borderColor: palette.border, borderRadius: 'xl', boxShadow: '0 30px 60px -20px rgba(0,0,0,0.7)', py: 2 },
        item: { bg: 'transparent', color: palette.soft, _hover: { bg: 'rgba(156,196,255,0.08)', color: palette.text }, _focus: { bg: 'rgba(156,196,255,0.08)' } },
      },
    },
    Drawer: { baseStyle: { dialog: { bg: 'rgba(5, 10, 22, 0.96)', backdropFilter: 'blur(20px)' }, overlay: { bg: 'rgba(2, 4, 10, 0.7)', backdropFilter: 'blur(4px)' } } },
    Modal: { baseStyle: { dialog: { bg: palette.surfaceSolid, border: '1px solid', borderColor: palette.border, borderRadius: '2xl' } } },
    Tooltip: { baseStyle: { bg: '#0e1a33', color: palette.soft, border: '1px solid', borderColor: palette.borderStrong, borderRadius: 'md', px: 3, py: 2, fontSize: 'xs', '--popper-arrow-bg': '#0e1a33' } },
    Popover: { baseStyle: { content: { bg: palette.surfaceSolid, borderColor: palette.border } } },
    Code: { baseStyle: { fontFamily: fonts.mono, bg: 'rgba(91,140,255,0.10)', color: palette.moon, borderRadius: 'md', px: 1.5 } },
    Progress: { baseStyle: { track: { bg: palette.border } } },
    Divider: { baseStyle: { borderColor: palette.border, opacity: 1 } },
  },
});

export default theme;
