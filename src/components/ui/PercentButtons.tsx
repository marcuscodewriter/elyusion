import { Button, HStack, type StackProps } from '@chakra-ui/react';
import { palette } from '../../theme';

const STEPS = [10, 25, 50, 100] as const;

/** 10% · 25% · 50% · Max quick-fill pills. */
export default function PercentButtons({ onPick, isDisabled, ...rest }: { onPick: (pct: number) => void; isDisabled?: boolean } & StackProps) {
  return (
    <HStack spacing={1} {...rest}>
      {STEPS.map((p) => (
        <Button
          key={p}
          size="xs"
          h="22px"
          minW={0}
          px={p === 100 ? 2 : 1.5}
          borderRadius="full"
          variant="unstyled"
          display="inline-flex"
          alignItems="center"
          justifyContent="center"
          fontSize="10px"
          fontWeight={600}
          letterSpacing="0.06em"
          border="1px solid"
          borderColor={p === 100 ? 'rgba(212, 175, 105, 0.45)' : palette.border}
          color={p === 100 ? palette.gilt : palette.muted}
          bg="rgba(14, 26, 51, 0.6)"
          _hover={{ color: palette.text, borderColor: palette.borderStrong }}
          isDisabled={isDisabled}
          onClick={() => onPick(p)}
        >
          {p === 100 ? 'MAX' : `${p}%`}
        </Button>
      ))}
    </HStack>
  );
}
