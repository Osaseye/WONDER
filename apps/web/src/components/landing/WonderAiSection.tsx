import React, { useState } from 'react';
import { Sparkle, CursorClick, ArrowsOutCardinal } from '@phosphor-icons/react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import wonderAiOpenImg from '@/assets/studio/studio-wonder-ai-open.png';
import wonderAiAudioImg from '@/assets/studio/studio-wonder-ai-audio.png';
import wonderAiSyncImg from '@/assets/studio/studio-wonder-ai-sync.png';

type AiStepKey = 'ask' | 'audio' | 'sync';

interface AiStep {
  key: AiStepKey;
  index: string;
  label: string;
  title: string;
  description: string;
  image: string;
  alt: string;
}

const AI_STEPS: AiStep[] = [
  {
    key: 'ask',
    index: '01',
    label: 'Ask Anything',
    title: 'Tap the floating orb or drag it anywhere on your canvas.',
    description:
      'Open WONDER AI from Voice, Visual, or Create Studio without losing your place. Ask any workflow question in plain English or pick a quick action.',
    image: wonderAiOpenImg,
    alt: 'WONDER AI prompt panel open inside Create Studio with question input and quick studio workflow suggestions',
  },
  {
    key: 'audio',
    index: '02',
    label: 'Glides to Controls',
    title: 'It physically moves across the studio to point at what you need.',
    description:
      'Instead of dumping wall-of-text instructions in a sidebar, WONDER glides straight to controls like + Audio and shows you the exact step in context.',
    image: wonderAiAudioImg,
    alt: 'WONDER AI spatial pointer gliding to the top-right Audio button inside Create Studio with a contextual callout',
  },
  {
    key: 'sync',
    index: '03',
    label: 'Guides Every Workflow',
    title: 'Walks with you from timeline edits to AI Mouth-Sync.',
    description:
      'Move effortlessly between adding tracks, splitting clips, triggering LatentSync-1.5 Mouth-Sync, or exporting 1080p/4K renders with real-time spatial cues.',
    image: wonderAiSyncImg,
    alt: 'WONDER AI spatial cursor pointing directly at the AI Sync control at the bottom of Create Studio',
  },
];

export const WonderAiSection: React.FC = () => {
  const [activeKey, setActiveKey] = useState<AiStepKey>('audio');
  const activeStep = AI_STEPS.find((s) => s.key === activeKey) ?? AI_STEPS[0];

  return (
    <section
      id="wonder-ai"
      className="relative overflow-hidden w-full py-24 sm:py-32 lg:py-40 bg-white border-t border-line font-display scroll-mt-20"
    >
      <PrismScatterLayer count={16} seed={47} />

      <div className="relative z-10 max-w-6xl mx-auto px-5 sm:px-8 lg:px-10">
        {/* Header */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-end mb-12 lg:mb-16">
          <div className="lg:col-span-7 space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
              <Sparkle weight="fill" className="w-3.5 h-3.5 text-ink" />
              <span>Spatial Studio Copilot</span>
            </div>
            <h2 className="text-3xl sm:text-5xl lg:text-[3.25rem] font-bold tracking-[-0.035em] text-ink leading-[1.05]">
              Meet WONDER AI.
              <br />A guide that actually moves.
            </h2>
          </div>

          <p className="lg:col-span-5 text-sm sm:text-base text-ink-secondary leading-relaxed">
            Drag the floating WONDER orb anywhere out of your way, or ask a question and watch it glide across the interface to highlight the exact control you need.
          </p>
        </div>

        {/* Interactive Step Switcher */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-8">
          {AI_STEPS.map((step) => {
            const isSelected = step.key === activeKey;
            return (
              <button
                key={step.key}
                type="button"
                onClick={() => setActiveKey(step.key)}
                className={`text-left p-5 rounded-2xl border transition-all tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink ${
                  isSelected
                    ? 'bg-ink text-white border-ink shadow-studio'
                    : 'bg-white text-ink border-line hover:border-line-strong hover:bg-canvas-recessed/50'
                }`}
              >
                <div
                  className={`text-[11px] font-mono uppercase tracking-[0.16em] mb-2 ${
                    isSelected ? 'text-white/65' : 'text-ink-muted'
                  }`}
                >
                  {step.index} · {step.label}
                </div>
                <div className="text-base font-semibold tracking-[-0.02em] leading-snug mb-1.5">
                  {step.title}
                </div>
                <p
                  className={`text-xs sm:text-sm leading-relaxed ${
                    isSelected ? 'text-white/80' : 'text-ink-secondary'
                  }`}
                >
                  {step.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* Real Studio Screenshot Stage */}
        <div className="rounded-2xl border border-line bg-white overflow-hidden shadow-[0_24px_64px_-24px_rgba(10,10,11,0.12)]">
          <img
            src={activeStep.image}
            alt={activeStep.alt}
            className="w-full h-auto block select-none"
          />
        </div>

        {/* Concise Capability Strip */}
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-line">
          <div className="flex items-start gap-3">
            <Sparkle weight="duotone" className="w-5 h-5 text-ink shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-ink">Context-Aware Across Tabs</div>
              <p className="text-xs text-ink-secondary mt-0.5 leading-relaxed">
                Knows whether you are in Voice, Visual, or Create and suggests relevant actions immediately.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <CursorClick weight="duotone" className="w-5 h-5 text-ink shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-ink">Live Spatial Pointers</div>
              <p className="text-xs text-ink-secondary mt-0.5 leading-relaxed">
                Glides cleanly to buttons like Audio, Export, or AI Sync so new creators learn in seconds.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <ArrowsOutCardinal weight="duotone" className="w-5 h-5 text-ink shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-ink">Freely Draggable Orb</div>
              <p className="text-xs text-ink-secondary mt-0.5 leading-relaxed">
                Pin WONDER anywhere on your screen while editing clips and waveforms on desktop or tablet.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
