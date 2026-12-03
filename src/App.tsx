import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { flushNotices } from './lib/stealthNotices';
import ScrollToTop from './components/ScrollToTop';
import ErrorBoundary from './components/ErrorBoundary';
import { LoadingSpinner } from './components/ui/LoadingSpinner';

const pages = {
  home: () => import('./pages/HomePage'),
  vault: () => import('./pages/ElyusionPage'),
  bridge: () => import('./pages/BridgePage'),
  bridgeTx: () => import('./pages/BridgeTxPage'),
  docs: () => import('./pages/DocsPage'),
  trade: () => import('./pages/TradePage'),
  analytics: () => import('./pages/AnalyticsPage'),
  tos: () => import('./pages/TermsOfServicePage'),
  privacy: () => import('./pages/PrivacyPage'),
};
const HomePage = lazy(pages.home);
const ElyusionPage = lazy(pages.vault);
const BridgePage = lazy(pages.bridge);
const BridgeTxPage = lazy(pages.bridgeTx);
const DocsPage = lazy(pages.docs);
const TradePage = lazy(pages.trade);
const AnalyticsPage = lazy(pages.analytics);
const TermsOfServicePage = lazy(pages.tos);
const PrivacyPage = lazy(pages.privacy);

// Fetch the main sections in the background once the first page is up, so switching sections never shows a blank frame.
function preloadPages() {
  const run = () => [pages.vault, pages.trade, pages.bridge, pages.analytics, pages.docs, pages.home].forEach((load) => void load().catch(() => undefined));
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 2500);
}

export default function App() {
  // Retry any stealth payment notice left waiting from an earlier visit, whatever page this one starts on.
  useEffect(() => {
    preloadPages();
  }, []);
  useEffect(() => {
    void flushNotices();
    const t = setInterval(() => void flushNotices(), 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <ErrorBoundary>
      <ScrollToTop />
      <Suspense fallback={<LoadingSpinner message="Loading…" />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/vault" element={<ElyusionPage />} />
          <Route path="/transfer" element={<Navigate to="/vault?tab=send" replace />} />
          <Route path="/stealth" element={<Navigate to="/vault?tab=receive" replace />} />
          <Route path="/trade" element={<TradePage />} />
          <Route path="/trade/:token" element={<TradePage />} />
          <Route path="/swap" element={<Navigate to="/trade" replace />} />
          <Route path="/bridge" element={<BridgePage />} />
          <Route path="/bridge/tx/:id" element={<BridgeTxPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/docs/:slug" element={<DocsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/about" element={<Navigate to="/docs/about" replace />} />
          <Route path="/tos" element={<TermsOfServicePage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
