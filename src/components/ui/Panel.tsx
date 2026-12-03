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
      bg="radial-gradient(120% 60% at 50% 0%, rgba(91, 140, 255, 0.06), transparent 60%), linear-gradient(180deg, rgba(14, 25, 50, 0.66), rgba(7, 13, 28, 0.6))"
      backdropFilter="blur(20px) saturate(150%)"
      borderRadius="2xl"
      p={{ base: 5, md: 7 }}
      boxShadow="0 1px 0 rgba(255,255,255,0.06) inset, 0 0 0 1px rgba(3,6,13,0.6), 0 40px 90px -45px rgba(0, 0, 0, 0.9), 0 18px 40px -30px rgba(40, 70, 160, 0.35)"
      onPointerMove={spotlight ? track : onPointerMove}
      {...props}
    />
  );
}
