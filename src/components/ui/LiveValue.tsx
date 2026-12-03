import { useEffect, useRef, useState } from 'react';
import { Box, type BoxProps } from '@chakra-ui/react';
import { keyframes } from '@emotion/react';

const flashUp = keyframes`
  0% { color: #7ff0bf; text-shadow: 0 0 18px rgba(95, 211, 160, 0.65); background-color: rgba(95, 211, 160, 0.14); }
  100% { text-shadow: 0 0 0 transparent; background-color: transparent; }
`;
const flashDown = keyframes`
  0% { color: #ff9a9c; text-shadow: 0 0 18px rgba(242, 121, 123, 0.65); background-color: rgba(242, 121, 123, 0.14); }
  100% { text-shadow: 0 0 0 transparent; background-color: transparent; }
`;

/** Renders its children and flashes green or red whenever `value` goes up or down. */
export default function LiveValue({ value, children, ...props }: BoxProps & { value: number | null | undefined }) {
  const prev = useRef(value);
  const [flash, setFlash] = useState<{ up: boolean; n: number }>();
  useEffect(() => {
    const before = prev.current;
    prev.current = value;
    if (value === null || value === undefined || before === null || before === undefined || value === before) return;
    setFlash((f) => ({ up: value > before, n: (f?.n ?? 0) + 1 }));
  }, [value]);
  return (
    <Box
      as="span"
      key={flash?.n ?? 0}
      display="inline-block"
      borderRadius="md"
      px="0.15em"
      mx="-0.15em"
      animation={flash ? `${flash.up ? flashUp : flashDown} 1.1s cubic-bezier(.2,.8,.2,1)` : undefined}
      {...props}
    >
      {children}
    </Box>
  );
}
