import { Box, HStack, Text, type BoxProps, type TextProps } from '@chakra-ui/react';
import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';
import { fonts, palette } from '../../theme';

const MotionBox = motion(Box);
const ease = [0.22, 1, 0.36, 1] as const;

/** Fades content up out of a soft blur when it scrolls into view. */
export function Reveal({ children, delay = 0, y = 18, ...rest }: { children: ReactNode; delay?: number; y?: number } & Omit<BoxProps, 'transition'>) {
  const reduce = useReducedMotion();
  return (
    <MotionBox
      initial={reduce ? false : { opacity: 0, y, filter: 'blur(6px)' }}
      whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.9, delay, ease }}
      {...rest}
    >
      {children}
    </MotionBox>
  );
}

/** Reveals a line of text word by word. */
export function WordReveal({ text, delay = 0, stagger = 0.08 }: { text: string; delay?: number; stagger?: number }) {
  const reduce = useReducedMotion();
  return (
    <>
      {text.split(' ').map((w, i, all) => (
        <Box as="span" key={`${w}-${i}`} display="inline-block" overflow="hidden" verticalAlign="top" pb="0.08em">
          <MotionBox
            as="span"
            display="inline-block"
            initial={reduce ? false : { y: '105%', opacity: 0 }}
            animate={{ y: '0%', opacity: 1 }}
            transition={{ duration: 1, delay: delay + i * stagger, ease }}
          >
            {w}
            {i < all.length - 1 ? '\u00a0' : ''}
          </MotionBox>
        </Box>
      ))}
    </>
  );
}

/** Small mono label with a gilt rule, used above section titles: "§ II  The Vault". */
export function Eyebrow({ mark, children, center, ...rest }: { mark?: string; children: ReactNode; center?: boolean } & TextProps) {
  return (
    <HStack spacing={3} justify={center ? 'center' : 'flex-start'} mb={4}>
      <Box h="1px" w="28px" bg={`linear-gradient(90deg, transparent, ${palette.gilt})`} />
      <Text fontFamily={fonts.mono} fontSize="11px" letterSpacing="0.28em" textTransform="uppercase" color={palette.muted} {...rest}>
        {mark && (
          <Text as="span" color={palette.gilt} mr={3}>
            {mark}
          </Text>
        )}
        {children}
      </Text>
      <Box h="1px" w="28px" bg={`linear-gradient(90deg, ${palette.gilt}, transparent)`} display={center ? 'block' : 'none'} />
    </HStack>
  );
}
