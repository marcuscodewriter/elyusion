import { Box, Heading, Text } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { palette } from '../../theme';
import { Eyebrow, Reveal, WordReveal } from './Reveal';

export default function PageHeading({ title, subtitle, eyebrow, mark, children }: { title: string; subtitle?: ReactNode; eyebrow?: string; mark?: string; children?: ReactNode }) {
  return (
    <Box mb={{ base: 8, md: 12 }} textAlign="center">
      {eyebrow && (
        <Reveal>
          <Eyebrow mark={mark} center>
            {eyebrow}
          </Eyebrow>
        </Reveal>
      )}
      <Heading as="h1" fontSize={{ base: '4xl', md: '6xl' }} lineHeight="1.05" fontWeight={500} mb={4}>
        <WordReveal text={title} />
      </Heading>
      {subtitle && (
        <Reveal delay={0.25}>
          <Text color={palette.muted} maxW="640px" mx="auto" fontSize={{ base: 'md', md: 'lg' }} lineHeight="1.7">
            {subtitle}
          </Text>
        </Reveal>
      )}
      {children}
    </Box>
  );
}
