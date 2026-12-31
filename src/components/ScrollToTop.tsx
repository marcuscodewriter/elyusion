import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const APP_ROUTES = ['/vault', '/transfer', '/stealth'];
const isAppRoute = (path: string) => APP_ROUTES.some((p) => path.startsWith(p));

function resetScroll() {
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  document
    .querySelectorAll<HTMLElement>('[data-scroll-container], .chakra-portal, main, #root')
    .forEach((el) => {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    });
}

const ScrollToTop = () => {
  const { pathname } = useLocation();
  const previousPathnameRef = useRef('');

  useLayoutEffect(() => {
    const previous = previousPathnameRef.current;
    previousPathnameRef.current = pathname;

    // Switching tabs inside the app keeps the scroll position.
    if (isAppRoute(previous) && isAppRoute(pathname)) return;

    resetScroll();
    // Page transitions and lazy content can restore scroll after the first reset.
    const timers = [setTimeout(resetScroll, 10), setTimeout(resetScroll, 100)];
    return () => timers.forEach(clearTimeout);
  }, [pathname]);

  return null;
};

export default ScrollToTop;
