import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  EnvelopeSimple,
  ShieldCheck,
  FileText,
  Lifebuoy,
} from '@phosphor-icons/react';
import { BrandLogo } from '@/components/common/BrandLogo';

export type LegalPageMode = 'privacy' | 'terms' | 'support';

export interface LegalPageProps {
  mode: LegalPageMode;
}

interface EditorialSection {
  index: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

const PRIVACY_SECTIONS: EditorialSection[] = [
  {
    index: '01',
    heading: 'Data storage & media handling',
    paragraphs: [
      'WONDER stores only the account details, workspace settings, and project assets required to run Voice, Visual, and Create Studio. Uploaded reference audio, source video clips, and generated renders are stored in isolated, account-scoped cloud storage.',
      'Billing transactions in Naira are processed securely through Paystack. WONDER does not store raw debit or credit card numbers on its servers.',
    ],
  },
  {
    index: '02',
    heading: 'Media deletion & user control',
    paragraphs: [
      'You remain in full control of every recording, voice clone, visual asset, and timeline export associated with your account.',
    ],
    bullets: [
      'Individual voice clones, uploaded reference clips, and generated renders can be deleted at any time from your Studio library.',
      'Deleting a voice clone removes its stored reference audio and synthesis profile from active studio storage.',
      'You may request full account and media deletion from Settings or by emailing support@wonder.ng, after which associated project media is permanently purged.',
    ],
  },
  {
    index: '03',
    heading: 'Consent requirements & provenance',
    paragraphs: [
      'Cloning a voice or applying visual face or performance transfer requires explicit, verifiable consent from the person represented in the source media. Uploading third-party likenesses or recordings without permission is strictly prohibited.',
      'Synthetic audio generated inside WONDER embeds AudioSeal provenance watermarking so outputs can be verified responsibly across publishing platforms.',
    ],
  },
  {
    index: '04',
    heading: 'Privacy requests & contact',
    paragraphs: [
      'For data access, correction, media takedown, or deletion inquiries, contact our team directly at support@wonder.ng from the email address linked to your account.',
    ],
  },
];

const TERMS_SECTIONS: EditorialSection[] = [
  {
    index: '01',
    heading: 'Workspace access & token billing',
    paragraphs: [
      'Uploading media and editing on the Create Studio timeline are free. GPU inference actions—including voice synthesis, cloning, visual transfer, mouth-sync, and cloud exports—consume tokens from your monthly plan allowance or Pay-As-You-Go Naira top-up packs.',
      'Pay-As-You-Go top-up tokens never expire. If a render fails due to a platform error, deducted tokens are automatically refunded to your balance.',
    ],
  },
  {
    index: '02',
    heading: 'Consent & acceptable use',
    paragraphs: [
      'You are responsible for ensuring you hold all necessary rights and explicit consent for any voice recording, face reference, script, or video uploaded to WONDER.',
    ],
    bullets: [
      'Do not clone any individual’s voice or likeness without their clear, documented permission.',
      'Do not use WONDER for fraud, impersonation, harassment, non-consensual synthetic media, or deceptive political or financial content.',
      'Do not attempt to strip, forge, or tamper with AudioSeal provenance watermarks.',
    ],
  },
  {
    index: '03',
    heading: 'Ownership & commercial usage',
    paragraphs: [
      'You retain full ownership of the original scripts, audio recordings, and video footage you upload to WONDER.',
      'Starter and Creator accounts may publish generated outputs for personal, educational, and creator channel content (such as podcasts, YouTube, and social media). Studio tier accounts include full commercial and agency client production rights.',
    ],
  },
  {
    index: '04',
    heading: 'Media retention, deletion & termination',
    paragraphs: [
      'You may delete stored media or close your account at any time. WONDER reserves the right to suspend accounts that violate consent safeguards or abuse GPU infrastructure.',
      'Questions regarding licensing, enterprise terms, or compliance can be directed to support@wonder.ng.',
    ],
  },
];

const SUPPORT_TOPICS: EditorialSection[] = [
  {
    index: '01',
    heading: 'Account, billing & Paystack top-ups',
    paragraphs: [
      'If a Naira subscription or Pay-As-You-Go token pack did not reflect immediately after Paystack checkout, email support@wonder.ng with your account email and Paystack payment reference so we can reconcile your token balance.',
    ],
  },
  {
    index: '02',
    heading: 'Voice consent & likeness takedowns',
    paragraphs: [
      'If you believe your voice or likeness has been uploaded or cloned without your consent, contact support@wonder.ng with the subject line "Consent Takedown" for priority review and permanent removal.',
    ],
  },
  {
    index: '03',
    heading: 'Data export & media deletion requests',
    paragraphs: [
      'Most library assets and voice clones can be deleted directly inside Studio or Settings. For full account erasure or compliance documentation, write to support@wonder.ng.',
    ],
  },
  {
    index: '04',
    heading: 'Studio & commercial licensing',
    paragraphs: [
      'For agencies, media houses, or production teams needing higher GPU concurrency, custom storage quotas, or commercial licensing paperwork, reach out to support@wonder.ng.',
    ],
  },
];

const PAGE_META: Record<
  LegalPageMode,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    updatedLabel: string;
    sections: EditorialSection[];
    icon: React.ComponentType<{ className?: string; weight?: 'bold' | 'regular' }>;
  }
> = {
  privacy: {
    eyebrow: 'Legal · Privacy Policy',
    title: 'Privacy & data stewardship.',
    subtitle:
      'How WONDER stores project media, enforces voice and likeness consent, and puts permanent deletion in your hands.',
    updatedLabel: 'Effective · 2026',
    sections: PRIVACY_SECTIONS,
    icon: ShieldCheck,
  },
  terms: {
    eyebrow: 'Legal · Terms of Service',
    title: 'Terms & commercial usage.',
    subtitle:
      'Clear rules for token billing, consent-first AI generation, content ownership, and commercial publishing rights.',
    updatedLabel: 'Effective · 2026',
    sections: TERMS_SECTIONS,
    icon: FileText,
  },
  support: {
    eyebrow: 'Help · Studio Support',
    title: 'Support & creator help.',
    subtitle:
      'Direct assistance for billing, Paystack top-ups, consent takedowns, media deletion, and studio licensing.',
    updatedLabel: 'Response target · Within 24 hours',
    sections: SUPPORT_TOPICS,
    icon: Lifebuoy,
  },
};

const NAV_TABS: Array<{ mode: LegalPageMode; to: string; label: string }> = [
  { mode: 'privacy', to: '/privacy', label: 'Privacy' },
  { mode: 'terms', to: '/terms', label: 'Terms' },
  { mode: 'support', to: '/support', label: 'Support' },
];

export const LegalPage: React.FC<LegalPageProps> = ({ mode }) => {
  const meta = PAGE_META[mode];
  const Icon = meta.icon;

  return (
    <div className="min-h-[100dvh] bg-white text-ink font-display flex flex-col">
      {/* Minimal Architectural Header */}
      <header className="sticky top-0 z-20 w-full bg-white/95 backdrop-blur-sm border-b border-line">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <Link
            to="/"
            aria-label="WONDER Home"
            className="inline-flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-full py-1"
          >
            <BrandLogo size="sm" />
          </Link>

          <nav
            aria-label="Legal and support navigation"
            className="hidden sm:flex items-center gap-1 p-1 rounded-full border border-line bg-white"
          >
            {NAV_TABS.map((tab) => {
              const active = tab.mode === mode;
              return (
                <Link
                  key={tab.mode}
                  to={tab.to}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                    active
                      ? 'bg-ink text-white'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
          >
            <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
            <span>Back to home</span>
          </Link>
        </div>
      </header>

      {/* Main Editorial Content */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-5 sm:px-8 py-14 sm:py-20">
        {/* Mobile Tab Switcher */}
        <div className="flex sm:hidden items-center gap-2 mb-8">
          {NAV_TABS.map((tab) => {
            const active = tab.mode === mode;
            return (
              <Link
                key={tab.mode}
                to={tab.to}
                aria-current={active ? 'page' : undefined}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  active
                    ? 'bg-ink text-white border-ink'
                    : 'bg-white text-ink-secondary border-line hover:text-ink'
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>

        {/* Page Title Header */}
        <div className="pb-10 border-b border-line">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-line bg-white font-mono text-[11px] uppercase tracking-[0.14em] text-ink-secondary mb-6">
            <Icon weight="bold" className="w-3.5 h-3.5 text-ink" />
            <span>{meta.eyebrow}</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-bold tracking-[-0.035em] text-ink leading-[1.05] mb-4">
            {meta.title}
          </h1>

          <p className="text-base sm:text-lg text-ink-secondary leading-relaxed max-w-2xl mb-6">
            {meta.subtitle}
          </p>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-xs text-ink-muted">
            <span>{meta.updatedLabel}</span>
            <span>·</span>
            <a
              href="mailto:support@wonder.ng"
              className="text-ink hover:underline underline-offset-4"
            >
              support@wonder.ng
            </a>
          </div>
        </div>

        {/* Support Direct Contact Strip */}
        {mode === 'support' && (
          <div className="mt-10 p-6 sm:p-8 rounded-2xl border border-ink bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                <EnvelopeSimple weight="bold" className="w-3.5 h-3.5 text-ink" />
                <span>Direct Email Support</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-bold tracking-[-0.025em] text-ink">
                support@wonder.ng
              </h2>
              <p className="text-sm text-ink-secondary max-w-md">
                Include your account email and, for billing questions, your Paystack transaction reference for the fastest resolution.
              </p>
            </div>
            <a
              href="mailto:support@wonder.ng?subject=WONDER%20Support%20Request"
              className="group shrink-0 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-ink hover:bg-accent-hover text-white text-sm font-semibold transition-colors tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
            >
              <span>Email Support</span>
              <ArrowRight
                weight="bold"
                className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </a>
          </div>
        )}

        {/* Numbered Editorial Sections */}
        <div className="divide-y divide-line mt-4">
          {meta.sections.map((section) => (
            <section
              key={section.index}
              className="py-10 grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-8"
            >
              <div className="md:col-span-4">
                <div className="font-mono text-xs text-ink-muted mb-1.5">
                  {section.index}
                </div>
                <h2 className="text-lg sm:text-xl font-bold tracking-[-0.02em] text-ink leading-snug">
                  {section.heading}
                </h2>
              </div>

              <div className="md:col-span-8 space-y-4 text-sm sm:text-[15px] text-ink-secondary leading-relaxed">
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}

                {section.bullets && (
                  <ul className="space-y-2.5 pt-2">
                    {section.bullets.map((bullet) => (
                      <li
                        key={bullet}
                        className="flex items-start gap-3 text-ink"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-ink shrink-0 mt-2"
                          aria-hidden="true"
                        />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ))}
        </div>

        {/* Bottom Workspace CTA */}
        <div className="mt-8 pt-10 border-t border-line flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-ink">
              Ready to get back to creating?
            </p>
            <p className="text-xs sm:text-sm text-ink-secondary">
              Open Voice, Visual, and Create Studio or contact support@wonder.ng anytime.
            </p>
          </div>
          <Link
            to="/studio"
            className="group inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-ink hover:bg-accent-hover text-white text-sm font-semibold transition-colors tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
          >
            <span>Open Studio</span>
            <ArrowRight
              weight="bold"
              className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
            />
          </Link>
        </div>
      </main>

      {/* Minimal Footer */}
      <footer className="w-full border-t border-line bg-white">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-ink-muted">
          <span>© {new Date().getFullYear()} WONDER. All rights reserved.</span>
          <div className="flex items-center gap-5 font-mono">
            <Link to="/privacy" className="hover:text-ink transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-ink transition-colors">
              Terms
            </Link>
            <Link to="/support" className="hover:text-ink transition-colors">
              Support
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default LegalPage;
