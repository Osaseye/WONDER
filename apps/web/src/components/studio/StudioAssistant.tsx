import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Sparkle, X, ArrowUp, NavigationArrow } from '@phosphor-icons/react';
import {
  inferVoiceControlsFromPrompt,
  type VoiceControlRecommendation,
} from '@/lib/voiceControlAdvisor';

export interface GuideTargetSpec {
  selector: string;
  title: string;
  instruction: string;
  targetStudio?: 'voice' | 'visual' | 'create' | null;
  prepare?: () => void;
}

interface PendingStudioSwitch {
  spec: GuideTargetSpec;
  targetStudio: 'voice' | 'visual' | 'create';
}

const STUDIO_LABELS: Record<'voice' | 'visual' | 'create', string> = {
  voice: 'Voice',
  visual: 'Visual',
  create: 'Create',
};

interface ActiveSpotlight {
  rect: DOMRect;
  title: string;
  instruction: string;
}

interface StudioAssistantProps {
  currentStudio: 'voice' | 'visual' | 'create';
  onSelectVoiceTab: (mode: 'tts' | 'clone' | 'convert') => void;
  onSelectVisual: () => void;
  onSelectCreate: () => void;
  onApplyVoiceControls?: (rec: VoiceControlRecommendation) => void;
  promptOpen: boolean;
  onPromptOpenChange: (open: boolean) => void;
}

const QUICK_ASKS = [
  { label: 'Tune voice controls', query: 'Help me set Speed, Stability, and Expressiveness for my voice' },
  { label: 'Clone my exact voice', query: 'How do I clone my voice so it sounds just like me?' },
  { label: 'AI Mouth-Sync', query: 'How do I sync voiceover to mouth movement?' },
  { label: 'Swap face or body', query: 'How do I put a face image into a video?' },
] as const;

function getInitialPos() {
  if (typeof window === 'undefined') return { x: 1120, y: 640 };
  return {
    x: Math.max(20, window.innerWidth - 76),
    y: Math.max(80, window.innerHeight - 92),
  };
}

export const StudioAssistant: React.FC<StudioAssistantProps> = ({
  currentStudio,
  onSelectVoiceTab,
  onSelectVisual,
  onSelectCreate,
  onApplyVoiceControls,
  promptOpen,
  onPromptOpenChange,
}) => {
  const reduce = useReducedMotion();
  const [query, setQuery] = useState('');
  const [thinking, setThinking] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [spotlight, setSpotlight] = useState<ActiveSpotlight | null>(null);
  const [activeSelector, setActiveSelector] = useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<PendingStudioSwitch | null>(null);

  // Movable floating icon position
  const [pos, setPos] = useState<{ x: number; y: number }>(getInitialPos);
  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  // Keep floating icon clamped inside viewport on resize
  useEffect(() => {
    const clampOnResize = () => {
      setPos((prev) => ({
        x: Math.max(16, Math.min(window.innerWidth - 64, prev.x)),
        y: Math.max(72, Math.min(window.innerHeight - 64, prev.y)),
      }));
    };
    window.addEventListener('resize', clampOnResize);
    return () => window.removeEventListener('resize', clampOnResize);
  }, []);

  const setPromptOpen = (next: boolean) => {
    if (next) {
      setSpotlight(null);
      setActiveSelector(null);
    } else {
      setPendingSwitch(null);
    }
    onPromptOpenChange(next);
  };

  const resolveGuide = (raw: string): GuideTargetSpec => {
    const q = raw.toLowerCase();

    if (
      q.includes('audio') ||
      q.includes('voiceover') ||
      q.includes('pick audio') ||
      q.includes('upload audio')
    ) {
      return {
        selector: '[data-wonder-target="create-audio-btn"]',
        title: 'Pick or Upload Audio',
        instruction:
          'Click Audio here to pick any Voice Studio render or upload an audio file straight from your computer.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (q.includes('move') || q.includes('reorder') || q.includes('rearrange') || q.includes('swap clip')) {
      return {
        selector: '[data-wonder-target="create-move-btn"]',
        title: 'Move Clip Earlier or Later',
        instruction:
          'Split or add multiple video/audio clips, then use ← / → here to move the active segment to any other part of the video.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (q.includes('merge') || q.includes('rejoin') || q.includes('join')) {
      return {
        selector: '[data-wonder-target="create-merge-btn"]',
        title: 'Merge Split Clips',
        instruction:
          'Select Video or Audio, slide near a split seam, and click Merge here to rejoin the ribbon seamlessly.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (q.includes('delete') || q.includes('remove')) {
      return {
        selector: '[data-wonder-target="create-delete-btn"]',
        title: 'Delete Frame or Audio Slice',
        instruction:
          'Tap Video or Audio on the curved ribbon, center the slice you want gone, and click Delete here.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (q.includes('split') || q.includes('cut') || q.includes('trim') || q.includes('break')) {
      return {
        selector: '[data-wonder-target="create-split-btn"]',
        title: 'Split Video or Audio',
        instruction:
          'Tap either the Video or Audio concave ribbon, swipe to your cut point, and click Split here.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (
      q.includes('mouth') ||
      q.includes('sync') ||
      q.includes('lip') ||
      q.includes('ai assist')
    ) {
      return {
        selector: '[data-wonder-target="create-ai-btn"]',
        title: 'AI Mouth-Sync',
        instruction:
          'Click AI Mouth-Sync here to lock your audio waveform ribbon directly to speaker mouth movement.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (
      q.includes('combine') ||
      q.includes('mix') ||
      q.includes('add media') ||
      q.includes('upload video') ||
      q.includes('timeline')
    ) {
      return {
        selector: '[data-wonder-target="create-add-media"]',
        title: 'Pick or Upload Video',
        instruction:
          'Click Video here to load a Visual Studio render or upload an MP4/MOV straight from your computer.',
        targetStudio: 'create',
        prepare: () => onSelectCreate(),
      };
    }

    if (q.includes('original video') || q.includes('driving') || q.includes('talking video')) {
      return {
        selector: '[data-wonder-target="visual-video-input"]',
        title: '02 · Original Video',
        instruction:
          'Upload the original talking video here — your source photo will act out its speech and expressions.',
        targetStudio: 'visual',
        prepare: () => onSelectVisual(),
      };
    }

    if (q.includes('face') || q.includes('body') || q.includes('swap') || q.includes('visual') || q.includes('video')) {
      return {
        selector: '[data-wonder-target="visual-face-input"]',
        title: '01 · Source Image',
        instruction:
          'Upload your source face or full-body photo here, pair it with an original video, and click Generate Video.',
        targetStudio: 'visual',
        prepare: () => onSelectVisual(),
      };
    }

    if (q.includes('clone') || q.includes('record') || q.includes('my voice')) {
      return {
        selector: '[data-wonder-target="tab-clone"]',
        title: 'Voice Cloning',
        instruction:
          'Switch here, name your voice, and record a 10-second reference clip or upload clean audio.',
        targetStudio: 'voice',
        prepare: () => onSelectVoiceTab('clone'),
      };
    }

    if (q.includes('convert') || q.includes('transfer') || q.includes('existing')) {
      return {
        selector: '[data-wonder-target="tab-convert"]',
        title: 'Voice Conversion',
        instruction:
          'Open Voice Conversion here, drop your vocal take, pick a target voice, and convert.',
        targetStudio: 'voice',
        prepare: () => onSelectVoiceTab('convert'),
      };
    }

    if (
      q.includes('speed') ||
      q.includes('stability') ||
      q.includes('stable') ||
      q.includes('expressive') ||
      q.includes('control') ||
      q.includes('slider') ||
      q.includes('tune') ||
      q.includes('fast') ||
      q.includes('slow') ||
      q.includes('calm') ||
      q.includes('hype') ||
      q.includes('energetic') ||
      q.includes('podcast') ||
      q.includes('documentary') ||
      q.includes('storytelling') ||
      q.includes('skit') ||
      q.includes('format') ||
      q.includes('wav') ||
      q.includes('mp3')
    ) {
      const rec = inferVoiceControlsFromPrompt(raw);
      return {
        selector: '[data-wonder-target="delivery-controls"]',
        title: `WONDER Tuned · ${rec.label}`,
        instruction: `${rec.explanation} Click Controls here anytime to inspect or fine-tune.`,
        targetStudio: 'voice',
        prepare: () => {
          onSelectVoiceTab('tts');
          onApplyVoiceControls?.(rec);
        },
      };
    }

    if (q.includes('voice') || q.includes('accent') || q.includes('tunde') || q.includes('speaker')) {
      return {
        selector: '[data-wonder-target="voice-picker"]',
        title: 'Voice Picker',
        instruction:
          'Click here to switch between starter voices and your cloned profiles.',
        targetStudio: 'voice',
        prepare: () => onSelectVoiceTab('tts'),
      };
    }

    if (q.includes('export') || q.includes('download') || q.includes('save')) {
      const hasCreateExport = !!document.querySelector('[data-wonder-target="create-export-btn"]');
      return {
        selector: hasCreateExport
          ? '[data-wonder-target="create-export-btn"]'
          : '[data-wonder-target="export-btn"]',
        title: 'Export Master',
        instruction: hasCreateExport
          ? 'Click Export here to render and download your final edited video.'
          : 'Click Export here to download your AudioSeal-watermarked master track.',
      };
    }

    if (
      q.includes('setting') ||
      q.includes('account') ||
      q.includes('password') ||
      q.includes('profile')
    ) {
      return {
        selector: '[data-wonder-target="settings-btn"]',
        title: 'Workspace Settings',
        instruction:
          'Open Settings here to edit your profile, default audio/video formats, cloned voices, plan, or password.',
      };
    }

    if (q.includes('library') || q.includes('history') || q.includes('render') || q.includes('naira') || q.includes('price') || q.includes('upgrade')) {
      return {
        selector: '[data-wonder-target="library-btn"]',
        title: 'Studio Library & Plan',
        instruction:
          'Open Library here to browse your voices, replay past renders, or upgrade to Creator (₦15,000/mo).',
      };
    }

    if (q.includes('generate') || q.includes('render') || q.includes('start')) {
      return {
        selector: '[data-wonder-target="generate-btn"]',
        title: 'Generate Voice',
        instruction:
          'Type your script on the canvas, then click Generate here to render straight to Voice Studio.',
        targetStudio: 'voice',
        prepare: () => onSelectVoiceTab('tts'),
      };
    }

    return {
      selector: '[data-wonder-target="script-canvas"]',
      title: 'Script Canvas',
      instruction:
        'Type or paste your script directly here, or switch tabs at the top to use Visual or Create Studio.',
      targetStudio: 'voice',
      prepare: () => onSelectVoiceTab('tts'),
    };
  };

  useEffect(() => {
    if (!activeSelector) return;
    const handleResize = () => {
      const el = document.querySelector<HTMLElement>(activeSelector);
      if (el) {
        const rect = el.getBoundingClientRect();
        setSpotlight((prev) => (prev ? { ...prev, rect } : null));
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [activeSelector]);

  useEffect(() => {
    if (!activeSelector) return;
    const el = document.querySelector<HTMLElement>(activeSelector);
    if (!el) return;
    const dismiss = () => {
      setSpotlight(null);
      setActiveSelector(null);
    };
    el.addEventListener('click', dismiss, { once: true });
    return () => el.removeEventListener('click', dismiss);
  }, [activeSelector]);

  const WONDER_AI_URL =
    (import.meta.env.VITE_WONDER_AI_URL as string | undefined) ||
    'https://wonder-ai.inventra.workers.dev';

  const executeGuideSpec = (finalSpec: GuideTargetSpec) => {
    finalSpec.prepare?.();
    setPendingSwitch(null);
    setPromptOpen(false);
    setHovered(false);
    setQuery('');

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(finalSpec.selector);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        setActiveSelector(finalSpec.selector);
        setSpotlight({
          rect,
          title: finalSpec.title,
          instruction: finalSpec.instruction,
        });
      });
    });
  };

  const triggerGuide = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;

    setPendingSwitch(null);
    setThinking(true);
    let spec: GuideTargetSpec | null = null;

    const lower = trimmed.toLowerCase();
    const isVoiceTuningQuery =
      lower.includes('speed') ||
      lower.includes('stability') ||
      lower.includes('stable') ||
      lower.includes('expressive') ||
      lower.includes('control') ||
      lower.includes('slider') ||
      lower.includes('tune') ||
      lower.includes('fast') ||
      lower.includes('slow') ||
      lower.includes('calm') ||
      lower.includes('hype') ||
      lower.includes('energetic') ||
      lower.includes('podcast') ||
      lower.includes('documentary') ||
      lower.includes('storytelling');

    if (!isVoiceTuningQuery) {
      try {
        const res = await fetch(`${WONDER_AI_URL.replace(/\/$/, '')}/ask`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: trimmed, currentStudio }),
        });

        if (res.ok) {
          const data = (await res.json()) as {
            studio?: 'voice' | 'visual' | 'create' | null;
            voiceTab?: 'tts' | 'clone' | 'convert' | null;
            target?: string | null;
            title?: string;
            instruction?: string;
          };

          const prepare = () => {
            if (data.studio === 'visual') onSelectVisual();
            else if (data.studio === 'create') onSelectCreate();
            else if (data.studio === 'voice') {
              onSelectVoiceTab(data.voiceTab ?? 'tts');
            }
          };

          const safeTarget =
            typeof data.target === 'string' && /^[a-z0-9_-]{1,64}$/i.test(data.target)
              ? data.target
              : null;
          const fallbackLocal = resolveGuide(trimmed);
          const resolvedStudio =
            data.studio === 'voice' || data.studio === 'visual' || data.studio === 'create'
              ? data.studio
              : null;
          spec = {
            selector: safeTarget
              ? `[data-wonder-target="${safeTarget}"]`
              : fallbackLocal.selector,
            title: data.title || fallbackLocal.title,
            instruction: data.instruction || fallbackLocal.instruction,
            targetStudio: resolvedStudio ?? fallbackLocal.targetStudio ?? null,
            prepare: resolvedStudio ? prepare : fallbackLocal.prepare,
          };
        }
      } catch {
        // Fall back cleanly to local deterministic guide when offline
      } finally {
        setThinking(false);
      }
    } else {
      setThinking(false);
    }

    const finalSpec = spec ?? resolveGuide(trimmed);
    const nextStudio = finalSpec.targetStudio ?? null;
    if (
      (currentStudio === 'create' || currentStudio === 'visual') &&
      nextStudio &&
      nextStudio !== currentStudio
    ) {
      setPendingSwitch({ spec: finalSpec, targetStudio: nextStudio });
      return;
    }

    executeGuideSpec(finalSpec);
  };

  const getCalloutPosition = (rect: DOMRect) => {
    const cardW = Math.min(296, window.innerWidth - 32);
    const cardH = 122;
    const margin = 16;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const placeAbove = rect.bottom + cardH + 28 > vh;
    const top = placeAbove
      ? Math.max(margin, rect.top - cardH - 18)
      : Math.min(vh - cardH - margin, rect.bottom + 18);

    const idealLeft = rect.left + rect.width / 2 - cardW / 2;
    const left = Math.max(margin, Math.min(vw - cardW - margin, idealLeft));

    return { top, left, width: cardW };
  };

  // Safe anchor for the open prompt card near the movable icon's current position
  const getPromptPosition = () => {
    if (typeof window === 'undefined') return { left: 16, top: 200 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(390, vw - 24);
    const cardH = 124;
    const left = Math.max(12, Math.min(vw - cardW - 12, pos.x - cardW + 44));
    const top = Math.max(72, Math.min(vh - cardH - 16, pos.y - cardH + 44));
    return { left, top, width: cardW };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    dragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      dragRef.current.moved = true;
    }
    const nextX = Math.max(16, Math.min(window.innerWidth - 60, dragRef.current.originX + dx));
    const nextY = Math.max(72, Math.min(window.innerHeight - 60, dragRef.current.originY + dy));
    setPos({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    if (!wasMoved) {
      setSpotlight(null);
      setActiveSelector(null);
      setPromptOpen(true);
    }
  };

  const openLeftSide = typeof window !== 'undefined' && pos.x < window.innerWidth / 2;

  return (
    <>
      {/* Gliding Spatial Pointer + Target Highlight Ring + Anchored Callout */}
      <AnimatePresence>
        {spotlight && (
          <>
            <motion.div
              key={`ring-${activeSelector}`}
              initial={reduce ? false : { opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 280, damping: 26 }}
              style={{
                top: spotlight.rect.top - 5,
                left: spotlight.rect.left - 5,
                width: spotlight.rect.width + 10,
                height: spotlight.rect.height + 10,
              }}
              className="fixed z-40 rounded-2xl border-2 border-ink pointer-events-none shadow-[0_0_0_6px_rgba(10,10,11,0.06)]"
            />

            {/* Gliding WONDER Pointer Cursor flying straight from movable icon */}
            <motion.div
              key="wonder-cursor"
              initial={reduce ? false : { opacity: 0, x: pos.x, y: pos.y }}
              animate={{
                opacity: 1,
                x: spotlight.rect.left + spotlight.rect.width - 6,
                y: spotlight.rect.top + spotlight.rect.height - 6,
              }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 180, damping: 22 }}
              className="fixed top-0 left-0 z-50 pointer-events-none flex items-start gap-1.5"
            >
              <NavigationArrow
                weight="fill"
                className="w-5 h-5 text-ink -rotate-12 drop-shadow-sm"
              />
              <span className="px-2 py-0.5 rounded-full bg-ink text-white font-mono text-[10px] font-medium tracking-wider uppercase shadow-sm">
                Wonder
              </span>
            </motion.div>

            {(() => {
              const calloutPos = getCalloutPosition(spotlight.rect);
              return (
                <motion.div
                  key={`callout-${activeSelector}`}
                  initial={reduce ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  style={{
                    top: calloutPos.top,
                    left: calloutPos.left,
                    width: calloutPos.width,
                  }}
                  className="fixed z-50 rounded-2xl bg-white/96 backdrop-blur-xl border border-black/[0.1] shadow-studio-lg p-4 font-display"
                >
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <div className="inline-flex items-center gap-1.5">
                      <Sparkle weight="fill" className="w-3.5 h-3.5 text-ink" />
                      <span className="text-xs font-bold text-ink">
                        {spotlight.title}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSpotlight(null);
                        setActiveSelector(null);
                      }}
                      aria-label="Dismiss guide"
                      className="text-ink-muted hover:text-ink transition-colors"
                    >
                      <X weight="bold" className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="text-xs text-ink-secondary leading-relaxed mb-3">
                    {spotlight.instruction}
                  </p>

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setSpotlight(null);
                        setActiveSelector(null);
                        setPromptOpen(true);
                      }}
                      className="text-[11px] font-medium text-ink-secondary hover:text-ink transition-colors"
                    >
                      Ask another
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSpotlight(null);
                        setActiveSelector(null);
                      }}
                      className="px-3 py-1 rounded-full bg-ink text-white text-[11px] font-semibold hover:bg-accent-hover transition-colors"
                    >
                      Got it
                    </button>
                  </div>
                </motion.div>
              );
            })()}
          </>
        )}
      </AnimatePresence>

      {/* Movable Icon-First Trigger (Expands on Hover or Click, Draggable Anywhere) */}
      {!promptOpen ? (
        <div
          style={{
            left: pos.x,
            top: pos.y,
            transform: openLeftSide ? 'translateX(0)' : 'translateX(calc(-100% + 44px))',
          }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          className="fixed z-30 hidden sm:block font-display"
        >
          <button
            type="button"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            aria-label="Ask WONDER anything (drag to move)"
            title="Click to ask · Drag to move"
            className={`h-11 rounded-full bg-ink text-white border border-black/[0.12] shadow-studio-lg flex items-center justify-center transition-all duration-200 cursor-grab active:cursor-grabbing touch-none select-none ${
              hovered ? 'px-4 gap-2' : 'w-11 px-0'
            }`}
          >
            <Sparkle weight="fill" className="w-4 h-4 shrink-0 text-white" />
            {hovered && (
              <span className="text-xs font-semibold whitespace-nowrap">
                Ask WONDER anything
              </span>
            )}
          </button>
        </div>
      ) : (
        (() => {
          const promptPos = getPromptPosition();
          return (
            <div
              style={{
                left: promptPos.left,
                top: promptPos.top,
                width: promptPos.width,
              }}
              className="fixed z-40 rounded-2xl bg-white/96 backdrop-blur-xl border border-black/[0.1] shadow-studio-lg p-3 space-y-2.5 font-display"
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  triggerGuide(query);
                }}
                className="flex items-center gap-2"
              >
                <Sparkle weight="fill" className="w-4 h-4 text-ink shrink-0 ml-1" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ask WONDER anything..."
                  className="flex-1 bg-transparent text-xs sm:text-sm text-ink placeholder:text-ink-muted focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!query.trim() || thinking}
                  aria-label="Show me"
                  className="w-8 h-8 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-35 text-white flex items-center justify-center shrink-0 transition-colors"
                >
                  {thinking ? (
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                  ) : (
                    <ArrowUp weight="bold" className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPromptOpen(false);
                    setHovered(false);
                  }}
                  aria-label="Close prompt"
                  className="w-8 h-8 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed flex items-center justify-center shrink-0 transition-colors"
                >
                  <X weight="bold" className="w-3.5 h-3.5" />
                </button>
              </form>

              {pendingSwitch ? (
                <div className="pt-2 border-t border-line space-y-2">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-ink">
                      Switch to {STUDIO_LABELS[pendingSwitch.targetStudio]} Studio?
                    </p>
                    <p className="text-[11px] text-ink-secondary leading-relaxed">
                      “{pendingSwitch.spec.title}” is in {STUDIO_LABELS[pendingSwitch.targetStudio]} Studio. Switching leaves your active {STUDIO_LABELS[currentStudio]} Studio view.
                    </p>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPendingSwitch(null)}
                      className="px-3 py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[11px] font-medium text-ink transition-colors"
                    >
                      Stay here
                    </button>
                    <button
                      type="button"
                      onClick={() => executeGuideSpec(pendingSwitch.spec)}
                      className="px-3 py-1 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold transition-colors"
                    >
                      Switch &amp; show
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-line">
                  {QUICK_ASKS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => triggerGuide(item.query)}
                      className="px-2.5 py-1 rounded-full border border-line hover:border-ink text-[11px] font-medium text-ink-secondary hover:text-ink transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })()
      )}
    </>
  );
};
