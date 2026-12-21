import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CaretDown,
  List,
  X,
  Waveform,
  Aperture,
  FilmStrip,
  Sparkle,
  ShieldCheck,
  BookOpen,
  Question,
} from '@phosphor-icons/react';
import { BrandLogo } from '@/components/common/BrandLogo';

export const Navbar: React.FC = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);

  return (
    <header className="fixed top-4 inset-x-0 z-50 px-4 sm:px-6 pointer-events-none font-display">
      <div className="max-w-5xl mx-auto pointer-events-auto">
        {/* Clean Minimal Floating Light Pill */}
        <div className="h-14 pl-4 pr-2.5 sm:pl-5 sm:pr-2.5 rounded-full bg-white/85 backdrop-blur-xl border border-black/[0.08] shadow-pill flex items-center justify-between gap-4">
          {/* Brand */}
          <Link
            to="/"
            className="inline-flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-full py-1"
            aria-label="WONDER Home"
          >
            <BrandLogo size="sm" />
          </Link>

          {/* Center Desktop Navigation */}
          <nav
            aria-label="Main navigation"
            className="hidden md:flex items-center gap-1 text-[14px] font-medium tracking-[-0.015em] text-ink-secondary"
          >
            {/* Features Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setFeaturesOpen(true)}
              onMouseLeave={() => setFeaturesOpen(false)}
            >
              <button
                type="button"
                onClick={() => setFeaturesOpen((prev) => !prev)}
                aria-expanded={featuresOpen}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-ink-secondary hover:text-ink hover:bg-black/[0.04] transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                <span>Features</span>
                <CaretDown
                  weight="bold"
                  className={`w-3 h-3 transition-transform duration-200 ${
                    featuresOpen ? 'rotate-180 text-ink' : 'text-ink-muted'
                  }`}
                />
              </button>

              {featuresOpen && (
                <div className="absolute top-full left-1/2 -translate-x-1/2 pt-3 w-[340px]">
                  <div className="p-2 bg-white/95 backdrop-blur-xl border border-black/[0.08] rounded-2xl shadow-studio-lg space-y-1">
                    <a
                      href="#voice"
                      onClick={() => setFeaturesOpen(false)}
                      className="flex items-start gap-3 p-3 rounded-xl hover:bg-canvas-recessed transition-colors group"
                    >
                      <div className="p-2 rounded-lg bg-canvas-recessed text-ink shrink-0">
                        <Waveform weight="duotone" className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-ink text-[14px] font-semibold flex items-center gap-2">
                          <span>Voice Studio</span>
                          <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                            Live
                          </span>
                        </div>
                        <p className="font-sans text-xs text-ink-secondary leading-relaxed mt-0.5">
                          Text-to-speech, voice cloning &amp; voice conversion.
                        </p>
                      </div>
                    </a>

                    <a
                      href="#visual"
                      onClick={() => setFeaturesOpen(false)}
                      className="flex items-start gap-3 p-3 rounded-xl hover:bg-canvas-recessed transition-colors group"
                    >
                      <div className="p-2 rounded-lg bg-canvas-recessed text-ink shrink-0">
                        <Aperture weight="duotone" className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-ink text-[14px] font-semibold flex items-center gap-2">
                          <span>Visual Studio</span>
                          <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                            Live
                          </span>
                        </div>
                        <p className="font-sans text-xs text-ink-secondary leading-relaxed mt-0.5">
                          Face &amp; full-body transfer with multi-angle reference photos.
                        </p>
                      </div>
                    </a>

                    <a
                      href="#create"
                      onClick={() => setFeaturesOpen(false)}
                      className="flex items-start gap-3 p-3 rounded-xl hover:bg-canvas-recessed transition-colors group"
                    >
                      <div className="p-2 rounded-lg bg-canvas-recessed text-ink shrink-0">
                        <FilmStrip weight="duotone" className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-ink text-[14px] font-semibold flex items-center gap-2">
                          <span>Create Studio</span>
                          <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                            Live
                          </span>
                        </div>
                        <p className="font-sans text-xs text-ink-secondary leading-relaxed mt-0.5">
                          Curved dual-ribbon video &amp; audio editor, AI Mouth-Sync &amp; 4K export.
                        </p>
                      </div>
                    </a>

                    <a
                      href="#wonder-ai"
                      onClick={() => setFeaturesOpen(false)}
                      className="flex items-start gap-3 p-3 rounded-xl hover:bg-canvas-recessed transition-colors group"
                    >
                      <div className="p-2 rounded-lg bg-canvas-recessed text-ink shrink-0">
                        <Sparkle weight="duotone" className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-ink text-[14px] font-semibold flex items-center gap-2">
                          <span>WONDER AI</span>
                          <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                            Live
                          </span>
                        </div>
                        <p className="font-sans text-xs text-ink-secondary leading-relaxed mt-0.5">
                          Spatial Gemini guide that glides across the studio to point at any tool.
                        </p>
                      </div>
                    </a>
                  </div>
                </div>
              )}
            </div>

            <a
              href="#pricing"
              className="px-3.5 py-2 rounded-full text-ink-secondary hover:text-ink hover:bg-black/[0.04] transition-colors whitespace-nowrap"
            >
              Pricing
            </a>

            {/* Resources Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setResourcesOpen(true)}
              onMouseLeave={() => setResourcesOpen(false)}
            >
              <button
                type="button"
                onClick={() => setResourcesOpen((prev) => !prev)}
                aria-expanded={resourcesOpen}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-ink-secondary hover:text-ink hover:bg-black/[0.04] transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                <span>Resources</span>
                <CaretDown
                  weight="bold"
                  className={`w-3 h-3 transition-transform duration-200 ${
                    resourcesOpen ? 'rotate-180 text-ink' : 'text-ink-muted'
                  }`}
                />
              </button>

              {resourcesOpen && (
                <div className="absolute top-full left-1/2 -translate-x-1/2 pt-3 w-64">
                  <div className="p-2 bg-white/95 backdrop-blur-xl border border-black/[0.08] rounded-2xl shadow-studio-lg space-y-1 text-[14px]">
                    <a
                      href="#safety"
                      onClick={() => setResourcesOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors"
                    >
                      <ShieldCheck weight="duotone" className="w-4 h-4 text-ink shrink-0" />
                      <span>Responsible AI &amp; Trust</span>
                    </a>
                    <a
                      href="#guides"
                      onClick={() => setResourcesOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors"
                    >
                      <BookOpen weight="duotone" className="w-4 h-4 text-ink shrink-0" />
                      <span>Guides &amp; Tutorials</span>
                    </a>
                    <a
                      href="#faq"
                      onClick={() => setResourcesOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors"
                    >
                      <Question weight="duotone" className="w-4 h-4 text-ink shrink-0" />
                      <span>FAQ &amp; Support</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          </nav>

          {/* Right Actions */}
          <div className="hidden md:flex items-center gap-2">
            <Link
              to="/signin"
              className="px-3.5 py-2 rounded-full text-[14px] font-medium tracking-[-0.015em] text-ink-secondary hover:text-ink hover:bg-black/[0.04] transition-colors whitespace-nowrap"
            >
              Sign In
            </Link>
            <Link
              to="/signup"
              className="inline-flex items-center justify-center px-4 py-2 rounded-full bg-ink hover:bg-accent-hover text-white text-[14px] font-semibold tracking-[-0.015em] transition-colors whitespace-nowrap tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
            >
              Get Started
            </Link>
          </div>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-full text-ink hover:bg-black/[0.05] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle Navigation Menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X weight="bold" className="w-4 h-4" />
            ) : (
              <List weight="bold" className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Floating Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden mt-2.5 px-5 py-5 bg-white/95 backdrop-blur-xl border border-black/[0.08] rounded-3xl shadow-studio-lg space-y-5">
            <div className="space-y-2">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-ink-muted font-medium">
                Features
              </span>
              <div className="space-y-1.5 pl-1">
                <a
                  href="#voice"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between text-sm font-medium text-ink py-1.5"
                >
                  <span>Voice Studio</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                    Live
                  </span>
                </a>
                <a
                  href="#visual"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between text-sm font-medium text-ink py-1.5"
                >
                  <span>Visual Studio</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                    Live
                  </span>
                </a>
                <a
                  href="#create"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between text-sm font-medium text-ink py-1.5"
                >
                  <span>Create Studio</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                    Live
                  </span>
                </a>
                <a
                  href="#wonder-ai"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between text-sm font-medium text-ink py-1.5"
                >
                  <span>WONDER AI</span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-canvas-recessed text-ink-secondary border border-line">
                    Live
                  </span>
                </a>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-line pt-4">
              <a
                href="#pricing"
                onClick={() => setMobileMenuOpen(false)}
                className="block text-sm font-medium text-ink py-1.5"
              >
                Pricing
              </a>
              <a
                href="#safety"
                onClick={() => setMobileMenuOpen(false)}
                className="block text-sm font-medium text-ink-secondary py-1.5"
              >
                Responsible AI &amp; Trust
              </a>
              <a
                href="#guides"
                onClick={() => setMobileMenuOpen(false)}
                className="block text-sm font-medium text-ink-secondary py-1.5"
              >
                Guides &amp; Tutorials
              </a>
              <a
                href="#faq"
                onClick={() => setMobileMenuOpen(false)}
                className="block text-sm font-medium text-ink-secondary py-1.5"
              >
                FAQ &amp; Support
              </a>
            </div>

            <div className="pt-4 border-t border-line flex flex-col gap-2.5">
              <Link
                to="/signin"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center text-sm font-medium text-ink py-2.5 rounded-full border border-line hover:bg-canvas-recessed transition-colors"
              >
                Sign In
              </Link>
              <Link
                to="/signup"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center text-sm font-semibold text-white bg-ink hover:bg-accent-hover py-2.5 rounded-full transition-colors"
              >
                Get Started
              </Link>
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
