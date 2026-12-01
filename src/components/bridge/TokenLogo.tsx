import { useState } from 'react';
import { Box, Center, Image, type BoxProps } from '@chakra-ui/react';
import { fonts, palette } from '../../theme';

function Fallback({ label, size }: { label: string; size: number }) {
  return (
    <Center
      w={`${size}px`}
      h={`${size}px`}
      borderRadius="full"
      bg="linear-gradient(140deg, #1d3570, #0c1730)"
      border="1px solid"
      borderColor={palette.borderStrong}
      color={palette.moon}
      fontFamily={fonts.display}
      fontSize={`${Math.round(size * 0.46)}px`}
      fontWeight={600}
    >
      {label.slice(0, 1).toUpperCase() || '?'}
    </Center>
  );
}

export function RoundImage({ src, label, size = 32, ...rest }: { src?: string; label: string; size?: number } & Omit<BoxProps, 'children'>) {
  const [broken, setBroken] = useState(false);
  return (
    <Box w={`${size}px`} h={`${size}px`} flexShrink={0} {...rest}>
      {src && !broken ? (
        <Image src={src} alt={label} w="full" h="full" borderRadius="full" objectFit="cover" bg={palette.surfaceSolid} onError={() => setBroken(true)} loading="lazy" />
      ) : (
        <Fallback label={label} size={size} />
      )}
    </Box>
  );
}

/** Token logo with a small chain badge in the corner. */
export default function TokenLogo({ logo, symbol, chainIcon, chainName, size = 36 }: { logo?: string; symbol: string; chainIcon?: string; chainName?: string; size?: number }) {
  const badge = Math.max(14, Math.round(size * 0.42));
  return (
    <Box position="relative" w={`${size}px`} h={`${size}px`} flexShrink={0}>
      <RoundImage src={logo} label={symbol} size={size} />
      {chainName && (
        <RoundImage
          src={chainIcon}
          label={chainName}
          size={badge}
          position="absolute"
          right={`-${Math.round(badge * 0.2)}px`}
          bottom={`-${Math.round(badge * 0.15)}px`}
          borderRadius="full"
          boxShadow={`0 0 0 2px ${palette.surfaceSolid}`}
        />
      )}
    </Box>
  );
}
