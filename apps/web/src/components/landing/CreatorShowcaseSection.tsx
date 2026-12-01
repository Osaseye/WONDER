import React from 'react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import studioOnboardingImg from '@/assets/studio/studio-onboarding.png';
import studioTokensImg from '@/assets/studio/studio-tokens.png';

const SHOWCASE_CARDS = [
  {
    index: '01',
    category: '60-Second Personalized Setup',
    headline: 'Tuned for Nigerian & global creators from your very first click.',
    description:
      'Pick your workflow, select Nigerian English, Pidgin, Yoruba, Igbo, Hausa, British, or French accents, pledge AudioSeal consent, and start with 50 free tokens.',
    image: studioOnboardingImg,
    alt: 'WONDER onboarding interface showing language and accent selection including Nigerian English, Pidgin, Yoruba, Igbo, Hausa and vocal style presets',
  },
  {
    index: '02',
    category: 'Naira Token Economy',
    headline: 'Upload and edit free on the timeline. Spend tokens only when GPUs render.',
    description:
      'Track every deduction and automatic failure refund in real time inside your Studio balance modal, with instant Pay-As-You-Go top-ups starting at ₦3,500.',
    image: studioTokensImg,
    alt: 'WONDER Studio tokens and top-up modal showing 50 free Starter tokens and Naira top-up packs starting at Spark Pack ₦3,500',
  },
];

export const CreatorShowcaseSection: React.FC = () => {
  return (
    <section
      id="guides"
      className="relative overflow-hidden w-full py-24 lg:py-36 bg-white border-t border-line font-display scroll-mt-20"
    >
      <PrismScatterLayer count={14} seed={23} />

      <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 lg:px-10">
        <div className="max-w-2xl mb-14 lg:mb-20">
          <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted mb-3">
            Built For Creators
          </div>
          <h2 className="text-3xl sm:text-4xl lg:text-[3rem] font-bold tracking-[-0.035em] text-ink leading-[1.06] mb-4">
            Built for how Nigerian and global creators actually ship.
          </h2>
          <p className="text-base sm:text-lg text-ink-secondary leading-relaxed">
            Every flow inside WONDER — from localized voice presets to transparent Naira billing — is designed so solo creators and teams move fast without hidden surprises.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-14">
          {SHOWCASE_CARDS.map((item) => (
            <article key={item.index} className="space-y-6">
              <div className="w-full rounded-2xl border border-line overflow-hidden bg-white shadow-[0_20px_50px_-24px_rgba(10,10,11,0.12)]">
                <img
                  src={item.image}
                  alt={item.alt}
                  className="w-full h-auto block select-none"
                  loading="lazy"
                />
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                  {item.index} · {item.category}
                </div>
                <h3 className="text-2xl font-bold tracking-[-0.025em] text-ink leading-snug">
                  {item.headline}
                </h3>
                <p className="text-sm sm:text-base text-ink-secondary leading-relaxed max-w-[48ch]">
                  {item.description}
                </p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};
