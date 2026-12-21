import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Play,
  Pause,
  Rewind,
  FastForward,
  DownloadSimple,
  ShieldCheck,
  X,
  CircleNotch,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import type { StudioRender } from '@/data/studioVoices';
import {
  downloadMediaFile,
  inferMediaExtension,
  sanitizeDownloadFilename,
} from '@/lib/downloadMedia';

interface StudioTransportDockProps {
  render: StudioRender;
  isPlaying: boolean;
  onPlay: () => void;
  onPause: () => void;
  onClose: () => void;
}

export const StudioTransportDock: React.FC<StudioTransportDockProps> = ({
  render,
  isPlaying,
  onPlay,
  onPause,
  onClose,
}) => {
  const reduce = useReducedMotion();
  const [currentTime, setCurrentTime] = useState(0);
  const [realDurationSec, setRealDurationSec] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const onPauseRef = useRef(onPause);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const effectiveDuration = realDurationSec && realDurationSec > 0 ? realDurationSec : render.durationSec;

  useEffect(() => {
    onPauseRef.current = onPause;
  }, [onPause]);

  // Real HTML5 audio playback when render carries an R2 audioUrl
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !render.audioUrl) return;
    if (isPlaying) {
      let cancelled = false;
      audio
        .play()
        .then(() => {
          if (!cancelled) setPlaybackError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const isAutoplayBlocked =
            err instanceof DOMException && err.name === 'NotAllowedError';
          setPlaybackError(
            isAutoplayBlocked
              ? 'Browser blocked automatic playback.'
              : 'Audio playback failed. Please try again.'
          );
          onPauseRef.current();
        });
      return () => {
        cancelled = true;
      };
    } else {
      audio.pause();
    }
  }, [isPlaying, render.audioUrl]);

  useEffect(() => {
    if (!isPlaying || render.audioUrl) return;

    let rafId = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = (now - last) * 0.001;
      last = now;

      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= render.durationSec) {
          return render.durationSec;
        }
        return next;
      });

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, render.durationSec, render.audioUrl]);

  // Cleanly stop playback when reaching the end (never inside a setState updater)
  useEffect(() => {
    if (!render.audioUrl && isPlaying && currentTime >= effectiveDuration) {
      onPauseRef.current();
    }
  }, [isPlaying, currentTime, effectiveDuration, render.audioUrl]);

  const progress =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const formatClock = (totalSeconds: number) => {
    const clamped =
      Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleRetryPlay = () => {
    setPlaybackError(null);
    const audio = audioRef.current;
    if (audio && render.audioUrl) {
      if (audio.error) {
        audio.load();
      }
      if (currentTime >= effectiveDuration - 0.1) {
        setCurrentTime(0);
        audio.currentTime = 0;
      }
      audio
        .play()
        .then(() => {
          setPlaybackError(null);
          onPlay();
        })
        .catch(() => {
          setPlaybackError('Audio playback failed. Please try again.');
          onPauseRef.current();
        });
      return;
    }
    onPlay();
  };

  const handleTogglePlay = () => {
    setPlaybackError(null);
    if (isPlaying) {
      onPause();
    } else {
      if (currentTime >= effectiveDuration - 0.1) {
        setCurrentTime(0);
        if (audioRef.current) audioRef.current.currentTime = 0;
      }
      onPlay();
    }
  };

  const handleSkipBack = () => {
    const next = Math.max(0, currentTime - 5);
    setCurrentTime(next);
    if (audioRef.current) audioRef.current.currentTime = next;
  };

  const handleSkipForward = () => {
    const next = Math.min(effectiveDuration, currentTime + 5);
    setCurrentTime(next);
    if (audioRef.current) audioRef.current.currentTime = next;
  };

  const handleExportDownload = async () => {
    if (downloading) return;
    const fallbackExt = render.format.includes('MP3') ? 'mp3' : 'wav';
    if (render.audioUrl) {
      setDownloading(true);
      try {
        const ext = inferMediaExtension(render.audioUrl, fallbackExt);
        const filename = sanitizeDownloadFilename(render.title, ext);
        await downloadMediaFile(render.audioUrl, filename);
        toast.success('Download started', {
          description: `${filename} (${render.format})`,
        });
      } finally {
        setDownloading(false);
      }
      return;
    }
    toast.success('Export ready', {
      description: `Downloading ${render.title} (${render.format}).`,
    });
  };

  return (
    <motion.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="relative shrink-0 bg-white border-t border-line"
    >
      {render.audioUrl && (
        <audio
          ref={audioRef}
          src={render.audioUrl}
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
              setRealDurationSec(e.currentTarget.duration);
            }
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => onPauseRef.current()}
          onError={() => {
            setPlaybackError('Unable to load audio stream.');
            onPauseRef.current();
          }}
          className="hidden"
        />
      )}
      {playbackError && (
        <div
          role="alert"
          className="border-b border-line bg-canvas-recessed/70 px-4 sm:px-8 py-1.5"
        >
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 text-xs">
            <span className="text-ink-secondary truncate">{playbackError}</span>
            <button
              type="button"
              onClick={handleRetryPlay}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold transition-colors shrink-0 tactile-press"
            >
              <Play weight="fill" className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}
      {/* Mobile Progress Hairline along top edge */}
      <div className="md:hidden absolute top-0 inset-x-0 h-[2px] bg-line">
        <div
          className="h-full bg-ink transition-[width] duration-75"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div className="max-w-5xl mx-auto h-16 px-4 sm:px-8 flex items-center justify-between gap-3 sm:gap-5">
        {/* Left: Rewind (sm+) + Play/Pause + Forward (sm+) + Track Info */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 sm:flex-initial">
          <button
            type="button"
            onClick={handleSkipBack}
            aria-label="Rewind 5 seconds"
            title="Back 5s"
            className="hidden sm:flex w-8 h-8 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed items-center justify-center shrink-0 transition-colors"
          >
            <Rewind weight="fill" className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
            className="w-9 h-9 rounded-full bg-ink hover:bg-accent-hover text-white flex items-center justify-center shrink-0 transition-colors tactile-press"
          >
            {isPlaying ? (
              <Pause weight="fill" className="w-3.5 h-3.5" />
            ) : (
              <Play weight="fill" className="w-3.5 h-3.5 ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={handleSkipForward}
            aria-label="Forward 5 seconds"
            title="Forward 5s"
            className="hidden sm:flex w-8 h-8 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed items-center justify-center shrink-0 transition-colors"
          >
            <FastForward weight="fill" className="w-3.5 h-3.5" />
          </button>

          <div className="min-w-0 flex-1 pl-0.5 sm:pl-1">
            <div className="text-xs sm:text-sm font-semibold text-ink truncate sm:max-w-[180px]">
              {render.title}
            </div>
            <div className="text-[11px] text-ink-muted truncate">
              {render.voiceName} · {formatClock(currentTime)} / {formatClock(effectiveDuration)}
            </div>
          </div>
        </div>

        {/* Center: Interactive Waveform Scrubber (Desktop / Tablet) */}
        <div className="hidden md:flex flex-1 items-center gap-3.5 max-w-md">
          <span className="font-mono text-[11px] text-ink-muted tabular-nums w-9 text-right">
            {formatClock(currentTime)}
          </span>

          <div
            className="flex-1 h-8 flex items-center gap-1 cursor-pointer select-none"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const seekSec = pct * effectiveDuration;
              setCurrentTime(seekSec);
              if (audioRef.current) audioRef.current.currentTime = seekSec;
            }}
            title="Click to seek"
          >
            {render.bars.map((height, idx) => {
              const barPct = ((idx + 1) / render.bars.length) * 100;
              const passed = barPct <= progress;
              const clampedHeight = Math.max(12, Math.min(100, Math.round(height)));
              return (
                <span
                  key={idx}
                  className={`flex-1 rounded-full transition-colors ${
                    passed ? 'bg-ink' : 'bg-line-strong'
                  }`}
                  style={{ height: `${clampedHeight}%` }}
                />
              );
            })}
          </div>

          <span className="font-mono text-[11px] text-ink-muted tabular-nums w-9">
            {formatClock(effectiveDuration)}
          </span>
        </div>

        {/* Right: Provenance + Export + Close */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <span className="hidden lg:inline-flex items-center gap-1 font-mono text-[11px] text-ink-secondary">
            <ShieldCheck weight="fill" className="w-3.5 h-3.5 text-ink" />
            AudioSeal
          </span>

          <button
            type="button"
            data-wonder-target="export-btn"
            disabled={downloading}
            onClick={() => void handleExportDownload()}
            aria-label={downloading ? 'Downloading audio' : 'Export audio'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white hover:bg-canvas-recessed disabled:opacity-60 border border-line-strong text-xs font-semibold text-ink transition-colors tactile-press"
          >
            {downloading ? (
              <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <DownloadSimple weight="bold" className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {downloading ? 'Downloading…' : 'Export'}
            </span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close audio player"
            title="Close player"
            className="w-8 h-8 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed flex items-center justify-center transition-colors"
          >
            <X weight="bold" className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </motion.div>
  );
};
