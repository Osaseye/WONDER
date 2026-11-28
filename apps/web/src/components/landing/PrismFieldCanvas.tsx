import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';

const WONDER_COLORS = ['#FFB36A', '#FF4EC7', '#6A4CFF', '#54E1FF'] as const;

interface PrismShard {
  /** Normalized anchor position (0..1) */
  ax: number;
  ay: number;
  /** Current offset in px */
  ox: number;
  oy: number;
  /** Velocity in px */
  vx: number;
  vy: number;
  /** Visual geometry */
  kind: 'ribbon' | 'wing' | 'spark';
  length: number;
  thickness: number;
  baseAngle: number;
  angle: number;
  color: string;
  alpha: number;
  phase: number;
  speed: number;
}

function createShards(count: number): PrismShard[] {
  const shards: PrismShard[] = [];
  for (let i = 0; i < count; i++) {
    // Distribute in an organic perimeter ring around the center text sanctuary
    const theta = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
    const radiusX = 0.28 + Math.random() * 0.21;
    const radiusY = 0.24 + Math.random() * 0.23;

    const ax = 0.5 + Math.cos(theta) * radiusX;
    const ay = 0.5 + Math.sin(theta) * radiusY;

    const roll = Math.random();
    const kind: PrismShard['kind'] =
      roll < 0.56 ? 'ribbon' : roll < 0.84 ? 'wing' : 'spark';

    // Color smoothly flows around the ring matching the WONDER logo spectrum
    const normAngle = ((theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const colorIdx = Math.floor((normAngle / (Math.PI * 2)) * WONDER_COLORS.length) % WONDER_COLORS.length;

    shards.push({
      ax,
      ay,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
      kind,
      length: kind === 'ribbon' ? 14 + Math.random() * 20 : kind === 'wing' ? 10 + Math.random() * 10 : 6 + Math.random() * 5,
      thickness: kind === 'ribbon' ? 2.2 + Math.random() * 1.4 : 4 + Math.random() * 3,
      baseAngle: theta + Math.PI / 2 + (Math.random() - 0.5) * 0.5,
      angle: theta + Math.PI / 2,
      color: WONDER_COLORS[colorIdx],
      alpha: 0.42 + Math.random() * 0.46,
      phase: Math.random() * Math.PI * 2,
      speed: 0.5 + Math.random() * 0.9,
    });
  }
  return shards;
}

export const PrismFieldCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const shards = createShards(54);
    const pointer = { x: -9999, y: -9999, active: false };

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawStar = (x: number, y: number, r: number, color: string, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      const inner = r * 0.24;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const na = a + Math.PI / 4;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.lineTo(Math.cos(na) * inner, Math.sin(na) * inner);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawWing = (
      x: number,
      y: number,
      w: number,
      h: number,
      angle: number,
      color: string,
      alpha: number
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      const skew = w * 0.35;
      ctx.beginPath();
      ctx.moveTo(-w / 2 + skew, -h / 2);
      ctx.lineTo(w / 2 + skew, -h / 2);
      ctx.lineTo(w / 2 - skew, h / 2);
      ctx.lineTo(-w / 2 - skew, h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawRibbon = (
      x: number,
      y: number,
      len: number,
      thick: number,
      angle: number,
      color: string,
      alpha: number
    ) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      const r = thick / 2;
      ctx.beginPath();
      ctx.roundRect(-len / 2, -thick / 2, len, thick, r);
      ctx.fill();
      ctx.restore();
    };

    const renderFrame = (timeMs: number) => {
      const t = timeMs * 0.001;
      ctx.clearRect(0, 0, width, height);

      for (const s of shards) {
        const driftX = reduce ? 0 : Math.cos(t * s.speed + s.phase) * 10;
        const driftY = reduce ? 0 : Math.sin(t * s.speed * 0.85 + s.phase) * 12;

        const homeX = s.ax * width + driftX;
        const homeY = s.ay * height + driftY;

        if (!reduce && pointer.active) {
          const px = homeX + s.ox;
          const py = homeY + s.oy;
          const dx = px - pointer.x;
          const dy = py - pointer.y;
          const dist = Math.hypot(dx, dy);
          const radius = 170;
          if (dist > 0.1 && dist < radius) {
            const force = ((radius - dist) / radius) * 2.2;
            s.vx += (dx / dist) * force;
            s.vy += (dy / dist) * force;
          }
        }

        // Spring return to home
        s.vx += -s.ox * 0.045;
        s.vy += -s.oy * 0.045;
        s.vx *= 0.86;
        s.vy *= 0.86;
        s.ox += s.vx;
        s.oy += s.vy;

        const x = homeX + s.ox;
        const y = homeY + s.oy;

        // Subtle acoustic breath on ribbon length
        const breath = reduce ? 1 : 0.86 + Math.sin(t * (s.speed * 1.4) + s.phase) * 0.18;
        const targetAngle = s.baseAngle + (reduce ? 0 : Math.sin(t * 0.6 + s.phase) * 0.16);
        s.angle += (targetAngle - s.angle) * 0.1;

        if (s.kind === 'spark') {
          drawStar(x, y, s.length * breath, s.color, s.alpha);
        } else if (s.kind === 'wing') {
          drawWing(x, y, s.length, s.thickness, s.angle, s.color, s.alpha * 0.85);
        } else {
          drawRibbon(x, y, s.length * breath, s.thickness, s.angle, s.color, s.alpha);
        }
      }

      if (!reduce) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave);

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [reduce]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none"
    />
  );
};
