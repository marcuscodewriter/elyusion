import { Suspense, lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import ScrollToTop from './components/ScrollToTop';
import ErrorBoundary from './components/ErrorBoundary';
import { LoadingSpinner } from './components/ui/LoadingSpinner';

const HomePage = lazy(() => import('./pages/HomePage'));
const ElyusionPage = lazy(() => import('./pages/ElyusionPage'));
const BridgePage = lazy(() => import('./pages/BridgePage'));
const BridgeTxPage = lazy(() => import('./pages/BridgeTxPage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'));
const TermsOfServicePage = lazy(() => import('./pages/TermsOfServicePage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));

export default function App() {
  return (
    <ErrorBoundary>
      <ScrollToTop />
      <Suspense fallback={<LoadingSpinner message="Loading…" />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          {['/vault', '/swap', '/transfer', '/stealth'].map((p) => (
            <Route key={p} path={p} element={<ElyusionPage />} />
          ))}
          <Route path="/bridge" element={<BridgePage />} />
          <Route path="/bridge/tx/:id" element={<BridgeTxPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/docs/:slug" element={<DocsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/tos" element={<TermsOfServicePage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
