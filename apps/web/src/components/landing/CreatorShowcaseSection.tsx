import React from 'react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import creatorPodcastImg from '@/assets/creator-podcast.jpg';
import visualStudioImg from '@/assets/visual-studio-light.jpg';

const USE_CASES = [
  {
    index: '01',
    audience: 'Solo Creators & Storytellers',
    headline: 'Voiceovers, podcasts, and multilingual dubbing in minutes.',
    description:
      'Turn scripts into expressive narration or localize your channel into new voices without booking a booth.',
    image: creatorPodcastImg,
    alt: 'Creative producer speaking into a wireless studio microphone in a sunlit minimalist loft',
  },
  {
    index: '02',
    audience: 'Studios & Creative Teams',
    headline: 'Commercial-grade look and audio iteration at production speed.',
    description:
      'Test vocal performances, refine visual direction, and lock AudioSeal provenance before final picture delivery.',
    image: visualStudioImg,
    alt: 'Anodized silver cinema lens and optical prism resting on a bright studio surface',
  },
];

export const CreatorShowcaseSection: React.FC = () => {
  return (
    <section
      id="guides"
      className="relative overflow-hidden w-full py-28 lg:py-36 bg-white border-t border-line font-display scroll-mt-20"
    >
      <PrismScatterLayer count={14} seed={23} />

      <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 lg:px-10">
        <div className="max-w-2xl mb-16 lg:mb-20">
          <h2 className="text-3xl sm:text-4xl lg:text-[3rem] font-bold tracking-[-0.035em] text-ink leading-[1.06] mb-4">
            Built for creators and modern studios.
          </h2>
          <p className="text-base sm:text-lg text-ink-secondary leading-relaxed">
            Whether you are publishing daily episodes or directing a commercial campaign, WONDER scales quietly around your craft.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-14 lg:gap-16">
          {USE_CASES.map((item) => (
            <article key={item.index} className="space-y-6">
              <div className="w-full aspect-[16/10] overflow-hidden bg-canvas-recessed">
                <img
                  src={item.image}
                  alt={item.alt}
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                  {item.index} · {item.audience}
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
