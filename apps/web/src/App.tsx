import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from '@phosphor-icons/react';
import { WonderToaster } from '@/components/common/WonderToaster';
import { BrandLogo } from '@/components/common/BrandLogo';
import { LandingPage } from '@/pages/LandingPage';
import { SignInPage } from '@/pages/auth/SignInPage';
import { SignUpPage } from '@/pages/auth/SignUpPage';
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage';
import { VerifyOtpPage } from '@/pages/auth/VerifyOtpPage';
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage';
import { OnboardingPage } from '@/pages/onboarding/OnboardingPage';
import { StudioPage } from '@/pages/studio/StudioPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';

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
      <WonderToaster />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/signin" element={<SignInPage />} />
        <Route path="/login" element={<SignInPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/verify-otp" element={<VerifyOtpPage />} />
        <Route path="/enter-otp" element={<VerifyOtpPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Router>
  );
}
