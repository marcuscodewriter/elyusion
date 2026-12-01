import { Box, type BoxProps } from '@chakra-ui/react';
import type { PointerEvent } from 'react';

/** Glass card with a hairline gradient edge. `spotlight` adds a soft glow that follows the pointer. */
export default function Panel({ spotlight = false, className, onPointerMove, ...props }: BoxProps & { spotlight?: boolean }) {
  const track = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--sx', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--sy', `${e.clientY - r.top}px`);
    onPointerMove?.(e);
  };
  return (
    <Box
      className={['ely-glass', spotlight ? 'ely-spot' : '', className].filter(Boolean).join(' ')}
      bg="linear-gradient(180deg, rgba(14, 25, 50, 0.62), rgba(8, 15, 31, 0.55))"
      backdropFilter="blur(18px) saturate(140%)"
      borderRadius="2xl"
      p={{ base: 5, md: 7 }}
      boxShadow="0 1px 0 rgba(255,255,255,0.04) inset, 0 30px 80px -40px rgba(0, 0, 0, 0.8)"
      onPointerMove={spotlight ? track : onPointerMove}
      {...props}
    />
  );
}
