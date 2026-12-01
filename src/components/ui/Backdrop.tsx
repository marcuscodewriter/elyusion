import { Box } from '@chakra-ui/react';
import { useEffect } from 'react';

/** Fixed atmosphere behind every page: aurora, stars, faint geometry, grain and a cursor lantern. */
export default function Backdrop() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        document.documentElement.style.setProperty('--mx', `${e.clientX}px`);
        document.documentElement.style.setProperty('--my', `${e.clientY}px`);
      });
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <>
      <Box position="fixed" inset={0} zIndex={0} pointerEvents="none" overflow="hidden" bg="radial-gradient(120% 80% at 50% -10%, #0b1734 0%, #050a16 45%, #03060d 100%)">
        <div className="ely-aurora a1" />
        <div className="ely-aurora a2" />
        <div className="ely-aurora a3" />
        <div className="ely-stars" />
        <div className="ely-stars layer-2" />
        <Box
          position="absolute"
          inset={0}
          opacity={0.035}
          backgroundImage="linear-gradient(rgba(156,196,255,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(156,196,255,0.6) 1px, transparent 1px)"
          backgroundSize="88px 88px"
          sx={{ maskImage: 'radial-gradient(ellipse 70% 60% at 50% 30%, #000 30%, transparent 75%)' }}
        />
        <Box position="absolute" inset={0} bg="radial-gradient(ellipse at center, transparent 55%, rgba(2,4,10,0.75) 100%)" />
      </Box>
      <div className="ely-lantern" />
      <div className="ely-grain" />
    </>
  );
}
