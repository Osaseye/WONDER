import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from '@phosphor-icons/react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import studioVoiceImg from '@/assets/studio/studio-voice.png';
import studioVisualFaceImg from '@/assets/studio/studio-visual-face.png';
import studioVisualBodyImg from '@/assets/studio/studio-visual-body.png';
import studioCreateImg from '@/assets/studio/studio-create.png';

interface StudioFrameProps {
  image: string;
  alt: string;
}

const StudioScreenshotFrame: React.FC<StudioFrameProps> = ({
  image,
  alt,
}) => (
  <div className="rounded-2xl border border-line bg-white overflow-hidden shadow-[0_24px_64px_-24px_rgba(10,10,11,0.12)]">
    <img
      src={image}
      alt={alt}
      className="w-full h-auto block select-none"
      loading="lazy"
    />
  </div>
);

export const PillarsSection: React.FC = () => {
  const [visualMode, setVisualMode] = useState<'face' | 'body'>('face');

  return (
    <section
      id="pillars"
      className="relative overflow-hidden w-full py-16 sm:py-24 lg:py-36 bg-white font-display scroll-mt-20"
    >
      <PrismScatterLayer count={22} seed={11} />
      <div className="relative z-10 max-w-6xl mx-auto px-5 sm:px-8 lg:px-10">
        {/* Open Section Heading */}
        <div className="max-w-2xl mb-14 sm:mb-20 lg:mb-28">
          <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted mb-3">
            Inside WONDER Studio
          </div>
          <h2 className="text-3xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-[-0.035em] text-ink leading-[1.06] sm:leading-[1.04] mb-4 sm:mb-5">
            Three live engines, built into one workspace.
          </h2>
          <p className="text-sm sm:text-lg text-ink-secondary leading-relaxed">
            No generic mockups — see the real Voice, Visual, and Create workspaces running today with cloud GPUs, Naira tokens, and AudioSeal provenance.
          </p>
        </div>

        <div className="space-y-24 sm:space-y-32 lg:space-y-40">
          {/* 01 · Voice Studio */}
          <div
            id="voice"
            className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center scroll-mt-28"
          >
            <div className="lg:col-span-5 space-y-5">
              <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                01 · Live Studio
              </div>
              <h3 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
                Voice Studio
              </h3>
              <p className="text-base text-ink-secondary leading-relaxed max-w-[42ch]">
                Generate studio-grade narration, clone any consented voice profile, or convert vocal takes while preserving natural breath, cadence, and AudioSeal watermarking.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-mono text-ink-secondary">
                <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                  Text-to-Speech · 2t
                </span>
                <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                  Voice Cloning · 15t
                </span>
                <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                  Voice Conversion · 5t
                </span>
              </div>
            </div>

            <div className="lg:col-span-7">
              <StudioScreenshotFrame
                image={studioVoiceImg}
                alt="WONDER Voice Studio interface showing Text-to-Speech, Voice Cloning, Voice Conversion, Nigerian English speaker selection, and live waveform dock"
              />
            </div>
          </div>

          {/* 02 · Visual Studio (Face Only & Full Body) */}
          <div
            id="visual"
            className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center scroll-mt-28"
          >
            <div className="lg:col-span-7 order-2 lg:order-1 space-y-4">
              {/* Interactive Face Only / Full Body Switcher */}
              <div className="inline-flex items-center p-1 rounded-full border border-line bg-canvas-recessed/70">
                <button
                  type="button"
                  onClick={() => setVisualMode('face')}
                  className={`px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${
                    visualMode === 'face'
                      ? 'bg-ink text-white shadow-sm'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Face Only · 20t
                </button>
                <button
                  type="button"
                  onClick={() => setVisualMode('body')}
                  className={`px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${
                    visualMode === 'body'
                      ? 'bg-ink text-white shadow-sm'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Full Body · 40t
                </button>
              </div>

              <StudioScreenshotFrame
                image={visualMode === 'face' ? studioVisualFaceImg : studioVisualBodyImg}
                alt={
                  visualMode === 'face'
                    ? 'WONDER Visual Studio Face Only workspace with multi-angle Left 3/4, Right 3/4, Talking Smile slots, Identity Lock Quality meter, and driving video checklist'
                    : 'WONDER Visual Studio Full Body workspace with Left 45°, Right 45°, Face Close-Up multi-angle slots, and full-body driving video criteria'
                }
              />
            </div>

            <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
              <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                02 · Live Studio
              </div>
              <h3 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
                Visual Studio
              </h3>
              <p className="text-base text-ink-secondary leading-relaxed max-w-[42ch]">
                Upload guided multi-angle Face or Full-Body photos alongside a driving video. Built-in Capture Guide checks, Identity Lock meters, and live WebSocket GPU progress keep every frame natural.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-mono text-ink-secondary">
                <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                  Multi-Angle Face &amp; Body
                </span>
                <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                  1080p &amp; 4K Render
                </span>
                <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                  Live GPU Progress
                </span>
              </div>
            </div>
          </div>

          {/* 03 · Create Studio */}
          <div id="create" className="space-y-8 scroll-mt-28">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-4">
                <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                  03 · Live Studio
                </div>
                <h3 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
                  Create Studio
                </h3>
                <p className="text-base text-ink-secondary leading-relaxed">
                  Edit directly on WONDER’s dual-ribbon curved V1 video &amp; A1 waveform timeline. Split, merge, switch between 16:9 / 9:16 / 1:1, run LatentSync-1.5 AI Mouth-Sync (15 tokens), and export 1080p or 4K MP4 masters.
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ink hover:bg-accent-hover text-white text-sm font-medium transition-colors tactile-press"
                >
                  <span>Try Create Studio</span>
                  <ArrowRight weight="bold" className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            <StudioScreenshotFrame
              image={studioCreateImg}
              alt="WONDER Create Studio interface showing the curved dual-ribbon V1 video and A1 waveform timeline, aspect ratio toggles 16:9 9:16 1:1, Split, Merge, AI Sync 15t, and Export 5t"
            />

            <div className="flex flex-wrap gap-2.5 text-[11px] font-mono text-ink-secondary">
              <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                Timeline Editing &amp; Uploads · 0t (Free)
              </span>
              <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                LatentSync-1.5 AI Mouth-Sync · 15t
              </span>
              <span className="px-3 py-1 rounded-full border border-line bg-canvas-recessed/50">
                Master MP4 Export · 5t (1080p) / 15t (4K)
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
