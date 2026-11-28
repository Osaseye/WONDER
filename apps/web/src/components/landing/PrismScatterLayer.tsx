import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';

const WONDER_COLORS = ['#FFB36A', '#FF4EC7', '#6A4CFF', '#54E1FF'] as const;

interface ScatterShard {
  x: number;
  y: number;
  kind: 'ribbon' | 'wing' | 'spark';
  length: number;
  thickness: number;
  angle: number;
  color: string;
  alpha: number;
  phase: number;
  speed: number;
}

interface PrismScatterLayerProps {
  /** Number of sparse shards scattered along the left/right edges */
  count?: number;
  /** Deterministic seed offset so each section feels distinct */
  seed?: number;
}

function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export const PrismScatterLayer: React.FC<PrismScatterLayerProps> = ({
  count = 16,
  seed = 17,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rand = seededRandom(seed * 997 + 13);
    const shards: ScatterShard[] = [];

    for (let i = 0; i < count; i++) {
      // Keep shards along the outer margins (left 3%..16% or right 84%..97%)
      const onLeft = i % 2 === 0;
      const x = onLeft ? 0.03 + rand() * 0.13 : 0.84 + rand() * 0.13;
      const y = 0.08 + rand() * 0.84;

      const roll = rand();
      const kind: ScatterShard['kind'] =
        roll < 0.5 ? 'ribbon' : roll < 0.8 ? 'wing' : 'spark';

      shards.push({
        x,
        y,
        kind,
        length:
          kind === 'ribbon'
            ? 12 + rand() * 14
            : kind === 'wing'
              ? 8 + rand() * 8
              : 5 + rand() * 4,
        thickness: kind === 'ribbon' ? 2 + rand() * 1.2 : 3.5 + rand() * 2.5,
        angle: rand() * Math.PI * 2,
        color: WONDER_COLORS[i % WONDER_COLORS.length],
        alpha: 0.35 + rand() * 0.38,
        phase: rand() * Math.PI * 2,
        speed: 0.4 + rand() * 0.65,
      });
    }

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

    const drawFrame = (ms: number) => {
      const t = reduce ? 0 : ms * 0.001;
      ctx.clearRect(0, 0, width, height);

      for (const s of shards) {
        const px = s.x * width + Math.cos(t * s.speed + s.phase) * 7;
        const py = s.y * height + Math.sin(t * s.speed * 0.85 + s.phase) * 9;
        const rot = s.angle + Math.sin(t * 0.5 + s.phase) * 0.14;

        ctx.save();
        ctx.translate(px, py);
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = s.color;

        if (s.kind === 'spark') {
          const r = s.length;
          const inner = r * 0.24;
          ctx.beginPath();
          for (let i = 0; i < 4; i++) {
            const a = (i * Math.PI) / 2;
            const na = a + Math.PI / 4;
            if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
            ctx.lineTo(Math.cos(na) * inner, Math.sin(na) * inner);
          }
          ctx.closePath();
          ctx.fill();
        } else if (s.kind === 'wing') {
          ctx.rotate(rot);
          const w = s.length;
          const h = s.thickness;
          const skew = w * 0.35;
          ctx.beginPath();
          ctx.moveTo(-w / 2 + skew, -h / 2);
          ctx.lineTo(w / 2 + skew, -h / 2);
          ctx.lineTo(w / 2 - skew, h / 2);
          ctx.lineTo(-w / 2 - skew, h / 2);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.rotate(rot);
          ctx.beginPath();
          ctx.roundRect(-s.length / 2, -s.thickness / 2, s.length, s.thickness, s.thickness / 2);
          ctx.fill();
        }

        ctx.restore();
      }

      if (!reduce) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [count, seed, reduce]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="hidden md:block absolute inset-0 w-full h-full pointer-events-none"
    />
  );
};
