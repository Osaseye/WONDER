import React, { useEffect, useState } from 'react';
import {
  Play,
  Pause,
  Rewind,
  Sparkle,
  DownloadSimple,
  Plus,
  FilmStrip,
  Waveform,
  Person,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import type { StudioRender } from '@/data/studioVoices';
import stageVideoImg from '@/assets/stage-video.jpg';

interface CreateStudioWorkspaceProps {
  voiceRenders: StudioRender[];
}

export const CreateStudioWorkspace: React.FC<CreateStudioWorkspaceProps> = ({
  voiceRenders,
}) => {
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(24);
  const [selectedVoiceId, setSelectedVoiceId] = useState(
    voiceRenders[0]?.id ?? ''
  );
  const [resolution, setResolution] = useState<'1080p' | '4K'>('4K');
  const [exporting, setExporting] = useState(false);
  const [tracksEnabled, setTracksEnabled] = useState({
    visual: true,
    voice: true,
    motion: true,
  });

  const activeVoice =
    voiceRenders.find((r) => r.id === selectedVoiceId) ?? voiceRenders[0];

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let last = performance.now();
    let current = playhead;
    const tick = (now: number) => {
      const dt = (now - last) * 0.001;
      last = now;
      current = Math.min(100, current + dt * 10);
      setPlayhead(current);
      if (current >= 100) {
        setPlaying(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const totalFrames = Math.floor((playhead / 100) * 240);
  const secs = String(Math.floor(totalFrames / 24)).padStart(2, '0');
  const frames = String(totalFrames % 24).padStart(2, '0');

  const handleExportMaster = () => {
    setExporting(true);
    window.setTimeout(() => {
      setExporting(false);
      toast.success('Master video exported', {
        description: `WONDER_Master_${resolution}_24fps.mp4 ready with AudioSeal.`,
      });
    }, 750);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-line shrink-0">
        <div>
          <h1 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-ink">
            Create Studio · Timeline
          </h1>
          <p className="text-xs text-ink-secondary">
            Combine your Visual transfer, Voice render, and motion sync into one master export.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(['1080p', '4K'] as const).map((res) => (
            <button
              key={res}
              type="button"
              onClick={() => setResolution(res)}
              className={`px-3 py-1 rounded-full font-mono text-[11px] font-medium border transition-colors ${
                resolution === res
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
              }`}
            >
              {res}
            </button>
          ))}
        </div>
      </div>

      {/* Preview Monitor + Clean Hairline Multi-Track Timeline */}
      <div className="flex-1 min-h-0 flex flex-col justify-center gap-5 py-4 overflow-hidden">
        {/* Clean Cinema Preview */}
        <div className="relative w-full max-w-2xl mx-auto aspect-[21/9] rounded-2xl overflow-hidden bg-canvas-recessed border border-line">
          <img
            src={stageVideoImg}
            alt="Master sequence preview frame"
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              tracksEnabled.visual ? 'opacity-100' : 'opacity-25'
            }`}
          />
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/90 backdrop-blur-md border border-black/[0.08] font-mono text-[10.5px] font-medium text-ink">
            {resolution} · 24 FPS
          </div>
          <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-white/90 backdrop-blur-md border border-black/[0.08] font-mono text-[10.5px] font-semibold text-ink tabular-nums">
            00:00:{secs}:{frames}
          </div>
        </div>

        {/* Bare Monochrome Multi-Track Timeline */}
        <div className="w-full max-w-2xl mx-auto space-y-3">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPlayhead(0)}
                aria-label="Restart timeline"
                className="w-7 h-7 rounded-full border border-line-strong hover:border-ink text-ink flex items-center justify-center transition-colors"
              >
                <Rewind weight="fill" className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (playhead >= 99) setPlayhead(0);
                  setPlaying((p) => !p);
                }}
                aria-label={playing ? 'Pause timeline' : 'Play timeline'}
                className="w-8 h-8 rounded-full bg-ink hover:bg-accent-hover text-white flex items-center justify-center transition-colors tactile-press"
              >
                {playing ? (
                  <Pause weight="fill" className="w-3.5 h-3.5" />
                ) : (
                  <Play weight="fill" className="w-3.5 h-3.5 ml-0.5" />
                )}
              </button>
              <span className="font-mono text-[11px] text-ink-muted pl-1">
                Click timeline to scrub
              </span>
            </div>

            {voiceRenders.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const idx = voiceRenders.findIndex((r) => r.id === activeVoice?.id);
                  const next = voiceRenders[(idx + 1) % voiceRenders.length];
                  if (next) setSelectedVoiceId(next.id);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary hover:text-ink"
              >
                <Plus weight="bold" className="w-3 h-3" />
                <span>Swap voice take</span>
              </button>
            )}
          </div>

          <div
            className="relative space-y-2.5 pt-2 pb-1 cursor-pointer select-none"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
              setPlayhead(pct);
            }}
          >
            {/* Gliding Playhead */}
            <div
              className="absolute top-0 bottom-0 w-[1.5px] bg-ink z-10 pointer-events-none"
              style={{ left: `${playhead}%` }}
            />

            {/* Track V1: Visual */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTracksEnabled((prev) => ({ ...prev, visual: !prev.visual }));
                }}
                className={`w-24 shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-left transition-opacity ${
                  tracksEnabled.visual ? 'text-ink' : 'text-ink-muted line-through'
                }`}
              >
                <FilmStrip weight="bold" className="w-3.5 h-3.5" />
                <span>V1 · Visual</span>
              </button>
              <div className="flex-1 h-7 rounded-lg bg-canvas-recessed border border-line relative overflow-hidden">
                <div
                  className={`absolute inset-y-1 left-[4%] w-[86%] rounded-md bg-white border border-line-strong flex items-center px-2.5 transition-opacity ${
                    tracksEnabled.visual ? 'opacity-100' : 'opacity-35'
                  }`}
                >
                  <span className="font-mono text-[10px] text-ink truncate">
                    Visual_Performance_Pass.mp4
                  </span>
                </div>
              </div>
            </div>

            {/* Track A1: Voice */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTracksEnabled((prev) => ({ ...prev, voice: !prev.voice }));
                }}
                className={`w-24 shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-left transition-opacity ${
                  tracksEnabled.voice ? 'text-ink' : 'text-ink-muted line-through'
                }`}
              >
                <Waveform weight="bold" className="w-3.5 h-3.5" />
                <span>A1 · Voice</span>
              </button>
              <div className="flex-1 h-7 rounded-lg bg-canvas-recessed border border-line relative overflow-hidden">
                <div
                  className={`absolute inset-y-1 left-[10%] w-[74%] rounded-md bg-ink text-white flex items-center px-2.5 transition-opacity ${
                    tracksEnabled.voice ? 'opacity-100' : 'opacity-35'
                  }`}
                >
                  <span className="font-mono text-[10px] truncate">
                    {activeVoice ? `${activeVoice.title}.wav` : 'Voice_Master.wav'}
                  </span>
                </div>
              </div>
            </div>

            {/* Track M1: Motion */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTracksEnabled((prev) => ({ ...prev, motion: !prev.motion }));
                }}
                className={`w-24 shrink-0 inline-flex items-center gap-1.5 text-xs font-medium text-left transition-opacity ${
                  tracksEnabled.motion ? 'text-ink' : 'text-ink-muted line-through'
                }`}
              >
                <Person weight="bold" className="w-3.5 h-3.5" />
                <span>M1 · Motion</span>
              </button>
              <div className="flex-1 h-7 rounded-lg bg-canvas-recessed border border-line relative overflow-hidden">
                <div
                  className={`absolute inset-y-1 left-[4%] w-[86%] rounded-md bg-white border border-line flex items-center px-2.5 transition-opacity ${
                    tracksEnabled.motion ? 'opacity-100' : 'opacity-35'
                  }`}
                >
                  <span className="font-mono text-[10px] text-ink-secondary truncate">
                    MotionEngine_TemporalSync_24fps
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Export Strip */}
      <div className="pt-4 border-t border-line flex items-center justify-between gap-4 shrink-0">
        <span className="font-mono text-[11px] text-ink-muted">
          3 TRACKS · AUDIOSEAL EMBEDDED
        </span>

        <button
          type="button"
          disabled={exporting}
          onClick={handleExportMaster}
          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors tactile-press"
        >
          {exporting ? (
            <Sparkle weight="fill" className="w-4 h-4" />
          ) : (
            <DownloadSimple weight="bold" className="w-4 h-4" />
          )}
          <span>{exporting ? 'Exporting master...' : `Export ${resolution} MP4`}</span>
        </button>
      </div>
    </div>
  );
};
