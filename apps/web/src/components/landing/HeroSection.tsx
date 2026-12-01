import React from 'react';
import { HeroContent } from '@/components/landing/HeroContent';
import { PrismFieldCanvas } from '@/components/landing/PrismFieldCanvas';

interface HeroSectionProps {
  onExploreClick?: () => void;
  onWatchDemoClick?: () => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
  onExploreClick,
  onWatchDemoClick,
}) => {
  return (
    <section className="relative w-full min-h-[100dvh] bg-white overflow-hidden flex flex-col justify-between pt-28 pb-10 px-6 sm:px-8 lg:px-10">
      {/* Interactive WONDER Prism Field on Pure White Canvas */}
      <PrismFieldCanvas />

      {/* Center Sanctuary: Pure White Typography Focus */}
      <div className="flex-1 flex items-center justify-center py-10">
        <HeroContent
          onExploreClick={onExploreClick}
          onWatchDemoClick={onWatchDemoClick}
        />
      </div>

      {/* Quiet Bottom Studio Index */}
      <div className="relative z-10 max-w-5xl w-full mx-auto pt-4 flex flex-wrap items-center justify-center gap-6 sm:gap-10 text-xs font-mono uppercase tracking-[0.18em] text-ink-secondary">
        <a
          href="#voice"
          className="inline-flex items-center gap-2 hover:text-ink transition-colors"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#6A4CFF]" aria-hidden="true" />
          <span>Voice</span>
        </a>
        <a
          href="#visual"
          className="inline-flex items-center gap-2 hover:text-ink transition-colors"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#FF4EC7]" aria-hidden="true" />
          <span>Visual</span>
        </a>
        <a
          href="#create"
          className="inline-flex items-center gap-2 hover:text-ink transition-colors"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#FFB36A]" aria-hidden="true" />
          <span>Create</span>
        </a>
        <a
          href="#wonder-ai"
          className="inline-flex items-center gap-2 hover:text-ink transition-colors"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-ink" aria-hidden="true" />
          <span>WONDER AI</span>
        </a>
      </div>
    </section>
  );
};
