import { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CircleNotch } from '@phosphor-icons/react';
import { WonderToaster } from '@/components/common/WonderToaster';
import { ScrollToTop } from '@/components/common/ScrollToTop';
import { BrandLogo } from '@/components/common/BrandLogo';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { LandingPage } from '@/pages/LandingPage';
import { SignInPage } from '@/pages/auth/SignInPage';
import { SignUpPage } from '@/pages/auth/SignUpPage';

const ForgotPasswordPage = lazy(() =>
  import('@/pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage }))
);
const VerifyOtpPage = lazy(() =>
  import('@/pages/auth/VerifyOtpPage').then((m) => ({ default: m.VerifyOtpPage }))
);
const ResetPasswordPage = lazy(() =>
  import('@/pages/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const OnboardingPage = lazy(() =>
  import('@/pages/onboarding/OnboardingPage').then((m) => ({ default: m.OnboardingPage }))
);
const StudioPage = lazy(() =>
  import('@/pages/studio/StudioPage').then((m) => ({ default: m.StudioPage }))
);
const SettingsPage = lazy(() =>
  import('@/pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const LegalPage = lazy(() =>
  import('@/pages/legal/LegalPage').then((m) => ({ default: m.LegalPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[100dvh] bg-white text-ink font-display flex flex-col items-center justify-center gap-4 px-6">
      <BrandLogo size="sm" />
      <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.14em] text-ink-secondary">
        <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin text-ink" />
        <span>Loading workspace…</span>
      </div>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="min-h-[100dvh] bg-white text-ink font-display flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-5 sm:px-8 h-14 shrink-0 flex items-center justify-between border-b border-line">
        <Link
          to="/"
          aria-label="WONDER Home"
          className="inline-flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-full py-1"
        >
          <BrandLogo size="sm" />
        </Link>

        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
        >
          <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
          <span>Back to home</span>
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 sm:px-6 py-12">
        <div className="w-full max-w-md text-center space-y-5">
          <div className="inline-flex items-center px-3 py-1 rounded-full border border-line bg-white font-mono text-[11px] uppercase tracking-[0.14em] text-ink-secondary">
            404 · Route Not Found
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
              This page doesn’t exist.
            </h1>
            <p className="text-sm text-ink-secondary leading-relaxed">
              The link may be outdated or the address may have been mistyped. Head back to the home page or jump straight into Voice Studio.
            </p>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/"
              className="w-full sm:w-auto px-5 py-2.5 rounded-full bg-white hover:bg-canvas-recessed border border-line-strong text-sm font-medium text-ink transition-colors tactile-press inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
            >
              <ArrowLeft weight="bold" className="w-4 h-4" />
              <span>Go to Home</span>
            </Link>
            <Link
              to="/studio"
              className="group w-full sm:w-auto px-5 py-2.5 rounded-full bg-ink hover:bg-accent-hover text-white text-sm font-semibold transition-colors tactile-press inline-flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
            >
              <span>Open Studio</span>
              <ArrowRight
                weight="bold"
                className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <Router>
      <ScrollToTop />
      <WonderToaster />
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/signin" element={<SignInPage />} />
          <Route path="/login" element={<SignInPage />} />
          <Route path="/signup" element={<SignUpPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/verify-otp" element={<VerifyOtpPage />} />
          <Route path="/enter-otp" element={<VerifyOtpPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route
            path="/onboarding"
            element={
              <RequireAuth>
                <OnboardingPage />
              </RequireAuth>
            }
          />
          <Route
            path="/studio"
            element={
              <RequireAuth>
                <StudioPage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            }
          />
          <Route path="/privacy" element={<LegalPage mode="privacy" />} />
          <Route path="/terms" element={<LegalPage mode="terms" />} />
          <Route path="/support" element={<LegalPage mode="support" />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </Router>
  );
}
