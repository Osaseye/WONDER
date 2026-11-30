import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Play } from '@phosphor-icons/react';

interface HeroContentProps {
  onExploreClick?: () => void;
  onWatchDemoClick?: () => void;
}

export const HeroContent: React.FC<HeroContentProps> = ({
  onExploreClick,
  onWatchDemoClick,
}) => {
  const reduce = useReducedMotion();

  return (
    <div className="relative z-10 flex flex-col items-center text-center w-full max-w-4xl mx-auto px-4">
      {/* Main Display Headline in Bricolage Grotesque */}
      <motion.h1
        initial={reduce ? false : { opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        className="font-display text-[2.65rem] sm:text-6xl md:text-7xl lg:text-[5.25rem] font-bold tracking-[-0.035em] text-ink leading-[1.02] sm:leading-[0.98] mb-5 sm:mb-6"
      >
        Make imagination
        <br />
        <span>
          real
          <span
            className="bg-gradient-to-tr from-[#FFB36A] via-[#FF4EC7] to-[#54E1FF] bg-clip-text text-transparent"
          >
            .
          </span>
        </span>
      </motion.h1>

      {/* Concise Subtext */}
      <motion.p
        initial={reduce ? false : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
        className="text-sm sm:text-lg md:text-[1.125rem] text-ink-secondary leading-relaxed max-w-[36ch] sm:max-w-[44ch] mb-8 sm:mb-10"
      >
        Transform the way you sound, look, and create with studio-grade AI.
      </motion.p>

      {/* Primary & Secondary Actions */}
      <motion.div
        initial={reduce ? false : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 sm:gap-3.5 w-full sm:w-auto max-w-xs sm:max-w-none"
      >
        <button
          type="button"
          onClick={onExploreClick}
          className="group inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-ink hover:bg-accent-hover text-white text-[15px] font-medium transition-colors whitespace-nowrap tactile-press shadow-studio focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          <span>Explore Wonder</span>
          <ArrowRight
            weight="bold"
            className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
          />
        </button>

        <button
          type="button"
          onClick={onWatchDemoClick}
          className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-white/90 hover:bg-canvas-recessed text-ink border border-line-strong text-[15px] font-medium transition-colors whitespace-nowrap tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          <Play weight="fill" className="w-3.5 h-3.5 text-ink" />
          <span>Watch Demo</span>
        </button>
      </motion.div>
    </div>
  );
};
