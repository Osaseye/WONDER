import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Sparkle, X, ArrowUp, NavigationArrow } from '@phosphor-icons/react';

export interface GuideTargetSpec {
  selector: string;
  title: string;
  instruction: string;
  prepare?: () => void;
}

interface ActiveSpotlight {
  rect: DOMRect;
  title: string;
  instruction: string;
}

interface StudioAssistantProps {
  onSelectVoiceTab: (mode: 'tts' | 'clone' | 'convert') => void;
  onSelectVisual: () => void;
}

const QUICK_ASKS = [
  { label: 'Clone my voice', query: 'How do I clone my voice?' },
  { label: 'Put face in video', query: 'How do I put a face image into a video?' },
  { label: 'Upload talking video', query: 'Where do I upload the original video?' },
  { label: 'Export audio', query: 'How do I export my audio?' },
] as const;

export const StudioAssistant: React.FC<StudioAssistantProps> = ({
  onSelectVoiceTab,
  onSelectVisual,
}) => {
  const reduce = useReducedMotion();
  const [promptOpen, setPromptOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [spotlight, setSpotlight] = useState<ActiveSpotlight | null>(null);
  const [activeSelector, setActiveSelector] = useState<string | null>(null);

  const resolveGuide = (raw: string): GuideTargetSpec => {
    const q = raw.toLowerCase();

    if (q.includes('original video') || q.includes('driving') || q.includes('talking video')) {
      return {
        selector: '[data-wonder-target="visual-video-input"]',
        title: '02 · Original Video',
        instruction:
          'Upload the original talking video here — your source face image will act out its speech and expressions.',
        prepare: () => onSelectVisual(),
      };
    }

    if (q.includes('face') || q.includes('swap') || q.includes('visual') || q.includes('video')) {
      return {
        selector: '[data-wonder-target="visual-face-input"]',
        title: '01 · Source Face Image',
        instruction:
          'Upload the face photo you want to use here, pair it with an original talking video, and click Generate Video.',
        prepare: () => onSelectVisual(),
      };
    }

    if (q.includes('clone') || q.includes('record') || q.includes('my voice')) {
      return {
        selector: '[data-wonder-target="tab-clone"]',
        title: 'Voice Cloning',
        instruction:
          'Switch here, name your voice, and record a 10-second reference clip or upload clean audio.',
        prepare: () => onSelectVoiceTab('clone'),
      };
    }

    if (q.includes('convert') || q.includes('transfer') || q.includes('existing')) {
      return {
        selector: '[data-wonder-target="tab-convert"]',
        title: 'Voice Conversion',
        instruction:
          'Open Voice Conversion here, drop your vocal take, pick a target voice, and convert.',
        prepare: () => onSelectVoiceTab('convert'),
      };
    }

    if (q.includes('speed') || q.includes('stability') || q.includes('control') || q.includes('format') || q.includes('wav') || q.includes('mp3')) {
      return {
        selector: '[data-wonder-target="delivery-controls"]',
        title: 'Delivery Controls',
        instruction:
          'Click Controls here to fine-tune Speed, Stability, Expressiveness, and WAV/MP3 output.',
        prepare: () => onSelectVoiceTab('tts'),
      };
    }

    if (q.includes('voice') || q.includes('accent') || q.includes('tunde') || q.includes('speaker')) {
      return {
        selector: '[data-wonder-target="voice-picker"]',
        title: 'Voice Picker',
        instruction:
          'Click here to switch between starter voices and your cloned profiles.',
        prepare: () => onSelectVoiceTab('tts'),
      };
    }

    if (q.includes('export') || q.includes('download') || q.includes('save') || q.includes('audioseal')) {
      return {
        selector: '[data-wonder-target="export-btn"]',
        title: 'Export Master',
        instruction:
          'Click Export here to download your AudioSeal-watermarked master track.',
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

    if (q.includes('generate') || q.includes('render') || q.includes('create') || q.includes('start')) {
      return {
        selector: '[data-wonder-target="generate-btn"]',
        title: 'Generate Voice',
        instruction:
          'Type your script on the canvas, then click Generate here to render straight to the bottom dock.',
        prepare: () => onSelectVoiceTab('tts'),
      };
    }

    return {
      selector: '[data-wonder-target="script-canvas"]',
      title: 'Script Canvas',
      instruction:
        'Start by typing or pasting your script directly here, then click Generate below.',
      prepare: () => onSelectVoiceTab('tts'),
    };
  };

  // Re-measure target rect on window resize while spotlight is active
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

  // Dismiss spotlight when user clicks the guided element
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

  const triggerGuide = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    const spec = resolveGuide(trimmed);
    spec.prepare?.();
    setPromptOpen(false);
    setQuery('');

    // Wait one frame so any tab switch mounts the target cleanly
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(spec.selector);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        setActiveSelector(spec.selector);
        setSpotlight({
          rect,
          title: spec.title,
          instruction: spec.instruction,
        });
      });
    });
  };

  // Compute safe callout position near the target without going off-screen
  const getCalloutPosition = (rect: DOMRect) => {
    const cardW = 296;
    const cardH = 116;
    const margin = 16;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const placeAbove = rect.bottom + cardH + 28 > vh;
    const top = placeAbove
      ? Math.max(margin, rect.top - cardH - 18)
      : Math.min(vh - cardH - margin, rect.bottom + 18);

    const idealLeft = rect.left + rect.width / 2 - cardW / 2;
    const left = Math.max(margin, Math.min(vw - cardW - margin, idealLeft));

    return { top, left };
  };

  return (
    <>
      {/* Gliding Spatial Pointer + Target Highlight Ring + Anchored Callout */}
      <AnimatePresence>
        {spotlight && (
          <>
            {/* Crisp Target Focus Ring */}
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

            {/* Gliding WONDER Pointer Cursor */}
            <motion.div
              key="wonder-cursor"
              initial={
                reduce
                  ? false
                  : {
                      opacity: 0,
                      x: window.innerWidth - 120,
                      y: window.innerHeight - 120,
                    }
              }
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

            {/* Concise Anchored Answer Bubble */}
            {(() => {
              const pos = getCalloutPosition(spotlight.rect);
              return (
                <motion.div
                  key={`callout-${activeSelector}`}
                  initial={reduce ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  style={{ top: pos.top, left: pos.left }}
                  className="fixed z-50 w-[296px] rounded-2xl bg-white/96 backdrop-blur-xl border border-black/[0.1] shadow-studio-lg p-4 font-display"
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

      {/* Compact Floating Request Trigger / Single-Line Bar */}
      <div className="fixed right-5 sm:right-7 bottom-20 z-30 font-display">
        {!promptOpen ? (
          <button
            type="button"
            onClick={() => {
              setSpotlight(null);
              setActiveSelector(null);
              setPromptOpen(true);
            }}
            aria-label="Ask WONDER anything"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/95 backdrop-blur-xl border border-black/[0.08] shadow-pill text-xs sm:text-[13px] font-semibold text-ink hover:border-ink transition-colors tactile-press"
          >
            <Sparkle weight="fill" className="w-3.5 h-3.5 text-ink" />
            <span>Ask WONDER anything</span>
          </button>
        ) : (
          <div className="w-[calc(100vw-2.5rem)] sm:w-[400px] rounded-2xl bg-white/96 backdrop-blur-xl border border-black/[0.1] shadow-studio-lg p-3 space-y-2.5">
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
                disabled={!query.trim()}
                aria-label="Show me"
                className="w-8 h-8 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-35 text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowUp weight="bold" className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPromptOpen(false)}
                aria-label="Close prompt"
                className="w-8 h-8 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed flex items-center justify-center shrink-0 transition-colors"
              >
                <X weight="bold" className="w-3.5 h-3.5" />
              </button>
            </form>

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
          </div>
        )}
      </div>
    </>
  );
};
