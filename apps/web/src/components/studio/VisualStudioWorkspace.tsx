import React, { useRef, useState } from 'react';
import {
  UploadSimple,
  SlidersHorizontal,
  Sparkle,
  DownloadSimple,
  Check,
  X,
  UserFocus,
  Person,
  VideoCamera,
  Play,
  ArrowRight,
  Plus,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import {
  submitVisualJob,
  type VisualTransferScope,
} from '@/lib/studioApi';
import type { VisualRender } from '@/data/studioVoices';
import { getVisualTokenCost } from '@/data/billingConfig';
import faceMorphB from '@/assets/face-morph-b.jpg';
import stageVideoImg from '@/assets/stage-video.jpg';

interface VisualStudioWorkspaceProps {
  onVisualRendered?: (render: VisualRender) => void;
  onOpenInCreate?: () => void;
  onSpendTokens?: (cost: number, actionLabel: string) => boolean;
}

export const VisualStudioWorkspace: React.FC<VisualStudioWorkspaceProps> = ({
  onVisualRendered,
  onOpenInCreate,
  onSpendTokens,
}) => {
  const [scope, setScope] = useState<VisualTransferScope>('face');

  const [sourcePreview, setSourcePreview] = useState<string>(faceMorphB);
  const [sourceName, setSourceName] = useState<string>('Source_Face.jpg');
  const [extraRefs, setExtraRefs] = useState<string[]>([]);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>('Original_Talking_Video.mp4');

  const [controlsOpen, setControlsOpen] = useState(false);
  const [identityPreservation, setIdentityPreservation] = useState(90);
  const [transferStrength, setTransferStrength] = useState(85);
  const [lipSyncLock, setLipSyncLock] = useState(true);
  const [temporalConsistency, setTemporalConsistency] = useState(true);
  const [resolution, setResolution] = useState<'1080p' | '4K'>('1080p');

  const [rendering, setRendering] = useState(false);
  const [outputFile, setOutputFile] = useState<string | null>(null);

  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const extraRefInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const handleSourceUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSourcePreview(URL.createObjectURL(file));
    setSourceName(file.name);
    setOutputFile(null);
  };

  const handleExtraRefUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const names = Array.from(files).map((f) => f.name);
    setExtraRefs((prev) => [...prev, ...names].slice(0, 4));
    toast.success('Reference angle added', {
      description: `${names.length} extra reference image${names.length > 1 ? 's' : ''} queued for stronger identity lock.`,
    });
  };

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoUrl(URL.createObjectURL(file));
    setVideoName(file.name);
    setOutputFile(null);
  };

  const visualCost = getVisualTokenCost(scope, resolution);

  const handleGenerateVideo = async () => {
    if (
      onSpendTokens &&
      !onSpendTokens(
        visualCost,
        `${scope === 'body' ? 'Full-Body' : 'Face'} Transfer (${resolution})`
      )
    ) {
      return;
    }
    setControlsOpen(false);
    setRendering(true);
    try {
      const result = await submitVisualJob({
        scope,
        sourceImageName: sourceName,
        extraReferenceImageNames: extraRefs,
        drivingVideoName: videoName,
        identityPreservation,
        motionOrExpressionTransfer: transferStrength,
        lipSyncLock,
        temporalConsistency,
        resolution,
      });
      setOutputFile(result.outputFileName);
      onVisualRendered?.({
        id: result.jobId,
        title: result.outputFileName.replace(/\.mp4$/, ''),
        scope,
        durationSec: 14,
        resolution: result.resolution,
        createdAt: result.createdAt,
        thumbnailUrl: sourcePreview,
        videoUrl,
      });
      toast.success('Video rendered', {
        description: `${
          scope === 'body' ? 'Full-body' : 'Face'
        } transfer completed in ${result.resolution} and added to Create Studio.`,
      });
    } finally {
      setRendering(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between">
      {/* Header Row with Face Only / Full Body Scope Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line shrink-0">
        <div
          role="tablist"
          aria-label="Visual transfer scope"
          className="inline-flex items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'face'}
            onClick={() => {
              setScope('face');
              setOutputFile(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              scope === 'face'
                ? 'bg-ink text-white'
                : 'text-ink-secondary hover:text-ink hover:bg-canvas-recessed'
            }`}
          >
            <UserFocus weight="bold" className="w-3.5 h-3.5" />
            <span>Face Only</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={scope === 'body'}
            onClick={() => {
              setScope('body');
              setOutputFile(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              scope === 'body'
                ? 'bg-ink text-white'
                : 'text-ink-secondary hover:text-ink hover:bg-canvas-recessed'
            }`}
          >
            <Person weight="bold" className="w-3.5 h-3.5" />
            <span>Full Body</span>
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-2 font-mono text-[11px] text-ink-muted">
          <span>{scope === 'body' ? 'FACE + MOTIONENGINE' : 'FACEENGINE'}</span>
          <span>·</span>
          <span>{resolution}</span>
        </div>
      </div>

      {/* Hidden File Inputs */}
      <input
        ref={sourceInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleSourceUpload}
      />
      <input
        ref={extraRefInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleExtraRefUpload}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleVideoUpload}
      />

      {/* Open Pure-White Two-Step Visual Stage */}
      <div className="flex-1 min-h-0 flex flex-col justify-start md:justify-center py-4 overflow-y-auto no-scrollbar md:overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-11 gap-5 sm:gap-6 items-center">
          {/* 01 · Source Face or Full-Body Image */}
          <div className="md:col-span-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                {scope === 'body' ? (
                  <Person weight="bold" className="w-3.5 h-3.5 text-ink" />
                ) : (
                  <UserFocus weight="bold" className="w-3.5 h-3.5 text-ink" />
                )}
                {scope === 'body' ? '01 · Source Body Photo' : '01 · Source Face Photo'}
              </span>
              <button
                type="button"
                data-wonder-target="visual-face-input"
                onClick={() => sourceInputRef.current?.click()}
                className="text-xs font-semibold text-ink hover:underline"
              >
                Replace
              </button>
            </div>

            <button
              type="button"
              onClick={() => sourceInputRef.current?.click()}
              className="group relative w-full aspect-[16/10] md:aspect-[4/3] rounded-2xl border border-line hover:border-ink bg-white overflow-hidden transition-colors flex items-center justify-center"
            >
              <img
                src={sourcePreview}
                alt={
                  scope === 'body'
                    ? 'Source full-body subject photo'
                    : 'Source face photo to transfer into the video'
                }
                className="w-full h-full object-contain object-center"
              />
              <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-full bg-white/90 backdrop-blur-md border border-black/[0.08] font-mono text-[10.5px] text-ink truncate max-w-[85%]">
                {sourceName}
              </span>
            </button>

            {/* Optional Multi-Angle Reference Strip */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => extraRefInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                <Plus weight="bold" className="w-3 h-3" />
                <span>
                  {extraRefs.length > 0
                    ? `${extraRefs.length} extra angle${extraRefs.length > 1 ? 's' : ''} added`
                    : 'Add extra reference angles (optional)'}
                </span>
              </button>
              {extraRefs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExtraRefs([])}
                  className="text-[11px] text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Center Flow Indicator */}
          <div className="hidden md:flex md:col-span-1 flex-col items-center justify-center text-ink-muted pb-5">
            <ArrowRight weight="bold" className="w-4 h-4 text-ink" />
          </div>

          {/* 02 · Original Driving Video */}
          <div className="md:col-span-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                <VideoCamera weight="bold" className="w-3.5 h-3.5 text-ink" />
                {scope === 'body' ? '02 · Original Body Video' : '02 · Original Talking Video'}
              </span>
              <button
                type="button"
                data-wonder-target="visual-video-input"
                onClick={() => videoInputRef.current?.click()}
                className="text-xs font-semibold text-ink hover:underline"
              >
                Upload
              </button>
            </div>

            <div className="relative w-full aspect-[16/10] md:aspect-[4/3] rounded-2xl border border-line hover:border-ink bg-canvas-recessed overflow-hidden transition-colors">
              {videoUrl ? (
                <video
                  src={videoUrl}
                  controls
                  playsInline
                  className="w-full h-full object-cover"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full h-full relative flex items-center justify-center group"
                >
                  <img
                    src={stageVideoImg}
                    alt="Original driving video preview frame"
                    className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
                  />
                  <span className="absolute w-11 h-11 rounded-full bg-white/95 text-ink shadow-studio flex items-center justify-center">
                    <Play weight="fill" className="w-4 h-4 ml-0.5" />
                  </span>
                </button>
              )}

              <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-full bg-white/90 backdrop-blur-md border border-black/[0.08] font-mono text-[10.5px] text-ink truncate max-w-[85%] pointer-events-none">
                {videoName}
              </span>
            </div>

            <div className="text-[11px] text-ink-muted pt-0.5 truncate">
              {scope === 'body'
                ? 'Source body will act out the pose, motion & speech of this video.'
                : 'Source face will act out the speech & expressions of this video.'}
            </div>
          </div>
        </div>

        {/* Rendered Output Strip */}
        {outputFile && (
          <div className="mt-4 pt-3 border-t border-line flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-ink min-w-0">
              <Check weight="bold" className="w-4 h-4 shrink-0" />
              <span className="truncate">Rendered: {outputFile}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onOpenInCreate && (
                <button
                  type="button"
                  onClick={onOpenInCreate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-xs font-semibold text-white transition-colors"
                >
                  <span>Edit in Create</span>
                  <ArrowRight weight="bold" className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  toast.success('Downloading video', {
                    description: outputFile,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-xs font-semibold text-ink transition-colors"
              >
                <DownloadSimple weight="bold" className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Download MP4</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inline Visual Toolbar */}
      <div className="pt-4 border-t border-line flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => sourceInputRef.current?.click()}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-medium text-ink transition-colors"
          >
            <UploadSimple weight="bold" className="w-3.5 h-3.5" />
            <span>{scope === 'body' ? 'Body Photo' : 'Face Photo'}</span>
          </button>

          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-medium text-ink transition-colors"
          >
            <UploadSimple weight="bold" className="w-3.5 h-3.5" />
            <span>Original Video</span>
          </button>

          <button
            type="button"
            data-wonder-target="visual-controls-btn"
            onClick={() => setControlsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-medium text-ink transition-colors"
          >
            <SlidersHorizontal weight="bold" className="w-3.5 h-3.5" />
            <span>Controls</span>
          </button>
        </div>

        <button
          type="button"
          data-wonder-target="visual-render-btn"
          disabled={rendering}
          onClick={handleGenerateVideo}
          className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-xs sm:text-sm font-semibold transition-colors tactile-press whitespace-nowrap"
        >
          <Sparkle weight="fill" className="w-4 h-4" />
          <span>
            {rendering
              ? scope === 'body'
                ? 'Transferring body...'
                : 'Transferring face...'
              : `Generate Video · ${visualCost} tokens`}
          </span>
        </button>
      </div>

      {/* Visual Controls Popover / Mobile Bottom Sheet */}
      {controlsOpen && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-6">
          <button
            type="button"
            aria-label="Close visual controls"
            onClick={() => setControlsOpen(false)}
            className="absolute inset-0 bg-black/20 backdrop-blur-[2px]"
          />

          <div className="relative z-10 w-full sm:max-w-sm bg-white border-t sm:border border-black/[0.08] rounded-t-3xl sm:rounded-3xl shadow-studio-lg p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">
                {scope === 'body' ? 'Face + Motion Controls' : 'FaceEngine Controls'}
              </h3>
              <button
                type="button"
                onClick={() => setControlsOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="visual-id-strength" className="font-medium text-ink">
                    Identity Preservation
                  </label>
                  <span className="font-mono text-ink-secondary tabular-nums">
                    {identityPreservation}%
                  </span>
                </div>
                <input
                  id="visual-id-strength"
                  type="range"
                  min={30}
                  max={100}
                  step={5}
                  value={identityPreservation}
                  onChange={(e) => setIdentityPreservation(Number(e.target.value))}
                  className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="visual-expr-strength" className="font-medium text-ink">
                    {scope === 'body'
                      ? 'Pose & Gesture Transfer'
                      : 'Expression & Speech Transfer'}
                  </label>
                  <span className="font-mono text-ink-secondary tabular-nums">
                    {transferStrength}%
                  </span>
                </div>
                <input
                  id="visual-expr-strength"
                  type="range"
                  min={20}
                  max={100}
                  step={5}
                  value={transferStrength}
                  onChange={(e) => setTransferStrength(Number(e.target.value))}
                  className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                />
              </div>

              <label className="flex items-center justify-between pt-1 text-xs cursor-pointer">
                <span className="font-medium text-ink">Lock lip-sync to driving video</span>
                <input
                  type="checkbox"
                  checked={lipSyncLock}
                  onChange={(e) => setLipSyncLock(e.target.checked)}
                  className="w-4 h-4 accent-[#0A0A0B] cursor-pointer"
                />
              </label>

              {scope === 'body' && (
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span className="font-medium text-ink">Temporal body smoothing</span>
                  <input
                    type="checkbox"
                    checked={temporalConsistency}
                    onChange={(e) => setTemporalConsistency(e.target.checked)}
                    className="w-4 h-4 accent-[#0A0A0B] cursor-pointer"
                  />
                </label>
              )}

              <div className="space-y-2 pt-3 border-t border-line">
                <span className="block font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                  Output Resolution
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(['1080p', '4K'] as const).map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setResolution(res)}
                      className={`py-2 px-3 rounded-full text-xs font-mono font-medium border transition-colors inline-flex items-center justify-center gap-1.5 ${
                        resolution === res
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                      }`}
                    >
                      {resolution === res && <Check weight="bold" className="w-3 h-3" />}
                      <span>{res}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
