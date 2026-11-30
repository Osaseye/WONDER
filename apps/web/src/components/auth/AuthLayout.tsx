import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from '@phosphor-icons/react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  seed?: number;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const AuthLayout: React.FC<AuthLayoutProps> = ({
  title,
  subtitle,
  seed = 71,
  children,
  footer,
}) => {
  return (
    <div className="relative min-h-[100dvh] lg:h-[100dvh] bg-white text-ink font-display flex flex-col overflow-x-hidden lg:overflow-hidden">
      <PrismScatterLayer count={14} seed={seed} />

      {/* Compact Top Bar */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-8 h-14 shrink-0 flex items-center justify-between">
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

      {/* Single-Viewport Centered Form Sanctuary (scrolls cleanly on tiny phones, zero scrollbar) */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 sm:px-6 py-6 lg:py-0 lg:pb-4 overflow-y-auto no-scrollbar lg:overflow-hidden">
        <div className="w-full max-w-[380px]">
          <div className="mb-4">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-ink leading-tight mb-1">
              {title}
            </h1>
            <p className="text-sm text-ink-secondary leading-snug">
              {subtitle}
            </p>
          </div>

          {children}

          {footer && (
            <div className="mt-4 pt-3.5 border-t border-line text-center text-xs sm:text-sm text-ink-secondary">
              {footer}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
