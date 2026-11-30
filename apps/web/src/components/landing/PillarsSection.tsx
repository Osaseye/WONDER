import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import faceMorphA from '@/assets/face-morph-a.jpg';
import faceMorphB from '@/assets/face-morph-b.jpg';
import stageVideoImg from '@/assets/stage-video.jpg';

/** Autonomous fluid voice wave morphing directly on pure white canvas */
const VoiceWaveCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (ms: number) => {
      const t = reduce ? 1.2 : ms * 0.0014;
      ctx.clearRect(0, 0, width, height);

      const midY = height / 2;
      // Smoothly cycles between source voice texture and sculpted target voice
      const morph = reduce ? 0.5 : (Math.sin(t * 0.65) + 1) / 2;

      const strands = [
        { amp: 44, freq: 0.014, speed: 1.1, alpha: 0.9, width: 2.0 },
        { amp: 30, freq: 0.022, speed: 1.6, alpha: 0.35, width: 1.25 },
        { amp: 20, freq: 0.031, speed: 0.85, alpha: 0.16, width: 1.0 },
      ];

      for (const s of strands) {
        ctx.beginPath();
        for (let x = 0; x <= width; x += 3) {
          const norm = x / width;
          // Soft fade at left/right edges so the wave floats cleanly on white
          const envelope = Math.sin(norm * Math.PI);
          const rawWave =
            Math.sin(x * s.freq + t * s.speed) * s.amp +
            Math.sin(x * (s.freq * 2.3) - t * (s.speed * 1.4)) * (s.amp * 0.28);
          const sculptedWave =
            Math.sin(x * (s.freq * 0.72) + t * (s.speed * 0.9)) * (s.amp * 1.15);

          const y = midY + (rawWave * (1 - morph) + sculptedWave * morph) * envelope;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(10, 10, 11, ${s.alpha})`;
        ctx.lineWidth = s.width;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      if (!reduce) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [reduce]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Live voice waveform morphing"
      className="w-full h-44 sm:h-56"
    />
  );
};

/** Autonomous complete face transformation floating seamlessly on pure white */
const FaceMorphCanvas: React.FC = () => {
  const reduce = useReducedMotion();
  const [progress, setProgress] = useState(50);

  useEffect(() => {
    if (reduce) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - start) * 0.001;
      // Smooth continuous sweep from 0% to 100% and back with gentle dwell at each face
      const wave = Math.sin(elapsed * 0.75);
      const eased = Math.sign(wave) * Math.pow(Math.abs(wave), 0.78);
      setProgress(50 + eased * 48);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [reduce]);

  return (
    <div className="relative w-full max-w-lg mx-auto aspect-[4/3] overflow-hidden bg-white select-none">
      {/* Subject B: Transformed Face */}
      <img
        src={faceMorphB}
        alt="Transformed studio portrait subject"
        className="absolute inset-0 w-full h-full object-contain object-center"
      />

      {/* Subject A: Source Face clipped dynamically */}
      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - progress}% 0 0)` }}
      >
        <img
          src={faceMorphA}
          alt="Original studio portrait subject"
          className="w-full h-full object-contain object-center"
        />
      </div>

      {/* Razor-thin scan hairline directly on the morph boundary */}
      <div
        className="absolute inset-y-6 w-[1px] bg-ink/35 pointer-events-none"
        style={{ left: `${progress}%` }}
        aria-hidden="true"
      />
    </div>
  );
};

/** Autonomous minimal hairline video timeline directly on white */
const VideoTimelineStrip: React.FC = () => {
  const reduce = useReducedMotion();
  const [playhead, setPlayhead] = useState(28);

  useEffect(() => {
    if (reduce) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) * 0.001;
      last = now;
      setPlayhead((prev) => (prev + dt * 9) % 100);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [reduce]);

  const totalFrames = Math.floor((playhead / 100) * 240);
  const secs = String(Math.floor(totalFrames / 24)).padStart(2, '0');
  const frames = String(totalFrames % 24).padStart(2, '0');

  return (
    <div className="w-full space-y-6">
      {/* Unboxed Floating Film Frame */}
      <div className="relative w-full aspect-[16/10] sm:aspect-[16/7] overflow-hidden bg-white">
        <img
          src={stageVideoImg}
          alt="Sunlit cinematic wide film frame of a creative director walking through a minimalist white gallery"
          className="w-full h-full object-cover"
        />
      </div>

      {/* Bare Monochrome Hairline Timeline */}
      <div className="relative pt-3 pb-1">
        <div className="flex items-center justify-between text-xs text-ink-muted mb-4 font-display">
          <span>Synced Master Sequence</span>
          <span className="font-mono tabular-nums text-ink">00:00:{secs}:{frames}</span>
        </div>

        <div className="relative space-y-4">
          {/* Gliding Playhead */}
          <div
            className="absolute -top-1 -bottom-1 w-[1.5px] bg-ink z-10 pointer-events-none"
            style={{ left: `${playhead}%` }}
            aria-hidden="true"
          />

          <div className="grid grid-cols-12 items-center gap-4">
            <span className="col-span-3 sm:col-span-2 text-xs font-medium text-ink-secondary font-display">
              Voice
            </span>
            <div className="col-span-9 sm:col-span-10 h-[1px] bg-line relative">
              <span className="absolute -top-[1.5px] left-[4%] w-[82%] h-[4px] bg-ink rounded-full" />
            </div>
          </div>

          <div className="grid grid-cols-12 items-center gap-4">
            <span className="col-span-3 sm:col-span-2 text-xs font-medium text-ink-secondary font-display">
              Visual
            </span>
            <div className="col-span-9 sm:col-span-10 h-[1px] bg-line relative">
              <span className="absolute -top-[1.5px] left-[16%] w-[70%] h-[4px] bg-ink/60 rounded-full" />
            </div>
          </div>

          <div className="grid grid-cols-12 items-center gap-4">
            <span className="col-span-3 sm:col-span-2 text-xs font-medium text-ink-secondary font-display">
              Motion
            </span>
            <div className="col-span-9 sm:col-span-10 h-[1px] bg-line relative">
              <span className="absolute -top-[1.5px] left-[8%] w-[86%] h-[4px] bg-ink/35 rounded-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const PillarsSection: React.FC = () => {
  return (
    <section
      id="pillars"
      className="relative overflow-hidden w-full py-16 sm:py-24 lg:py-40 bg-white font-display scroll-mt-20"
    >
      <PrismScatterLayer count={22} seed={11} />
      <div className="relative z-10 max-w-6xl mx-auto px-5 sm:px-8 lg:px-10">
        {/* Open Section Heading */}
        <div className="max-w-2xl mb-14 sm:mb-20 lg:mb-32">
          <h2 className="text-3xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-[-0.035em] text-ink leading-[1.06] sm:leading-[1.04] mb-4 sm:mb-5">
            Three engines, one studio pipeline.
          </h2>
          <p className="text-sm sm:text-lg text-ink-secondary leading-relaxed">
            Voice, face, and motion operating together directly inside one unified workflow.
          </p>
        </div>

        {/* Unboxed Autonomous Studio Sequence */}
        <div className="space-y-20 sm:space-y-28 lg:space-y-44">
          {/* 01 · Voice Studio */}
          <div
            id="voice"
            className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center scroll-mt-28"
          >
            <div className="lg:col-span-5 space-y-4">
              <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                01 · Live
              </div>
              <h3 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
                Voice Studio
              </h3>
              <p className="text-base text-ink-secondary leading-relaxed max-w-[40ch]">
                Transform any vocal take into a new voice while preserving natural breath, cadence, and timing.
              </p>
            </div>

            <div className="lg:col-span-7">
              <VoiceWaveCanvas />
            </div>
          </div>

          {/* 02 · Visual Studio (Complete Face Transformation) */}
          <div
            id="visual"
            className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center scroll-mt-28"
          >
            <div className="lg:col-span-7 order-2 lg:order-1">
              <FaceMorphCanvas />
            </div>

            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                02 · Phase 3
              </div>
              <h3 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
                Visual Studio
              </h3>
              <p className="text-base text-ink-secondary leading-relaxed max-w-[40ch]">
                Drop a source face or full-body photo onto an original video so your subject speaks, moves, and performs every frame of the take.
              </p>
            </div>
          </div>

          {/* 03 · Create / Video Studio */}
          <div id="create" className="space-y-12 scroll-mt-28">
            <div className="max-w-xl space-y-4">
              <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
                03 · Phase 4
              </div>
              <h3 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight">
                Create Studio
              </h3>
              <p className="text-base text-ink-secondary leading-relaxed">
                Bring converted voice, transformed performance, and pose-locked motion together on one continuous timeline.
              </p>
            </div>

            <VideoTimelineStrip />
          </div>
        </div>
      </div>
    </section>
  );
};
