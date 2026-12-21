import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from '@phosphor-icons/react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';

export const Footer: React.FC = () => {
  return (
    <footer className="relative overflow-hidden w-full bg-white border-t border-line font-display">
      <PrismScatterLayer count={12} seed={63} />

      {/* Open Closing CTA */}
      <div className="relative z-10 max-w-4xl mx-auto px-6 sm:px-8 pt-24 pb-20 text-center">
        <h2 className="text-4xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-[-0.035em] text-ink leading-[1.04] mb-5">
          Ready to make imagination real
          <span className="bg-gradient-to-tr from-[#FFB36A] via-[#FF4EC7] to-[#54E1FF] bg-clip-text text-transparent">
            .
          </span>
        </h2>
        <p className="text-base sm:text-lg text-ink-secondary max-w-lg mx-auto mb-8">
          Start free in Voice Studio today and grow with WONDER as Visual and Create Studios unlock.
        </p>
        <Link
          to="/signup"
          className="group inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full bg-ink hover:bg-accent-hover text-white text-[15px] font-semibold transition-colors tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          <span>Get Started</span>
          <ArrowRight
            weight="bold"
            className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
          />
        </Link>
      </div>

      {/* Minimal Architectural Footer Links */}
      <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 lg:px-10 py-12 border-t border-line">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-10 border-b border-line">
          <div className="md:col-span-5 space-y-3">
            <Link to="/" aria-label="WONDER Home" className="inline-flex">
              <BrandLogo size="sm" />
            </Link>
            <p className="text-sm text-ink-secondary max-w-xs leading-relaxed">
              Studio-grade AI tools for voice synthesis, visual performance, and multi-track creation.
            </p>
          </div>

          <div className="md:col-span-2 space-y-3">
            <h3 className="text-xs font-semibold text-ink uppercase tracking-wider">
              Studio
            </h3>
            <ul className="space-y-2 text-sm text-ink-secondary">
              <li>
                <a href="#voice" className="hover:text-ink transition-colors">
                  Voice Studio
                </a>
              </li>
              <li>
                <a href="#visual" className="hover:text-ink transition-colors">
                  Visual Studio
                </a>
              </li>
              <li>
                <a href="#create" className="hover:text-ink transition-colors">
                  Create Studio
                </a>
              </li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-3">
            <h3 className="text-xs font-semibold text-ink uppercase tracking-wider">
              Resources
            </h3>
            <ul className="space-y-2 text-sm text-ink-secondary">
              <li>
                <a href="#safety" className="hover:text-ink transition-colors">
                  Responsible AI &amp; Trust
                </a>
              </li>
              <li>
                <a href="#guides" className="hover:text-ink transition-colors">
                  Creators &amp; Studios
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-ink transition-colors">
                  FAQ
                </a>
              </li>
              <li>
                <Link to="/support" className="hover:text-ink transition-colors">
                  Support
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h3 className="text-xs font-semibold text-ink uppercase tracking-wider">
              Account
            </h3>
            <ul className="space-y-2 text-sm text-ink-secondary">
              <li>
                <a href="#pricing" className="hover:text-ink transition-colors">
                  Pricing
                </a>
              </li>
              <li>
                <Link to="/signin" className="hover:text-ink transition-colors">
                  Sign In
                </Link>
              </li>
              <li>
                <Link to="/signup" className="hover:text-ink transition-colors">
                  Get Started
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-ink-muted">
          <span>© {new Date().getFullYear()} WONDER. All rights reserved.</span>
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/privacy" className="hover:text-ink transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-ink transition-colors">
              Terms
            </Link>
            <Link to="/support" className="hover:text-ink transition-colors">
              Support
            </Link>
            <span className="font-mono">AudioSeal Provenance Standard</span>
          </div>
        </div>
      </div>
    </footer>
  );
};
