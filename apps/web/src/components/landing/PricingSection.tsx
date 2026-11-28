import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from '@phosphor-icons/react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';

interface Plan {
  name: string;
  price: string;
  period?: string;
  note?: string;
  summary: string;
  features: string[];
  ctaLabel: string;
  ctaTo: string;
  highlighted?: boolean;
}

const PLANS: Plan[] = [
  {
    name: 'Starter',
    price: '₦0',
    period: '/month',
    summary: 'Explore Voice Studio and test text-to-speech workflows.',
    features: [
      'Voice Studio soft-launch access',
      'Standard text-to-speech synthesis',
      'AudioSeal watermark verification',
      'Personal project workspace',
    ],
    ctaLabel: 'Start Free',
    ctaTo: '/signup',
  },
  {
    name: 'Creator',
    price: '₦15,000',
    period: '/month',
    note: 'Most popular',
    summary: 'For independent creators, podcasters, and voiceover artists.',
    features: [
      'Priority GPU inference queue',
      'Consent-verified voice cloning',
      'Voice conversion & lossless exports',
      'Early access to Visual Studio (Phase 3)',
    ],
    ctaLabel: 'Choose Creator',
    ctaTo: '/signup',
    highlighted: true,
  },
  {
    name: 'Studio',
    price: '₦65,000',
    period: '/month',
    summary: 'For production teams, agencies, and commercial studios.',
    features: [
      'Dedicated inference workers',
      'Shared team voice & asset libraries',
      'Commercial broadcast provenance controls',
      'Direct engineering onboarding',
    ],
    ctaLabel: 'Choose Studio',
    ctaTo: '/signup',
  },
];

export const PricingSection: React.FC = () => {
  return (
    <section
      id="pricing"
      className="relative overflow-hidden w-full py-28 lg:py-36 bg-white border-t border-line font-display scroll-mt-20"
    >
      <PrismScatterLayer count={14} seed={47} />

      <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 lg:px-10">
        <div className="max-w-2xl mb-16 lg:mb-20">
          <h2 className="text-3xl sm:text-4xl lg:text-[3rem] font-bold tracking-[-0.035em] text-ink leading-[1.06] mb-4">
            Simple pricing in Naira.
          </h2>
          <p className="text-base sm:text-lg text-ink-secondary leading-relaxed">
            Start in Voice Studio for free and scale your production capacity whenever you are ready.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-12 lg:gap-14">
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              className={`pt-8 flex flex-col justify-between gap-10 border-t ${
                plan.highlighted ? 'border-t-2 border-ink' : 'border-line'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-5">
                  <h3 className="text-xl font-bold tracking-[-0.02em] text-ink">
                    {plan.name}
                  </h3>
                  {plan.note && (
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink">
                      {plan.note}
                    </span>
                  )}
                </div>

                <div className="flex items-baseline gap-1.5 mb-3">
                  <span className="text-4xl lg:text-[2.75rem] font-bold tracking-[-0.03em] text-ink tabular-nums">
                    {plan.price}
                  </span>
                  {plan.period && (
                    <span className="text-sm text-ink-muted">{plan.period}</span>
                  )}
                </div>

                <p className="text-sm text-ink-secondary leading-relaxed mb-8">
                  {plan.summary}
                </p>

                <ul className="space-y-3.5 pt-6 border-t border-line">
                  {plan.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2.5 text-sm text-ink"
                    >
                      <Check
                        weight="bold"
                        className="w-4 h-4 text-ink shrink-0 mt-0.5"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                to={plan.ctaTo}
                className={`w-full inline-flex items-center justify-center py-3 px-5 rounded-full text-sm font-semibold transition-colors tactile-press whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 ${
                  plan.highlighted
                    ? 'bg-ink hover:bg-accent-hover text-white'
                    : 'bg-white hover:bg-canvas-recessed text-ink border border-line-strong'
                }`}
              >
                {plan.ctaLabel}
              </Link>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
