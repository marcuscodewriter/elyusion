import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const ScrollToTop = () => {
  const { pathname } = useLocation();
  const previousPathnameRef = useRef<string>('');

  useLayoutEffect(() => {
    const previousPathname = previousPathnameRef.current;
    const currentPathname = pathname;
    
    // Update the ref with current pathname for next comparison
    previousPathnameRef.current = currentPathname;
    
    // Check if both paths are app (tab) routes
    const isAppRoute = (path: string) => ['/vault', '/swap', '/transfer', '/stealth'].some((p) => path.startsWith(p));
    const isPreviousApp = isAppRoute(previousPathname);
    const isCurrentApp = isAppRoute(currentPathname);
    
    // Don't scroll to top if navigating between tabs
    if (isPreviousApp && isCurrentApp) {
      return;
    }
    
    // Multiple approaches to ensure scroll works
    const scrollToTop = () => {
      // Method 1: Standard window.scrollTo with instant behavior
      try {
        window.scrollTo({
          top: 0,
          left: 0,
          behavior: 'instant'
        });
      } catch (e) {
        // console.warn('Method 1 failed:', e);
      }
      
      // Method 2: Direct window.scrollTo with coordinates
      try {
        window.scrollTo(0, 0);
      } catch (e) {
        // console.warn('Method 2 failed:', e);
      }
      
      // Method 3: Document element scroll
      try {
        if (document.documentElement) {
          document.documentElement.scrollTop = 0;
          document.documentElement.scrollLeft = 0;
        }
      } catch (e) {
        // console.warn('Method 3 failed:', e);
      }
      
      // Method 4: Body scroll
      try {
        if (document.body) {
          document.body.scrollTop = 0;
          document.body.scrollLeft = 0;
        }
      } catch (e) {
        // console.warn('Method 4 failed:', e);
      }
      
      // Method 5: Find and scroll any scrollable containers
      try {
        const scrollableElements = document.querySelectorAll('[data-scroll-container], .chakra-portal, main, #root');
        scrollableElements.forEach(element => {
          if (element instanceof HTMLElement) {
            element.scrollTop = 0;
            element.scrollLeft = 0;
          }
        });
      } catch (e) {
        // console.warn('Method 5 failed:', e);
      }
      
      // console.log('Current scroll position after reset:', window.pageYOffset || document.documentElement.scrollTop);
    };

    // Execute immediately
    scrollToTop();
    
    // Also execute after small delays to handle async rendering and animations
    const timeoutId1 = setTimeout(scrollToTop, 10);
    const timeoutId2 = setTimeout(scrollToTop, 100);
    
    // console.log('ScrollToTop executed for pathname:', pathname);
    
    return () => {
      clearTimeout(timeoutId1);
      clearTimeout(timeoutId2);
    };
  }, [pathname]);

  return null;
};

export default ScrollToTop; 