import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Play,
  Pause,
  Rewind,
  Scissors,
  Trash,
  ArrowCounterClockwise,
  ArrowClockwise,
  Plus,
  DownloadSimple,
  Waveform,
  SpeakerHigh,
  SpeakerSlash,
  UploadSimple,
  X,
  MagicWand,
  Sparkle,
  FilmStrip,
  ArrowsInLineHorizontal,
  ArrowLeft,
  ArrowRight,
  StackSimple,
  ArrowsLeftRight,
  SlidersHorizontal,
  ClosedCaptioning,
  CircleNotch,
  Check,
  PictureInPicture,
  Eye,
  CornersOut,
  CornersIn,
  Camera,
  FolderSimple,
  FloppyDisk,
  PencilSimple,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { StudioModalSheet } from '@/components/common/StudioOverlay';
import type { StudioRender, VisualRender } from '@/data/studioVoices';
import { loadStudioPreferences } from '@/lib/studioSettings';
import { downloadMediaFile, sanitizeDownloadFilename } from '@/lib/downloadMedia';
import { formatHumanMediaName } from '@/lib/mediaLabels';
import {
  createDraftId,
  deleteCreateDraftCloud,
  formatDraftSavedTime,
  loadCreateDrafts,
  renameCreateDraftCloud,
  saveCreateDraftCloud,
  syncDraftsFromCloud,
  type StudioProjectDraft,
} from '@/lib/createDrafts';
import {
  uploadFileToR2,
  wonderApi,
  type JobRecord,
  type UploadedMediaAsset,
} from '@/services/api';
import { TOKEN_COSTS, getExportTokenCost } from '@/data/billingConfig';
import {
  clampPlaybackRate,
  computeMagneticTrackLayout,
  extractAudioWaveformAndDuration,
  extractVideoMetadataAndThumbnails,
  findActiveSegmentAtTime,
  probeVideoEmbeddedAudio,
  StudioRealtimeAudioMixer,
} from '@/lib/createMediaEngine';
import {
  consumeHandoffOnce,
  mergeAdjacentSegments,
  resolveV1MasterVolume,
  serializeDraftToExportRequest,
  validateExportTimeline,
  type ActiveTrack,
  type AspectMode,
  type AudioSegmentSpec,
  type CanvasFitMode,
  type CaptionCue,
  type CaptionStylePreset,
  type ColorLookPreset,
  type DerivedResultRef,
  type OpenInCreateHandoff,
  type PipCorner,
  type PipPlacement,
  type SeamTransitionType,
  type ShotDialogueBinding,
  type V2LayoutMode,
  type VideoSegmentSpec,
} from '@/lib/createTimelineTypes';
import { getScopedStorageKey } from '@/lib/accountStorage';
import stageVideoImg from '@/assets/stage-video.jpg';
import faceMorphA from '@/assets/face-morph-a.jpg';
import faceMorphB from '@/assets/face-morph-b.jpg';
import creatorPodcastImg from '@/assets/creator-podcast.jpg';

const CLIP_COLORS = [
  '#0A0A0B', // Obsidian
  '#6A4CFF', // Prism Violet
  '#FF4EC7', // Prism Magenta
  '#D97706', // Prism Amber
  '#0D9488', // Deep Teal
] as const;

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] as const;

const COLOR_LOOK_OPTIONS: ReadonlyArray<{ id: ColorLookPreset; label: string }> = [
  { id: 'none', label: 'Clean' },
  { id: 'warm', label: 'Warm' },
  { id: 'mono', label: 'Mono' },
  { id: 'vivid', label: 'Vivid' },
  { id: 'cinematic', label: 'Cinematic' },
];

const COLOR_LOOK_FILTERS: Record<ColorLookPreset, string> = {
  none: 'none',
  warm: 'sepia(0.24) saturate(1.18) brightness(1.03)',
  mono: 'grayscale(1) contrast(1.12)',
  vivid: 'saturate(1.42) contrast(1.08)',
  cinematic: 'contrast(1.14) saturate(0.86) sepia(0.1)',
};

const CAPTION_STYLE_OPTIONS: ReadonlyArray<{ id: CaptionStylePreset; label: string }> = [
  { id: 'pill', label: 'Editorial Pill' },
  { id: 'outline', label: 'Bold Outline' },
  { id: 'minimal', label: 'Minimal' },
];

const CAPTION_POS_OPTIONS: ReadonlyArray<{ y: number; label: string }> = [
  { y: 14, label: 'Top' },
  { y: 50, label: 'Middle' },
  { y: 84, label: 'Bottom' },
];

interface VideoFrame {
  id: string;
  segmentId: string;
  clipTitle: string;
  color: string;
  imageUrl: string;
  videoUrl?: string;
  objectPos: string;
  startSec: number;
  endSec: number;
}

interface AudioSlice {
  id: string;
  segmentId: string;
  clipTitle: string;
  color: string;
  bars: number[];
  stopped?: boolean;
  startSec: number;
  endSec: number;
}

interface ContextMenuState {
  track: ActiveTrack;
  index: number;
  segmentId: string;
  x: number;
  y: number;
}

interface PendingDropState {
  track: ActiveTrack;
  sourceSegmentId: string;
  sourceTitle: string;
  mode: 'move' | 'override';
}

interface AudioDragState {
  sourceTrack: 'audio' | 'audio2';
  segmentId: string;
  title: string;
  color: string;
  bars: number[];
  durationSec: number;
  pointerId: number;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  targetTrack: 'audio' | 'audio2';
  targetStartSec: number;
  active: boolean;
}

function placeAudioSegmentAtTime(
  list: AudioSegmentSpec[],
  moved: AudioSegmentSpec,
  targetStartSec: number
): AudioSegmentSpec[] {
  const cleanStart = Math.max(0, Number(targetStartSec.toFixed(2)));
  const others = list.filter((s) => s.segmentId !== moved.segmentId);
  const placed: AudioSegmentSpec = { ...moved, timelineStartSec: cleanStart };
  const sorted = [...others, placed].sort(
    (a, b) => a.timelineStartSec - b.timelineStartSec
  );

  // Preserve intentional timeline gaps/offsets while preventing same-lane overlap
  let prevEnd = 0;
  return sorted.map((seg, idx) => {
    const rate = clampPlaybackRate(seg.playbackRate);
    const dur = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
    const start = idx === 0 ? Math.max(0, seg.timelineStartSec) : Math.max(prevEnd, seg.timelineStartSec);
    prevEnd = Number((start + dur).toFixed(4));
    return {
      ...seg,
      timelineStartSec: Number(start.toFixed(4)),
    };
  });
}

interface EditorSnapshot {
  v1Segments: VideoSegmentSpec[];
  v2Segments: VideoSegmentSpec[];
  a1Segments: AudioSegmentSpec[];
  a2Segments: AudioSegmentSpec[];
  captions: CaptionCue[];
  burnCaptions: boolean;
  v2LayoutMode: V2LayoutMode;
}

interface CreateStudioWorkspaceProps {
  voiceRenders: StudioRender[];
  visualRenders: VisualRender[];
  onSpendTokens?: (cost: number, actionLabel: string) => boolean;
  onRefundTokens?: (cost: number, reason: string) => void;
  pendingHandoff?: OpenInCreateHandoff | null;
  onHandoffConsumed?: (handoffId: string) => void;
}

const STEP_DEG = 14;

function mergeUniqueVoiceRenders(
  sessionList: StudioRender[],
  savedList: StudioRender[]
): StudioRender[] {
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const merged: StudioRender[] = [];
  for (const item of [...sessionList, ...savedList]) {
    if (seenIds.has(item.id)) continue;
    if (item.audioUrl && seenUrls.has(item.audioUrl)) continue;
    seenIds.add(item.id);
    if (item.audioUrl) seenUrls.add(item.audioUrl);
    merged.push(item);
  }
  return merged;
}

function mergeUniqueVisualRenders(
  sessionList: VisualRender[],
  savedList: VisualRender[]
): VisualRender[] {
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const merged: VisualRender[] = [];
  for (const item of [...sessionList, ...savedList]) {
    if (seenIds.has(item.id)) continue;
    if (item.videoUrl && seenUrls.has(item.videoUrl)) continue;
    seenIds.add(item.id);
    if (item.videoUrl) seenUrls.add(item.videoUrl);
    merged.push(item);
  }
  return merged;
}
const GALLERY_SEQUENCE = [stageVideoImg, faceMorphB, creatorPodcastImg, faceMorphA];
const OBJECT_POSITIONS = [
  '42% 16%',
  '46% 16%',
  '50% 16%',
  '54% 16%',
  '57% 16%',
  '52% 16%',
  '48% 16%',
  '44% 16%',
];

function isRemoteHttpUrl(url?: string | null): boolean {
  return Boolean(url && /^https?:\/\//i.test(url));
}

function hasCloudMedia(seg: {
  r2Key?: string | null;
  assetId?: string | null;
  sourceUrl?: string | null;
}): boolean {
  return Boolean(seg.r2Key || seg.assetId || isRemoteHttpUrl(seg.sourceUrl));
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatMonoTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function getTrackEndSec<
  T extends { trimIn: number; trimOut: number; timelineStartSec: number; playbackRate?: number },
>(segments: T[]): number {
  if (segments.length === 0) return 0;
  const last = segments[segments.length - 1];
  const rate = clampPlaybackRate(last.playbackRate);
  return last.timelineStartSec + Math.max(0.5, (last.trimOut - last.trimIn) / rate);
}

function computeVideoFadeOpacity(seg: VideoSegmentSpec, timeSec: number): number {
  const rate = clampPlaybackRate(seg.playbackRate);
  const dur = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
  const elapsed = Math.max(0, timeSec - seg.timelineStartSec);
  const remaining = Math.max(0, dur - elapsed);
  let opacity = 1;
  const fi = seg.fadeInSec ?? 0;
  const fo = seg.fadeOutSec ?? 0;
  if (fi > 0.01 && elapsed < fi) {
    opacity = Math.min(opacity, Math.max(0, elapsed / fi));
  }
  if (fo > 0.01 && remaining < fo) {
    opacity = Math.min(opacity, Math.max(0, remaining / fo));
  }
  return opacity;
}

function buildInitialThumbnails(
  visual: VisualRender | undefined,
  count = 10,
  seedOffset = 0
): string[] {
  const baseImg = visual?.thumbnailUrl ?? stageVideoImg;
  if (visual?.videoUrl) {
    return Array.from({ length: count }, () => baseImg);
  }
  const gallery = [baseImg, faceMorphB, creatorPodcastImg, faceMorphA];
  return Array.from(
    { length: count },
    (_, idx) => gallery[(Math.floor(idx / 3) + seedOffset) % gallery.length]
  );
}

function buildInitialPeaks(voice: StudioRender | undefined, count = 64, seedOffset = 0): number[] {
  const sourceBars = voice?.bars ?? [
    28, 54, 76, 46, 88, 62, 92, 48, 78, 40, 84, 58, 70, 44, 80, 50,
  ];
  return Array.from({ length: count }, (_, idx) => {
    const sample = sourceBars[(idx + seedOffset) % sourceBars.length];
    return Math.max(18, Math.min(96, sample));
  });
}

function deriveVideoTiles(segments: VideoSegmentSpec[]): VideoFrame[] {
  const tiles: VideoFrame[] = [];
  segments.forEach((seg, segIdx) => {
    const rate = clampPlaybackRate(seg.playbackRate);
    const clipDur = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
    const tileCount = Math.max(1, Math.round(clipDur));
    const thumbs = seg.thumbnails.length > 0 ? seg.thumbnails : [stageVideoImg];
    const sourceDur = Math.max(0.5, seg.sourceDurationSec || seg.trimOut - seg.trimIn || clipDur);

    for (let k = 0; k < tileCount; k += 1) {
      const sliceDur = clipDur / tileCount;
      const startSec = seg.timelineStartSec + k * sliceDur;
      const endSec = startSec + sliceDur;
      const midSourceSec = seg.trimIn + (k + 0.5) * sliceDur * rate;
      const ratio = Math.min(0.999, Math.max(0, midSourceSec / sourceDur));
      const thumbIdx = Math.min(thumbs.length - 1, Math.floor(ratio * thumbs.length));

      tiles.push({
        id: `${seg.segmentId}-f-${k}`,
        segmentId: seg.segmentId,
        clipTitle: seg.title,
        color: seg.color,
        imageUrl: thumbs[thumbIdx] ?? stageVideoImg,
        videoUrl: seg.sourceUrl ?? undefined,
        objectPos: OBJECT_POSITIONS[(k + segIdx) % OBJECT_POSITIONS.length],
        startSec,
        endSec,
      });
    }
  });
  return tiles;
}

function deriveAudioTiles(segments: AudioSegmentSpec[]): AudioSlice[] {
  const tiles: AudioSlice[] = [];
  segments.forEach((seg) => {
    const rate = clampPlaybackRate(seg.playbackRate);
    const clipDur = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
    const tileCount = Math.max(1, Math.round(clipDur));
    const peaks = seg.waveformPeaks.length > 0 ? seg.waveformPeaks : [36, 62, 48, 80, 54, 72, 40, 64];
    const sourceDur = Math.max(0.5, seg.sourceDurationSec || seg.trimOut - seg.trimIn || clipDur);

    for (let k = 0; k < tileCount; k += 1) {
      const sliceDur = clipDur / tileCount;
      const startSec = seg.timelineStartSec + k * sliceDur;
      const endSec = startSec + sliceDur;

      const bars = Array.from({ length: 8 }, (_, b) => {
        const subSec = seg.trimIn + (k + (b + 0.5) / 8) * sliceDur * rate;
        const ratio = Math.min(0.999, Math.max(0, subSec / sourceDur));
        const peakIdx = Math.min(peaks.length - 1, Math.floor(ratio * peaks.length));
        return Math.max(18, Math.min(96, peaks[peakIdx] ?? 42));
      });

      tiles.push({
        id: `${seg.segmentId}-a-${k}`,
        segmentId: seg.segmentId,
        clipTitle: seg.title,
        color: seg.color,
        bars,
        stopped: Boolean(seg.muted),
        startSec,
        endSec,
      });
    }
  });
  return tiles;
}

function buildSampleTimedCaptions(durationSec: number, scriptText?: string): CaptionCue[] {
  const total = Math.max(2.5, durationSec || 10);
  const rawScript =
    scriptText?.trim() ||
    'Welcome to WONDER Studio. Shape video and voice on one curved ribbon. Auto-duck music and lock lip-sync in one click. Export crisp masters ready to publish.';
  const words = rawScript.split(/\s+/).filter(Boolean);
  const phrases: string[] = [];
  let bucket: string[] = [];

  for (const w of words) {
    const candidate = [...bucket, w].join(' ');
    if (bucket.length >= 5 || (bucket.length >= 3 && candidate.length > 34) || /[.!?]$/.test(w)) {
      phrases.push(candidate);
      bucket = [];
    } else {
      bucket.push(w);
    }
  }
  if (bucket.length > 0) phrases.push(bucket.join(' '));

  const count = Math.max(1, phrases.length);
  const slot = total / count;
  return phrases.map((text, idx) => ({
    id: `sample-cap-${idx}`,
    startSec: Number((idx * slot + 0.08).toFixed(2)),
    endSec: Number(Math.max(idx * slot + 0.35, (idx + 1) * slot - 0.08).toFixed(2)),
    text,
  }));
}

function syncStudioVideoElement(
  vid: HTMLVideoElement | null,
  sourceUrl: string | null | undefined,
  segmentId: string | null | undefined,
  playbackRate: number | undefined,
  sourceTimeSec: number,
  shouldPlay: boolean,
  forceMuted: boolean
): void {
  if (vid && sourceUrl) {
    if (forceMuted) vid.muted = true;
    const rate = clampPlaybackRate(playbackRate);
    if (Math.abs(vid.playbackRate - rate) > 0.01) {
      try {
        vid.playbackRate = rate;
      } catch {
        // ignore unsupported playbackRate while loading
      }
    }
    const targetSec = Math.max(0, sourceTimeSec);
    const segKey = segmentId ?? '';
    const segmentChanged = vid.dataset.syncedSegId !== segKey;
    vid.dataset.syncedSegId = segKey;

    if (shouldPlay) {
      // Only seek on play start, segment switch, or genuine major drift (>0.9s) so H.264 decoding never stutters
      const tolerance = vid.paused || segmentChanged ? 0.08 : 0.9;
      if (!vid.seeking && Math.abs(vid.currentTime - targetSec) > tolerance) {
        try {
          vid.currentTime = targetSec;
        } catch {
          // ignore while metadata buffers
        }
      }
      if (vid.paused) vid.play().catch(() => {});
    } else {
      if (!vid.paused) vid.pause();
      if (Math.abs(vid.currentTime - targetSec) > 0.04) {
        try {
          vid.currentTime = targetSec;
        } catch {
          // ignore while metadata buffers
        }
      }
    }
  } else if (vid && !vid.paused) {
    vid.pause();
  }
}

export const CreateStudioWorkspace: React.FC<CreateStudioWorkspaceProps> = ({
  voiceRenders,
  visualRenders,
  onSpendTokens,
  onRefundTokens,
  pendingHandoff,
  onHandoffConsumed,
}) => {
  const reduce = useReducedMotion();
  const [aspect, setAspect] = useState<AspectMode>('16:9');
  const [resolution, setResolution] = useState<'1080p' | '4K'>(
    () => loadStudioPreferences().defaultVideoResolution
  );
  const [activeTrack, setActiveTrack] = useState<ActiveTrack>('video');
  const [v2LayoutMode, setV2LayoutMode] = useState<V2LayoutMode>('cutaway');
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [viewportH, setViewportH] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 820
  );

  // Canonical segment state across V1, V2, A1, A2
  const [v1Segments, setV1Segments] = useState<VideoSegmentSpec[]>([]);
  const [v2Segments, setV2Segments] = useState<VideoSegmentSpec[]>([]);
  const [a1Segments, setA1Segments] = useState<AudioSegmentSpec[]>([]);
  const [a2Segments, setA2Segments] = useState<AudioSegmentSpec[]>([]);
  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [future, setFuture] = useState<EditorSnapshot[]>([]);

  // Real-time playhead clock (in seconds) & transport
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [expandedPreview, setExpandedPreview] = useState<boolean>(false);

  // Audio Mixer & Auto-Ducking state
  const [mixOpen, setMixOpen] = useState<boolean>(false);
  const [a1MasterVolume, setA1MasterVolume] = useState<number>(1.0);
  const [a2MasterVolume, setA2MasterVolume] = useState<number>(0.8);
  const [v1MasterVolume, setV1MasterVolume] = useState<number>(0.85);
  const [v1Muted, setV1Muted] = useState<boolean>(false);
  const [autoDuckA2, setAutoDuckA2] = useState<boolean>(true);

  // Non-destructive Trim Sheet state
  const [trimOpen, setTrimOpen] = useState<boolean>(false);
  const [trimTarget, setTrimTarget] = useState<{
    track: ActiveTrack;
    segmentId: string;
  } | null>(null);
  const trimHistoryPushedRef = useRef<boolean>(false);

  // 1-Click Auto-Captions state
  const [captions, setCaptions] = useState<CaptionCue[]>([]);
  const [burnCaptions, setBurnCaptions] = useState<boolean>(false);
  const [captionsVisible, setCaptionsVisible] = useState<boolean>(true);
  const [captioning, setCaptioning] = useState<boolean>(false);
  const [captionsSheetOpen, setCaptionsSheetOpen] = useState<boolean>(false);
  const [captionStyle, setCaptionStyle] = useState<CaptionStylePreset>('pill');
  const [captionPosY, setCaptionPosY] = useState<number>(84);

  // P0–P2 Spatial UX state: PiP 4-corner placement, 9:16 safe-zone ghost, and V1 seam transitions
  const [pipPlacement, setPipPlacement] = useState<PipPlacement>({
    corner: 'top-right',
    scalePct: 32,
  });
  const [pipDragging, setPipDragging] = useState<boolean>(false);
  const [reframeDragging, setReframeDragging] = useState<boolean>(false);
  const reframeStartRef = useRef<{
    startY: number;
    startPanY: number;
    segId: string;
    historyPushed: boolean;
  } | null>(null);
  const [showSafeZones, setShowSafeZones] = useState<boolean>(false);
  const [canvasFitMode, setCanvasFitMode] = useState<CanvasFitMode>('fit');
  const [transitionTargetSegId, setTransitionTargetSegId] = useState<string | null>(null);
  const monitorContainerRef = useRef<HTMLDivElement | null>(null);

  // Menus & Drop Reorder state
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [pendingDrop, setPendingDrop] = useState<PendingDropState | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [audioDrag, setAudioDrag] = useState<AudioDragState | null>(null);
  const audioDragMovedRef = useRef<boolean>(false);

  // Modal GPU AI Mouth-Sync & Export state + In-Page Playback Stage
  const [mouthSynced, setMouthSynced] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [jobProgress, setJobProgress] = useState<number>(0);
  const [jobStepMsg, setJobStepMsg] = useState<string>('');
  const [exportedStageOpen, setExportedStageOpen] = useState<boolean>(false);
  const [exportedFileName, setExportedFileName] = useState<string | null>(null);
  const [exportedVideoUrl, setExportedVideoUrl] = useState<string | null>(null);
  const [downloadingExport, setDownloadingExport] = useState<boolean>(false);

  const handleDownloadExport = async () => {
    if (!exportedVideoUrl || downloadingExport) return;
    setDownloadingExport(true);
    try {
      const filename = sanitizeDownloadFilename(
        exportedFileName || 'WONDER_Export.mp4',
        'mp4'
      );
      await downloadMediaFile(exportedVideoUrl, filename);
      toast.success('Download started', { description: filename });
    } finally {
      setDownloadingExport(false);
    }
  };

  const [mediaOpen, setMediaOpen] = useState<boolean>(false);
  const [mediaTab, setMediaTab] = useState<'visual' | 'voice'>('visual');
  const [savedVoiceRenders, setSavedVoiceRenders] = useState<StudioRender[]>([]);
  const [savedVisualRenders, setSavedVisualRenders] = useState<VisualRender[]>([]);
  const [drafts, setDrafts] = useState<StudioProjectDraft[]>(() => loadCreateDrafts());
  const [currentDraftId, setCurrentDraftId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'synced'>('idle');
  const skipNextAutosaveRef = useRef<boolean>(false);

  // Pull cloud-synced drafts from Supabase so projects follow the user across phone & desktop
  useEffect(() => {
    let active = true;
    void syncDraftsFromCloud().then((merged) => {
      if (active) setDrafts(merged);
    });
    return () => {
      active = false;
    };
  }, []);
  const [projectTitle, setProjectTitle] = useState<string>('Untitled Project');
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingDraftTitle, setEditingDraftTitle] = useState('');
  const [hasLoadedLibraryMedia, setHasLoadedLibraryMedia] = useState<boolean>(false);
  const [loadingLibraryMedia, setLoadingLibraryMedia] = useState<boolean>(false);
  const [shotDialogue, setShotDialogue] = useState<ShotDialogueBinding[]>([]);
  const [derivedResults, setDerivedResults] = useState<DerivedResultRef[]>([]);
  const [handoffPrompt, setHandoffPrompt] = useState<OpenInCreateHandoff | null>(null);
  const consumedHandoffsRef = useRef<string[]>([]);
  const addVideoSegmentRef = useRef<
    | ((
        v: VisualRender,
        mode: 'append' | 'stack',
        explicitSegId?: string,
        silent?: boolean,
        insertAtSec?: number
      ) => string)
    | null
  >(null);
  const addAudioSegmentRef = useRef<
    | ((
        a: StudioRender,
        mode: 'stack' | 'append',
        explicitSegId?: string,
        silent?: boolean,
        insertAtSec?: number
      ) => string)
    | null
  >(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(getScopedStorageKey('wonder_consumed_handoffs_v1'));
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        consumedHandoffsRef.current = parsed.filter((id): id is string => typeof id === 'string');
      }
    } catch {
      // Ignore storage read failure gracefully
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) setLoadingLibraryMedia(true);
    });

    wonderApi
      .listJobs()
      .then((res) => {
        if (!active) return;
        const jobs: JobRecord[] = res.jobs ?? [];
        const nextVoices: StudioRender[] = [];
        const nextVisuals: VisualRender[] = [];

        for (const job of jobs) {
          if (job.status !== 'completed') continue;
          const outUrl = job.output_url ?? job.outputUrl ?? null;
          if (!outUrl) continue;

          const rawTitle = job.input_payload?.title ?? job.inputPayload?.title;
          const customTitle = typeof rawTitle === 'string' ? rawTitle.trim() : '';
          const createdRaw = job.created_at ?? job.createdAt;
          const createdLabel = createdRaw
            ? new Date(createdRaw).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })
            : 'Saved';
          const outAssetId = job.outputAssetId ?? job.output_asset_id ?? null;
          const outR2Key = job.outputR2Key ?? job.output_r2_key ?? null;
          const outMeta = job.outputMetadata ?? job.output_metadata ?? null;
          const measuredDur =
            typeof outMeta?.durationSec === 'number' &&
            Number.isFinite(outMeta.durationSec) &&
            outMeta.durationSec > 0
              ? outMeta.durationSec
              : null;

          if (job.type === 'voice_tts' || job.type === 'voice_convert') {
            const defaultLabel =
              job.type === 'voice_convert' ? 'Voice Convert' : 'Voice TTS';
            nextVoices.push({
              id: job.id,
              title: customTitle || defaultLabel,
              voiceName: outMeta?.actualSpeaker || defaultLabel,
              mode: job.type === 'voice_convert' ? 'Convert' : 'TTS',
              durationSec: measuredDur ?? 0,
              measuredDurationSec: measuredDur,
              durationPending: measuredDur === null,
              format: outUrl.toLowerCase().includes('.mp3')
                ? 'MP3 320k'
                : 'WAV 48kHz',
              createdAt: createdLabel,
              audioUrl: outUrl,
              r2Key: outR2Key,
              outputR2Key: outR2Key,
              assetId: outAssetId,
              outputMetadata: outMeta,
              bars: Array.from({ length: 24 }, (_, idx) =>
                Math.round(30 + ((idx * 31 + 17) % 62))
              ),
            });
          } else if (
            job.type === 'visual_face' ||
            job.type === 'visual_body' ||
            job.type === 'create_mouth_sync' ||
            job.type === 'create_export'
          ) {
            const defaultVideoLabel =
              job.type === 'visual_body'
                ? 'Full-Body Transfer'
                : job.type === 'visual_face'
                  ? 'Face Transfer'
                  : job.type === 'create_mouth_sync'
                    ? 'AI Mouth-Sync'
                    : 'Create Export';
            const outHeight = typeof outMeta?.height === 'number' ? outMeta.height : null;
            const measuredRes: '720p' | '1080p' | '4K' =
              outHeight && outHeight >= 2000
                ? '4K'
                : outHeight && outHeight >= 1000
                  ? '1080p'
                  : '720p';
            nextVisuals.push({
              id: job.id,
              title: customTitle || defaultVideoLabel,
              scope: job.type === 'visual_body' ? 'body' : 'face',
              durationSec: measuredDur,
              durationPending: measuredDur === null,
              resolution: measuredRes,
              createdAt: createdLabel,
              thumbnailUrl: stageVideoImg,
              videoUrl: outUrl,
              r2Key: outR2Key,
              outputR2Key: outR2Key,
              assetId: outAssetId,
              outputMetadata: outMeta,
            });
          }
        }

        setSavedVoiceRenders(nextVoices);
        setSavedVisualRenders(nextVisuals);
      })
      .catch(() => {
        // Keep current session renders when offline or unauthenticated
      })
      .finally(() => {
        if (active) {
          setLoadingLibraryMedia(false);
          setHasLoadedLibraryMedia(true);
        }
      });

    return () => {
      active = false;
    };
  }, [mediaOpen]);

  const allVoiceRenders = useMemo(
    () => mergeUniqueVoiceRenders(voiceRenders, savedVoiceRenders),
    [voiceRenders, savedVoiceRenders]
  );

  const allVisualRenders = useMemo(
    () => mergeUniqueVisualRenders(visualRenders, savedVisualRenders),
    [visualRenders, savedVisualRenders]
  );

  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startPos: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startPos: 0,
  });

  const idCounterRef = useRef<number>(2);
  const videoColorIdxRef = useRef<number>(0);
  const audioColorIdxRef = useRef<number>(0);
  const projectIdRef = useRef<string | null>(null);
  const uploadPromisesRef = useRef<
    Map<string, Promise<UploadedMediaAsset | null>>
  >(new Map());
  const localObjectUrlsRef = useRef<string[]>([]);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const blurVideoElRef = useRef<HTMLVideoElement | null>(null);
  const v2VideoElRef = useRef<HTMLVideoElement | null>(null);
  const v2BlurVideoElRef = useRef<HTMLVideoElement | null>(null);
  const audioMixerRef = useRef<StudioRealtimeAudioMixer | null>(null);
  const uploadVideoRef = useRef<HTMLInputElement | null>(null);
  const uploadAudioRef = useRef<HTMLInputElement | null>(null);

  // Initialize & dispose StudioRealtimeAudioMixer cleanly
  useEffect(() => {
    const mixer = new StudioRealtimeAudioMixer();
    audioMixerRef.current = mixer;
    return () => {
      mixer.dispose();
      audioMixerRef.current = null;
      for (const blobUrl of localObjectUrlsRef.current) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore revoke errors
        }
      }
      localObjectUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      setIsMobile(window.innerWidth < 640);
      setViewportH(window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [contextMenu]);

  // Derived concave 3D cylindrical ribbon tiles
  const frames = useMemo(() => deriveVideoTiles(v1Segments), [v1Segments]);
  const overlayFrames = useMemo(() => deriveVideoTiles(v2Segments), [v2Segments]);
  const audioSlices = useMemo(() => deriveAudioTiles(a1Segments), [a1Segments]);
  const audioSlices2 = useMemo(() => deriveAudioTiles(a2Segments), [a2Segments]);

  const isEmpty =
    v1Segments.length === 0 &&
    v2Segments.length === 0 &&
    a1Segments.length === 0 &&
    a2Segments.length === 0;

  const totalDurationSec = useMemo(() => {
    return Math.max(
      getTrackEndSec(v1Segments),
      getTrackEndSec(v2Segments),
      getTrackEndSec(a1Segments),
      getTrackEndSec(a2Segments)
    );
  }, [v1Segments, v2Segments, a1Segments, a2Segments]);

  const maxTiles = Math.max(
    frames.length,
    overlayFrames.length,
    audioSlices.length,
    audioSlices2.length
  );
  const maxPos = Math.max(0, maxTiles - 1);

  const clampedTimeSec = Math.max(0, Math.min(totalDurationSec, playheadSec));
  const clampedPos =
    totalDurationSec > 0 && maxPos > 0
      ? Math.max(0, Math.min(maxPos, (clampedTimeSec / totalDurationSec) * maxPos))
      : 0;
  const activeIndex = Math.round(clampedPos);

  const tileIndexToTimeSec = useCallback(
    (tilePos: number): number => {
      if (totalDurationSec <= 0 || maxPos <= 0) return 0;
      const clampedTile = Math.max(0, Math.min(maxPos, tilePos));
      return (clampedTile / maxPos) * totalDurationSec;
    },
    [totalDurationSec, maxPos]
  );

  const timeSecToTilePos = useCallback(
    (sec: number): number => {
      if (totalDurationSec <= 0 || maxPos <= 0) return 0;
      return Math.max(0, (sec / totalDurationSec) * maxPos);
    },
    [totalDurationSec, maxPos]
  );

  // Active V1 & V2 matches at current playhead timestamp
  const v1EndSec = getTrackEndSec(v1Segments);
  const v1LookupSec =
    v1EndSec > 0
      ? Math.min(clampedTimeSec, Math.max(0, v1EndSec - 0.01))
      : clampedTimeSec;

  const activeV1Match = useMemo(
    () => findActiveSegmentAtTime(v1Segments, v1LookupSec),
    [v1Segments, v1LookupSec]
  );

  const activeV2Match = useMemo(
    () => findActiveSegmentAtTime(v2Segments, clampedTimeSec),
    [v2Segments, clampedTimeSec]
  );

  // Fallback still image when viewing sample non-video tiles
  const currentV1Tile = frames[Math.min(activeIndex, Math.max(0, frames.length - 1))];
  const currentV2Tile = overlayFrames[Math.min(activeIndex, Math.max(0, overlayFrames.length - 1))];

  const activeCaptionCue = useMemo(() => {
    if (!captionsVisible || captions.length === 0) return null;
    return (
      captions.find(
        (c) => clampedTimeSec >= c.startSec && clampedTimeSec <= c.endSec + 0.05
      ) ?? null
    );
  }, [captions, captionsVisible, clampedTimeSec]);

  const getTrackSegments = useCallback(
    (track: ActiveTrack): Array<VideoSegmentSpec | AudioSegmentSpec> => {
      if (track === 'video') return v1Segments;
      if (track === 'video2') return v2Segments;
      if (track === 'audio') return a1Segments;
      return a2Segments;
    },
    [v1Segments, v2Segments, a1Segments, a2Segments]
  );

  const getTrackTiles = (track: ActiveTrack): Array<VideoFrame | AudioSlice> => {
    if (track === 'video') return frames;
    if (track === 'video2') return overlayFrames;
    if (track === 'audio') return audioSlices;
    return audioSlices2;
  };

  const activeTrackSegments = getTrackSegments(activeTrack);
  const activeTrackTiles = getTrackTiles(activeTrack);
  const activeTile =
    activeTrack === 'audio' || activeTrack === 'audio2'
      ? activeTrackTiles.find(
          (t) => clampedTimeSec >= t.startSec - 0.05 && clampedTimeSec <= t.endSec + 0.05
        ) ??
        activeTrackTiles[Math.min(activeIndex, Math.max(0, activeTrackTiles.length - 1))]
      : activeTrackTiles[Math.min(activeIndex, Math.max(0, activeTrackTiles.length - 1))];
  const activeSegmentId = activeTile?.segmentId ?? activeTrackSegments[0]?.segmentId;
  const activeSegIdx = activeTrackSegments.findIndex(
    (seg) => seg.segmentId === activeSegmentId
  );
  const activeSegmentObj =
    activeSegIdx >= 0 ? activeTrackSegments[activeSegIdx] : undefined;

  const canMoveLeft = activeSegIdx > 0;
  const canMoveRight =
    activeSegIdx >= 0 && activeSegIdx < activeTrackSegments.length - 1;
  const canMerge = activeTrackSegments.length > 1 && activeSegIdx >= 0;

  const computeSplitStarts = <T extends { segmentId: string }>(arr: T[]) => {
    const indices: number[] = [];
    for (let i = 1; i < arr.length; i += 1) {
      if (arr[i].segmentId !== arr[i - 1].segmentId) indices.push(i);
    }
    return indices;
  };

  const v1Splits = useMemo(() => computeSplitStarts(frames), [frames]);
  const v2Splits = useMemo(() => computeSplitStarts(overlayFrames), [overlayFrames]);
  const a1Splits = useMemo(() => computeSplitStarts(audioSlices), [audioSlices]);
  const a2Splits = useMemo(() => computeSplitStarts(audioSlices2), [audioSlices2]);

  const pushHistory = useCallback(() => {
    setHistory((prev) => [
      ...prev.slice(-14),
      {
        v1Segments,
        v2Segments,
        a1Segments,
        a2Segments,
        captions,
        burnCaptions,
        v2LayoutMode,
      },
    ]);
    setFuture([]);
  }, [
    v1Segments,
    v2Segments,
    a1Segments,
    a2Segments,
    captions,
    burnCaptions,
    v2LayoutMode,
  ]);

  const handleUndo = useCallback(() => {
    const last = history[history.length - 1];
    if (!last) return;
    const currentSnapshot: EditorSnapshot = {
      v1Segments,
      v2Segments,
      a1Segments,
      a2Segments,
      captions,
      burnCaptions,
      v2LayoutMode,
    };
    setFuture((prev) => [...prev.slice(-14), currentSnapshot]);
    setHistory((prev) => prev.slice(0, -1));
    setV1Segments(last.v1Segments);
    setV2Segments(last.v2Segments);
    setA1Segments(last.a1Segments);
    setA2Segments(last.a2Segments);
    setCaptions(last.captions);
    setBurnCaptions(last.burnCaptions);
    setV2LayoutMode(last.v2LayoutMode);
    toast('Undid last edit');
  }, [
    history,
    v1Segments,
    v2Segments,
    a1Segments,
    a2Segments,
    captions,
    burnCaptions,
    v2LayoutMode,
  ]);

  const handleRedo = useCallback(() => {
    const next = future[future.length - 1];
    if (!next) return;
    const currentSnapshot: EditorSnapshot = {
      v1Segments,
      v2Segments,
      a1Segments,
      a2Segments,
      captions,
      burnCaptions,
      v2LayoutMode,
    };
    setHistory((prev) => [...prev.slice(-14), currentSnapshot]);
    setFuture((prev) => prev.slice(0, -1));
    setV1Segments(next.v1Segments);
    setV2Segments(next.v2Segments);
    setA1Segments(next.a1Segments);
    setA2Segments(next.a2Segments);
    setCaptions(next.captions);
    setBurnCaptions(next.burnCaptions);
    setV2LayoutMode(next.v2LayoutMode);
    toast('Redid edit');
  }, [
    future,
    v1Segments,
    v2Segments,
    a1Segments,
    a2Segments,
    captions,
    burnCaptions,
    v2LayoutMode,
  ]);

  // Hardware-synced Real-Time Playhead Clock (throttled React commits so <video>/<audio> decode at full native FPS)
  const isAudioOnlyPlayback = activeTrack === 'audio' || activeTrack === 'audio2';
  const activeV1MatchRef = useRef(activeV1Match);
  const isAudioOnlyPlaybackRef = useRef(isAudioOnlyPlayback);

  useEffect(() => {
    activeV1MatchRef.current = activeV1Match;
  }, [activeV1Match]);

  useEffect(() => {
    isAudioOnlyPlaybackRef.current = isAudioOnlyPlayback;
  }, [isAudioOnlyPlayback]);

  useEffect(() => {
    if (!playing || totalDurationSec <= 0) return;
    let rafId = 0;
    let last = performance.now();
    let lastCommit = 0;
    let curSec = clampedTimeSec;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) * 0.001);
      last = now;

      const vid = videoElRef.current;
      const match = activeV1MatchRef.current;
      if (
        !isAudioOnlyPlaybackRef.current &&
        vid &&
        !vid.paused &&
        !vid.seeking &&
        vid.readyState >= 2 &&
        match?.segment.sourceUrl
      ) {
        const rate = clampPlaybackRate(match.segment.playbackRate);
        const segDur = Math.max(0.5, (match.segment.trimOut - match.segment.trimIn) / rate);
        const hwSec = match.segment.timelineStartSec + (vid.currentTime - match.segment.trimIn) / rate;
        if (
          Number.isFinite(hwSec) &&
          hwSec >= match.segment.timelineStartSec - 0.15 &&
          hwSec <= match.segment.timelineStartSec + segDur + 0.15
        ) {
          curSec = Math.min(totalDurationSec, Math.max(curSec, hwSec));
        } else {
          curSec = Math.min(totalDurationSec, curSec + dt);
        }
      } else {
        curSec = Math.min(totalDurationSec, curSec + dt);
      }

      if (curSec >= totalDurationSec) {
        setPlayheadSec(totalDurationSec);
        setPlaying(false);
        return;
      }

      if (now - lastCommit >= 55) {
        lastCommit = now;
        setPlayheadSec(curSec);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, totalDurationSec]);

  // Synchronize V1 <video>, V2 <video>, Blur Backdrops, and StudioRealtimeAudioMixer (A1 + A2 + Auto-Ducking)
  useEffect(() => {
    const vid1 = videoElRef.current;
    const v1Url = activeV1Match?.segment.sourceUrl ?? null;
    const v1SegId = activeV1Match?.segment.segmentId ?? null;
    const v1Rate = activeV1Match?.segment.playbackRate;
    const v1SrcTime = activeV1Match?.sourceTimeSec ?? 0;
    const shouldPlayV1 = playing && !isAudioOnlyPlayback && clampedTimeSec < v1EndSec;
    const shouldPlayV2 = playing && !isAudioOnlyPlayback;

    syncStudioVideoElement(
      vid1,
      v1Url,
      v1SegId,
      v1Rate,
      v1SrcTime,
      shouldPlayV1,
      isAudioOnlyPlayback || v1Muted
    );
    syncStudioVideoElement(
      blurVideoElRef.current,
      canvasFitMode === 'blur' ? v1Url : null,
      v1SegId,
      v1Rate,
      v1SrcTime,
      shouldPlayV1,
      true
    );

    const vid2 = v2VideoElRef.current;
    const v2Url = activeV2Match?.segment.sourceUrl ?? null;
    const v2SegId = activeV2Match?.segment.segmentId ?? null;
    const v2Rate = activeV2Match?.segment.playbackRate;
    const v2SrcTime = activeV2Match?.sourceTimeSec ?? 0;

    syncStudioVideoElement(vid2, v2Url, v2SegId, v2Rate, v2SrcTime, shouldPlayV2, true);
    syncStudioVideoElement(
      v2BlurVideoElRef.current,
      canvasFitMode === 'blur' ? v2Url : null,
      v2SegId,
      v2Rate,
      v2SrcTime,
      shouldPlayV2,
      true
    );

    const mixerA1Master = activeTrack === 'audio2' ? 0 : a1MasterVolume;
    const mixerA2Master = activeTrack === 'audio' ? 0 : a2MasterVolume;
    const mixerAutoDuck = isAudioOnlyPlayback ? false : autoDuckA2;
    const mixerV1Muted = isAudioOnlyPlayback ? true : v1Muted;

    audioMixerRef.current?.sync({
      playing,
      timeSec: clampedTimeSec,
      a1Segments,
      a2Segments,
      a1MasterVolume: mixerA1Master,
      a2MasterVolume: mixerA2Master,
      autoDuckA2: mixerAutoDuck,
      v1VideoElement: vid1,
      v1MasterVolume,
      v1Muted: mixerV1Muted,
    });
  }, [
    playing,
    activeTrack,
    isAudioOnlyPlayback,
    clampedTimeSec,
    v1EndSec,
    canvasFitMode,
    activeV1Match,
    activeV2Match,
    a1Segments,
    a2Segments,
    a1MasterVolume,
    a2MasterVolume,
    autoDuckA2,
    v1MasterVolume,
    v1Muted,
    expandedPreview,
  ]);

  const panelW = isMobile ? 86 : 94;
  const cylinderR =
    Math.round(panelW / 2 / Math.tan(((STEP_DEG / 2) * Math.PI) / 180)) - 1;

  // Live visual drag-and-drop tracking for A1 & A2 audio strips (reposition OR layer underneath)
  useEffect(() => {
    if (!audioDrag) return;

    const computeDropTarget = (clientX: number, clientY: number) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) {
        return {
          targetTrack: audioDrag.sourceTrack,
          targetStartSec: audioDrag.targetStartSec,
        };
      }
      const centerX = rect.left + rect.width * 0.5;
      const relY = (clientY - rect.top) / Math.max(1, rect.height);
      const targetTrack: 'audio' | 'audio2' = relY >= 0.78 ? 'audio2' : 'audio';

      const pxPerSec =
        totalDurationSec > 0 && maxPos > 0
          ? (panelW * maxPos) / totalDurationSec
          : panelW;
      const rawSec = clampedTimeSec + (clientX - centerX) / Math.max(24, pxPerSec);
      const snappedSec = Math.max(
        0,
        Math.min(Math.max(totalDurationSec, 1), Math.round(rawSec * 4) / 4)
      );
      return { targetTrack, targetStartSec: snappedSec };
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== audioDrag.pointerId) return;
      const dx = e.clientX - audioDrag.startX;
      const dy = e.clientY - audioDrag.startY;
      const movedEnough = audioDrag.active || Math.hypot(dx, dy) >= 6;
      if (movedEnough) {
        audioDragMovedRef.current = true;
        if (contextMenu) setContextMenu(null);
      }
      const { targetTrack, targetStartSec } = computeDropTarget(e.clientX, e.clientY);
      setAudioDrag((prev) =>
        prev
          ? {
              ...prev,
              active: movedEnough,
              clientX: e.clientX,
              clientY: e.clientY,
              targetTrack,
              targetStartSec,
            }
          : null
      );
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== audioDrag.pointerId) return;
      const current = audioDrag;
      setAudioDrag(null);
      if (!current.active) return;

      const { targetTrack, targetStartSec } = computeDropTarget(e.clientX, e.clientY);
      const sourceList = current.sourceTrack === 'audio' ? a1Segments : a2Segments;
      const seg = sourceList.find((s) => s.segmentId === current.segmentId);
      if (!seg) return;

      pushHistory();
      const updatedSeg: AudioSegmentSpec = {
        ...seg,
        duckUnderA1: targetTrack === 'audio2',
      };

      if (current.sourceTrack === targetTrack) {
        const setter = targetTrack === 'audio' ? setA1Segments : setA2Segments;
        setter((prev) => placeAudioSegmentAtTime(prev, updatedSeg, targetStartSec));
      } else if (current.sourceTrack === 'audio') {
        setA1Segments((prev) => prev.filter((s) => s.segmentId !== seg.segmentId));
        setA2Segments((prev) => placeAudioSegmentAtTime(prev, updatedSeg, targetStartSec));
      } else {
        setA2Segments((prev) => prev.filter((s) => s.segmentId !== seg.segmentId));
        setA1Segments((prev) => placeAudioSegmentAtTime(prev, updatedSeg, targetStartSec));
      }

      setActiveTrack(targetTrack);
      setPlayheadSec(targetStartSec);
      const timeLabel = formatMonoTimestamp(targetStartSec);
      toast.success(
        targetTrack === 'audio2'
          ? `Layered "${seg.title}" on A2 at ${timeLabel}`
          : `Moved "${seg.title}" to A1 at ${timeLabel}`,
        targetTrack === 'audio2'
          ? { description: 'Plays together with A1 at this section.' }
          : undefined
      );
    };

    const onCancel = () => setAudioDrag(null);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [
    audioDrag,
    a1Segments,
    a2Segments,
    clampedTimeSec,
    contextMenu,
    maxPos,
    panelW,
    pushHistory,
    totalDurationSec,
  ]);

  const handleLoadSampleProject = () => {
    videoColorIdxRef.current = 1;
    audioColorIdxRef.current = 1;
    const sampleVisual = visualRenders[0];
    const sampleVoice = voiceRenders[0];

    const vDur = sampleVisual?.durationSec ? Math.min(12, sampleVisual.durationSec) : 10;
    const aDur = sampleVoice?.durationSec ? Math.min(12, sampleVoice.durationSec) : 10;

    const vSeg: VideoSegmentSpec = {
      segmentId: 'vseg-1',
      title: sampleVisual?.title ?? 'Studio Clip',
      color: CLIP_COLORS[0],
      sourceUrl: sampleVisual?.videoUrl ?? null,
      r2Key: sampleVisual?.r2Key ?? null,
      assetId: sampleVisual?.assetId ?? null,
      sourceDurationSec: vDur,
      trimIn: 0,
      trimOut: vDur,
      timelineStartSec: 0,
      thumbnails: buildInitialThumbnails(sampleVisual, 10, 0),
    };

    const aSeg: AudioSegmentSpec = {
      segmentId: 'aseg-1',
      title: sampleVoice?.title ?? 'Voice Track',
      color: CLIP_COLORS[0],
      sourceUrl: sampleVoice?.audioUrl ?? null,
      r2Key: sampleVoice?.r2Key ?? null,
      assetId: sampleVoice?.assetId ?? null,
      sourceDurationSec: aDur,
      trimIn: 0,
      trimOut: aDur,
      timelineStartSec: 0,
      volume: 1,
      muted: false,
      waveformPeaks: buildInitialPeaks(sampleVoice, 64, 0),
    };

    setV1Segments(computeMagneticTrackLayout([vSeg]));
    setA1Segments(computeMagneticTrackLayout([aSeg]));
    setV2Segments([]);
    setA2Segments([]);
    setCaptions([]);
    setBurnCaptions(false);
    setPlayheadSec(2.0);
    setActiveTrack('video');
    toast.success('Sample timeline loaded');

    if (vSeg.sourceUrl) {
      void extractVideoMetadataAndThumbnails(
        vSeg.sourceUrl,
        12,
        sampleVisual?.thumbnailUrl ?? stageVideoImg
      ).then(({ durationSec, thumbnails }) => {
        setV1Segments((prev) =>
          computeMagneticTrackLayout(
            prev.map((s) =>
              s.segmentId === vSeg.segmentId
                ? {
                    ...s,
                    sourceDurationSec: durationSec,
                    trimOut: durationSec,
                    thumbnails: thumbnails.length > 0 ? thumbnails : s.thumbnails,
                  }
                : s
            )
          )
        );
      });
    }

    if (aSeg.sourceUrl) {
      void extractAudioWaveformAndDuration(aSeg.sourceUrl, 64).then(
        ({ durationSec, peaks }) => {
          setA1Segments((prev) =>
            computeMagneticTrackLayout(
              prev.map((s) =>
                s.segmentId === aSeg.segmentId
                  ? {
                      ...s,
                      sourceDurationSec: durationSec,
                      trimOut: durationSec,
                      waveformPeaks: peaks.length > 0 ? peaks : s.waveformPeaks,
                    }
                  : s
              )
            )
          );
        }
      );
    }
  };

  const splitAt = (track: ActiveTrack, tileIdx: number) => {
    setContextMenu(null);
    const tiles = getTrackTiles(track);
    const clickedTile = tiles[tileIdx];
    if (!clickedTile) {
      toast('Select a clip slice to split');
      return;
    }

    const splitTimeSec =
      tileIdx > 0 && tiles[tileIdx - 1]?.segmentId === clickedTile.segmentId
        ? clickedTile.startSec
        : (clickedTile.startSec + clickedTile.endSec) * 0.5;

    if (track === 'video' || track === 'video2') {
      const setter = track === 'video' ? setV1Segments : setV2Segments;
      const list = track === 'video' ? v1Segments : v2Segments;
      const match = findActiveSegmentAtTime(list, splitTimeSec);
      if (!match) {
        toast('Slide inside a clip to split');
        return;
      }
      const seg = match.segment;
      const rate = clampPlaybackRate(seg.playbackRate);
      const offsetInClip = splitTimeSec - seg.timelineStartSec;
      const clipDur = (seg.trimOut - seg.trimIn) / rate;
      if (offsetInClip < 0.45 || clipDur - offsetInClip < 0.45) {
        toast('Slide to a middle frame to split');
        return;
      }

      pushHistory();
      const splitSourceSec = Number((seg.trimIn + offsetInClip * rate).toFixed(2));
      const newSegId = `${track}-seg-${idCounterRef.current++}`;
      const newColor = CLIP_COLORS[videoColorIdxRef.current++ % CLIP_COLORS.length];

      let linkedRightAudioId: string | null = seg.linkedAudioSegId ?? null;
      let didSplitLinkedAudio = false;

      if (track === 'video' && seg.linkedAudioSegId) {
        const linkedAudio = a1Segments.find((a) => a.segmentId === seg.linkedAudioSegId);
        if (linkedAudio) {
          const aRate = clampPlaybackRate(linkedAudio.playbackRate);
          const aOffset = splitTimeSec - linkedAudio.timelineStartSec;
          const aDur = (linkedAudio.trimOut - linkedAudio.trimIn) / aRate;
          if (aOffset >= 0.45 && aDur - aOffset >= 0.45) {
            const aSplitSource = Number((linkedAudio.trimIn + aOffset * aRate).toFixed(2));
            const newAudioId = `audio-seg-${idCounterRef.current++}`;
            const newAudioColor = CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length];
            const leftAudio: AudioSegmentSpec = {
              ...linkedAudio,
              trimOut: aSplitSource,
            };
            const rightAudio: AudioSegmentSpec = {
              ...linkedAudio,
              segmentId: newAudioId,
              color: newAudioColor,
              trimIn: aSplitSource,
            };
            linkedRightAudioId = newAudioId;
            didSplitLinkedAudio = true;
            setA1Segments((prev) =>
              computeMagneticTrackLayout(
                prev.flatMap((a) =>
                  a.segmentId === linkedAudio.segmentId ? [leftAudio, rightAudio] : [a]
                )
              )
            );
          }
        }
      }

      const leftSeg: VideoSegmentSpec = {
        ...seg,
        trimOut: splitSourceSec,
      };
      const rightSeg: VideoSegmentSpec = {
        ...seg,
        segmentId: newSegId,
        color: newColor,
        trimIn: splitSourceSec,
        linkedAudioSegId: didSplitLinkedAudio ? linkedRightAudioId : seg.linkedAudioSegId,
      };

      setter((prev) =>
        computeMagneticTrackLayout(
          prev.flatMap((s) => (s.segmentId === seg.segmentId ? [leftSeg, rightSeg] : [s]))
        )
      );
      toast.success(
        didSplitLinkedAudio
          ? `Split V1 + linked A1 at ${formatMonoTimestamp(splitTimeSec)}`
          : `Split at ${formatMonoTimestamp(splitTimeSec)}`
      );
      return;
    }

    const setter = track === 'audio' ? setA1Segments : setA2Segments;
    const list = track === 'audio' ? a1Segments : a2Segments;
    const match = findActiveSegmentAtTime(list, splitTimeSec);
    if (!match) {
      toast('Slide inside an audio clip to split');
      return;
    }
    const seg = match.segment;
    const aRate = clampPlaybackRate(seg.playbackRate);
    const offsetInClip = splitTimeSec - seg.timelineStartSec;
    const clipDur = (seg.trimOut - seg.trimIn) / aRate;
    if (offsetInClip < 0.45 || clipDur - offsetInClip < 0.45) {
      toast('Slide to a middle slice to split');
      return;
    }

    pushHistory();
    const splitSourceSec = Number((seg.trimIn + offsetInClip * aRate).toFixed(2));
    const newSegId = `${track}-seg-${idCounterRef.current++}`;
    const newColor = CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length];

    const leftSeg: AudioSegmentSpec = {
      ...seg,
      trimOut: splitSourceSec,
    };
    const rightSeg: AudioSegmentSpec = {
      ...seg,
      segmentId: newSegId,
      color: newColor,
      trimIn: splitSourceSec,
      timelineStartSec: Number((seg.timelineStartSec + offsetInClip).toFixed(4)),
    };

    // Preserve intentional timeline gaps/offsets on audio lanes when splitting
    setter((prev) =>
      prev.flatMap((s) => (s.segmentId === seg.segmentId ? [leftSeg, rightSeg] : [s]))
    );
    toast.success(`Split audio at ${formatMonoTimestamp(splitTimeSec)}`);
  };

  const moveSegment = (track: ActiveTrack, segmentId: string, direction: -1 | 1) => {
    setContextMenu(null);
    const reorder = <
      T extends { segmentId: string; trimIn: number; trimOut: number; timelineStartSec: number },
    >(
      list: T[]
    ): T[] | null => {
      const idx = list.findIndex((s) => s.segmentId === segmentId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return null;
      const copy = [...list];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      return computeMagneticTrackLayout(copy);
    };

    if (track === 'video') {
      const next = reorder(v1Segments);
      if (!next) return;
      pushHistory();
      setV1Segments(next);
    } else if (track === 'video2') {
      const next = reorder(v2Segments);
      if (!next) return;
      pushHistory();
      setV2Segments(next);
    } else if (track === 'audio') {
      const next = reorder(a1Segments);
      if (!next) return;
      pushHistory();
      setA1Segments(next);
    } else {
      const next = reorder(a2Segments);
      if (!next) return;
      pushHistory();
      setA2Segments(next);
    }
    toast.success(direction < 0 ? 'Moved clip earlier' : 'Moved clip later');
  };

  const applyPendingDrop = (targetTrack: ActiveTrack, targetTileIndex: number) => {
    if (!pendingDrop || pendingDrop.track !== targetTrack) return;
    const tiles = getTrackTiles(targetTrack);
    const clickedSegId = tiles[targetTileIndex]?.segmentId;

    const placeSegment = <
      T extends { segmentId: string; trimIn: number; trimOut: number; timelineStartSec: number },
    >(
      list: T[]
    ): T[] => {
      const moving = list.find((s) => s.segmentId === pendingDrop.sourceSegmentId);
      if (!moving) return list;
      if (clickedSegId === moving.segmentId) return list;

      if (pendingDrop.mode === 'override' && clickedSegId) {
        const replaced = list
          .filter((s) => s.segmentId !== moving.segmentId)
          .map((s) => (s.segmentId === clickedSegId ? moving : s));
        return computeMagneticTrackLayout(replaced);
      }

      const remaining = list.filter((s) => s.segmentId !== moving.segmentId);
      const targetSegIdx = clickedSegId
        ? remaining.findIndex((s) => s.segmentId === clickedSegId)
        : remaining.length;
      const insertAt = targetSegIdx >= 0 ? targetSegIdx : remaining.length;
      const copy = [...remaining];
      copy.splice(insertAt, 0, moving);
      return computeMagneticTrackLayout(copy);
    };

    pushHistory();
    if (targetTrack === 'video') setV1Segments(placeSegment);
    else if (targetTrack === 'video2') setV2Segments(placeSegment);
    else if (targetTrack === 'audio') setA1Segments(placeSegment);
    else setA2Segments(placeSegment);

    const dropTimeSec = tileIndexToTimeSec(targetTileIndex);
    setPlayheadSec(dropTimeSec);
    toast.success(
      pendingDrop.mode === 'override'
        ? `Replaced clip on ${targetTrack.toUpperCase()}`
        : `Moved "${pendingDrop.sourceTitle}" to ${formatTime(dropTimeSec)}`
    );
    setPendingDrop(null);
  };

  const mergeSegment = (track: ActiveTrack, segmentId: string) => {
    setContextMenu(null);
    if (track === 'video') {
      const result = mergeAdjacentSegments(v1Segments, segmentId, {
        layoutFn: computeMagneticTrackLayout,
      });
      if (!result.ok) {
        toast.error('Cannot merge clips', { description: result.reason });
        return;
      }
      pushHistory();
      setV1Segments(result.segments);
    } else if (track === 'video2') {
      const result = mergeAdjacentSegments(v2Segments, segmentId, {
        layoutFn: computeMagneticTrackLayout,
      });
      if (!result.ok) {
        toast.error('Cannot merge clips', { description: result.reason });
        return;
      }
      pushHistory();
      setV2Segments(result.segments);
    } else if (track === 'audio') {
      const result = mergeAdjacentSegments(a1Segments, segmentId, {
        layoutFn: computeMagneticTrackLayout,
      });
      if (!result.ok) {
        toast.error('Cannot merge clips', { description: result.reason });
        return;
      }
      pushHistory();
      setA1Segments(result.segments);
    } else {
      const result = mergeAdjacentSegments(a2Segments, segmentId, {
        layoutFn: computeMagneticTrackLayout,
      });
      if (!result.ok) {
        toast.error('Cannot merge clips', { description: result.reason });
        return;
      }
      pushHistory();
      setA2Segments(result.segments);
    }
    toast.success('Merged into one unified clip');
  };

  const deleteSliceOrClip = (
    track: ActiveTrack,
    tileIdx: number,
    wholeClip = false
  ) => {
    setContextMenu(null);
    const tiles = getTrackTiles(track);
    const targetTile = tiles[tileIdx];
    if (!targetTile) return;

    const applyDelete = <
      T extends { segmentId: string; trimIn: number; trimOut: number; timelineStartSec: number },
    >(
      list: T[],
      preserveGaps = false
    ): T[] => {
      const seg = list.find((s) => s.segmentId === targetTile.segmentId);
      if (!seg) return list;
      const dur = seg.trimOut - seg.trimIn;

      if (wholeClip || dur <= 1.35) {
        const filtered = list.filter((s) => s.segmentId !== seg.segmentId);
        return preserveGaps ? filtered : computeMagneticTrackLayout(filtered);
      }

      // Shorten by 1.0s from whichever edge is closer, keeping audio gaps intact when requested
      const relMid =
        (targetTile.startSec + targetTile.endSec) * 0.5 - seg.timelineStartSec;
      const trimFromStart = relMid < dur * 0.35;
      const updated = list.map((s) => {
        if (s.segmentId !== seg.segmentId) return s;
        return trimFromStart
          ? { ...s, trimIn: Number(Math.min(s.trimOut - 0.5, s.trimIn + 1).toFixed(2)) }
          : { ...s, trimOut: Number(Math.max(s.trimIn + 0.5, s.trimOut - 1).toFixed(2)) };
      });
      return preserveGaps ? updated : computeMagneticTrackLayout(updated);
    };

    pushHistory();
    if (track === 'video') {
      setV1Segments((prev) => applyDelete(prev, false));
    } else if (track === 'video2') {
      setV2Segments((prev) => {
        const next = applyDelete(prev, false);
        if (next.length === 0) setActiveTrack('video');
        return next;
      });
    } else if (track === 'audio') {
      setA1Segments((prev) => applyDelete(prev, true));
    } else {
      setA2Segments((prev) => {
        const next = applyDelete(prev, true);
        if (next.length === 0) setActiveTrack('audio');
        return next;
      });
    }
    toast.success(wholeClip ? 'Removed clip (rippled gap closed)' : 'Trimmed 1s slice');
  };

  const toggleAudioMuteSegment = (track: 'audio' | 'audio2', segmentId: string) => {
    setContextMenu(null);
    pushHistory();
    const setter = track === 'audio' ? setA1Segments : setA2Segments;
    let nextMuted = false;
    setter((prev) =>
      prev.map((seg) => {
        if (seg.segmentId !== segmentId) return seg;
        nextMuted = !seg.muted;
        return { ...seg, muted: nextMuted };
      })
    );
    toast(nextMuted ? 'Muted audio clip' : 'Unmuted audio clip');
  };

  const moveAudioToOtherLane = (track: 'audio' | 'audio2', segmentId: string) => {
    setContextMenu(null);
    const sourceList = track === 'audio' ? a1Segments : a2Segments;
    const moving = sourceList.find((s) => s.segmentId === segmentId);
    if (!moving) return;

    pushHistory();
    const targetTrack: 'audio' | 'audio2' = track === 'audio' ? 'audio2' : 'audio';
    const updatedSeg: AudioSegmentSpec = {
      ...moving,
      duckUnderA1: targetTrack === 'audio2',
    };

    if (track === 'audio') {
      setA1Segments((prev) =>
        computeMagneticTrackLayout(prev.filter((s) => s.segmentId !== segmentId))
      );
      setA2Segments((prev) => computeMagneticTrackLayout([...prev, updatedSeg]));
    } else {
      setA2Segments((prev) =>
        computeMagneticTrackLayout(prev.filter((s) => s.segmentId !== segmentId))
      );
      setA1Segments((prev) => computeMagneticTrackLayout([...prev, updatedSeg]));
    }
    setActiveTrack(targetTrack);
    toast.success(
      targetTrack === 'audio2' ? 'Layered audio clip onto A2' : 'Moved audio clip to A1'
    );
  };

  const handleExtractAudioToA1 = async (
    track: 'video' | 'video2',
    segmentId: string
  ) => {
    setContextMenu(null);
    const list = track === 'video' ? v1Segments : v2Segments;
    const seg = list.find((s) => s.segmentId === segmentId);
    if (!seg?.sourceUrl) {
      toast('This clip has no embedded video audio');
      return;
    }

    toast('Probing embedded video audio…');
    const { hasAudio, durationSec, peaks } = await probeVideoEmbeddedAudio(seg.sourceUrl, 64);
    if (!hasAudio || peaks.length === 0) {
      toast('No embedded audio track detected in this clip');
      return;
    }

    pushHistory();
    const extractedAudioSegId = `aseg-${idCounterRef.current++}`;
    const safeDur = Math.max(0.5, durationSec);
    const clampedTrimIn = Math.max(0, Math.min(safeDur - 0.5, seg.trimIn));
    const clampedTrimOut = Math.max(clampedTrimIn + 0.5, Math.min(safeDur, seg.trimOut));

    const extractedSeg: AudioSegmentSpec = {
      segmentId: extractedAudioSegId,
      title: `${seg.title} · Audio`,
      color: CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length],
      sourceUrl: seg.sourceUrl,
      r2Key: seg.r2Key ?? null,
      assetId: seg.assetId ?? null,
      sourceDurationSec: safeDur,
      trimIn: clampedTrimIn,
      trimOut: clampedTrimOut,
      timelineStartSec: 0,
      volume: 1,
      muted: false,
      duckUnderA1: false,
      playbackRate: clampPlaybackRate(seg.playbackRate),
      waveformPeaks: peaks,
    };

    setA1Segments((prev) => computeMagneticTrackLayout([...prev, extractedSeg]));
    if (track === 'video') {
      setV1Muted(true);
      setV1Segments((prev) =>
        prev.map((s) =>
          s.segmentId === segmentId
            ? { ...s, linkedAudioSegId: extractedAudioSegId }
            : s
        )
      );
    }
    setActiveTrack('audio');
    toast.success('Extracted audio to A1', {
      description:
        track === 'video'
          ? 'V1 muted & linked — splitting V1 will split A1 together.'
          : 'Added extracted V2 audio onto A1.',
    });
  };

  const handleFreezeFrame = (tileIdx: number) => {
    setContextMenu(null);
    const tile = frames[tileIdx];
    const targetTime = tile ? (tile.startSec + tile.endSec) * 0.5 : clampedTimeSec;
    const match = findActiveSegmentAtTime(v1Segments, targetTime);
    if (!match) {
      toast('Select a V1 clip to freeze');
      return;
    }
    const seg = match.segment;

    // Capture current frame from live <video> element if available, otherwise fall back to tile thumbnail
    let freezeImg = tile?.imageUrl ?? seg.thumbnails[0] ?? stageVideoImg;
    const vid = videoElRef.current;
    if (vid && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
      try {
        const canvas = document.createElement('canvas');
        const maxW = 960;
        const scale = Math.min(1, maxW / vid.videoWidth);
        canvas.width = Math.max(160, Math.round(vid.videoWidth * scale));
        canvas.height = Math.max(90, Math.round(vid.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
          if (dataUrl && dataUrl.startsWith('data:image/')) {
            freezeImg = dataUrl;
          }
        }
      } catch {
        // CORS-tainted canvas fallback cleanly uses extracted thumbnail
      }
    }

    pushHistory();
    const rate = clampPlaybackRate(seg.playbackRate);
    const offsetInClip = targetTime - seg.timelineStartSec;
    const clipDur = (seg.trimOut - seg.trimIn) / rate;
    const freezeSegId = `vfreeze-${idCounterRef.current++}`;
    const freezeSeg: VideoSegmentSpec = {
      segmentId: freezeSegId,
      title: `${seg.title} · Freeze`,
      color: CLIP_COLORS[videoColorIdxRef.current++ % CLIP_COLORS.length],
      sourceUrl: null,
      r2Key: null,
      assetId: null,
      sourceDurationSec: 2,
      trimIn: 0,
      trimOut: 2,
      timelineStartSec: 0,
      panY: seg.panY ?? 50,
      zoom: seg.zoom ?? 1,
      colorLook: seg.colorLook ?? 'none',
      isFreezeFrame: true,
      thumbnails: [freezeImg, freezeImg],
    };

    if (offsetInClip >= 0.45 && clipDur - offsetInClip >= 0.45) {
      const splitSourceSec = Number((seg.trimIn + offsetInClip * rate).toFixed(2));
      const rightSegId = `video-seg-${idCounterRef.current++}`;
      const leftSeg: VideoSegmentSpec = {
        ...seg,
        trimOut: splitSourceSec,
      };
      const rightSeg: VideoSegmentSpec = {
        ...seg,
        segmentId: rightSegId,
        color: CLIP_COLORS[videoColorIdxRef.current++ % CLIP_COLORS.length],
        trimIn: splitSourceSec,
      };
      setV1Segments((prev) =>
        computeMagneticTrackLayout(
          prev.flatMap((s) =>
            s.segmentId === seg.segmentId ? [leftSeg, freezeSeg, rightSeg] : [s]
          )
        )
      );
    } else {
      setV1Segments((prev) =>
        computeMagneticTrackLayout(
          prev.flatMap((s) => (s.segmentId === seg.segmentId ? [s, freezeSeg] : [s]))
        )
      );
    }

    toast.success('Inserted 2s Freeze Frame (preview only)', {
      description: 'Remove or relink this freeze hold before cloud export until freeze rendering is enabled.',
    });
  };

  const updateSegmentSpeed = (track: ActiveTrack, segmentId: string, rate: number) => {
    const safeRate = clampPlaybackRate(rate);
    pushHistory();
    const applySpeed = <
      T extends {
        segmentId: string;
        trimIn: number;
        trimOut: number;
        timelineStartSec: number;
        playbackRate?: number;
      },
    >(
      list: T[]
    ): T[] =>
      computeMagneticTrackLayout(
        list.map((s) => (s.segmentId === segmentId ? { ...s, playbackRate: safeRate } : s))
      );

    if (track === 'video') setV1Segments(applySpeed);
    else if (track === 'video2') setV2Segments(applySpeed);
    else if (track === 'audio') setA1Segments(applySpeed);
    else setA2Segments(applySpeed);
  };

  const updateVideoSegmentProps = (
    track: 'video' | 'video2',
    segmentId: string,
    patch: Partial<
      Pick<VideoSegmentSpec, 'zoom' | 'panY' | 'fadeInSec' | 'fadeOutSec' | 'colorLook'>
    >,
    pushUndo = false
  ) => {
    if (pushUndo) {
      pushHistory();
    } else if (!trimHistoryPushedRef.current) {
      pushHistory();
      trimHistoryPushedRef.current = true;
    }
    const setter = track === 'video' ? setV1Segments : setV2Segments;
    setter((prev) =>
      prev.map((s) => (s.segmentId === segmentId ? { ...s, ...patch } : s))
    );
  };

  // Desktop keyboard shortcuts: Space, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y, ArrowLeft/Right, S, M, Delete/Backspace
  const shortcutsRef = useRef({
    handleUndo,
    handleRedo,
    splitAt,
    deleteSliceOrClip,
    toggleAudioMuteSegment,
    activeTrack,
    activeIndex,
    activeSegmentId,
    clampedTimeSec,
    totalDurationSec,
  });

  useEffect(() => {
    shortcutsRef.current = {
      handleUndo,
      handleRedo,
      splitAt,
      deleteSliceOrClip,
      toggleAudioMuteSegment,
      activeTrack,
      activeIndex,
      activeSegmentId,
      clampedTimeSec,
      totalDurationSec,
    };
  });

  useEffect(() => {
    if (isEmpty || exportedStageOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (mediaOpen || mixOpen || trimOpen || captionsSheetOpen || Boolean(transitionTargetSegId)) {
        return;
      }

      const cur = shortcutsRef.current;
      const lower = e.key.toLowerCase();

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if ((e.shiftKey && lower === 'z') || (!e.shiftKey && lower === 'y')) {
          e.preventDefault();
          cur.handleRedo();
          return;
        }
        if (!e.shiftKey && lower === 'z') {
          e.preventDefault();
          cur.handleUndo();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.key === 'Escape') {
        setExpandedPreview(false);
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((wasPlaying) => {
          if (!wasPlaying && cur.clampedTimeSec >= Math.max(0.2, cur.totalDurationSec - 0.08)) {
            setPlayheadSec(0);
          }
          return !wasPlaying;
        });
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        setPlayheadSec((t) => Math.max(0, Number((t - 0.25).toFixed(2))));
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        setPlayheadSec((t) => Math.min(cur.totalDurationSec, Number((t + 0.25).toFixed(2))));
        return;
      }

      if (lower === 's') {
        e.preventDefault();
        cur.splitAt(cur.activeTrack, cur.activeIndex);
        return;
      }

      if (lower === 'm') {
        e.preventDefault();
        if (
          (cur.activeTrack === 'audio' || cur.activeTrack === 'audio2') &&
          cur.activeSegmentId
        ) {
          cur.toggleAudioMuteSegment(cur.activeTrack, cur.activeSegmentId);
        } else {
          setV1Muted((prev) => {
            const next = !prev;
            toast(next ? 'Muted V1 video audio' : 'Unmuted V1 video audio');
            return next;
          });
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        cur.deleteSliceOrClip(cur.activeTrack, cur.activeIndex, false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isEmpty,
    exportedStageOpen,
    mediaOpen,
    mixOpen,
    trimOpen,
    captionsSheetOpen,
    transitionTargetSegId,
  ]);

  const openTrimForSegment = (track: ActiveTrack, segmentId?: string) => {
    setContextMenu(null);
    const segs = getTrackSegments(track);
    const resolvedId = segmentId ?? segs[0]?.segmentId;
    if (!resolvedId) {
      toast('Add a clip first to trim');
      return;
    }
    const targetSeg = segs.find((s) => s.segmentId === resolvedId);
    if (targetSeg?.durationPending) {
      toast.error('Duration still measuring', {
        description: `Wait for "${targetSeg.title}" duration metadata to resolve before trimming.`,
      });
      return;
    }
    setPlaying(false);
    trimHistoryPushedRef.current = false;
    setTrimTarget({ track, segmentId: resolvedId });
    setTrimOpen(true);
  };

  const updateSegmentTrim = (
    track: ActiveTrack,
    segmentId: string,
    nextTrimIn: number,
    nextTrimOut: number
  ) => {
    if (!trimHistoryPushedRef.current) {
      pushHistory();
      trimHistoryPushedRef.current = true;
    }

    const applyTrim = <
      T extends {
        segmentId: string;
        sourceDurationSec: number;
        trimIn: number;
        trimOut: number;
        timelineStartSec: number;
      },
    >(
      list: T[]
    ): T[] => {
      const updated = list.map((seg) => {
        if (seg.segmentId !== segmentId) return seg;
        const maxDur = Math.max(0.5, seg.sourceDurationSec);
        const clampedIn = Math.max(0, Math.min(maxDur - 0.5, Number(nextTrimIn.toFixed(2))));
        const clampedOut = Math.max(
          clampedIn + 0.5,
          Math.min(maxDur, Number(nextTrimOut.toFixed(2)))
        );
        return {
          ...seg,
          trimIn: clampedIn,
          trimOut: clampedOut,
        };
      });
      return computeMagneticTrackLayout(updated);
    };

    if (track === 'video') setV1Segments(applyTrim);
    else if (track === 'video2') setV2Segments(applyTrim);
    else if (track === 'audio') setA1Segments(applyTrim);
    else setA2Segments(applyTrim);
  };

  const openClipMenu = (e: React.MouseEvent, track: ActiveTrack, idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    setPlaying(false);

    if (pendingDrop) {
      if (pendingDrop.track === track) {
        applyPendingDrop(track, idx);
      } else {
        toast(`Tap a slice on ${pendingDrop.track.toUpperCase()} to drop`);
      }
      return;
    }

    const tiles = getTrackTiles(track);
    const tile = tiles[idx];
    if (!tile) return;

    setActiveTrack(track);
    setPlayheadSec(tileIndexToTimeSec(idx));

    const menuW = 224;
    const menuH = 356;
    const x = Math.max(12, Math.min(window.innerWidth - menuW - 12, e.clientX - menuW / 2));
    const y = Math.max(68, Math.min(window.innerHeight - menuH - 16, e.clientY - menuH - 12));
    setContextMenu({ track, index: idx, segmentId: tile.segmentId, x, y });
  };

  const addVideoSegment = (
    v: VisualRender,
    mode: 'append' | 'stack',
    explicitSegId?: string,
    silent = false,
    insertAtSec?: number
  ): string => {
    pushHistory();
    const segId = explicitSegId ?? `vseg-${idCounterRef.current++}`;
    const color = CLIP_COLORS[videoColorIdxRef.current++ % CLIP_COLORS.length];
    const hasMeasuredDur =
      typeof v.durationSec === 'number' && Number.isFinite(v.durationSec) && v.durationSec > 0;
    const isPendingDur = Boolean(v.durationPending) || !hasMeasuredDur;
    const initialDur = hasMeasuredDur ? Math.max(0.5, v.durationSec!) : 1;
    const displayTitle = formatHumanMediaName(v.title, 'Video Clip');

    const newSeg: VideoSegmentSpec = {
      segmentId: segId,
      title: displayTitle,
      color,
      sourceUrl: v.videoUrl ?? null,
      r2Key: v.r2Key ?? v.outputR2Key ?? null,
      assetId: v.assetId ?? null,
      sourceDurationSec: initialDur,
      durationPending: isPendingDur,
      outputMetadata: v.outputMetadata ?? null,
      trimIn: 0,
      trimOut: initialDur,
      timelineStartSec: typeof insertAtSec === 'number' ? Math.max(0, insertAtSec) : 0,
      layoutMode: v2LayoutMode,
      thumbnails: buildInitialThumbnails(v, Math.max(6, Math.round(initialDur)), idCounterRef.current),
    };

    const targetIsV2 = mode === 'stack' && v1Segments.length > 0;
    if (targetIsV2) {
      const startBefore = getTrackEndSec(v2Segments);
      setV2Segments((prev) => computeMagneticTrackLayout([...prev, newSeg]));
      setActiveTrack('video2');
      setPlayheadSec(startBefore);
      if (!silent) {
        toast.success(`Stacked on V2 (${v2LayoutMode === 'pip' ? 'PiP' : 'Cutaway'})`);
      }
    } else {
      const startBefore = getTrackEndSec(v1Segments);
      setV1Segments((prev) => computeMagneticTrackLayout([...prev, newSeg]));
      setActiveTrack('video');
      setPlayheadSec(startBefore);
      setV1Muted(true);
      if (!silent) {
        toast.success('Video added to timeline');
        if (v.videoUrl) {
          const libAudioSegId = `aseg-${idCounterRef.current++}`;
          void probeVideoEmbeddedAudio(v.videoUrl, 64).then(({ hasAudio, durationSec, peaks }) => {
            if (!hasAudio || peaks.length === 0) return;
            const safeDur = Math.max(0.5, durationSec);
            const extractedSeg: AudioSegmentSpec = {
              segmentId: libAudioSegId,
              title: `${displayTitle} · Audio`,
              color: CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length],
              sourceUrl: v.videoUrl ?? null,
              r2Key: v.r2Key ?? null,
              assetId: v.assetId ?? null,
              sourceDurationSec: safeDur,
              trimIn: 0,
              trimOut: safeDur,
              timelineStartSec: 0,
              volume: 1,
              muted: false,
              duckUnderA1: false,
              waveformPeaks: peaks,
            };
            setA1Segments((prev) => computeMagneticTrackLayout([...prev, extractedSeg]));
            setV1Segments((prev) =>
              prev.map((s) =>
                s.segmentId === segId ? { ...s, linkedAudioSegId: libAudioSegId } : s
              )
            );
            setV1Muted(true);
          });
        }
      }
    }

    setMouthSynced(false);
    setMediaOpen(false);

    // Extract REAL 160x90 video frames & exact duration asynchronously
    if (v.videoUrl) {
      const srcUrl = v.videoUrl;
      const fallbackImg = v.thumbnailUrl || stageVideoImg;
      void extractVideoMetadataAndThumbnails(srcUrl, 12, fallbackImg).then(
        ({ durationSec, thumbnails }) => {
          const safeDur = Math.max(0.5, durationSec);
          const updater = (prev: VideoSegmentSpec[]) =>
            computeMagneticTrackLayout(
              prev.map((seg) => {
                if (seg.segmentId !== segId) return seg;
                const wasUntrimmed =
                  seg.trimIn === 0 && Math.abs(seg.trimOut - seg.sourceDurationSec) < 0.1;
                return {
                  ...seg,
                  sourceDurationSec: safeDur,
                  durationPending: false,
                  trimOut: wasUntrimmed
                    ? safeDur
                    : Math.min(safeDur, Math.max(seg.trimIn + 0.5, seg.trimOut)),
                  thumbnails: thumbnails.length > 0 ? thumbnails : seg.thumbnails,
                };
              })
            );
          if (targetIsV2) setV2Segments(updater);
          else setV1Segments(updater);
        }
      );
    }

    return segId;
  };

  const addAudioSegment = (
    a: StudioRender,
    mode: 'stack' | 'append',
    explicitSegId?: string,
    silent = false,
    insertAtSec?: number
  ): string => {
    pushHistory();
    const segId = explicitSegId ?? `aseg-${idCounterRef.current++}`;
    const color = CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length];
    const measuredAudioDur =
      typeof a.measuredDurationSec === 'number' && a.measuredDurationSec > 0
        ? a.measuredDurationSec
        : typeof a.durationSec === 'number' && Number.isFinite(a.durationSec) && a.durationSec > 0
          ? a.durationSec
          : null;
    const isPendingDur = Boolean(a.durationPending) || measuredAudioDur === null;
    const initialDur = measuredAudioDur !== null ? Math.max(0.5, measuredAudioDur) : 1;
    const targetIsA2 = mode === 'stack' && a1Segments.length > 0;
    const displayTitle = formatHumanMediaName(a.title, 'Audio Clip');

    const newSeg: AudioSegmentSpec = {
      segmentId: segId,
      title: displayTitle,
      color,
      sourceUrl: a.audioUrl ?? null,
      r2Key: a.r2Key ?? a.outputR2Key ?? null,
      assetId: a.assetId ?? null,
      sourceDurationSec: initialDur,
      durationPending: isPendingDur,
      outputMetadata: a.outputMetadata ?? null,
      trimIn: 0,
      trimOut: initialDur,
      timelineStartSec: typeof insertAtSec === 'number' ? Math.max(0, insertAtSec) : 0,
      volume: 1,
      muted: false,
      duckUnderA1: targetIsA2,
      waveformPeaks: buildInitialPeaks(a, 64, idCounterRef.current),
    };

    if (targetIsA2) {
      const targetStart =
        typeof insertAtSec === 'number' ? Math.max(0, insertAtSec) : clampedTimeSec;
      setA2Segments((prev) => placeAudioSegmentAtTime(prev, newSeg, targetStart));
      setActiveTrack('audio2');
      setPlayheadSec(targetStart);
      if (!silent) {
        toast.success('Stacked audio on A2 (Auto-Duck ready)');
      }
    } else {
      const startBefore = getTrackEndSec(a1Segments);
      setA1Segments((prev) => computeMagneticTrackLayout([...prev, newSeg]));
      setActiveTrack('audio');
      setPlayheadSec(startBefore);
      if (!silent) {
        toast.success('Audio added to timeline');
      }
    }

    setMouthSynced(false);
    setMediaOpen(false);

    // Decode REAL speech/music waveform peaks & exact duration asynchronously (preserve manual gaps/offsets)
    if (a.audioUrl) {
      const srcUrl = a.audioUrl;
      void extractAudioWaveformAndDuration(srcUrl, 64).then(({ durationSec, peaks }) => {
        const safeDur = Math.max(0.5, durationSec);
        const updater = (prev: AudioSegmentSpec[]) =>
          prev.map((seg) => {
            if (seg.segmentId !== segId) return seg;
            const wasUntrimmed =
              seg.trimIn === 0 && Math.abs(seg.trimOut - seg.sourceDurationSec) < 0.1;
            return {
              ...seg,
              sourceDurationSec: safeDur,
              durationPending: false,
              trimOut: wasUntrimmed
                ? safeDur
                : Math.min(safeDur, Math.max(seg.trimIn + 0.5, seg.trimOut)),
              waveformPeaks: peaks.length > 0 ? peaks : seg.waveformPeaks,
            };
          });
        if (targetIsA2) setA2Segments(updater);
        else setA1Segments(updater);
      });
    }

    return segId;
  };

  const handleUploadVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    localObjectUrlsRef.current.push(blobUrl);

    const segId = `vseg-${idCounterRef.current++}`;
    const extractedAudioSegId = `aseg-${idCounterRef.current++}`;
    const cleanTitle = formatHumanMediaName(file.name, 'Video Clip');
    const targetMode: 'append' | 'stack' =
      activeTrack === 'video2' && v1Segments.length > 0 ? 'stack' : 'append';
    const shouldAutoExtract = targetMode === 'append';

    // Mute V1 embedded audio immediately when adding to V1 so separated A1 is the single source of truth
    if (shouldAutoExtract) {
      setV1Muted(true);
    }

    addVideoSegment(
      {
        id: `upload-v-${idCounterRef.current++}`,
        title: cleanTitle,
        scope: 'body',
        durationSec: 6,
        resolution: '1080p',
        createdAt: 'Computer',
        thumbnailUrl: stageVideoImg,
        videoUrl: blobUrl,
      },
      targetMode,
      segId,
      true
    );
    toast.success(targetMode === 'stack' ? 'Video stacked on V2' : 'Video added to timeline');
    e.target.value = '';

    // Automatically separate embedded audio from every uploaded V1 video onto A1
    if (shouldAutoExtract) {
      void probeVideoEmbeddedAudio(blobUrl, 64).then(({ hasAudio, durationSec, peaks }) => {
        if (!hasAudio || peaks.length === 0) return;
        const safeDur = Math.max(0.5, durationSec);
        const extractedSeg: AudioSegmentSpec = {
          segmentId: extractedAudioSegId,
          title: `${cleanTitle} · Audio`,
          color: CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length],
          sourceUrl: blobUrl,
          r2Key: null,
          assetId: null,
          sourceDurationSec: safeDur,
          trimIn: 0,
          trimOut: safeDur,
          timelineStartSec: 0,
          volume: 1,
          muted: false,
          duckUnderA1: false,
          waveformPeaks: peaks,
        };
        setA1Segments((prev) => computeMagneticTrackLayout([...prev, extractedSeg]));
        setV1Segments((prev) =>
          prev.map((s) =>
            s.segmentId === segId
              ? { ...s, linkedAudioSegId: extractedAudioSegId }
              : s
          )
        );
        setV1Muted(true);
      });
    }

    const uploadPromise = uploadFileToR2(file, {
      kind: 'video',
      originStudio: 'create',
    })
      .then((asset) => {
        const patchAsset = (prev: VideoSegmentSpec[]) =>
          prev.map((s) =>
            s.segmentId === segId
              ? {
                  ...s,
                  assetId: asset.id,
                  r2Key: asset.r2Key,
                }
              : s
          );
        setV1Segments(patchAsset);
        setV2Segments(patchAsset);
        if (shouldAutoExtract) {
          setA1Segments((prev) =>
            prev.map((s) =>
              s.segmentId === extractedAudioSegId
                ? {
                    ...s,
                    assetId: asset.id,
                    r2Key: asset.r2Key,
                  }
                : s
            )
          );
        }
        return asset;
      })
      .catch((err) => {
        toast.error(`Video upload failed for "${cleanTitle}"`, {
          description:
            err instanceof Error
              ? err.message
              : 'Remove or re-upload this clip before exporting.',
        });
        return null;
      })
      .finally(() => {
        uploadPromisesRef.current.delete(segId);
      });

    uploadPromisesRef.current.set(segId, uploadPromise);
  };

  const handleUploadAudio = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobUrl = URL.createObjectURL(file);
    localObjectUrlsRef.current.push(blobUrl);

    const segId = `aseg-${idCounterRef.current++}`;
    const cleanTitle = formatHumanMediaName(file.name, 'Audio Clip');
    const targetMode: 'stack' | 'append' =
      a1Segments.length > 0 && (a2Segments.length === 0 || activeTrack === 'audio2')
        ? 'stack'
        : 'append';

    addAudioSegment(
      {
        id: `upload-a-${idCounterRef.current++}`,
        title: cleanTitle,
        voiceName: 'Uploaded Audio',
        mode: 'Convert',
        durationSec: 6,
        format: 'WAV 48kHz',
        createdAt: 'Device',
        audioUrl: blobUrl,
        bars: Array.from({ length: 24 }, (_, idx) => 30 + ((idx * 37 + 19) % 64)),
      },
      targetMode,
      segId,
      true
    );
    toast.success(targetMode === 'stack' ? 'Audio stacked on A2' : 'Audio added to timeline');
    e.target.value = '';

    const uploadPromise = uploadFileToR2(file, {
      kind: 'audio',
      originStudio: 'create',
    })
      .then((asset) => {
        const patchAsset = (prev: AudioSegmentSpec[]) =>
          prev.map((s) =>
            s.segmentId === segId
              ? {
                  ...s,
                  assetId: asset.id,
                  r2Key: asset.r2Key,
                }
              : s
          );
        setA1Segments(patchAsset);
        setA2Segments(patchAsset);
        return asset;
      })
      .catch((err) => {
        toast.error(`Audio upload failed for "${cleanTitle}"`, {
          description:
            err instanceof Error
              ? err.message
              : 'Remove or re-upload this clip before exporting.',
        });
        return null;
      })
      .finally(() => {
        uploadPromisesRef.current.delete(segId);
      });

    uploadPromisesRef.current.set(segId, uploadPromise);
  };

  // Resolve any in-flight R2 uploads before dispatching GPU jobs
  const flushPendingUploads = async (): Promise<{
    v1: VideoSegmentSpec[];
    v2: VideoSegmentSpec[];
    a1: AudioSegmentSpec[];
    a2: AudioSegmentSpec[];
  }> => {
    const entries = Array.from(uploadPromisesRef.current.entries());
    const resolvedAssets = new Map<string, UploadedMediaAsset>();

    if (entries.length > 0) {
      const results = await Promise.all(
        entries.map(async ([segId, p]) => {
          const asset = await p;
          return [segId, asset] as const;
        })
      );
      for (const [segId, asset] of results) {
        if (asset) resolvedAssets.set(segId, asset);
      }
    }

    const patchV = (list: VideoSegmentSpec[]) =>
      list.map((s) => {
        const found = resolvedAssets.get(s.segmentId);
        return found ? { ...s, assetId: found.id, r2Key: found.r2Key } : s;
      });
    const patchA = (list: AudioSegmentSpec[]) =>
      list.map((s) => {
        const found = resolvedAssets.get(s.segmentId);
        return found ? { ...s, assetId: found.id, r2Key: found.r2Key } : s;
      });

    return {
      v1: patchV(v1Segments),
      v2: patchV(v2Segments),
      a1: patchA(a1Segments),
      a2: patchA(a2Segments),
    };
  };

  const persistConsumedHandoffId = useCallback((handoffId: string) => {
    if (!handoffId || consumedHandoffsRef.current.includes(handoffId)) return;
    const next = [...consumedHandoffsRef.current, handoffId].slice(-100);
    consumedHandoffsRef.current = next;
    try {
      window.localStorage.setItem(
        getScopedStorageKey('wonder_consumed_handoffs_v1'),
        JSON.stringify(next)
      );
    } catch {
      // Ignore storage quota failure gracefully
    }
  }, []);

  const refreshPlaybackUrlForAsset = useCallback(async (assetId: string): Promise<string | null> => {
    if (!assetId) return null;
    try {
      const refreshed = await wonderApi.getAssetPlaybackUrl(assetId);
      const nextUrl = refreshed.playbackUrl || refreshed.downloadUrl || null;
      if (!nextUrl) return null;
      setV1Segments((prev) =>
        prev.map((s) =>
          s.assetId === assetId
            ? {
                ...s,
                sourceUrl: nextUrl,
                r2Key: refreshed.r2Key || s.r2Key,
                ...(typeof refreshed.metadata?.durationSec === 'number' &&
                refreshed.metadata.durationSec > 0
                  ? { sourceDurationSec: refreshed.metadata.durationSec, durationPending: false }
                  : {}),
              }
            : s
        )
      );
      setV2Segments((prev) =>
        prev.map((s) =>
          s.assetId === assetId
            ? { ...s, sourceUrl: nextUrl, r2Key: refreshed.r2Key || s.r2Key }
            : s
        )
      );
      setA1Segments((prev) =>
        prev.map((s) =>
          s.assetId === assetId
            ? { ...s, sourceUrl: nextUrl, r2Key: refreshed.r2Key || s.r2Key }
            : s
        )
      );
      setA2Segments((prev) =>
        prev.map((s) =>
          s.assetId === assetId
            ? { ...s, sourceUrl: nextUrl, r2Key: refreshed.r2Key || s.r2Key }
            : s
        )
      );
      return nextUrl;
    } catch {
      return null;
    }
  }, []);

  const applyHandoffPlacement = useCallback(
    async (handoff: OpenInCreateHandoff, placement: 'playhead' | 'append') => {
      setHandoffPrompt(null);
      let resolvedUrl = handoff.playbackUrl ?? null;
      let resolvedR2Key = handoff.r2Key ?? null;
      let resolvedDur =
        typeof handoff.durationSec === 'number' && handoff.durationSec > 0
          ? handoff.durationSec
          : null;
      let resolvedPending = Boolean(handoff.durationPending) || resolvedDur === null;

      if (!resolvedUrl && handoff.assetId) {
        try {
          const fresh = await wonderApi.getAssetPlaybackUrl(handoff.assetId);
          resolvedUrl = fresh.playbackUrl || fresh.downloadUrl || null;
          resolvedR2Key = resolvedR2Key || fresh.r2Key || null;
          if (
            resolvedDur === null &&
            typeof fresh.metadata?.durationSec === 'number' &&
            fresh.metadata.durationSec > 0
          ) {
            resolvedDur = fresh.metadata.durationSec;
            resolvedPending = false;
          }
        } catch {
          // Keep handoff durable via assetId even if playback refresh fails offline
        }
      }

      const insertAtSec =
        placement === 'playhead' ? Math.max(0, Number(playheadSec.toFixed(2))) : undefined;
      if (handoff.kind === 'video') {
        addVideoSegmentRef.current?.(
          {
            id: handoff.assetId,
            title: handoff.title,
            scope: 'face',
            durationSec: resolvedDur,
            durationPending: resolvedPending,
            resolution:
              handoff.outputMetadata?.height && handoff.outputMetadata.height >= 2000
                ? '4K'
                : handoff.outputMetadata?.height && handoff.outputMetadata.height >= 1000
                  ? '1080p'
                  : '720p',
            createdAt: 'Imported',
            thumbnailUrl: handoff.thumbnailUrl || stageVideoImg,
            videoUrl: resolvedUrl,
            r2Key: resolvedR2Key,
            outputR2Key: resolvedR2Key,
            assetId: handoff.assetId,
            outputMetadata: handoff.outputMetadata ?? null,
          },
          'append',
          undefined,
          false,
          insertAtSec
        );
      } else {
        addAudioSegmentRef.current?.(
          {
            id: handoff.assetId,
            title: handoff.title,
            voiceName: handoff.outputMetadata?.actualSpeaker || 'Voice',
            mode: 'TTS',
            durationSec: resolvedDur ?? 0,
            measuredDurationSec: resolvedDur,
            durationPending: resolvedPending,
            format: handoff.title.toLowerCase().includes('.mp3') ? 'MP3 320k' : 'WAV 48kHz',
            createdAt: 'Imported',
            audioUrl: resolvedUrl,
            r2Key: resolvedR2Key,
            outputR2Key: resolvedR2Key,
            assetId: handoff.assetId,
            outputMetadata: handoff.outputMetadata ?? null,
            bars: Array.from({ length: 24 }, (_, idx) =>
              Math.round(30 + ((idx * 31 + 17) % 62))
            ),
          },
          'append',
          undefined,
          false,
          insertAtSec
        );
      }
      toast.success(
        placement === 'playhead'
          ? `Inserted "${handoff.title}" at playhead`
          : `Appended "${handoff.title}" to timeline`
      );
    },
    [playheadSec]
  );

  // One-shot exact-asset Open in Create handoff: consume each handoffId exactly once across remounts
  useEffect(() => {
    addVideoSegmentRef.current = addVideoSegment;
    addAudioSegmentRef.current = addAudioSegment;
  });
  useEffect(() => {
    if (!pendingHandoff) return;
    const result = consumeHandoffOnce(pendingHandoff, consumedHandoffsRef.current);
    if (!result.consumed || !result.handoff) return;
    persistConsumedHandoffId(result.handoff.handoffId);
    onHandoffConsumed?.(result.handoff.handoffId);
    if (result.handoff.placement === 'playhead' || result.handoff.placement === 'append') {
      void applyHandoffPlacement(result.handoff, result.handoff.placement);
    } else {
      setHandoffPrompt(result.handoff);
    }
  }, [pendingHandoff, persistConsumedHandoffId, onHandoffConsumed, applyHandoffPlacement]);

  // Helper kept referenced for expired media recovery
  void refreshPlaybackUrlForAsset;

  const handleSaveDraft = (explicitTitle?: string) => {
    const cleanTitle = (explicitTitle ?? projectTitle).trim() || 'Untitled Project';
    const draftId = currentDraftId ?? createDraftId();
    const totalClips =
      v1Segments.length + v2Segments.length + a1Segments.length + a2Segments.length;
    if (totalClips === 0) {
      toast('Add a clip first before saving a draft');
      return;
    }

    const firstThumb =
      v1Segments[0]?.thumbnails?.[0] ?? v2Segments[0]?.thumbnails?.[0] ?? null;
    skipNextAutosaveRef.current = true;
    setCurrentDraftId(draftId);
    setProjectTitle(cleanTitle);
    setSaveStatus('saving');

    void saveCreateDraftCloud({
      id: draftId,
      cloudProjectId: projectIdRef.current,
      title: cleanTitle,
      updatedAt: new Date().toISOString(),
      aspect,
      resolution,
      canvasFitMode,
      v2LayoutMode,
      pipPlacement,
      v1Segments,
      v2Segments,
      a1Segments,
      a2Segments,
      captions,
      burnCaptions,
      captionStyle,
      captionPosY,
      v1Muted,
      v1MasterVolume,
      a1MasterVolume,
      a2MasterVolume,
      autoDuckA2,
      mouthSynced,
      draftVersion: 2,
      projectFps: 30,
      shotDialogue,
      derivedResults,
      consumedHandoffIds: consumedHandoffsRef.current,
      durationSec: totalDurationSec,
      clipCount: totalClips,
      thumbnailUrl: firstThumb,
    })
      .then(({ drafts: nextDrafts, cloudProjectId, synced }) => {
        setDrafts(nextDrafts);
        if (cloudProjectId) projectIdRef.current = cloudProjectId;
        setSaveStatus(synced ? 'synced' : 'saved');
        toast.success(
          synced ? `Saved "${cleanTitle}" to cloud` : `Saved draft "${cleanTitle}"`
        );
      })
      .catch(() => {
        setSaveStatus('saved');
      });
  };

  const handleOpenDraft = (draft: StudioProjectDraft) => {
    setPlaying(false);
    setExportedStageOpen(false);
    skipNextAutosaveRef.current = true;
    setV1Segments(draft.v1Segments ?? []);
    setV2Segments(draft.v2Segments ?? []);
    setA1Segments(draft.a1Segments ?? []);
    setA2Segments(draft.a2Segments ?? []);
    setAspect(draft.aspect ?? '16:9');
    setResolution(draft.resolution ?? '1080p');
    setCanvasFitMode(draft.canvasFitMode ?? 'fit');
    setV2LayoutMode(draft.v2LayoutMode ?? 'cutaway');
    if (draft.pipPlacement) setPipPlacement(draft.pipPlacement);
    setCaptions(draft.captions ?? []);
    setBurnCaptions(Boolean(draft.burnCaptions));
    setCaptionStyle(draft.captionStyle ?? 'pill');
    setCaptionPosY(typeof draft.captionPosY === 'number' ? draft.captionPosY : 84);
    setV1Muted(Boolean(draft.v1Muted));
    const draftWithLegacy = draft as StudioProjectDraft & { v1Volume?: number };
    setV1MasterVolume(
      draft.v1MasterVolume !== undefined || draftWithLegacy.v1Volume !== undefined
        ? resolveV1MasterVolume({
            v1MasterVolume: draft.v1MasterVolume,
            v1Volume: draftWithLegacy.v1Volume,
          })
        : 0.85
    );
    setA1MasterVolume(typeof draft.a1MasterVolume === 'number' ? draft.a1MasterVolume : 1);
    setA2MasterVolume(typeof draft.a2MasterVolume === 'number' ? draft.a2MasterVolume : 0.6);
    setAutoDuckA2(draft.autoDuckA2 !== false);
    setMouthSynced(Boolean(draft.mouthSynced));
    setShotDialogue(Array.isArray(draft.shotDialogue) ? draft.shotDialogue : []);
    setDerivedResults(Array.isArray(draft.derivedResults) ? draft.derivedResults : []);
    if (Array.isArray(draft.consumedHandoffIds)) {
      const mergedIds = Array.from(
        new Set([...consumedHandoffsRef.current, ...draft.consumedHandoffIds])
      ).slice(-100);
      consumedHandoffsRef.current = mergedIds;
    }
    setProjectTitle(draft.title || 'Untitled Project');
    setCurrentDraftId(draft.id);
    setSaveStatus(draft.cloudProjectId ? 'synced' : 'saved');
    projectIdRef.current = draft.cloudProjectId ?? null;
    setPlayheadSec(0);
    setActiveTrack((draft.v1Segments?.length ?? 0) > 0 ? 'video' : 'audio');
    setDraftsOpen(false);
    toast.success(`Opened "${draft.title}"`);
  };

  const handleRenameDraft = (draftId: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed) {
      setEditingDraftId(null);
      setEditingDraftTitle('');
      return;
    }
    if (currentDraftId === draftId) setProjectTitle(trimmed);
    setEditingDraftId(null);
    setEditingDraftTitle('');
    void renameCreateDraftCloud(draftId, trimmed).then((nextDrafts) => {
      setDrafts(nextDrafts);
      toast.success('Project renamed');
    });
  };

  const handleDeleteDraft = (draftId: string) => {
    if (currentDraftId === draftId) {
      setCurrentDraftId(null);
      setSaveStatus('idle');
      projectIdRef.current = null;
    }
    void deleteCreateDraftCloud(draftId).then((nextDrafts) => {
      setDrafts(nextDrafts);
      toast.success('Draft removed');
    });
  };

  const handleNewProject = () => {
    setPlaying(false);
    setV1Segments([]);
    setV2Segments([]);
    setA1Segments([]);
    setA2Segments([]);
    setCaptions([]);
    setBurnCaptions(false);
    setMouthSynced(false);
    setShotDialogue([]);
    setDerivedResults([]);
    setCurrentDraftId(null);
    setSaveStatus('idle');
    setProjectTitle('Untitled Project');
    projectIdRef.current = null;
    setPlayheadSec(0);
    setDraftsOpen(false);
  };

  // Debounced 4-second autosave whenever a non-empty project with currentDraftId changes
  useEffect(() => {
    if (!currentDraftId) return;
    const totalClips =
      v1Segments.length + v2Segments.length + a1Segments.length + a2Segments.length;
    if (totalClips === 0) return;

    if (skipNextAutosaveRef.current) {
      skipNextAutosaveRef.current = false;
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setSaveStatus('saving');
      const cleanTitle = projectTitle.trim() || 'Untitled Project';
      const firstThumb =
        v1Segments[0]?.thumbnails?.[0] ?? v2Segments[0]?.thumbnails?.[0] ?? null;

      void saveCreateDraftCloud({
        id: currentDraftId,
        cloudProjectId: projectIdRef.current,
        title: cleanTitle,
        updatedAt: new Date().toISOString(),
        aspect,
        resolution,
        canvasFitMode,
        v2LayoutMode,
        pipPlacement,
        v1Segments,
        v2Segments,
        a1Segments,
        a2Segments,
        captions,
        burnCaptions,
        captionStyle,
        captionPosY,
        v1Muted,
        v1MasterVolume,
        a1MasterVolume,
        a2MasterVolume,
        autoDuckA2,
        mouthSynced,
        draftVersion: 2,
        projectFps: 30,
        shotDialogue,
        derivedResults,
        consumedHandoffIds: consumedHandoffsRef.current,
        durationSec: totalDurationSec,
        clipCount: totalClips,
        thumbnailUrl: firstThumb,
      })
        .then(({ drafts: nextDrafts, cloudProjectId, synced }) => {
          if (cancelled) return;
          setDrafts(nextDrafts);
          if (cloudProjectId) projectIdRef.current = cloudProjectId;
          setSaveStatus(synced ? 'synced' : 'saved');
        })
        .catch(() => {
          if (!cancelled) setSaveStatus('saved');
        });
    }, 4000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    currentDraftId,
    projectTitle,
    aspect,
    resolution,
    canvasFitMode,
    v2LayoutMode,
    pipPlacement,
    v1Segments,
    v2Segments,
    a1Segments,
    a2Segments,
    captions,
    burnCaptions,
    captionStyle,
    captionPosY,
    v1Muted,
    v1MasterVolume,
    a1MasterVolume,
    a2MasterVolume,
    autoDuckA2,
    mouthSynced,
    shotDialogue,
    derivedResults,
    totalDurationSec,
  ]);

  const ensureProjectId = async (): Promise<string> => {
    if (projectIdRef.current) return projectIdRef.current;
    const res = await wonderApi.createProject({
      title: projectTitle.trim() || 'Untitled Project',
    });
    projectIdRef.current = res.project.id;
    return res.project.id;
  };

  const pollCreateJob = async (
    jobId: string,
    defaultMsg: string
  ): Promise<string | null> => {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      await new Promise((r) => window.setTimeout(r, 2000));
      const { job } = await wonderApi.getJob(jobId);
      const prog = job.progressPercent ?? job.progress_percent;
      const step = job.stepMessage ?? job.step_message;
      const outUrl = job.outputUrl ?? job.output_url ?? null;
      const errMsg = job.errorMessage ?? job.error_message;

      if (typeof prog === 'number') setJobProgress(prog);
      if (step) setJobStepMsg(step);
      else setJobStepMsg(defaultMsg);

      if (job.status === 'completed') {
        return outUrl;
      }
      if (job.status === 'failed') {
        throw new Error(errMsg || 'Studio render job failed.');
      }
    }
    throw new Error('Still processing — check Creations in Library shortly.');
  };

  // Pillar 3: 1-Click Auto-Captions (Faster-Whisper across all active audio segments)
  const handleGenerateCaptions = async () => {
    if (captioning) return;
    setCaptioning(true);
    setJobProgress(15);
    setJobStepMsg('Preparing audio for transcription…');

    try {
      const latest = await flushPendingUploads();
      const activeA1 = latest.a1.filter((s) => !s.muted && hasCloudMedia(s));
      const activeA2 = latest.a2.filter((s) => !s.muted && hasCloudMedia(s));
      const activeV1 = !v1Muted ? latest.v1.filter(hasCloudMedia) : [];

      type CaptionTarget = {
        kind: 'audio' | 'video';
        seg: AudioSegmentSpec | VideoSegmentSpec;
      };

      const targets: CaptionTarget[] =
        activeA1.length > 0
          ? activeA1.map((seg) => ({ kind: 'audio', seg }))
          : activeA2.length > 0
            ? activeA2.map((seg) => ({ kind: 'audio', seg }))
            : activeV1.map((seg) => ({ kind: 'video', seg }));

      if (targets.length > 0) {
        const allMapped: CaptionCue[] = [];
        let failedCount = 0;
        let lastErrorMsg = '';

        for (let i = 0; i < targets.length; i += 1) {
          const { kind, seg } = targets[i];
          setJobProgress(Math.round(25 + (i / targets.length) * 65));
          setJobStepMsg(
            targets.length > 1
              ? `Transcribing audio clip ${i + 1} of ${targets.length}…`
              : 'Transcribing speech and arranging captions…'
          );

          try {
            const res = await wonderApi.generateAutoCaptions(
              kind === 'audio'
                ? {
                    audioAssetId: seg.assetId ?? null,
                    audioR2Key: seg.r2Key ?? null,
                    audioUrl: isRemoteHttpUrl(seg.sourceUrl) ? seg.sourceUrl : null,
                  }
                : {
                    videoAssetId: seg.assetId ?? null,
                    videoR2Key: seg.r2Key ?? null,
                    videoUrl: isRemoteHttpUrl(seg.sourceUrl) ? seg.sourceUrl : null,
                  }
            );

            const rate = clampPlaybackRate(seg.playbackRate);
            const segDur = Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
            const segStart = seg.timelineStartSec;
            const segEnd = segStart + segDur;

            for (let idx = 0; idx < (res.captions ?? []).length; idx += 1) {
              const c = res.captions[idx];
              const text = String(c.text ?? '').trim();
              if (!text) continue;
              // Keep cues overlapping the trimmed window [trimIn, trimOut]
              if (c.endSec <= seg.trimIn + 0.02 || c.startSec >= seg.trimOut - 0.02) {
                continue;
              }
              const clippedStart = Math.max(seg.trimIn, c.startSec);
              const clippedEnd = Math.min(seg.trimOut, c.endSec);
              const tlStart = segStart + (clippedStart - seg.trimIn) / rate;
              const tlEnd = segStart + (clippedEnd - seg.trimIn) / rate;
              if (tlEnd > tlStart + 0.05) {
                allMapped.push({
                  id: `cap-${seg.segmentId}-${idx}`,
                  startSec: Number(Math.max(0, tlStart).toFixed(2)),
                  endSec: Number(Math.min(Math.max(totalDurationSec, segEnd), tlEnd).toFixed(2)),
                  text,
                });
              }
            }
          } catch (err) {
            failedCount += 1;
            lastErrorMsg = err instanceof Error ? err.message : 'Transcription request failed';
          }
        }

        allMapped.sort((a, b) => a.startSec - b.startSec);

        if (allMapped.length > 0) {
          pushHistory();
          setCaptions(allMapped);
          setBurnCaptions(true);
          setCaptionsVisible(true);
          setCaptionsSheetOpen(true);
          toast.success(`Generated ${allMapped.length} captions`, {
            description: 'Words arranged on timeline · tap any line to edit.',
          });
          return;
        }

        if (failedCount > 0) {
          toast.error('Could not transcribe audio', {
            description: lastErrorMsg || 'Check your connection and try again.',
          });
          return;
        }

        toast('No spoken words detected in the active audio');
        return;
      }

      const hasAnyAudio =
        latest.a1.some((s) => !s.muted) ||
        latest.a2.some((s) => !s.muted) ||
        (!v1Muted && latest.v1.length > 0);
      if (!hasAnyAudio) {
        toast('Add or unmute an audio track first to generate captions');
        return;
      }

      // Offline sample project fallback (only when using built-in sample cards with no cloud media)
      const matchingVoiceRender = voiceRenders.find(
        (r) => r.title === latest.a1[0]?.title && r.scriptText
      );
      const fallbackCues = buildSampleTimedCaptions(
        totalDurationSec || 10,
        matchingVoiceRender?.scriptText ?? voiceRenders[0]?.scriptText
      );
      pushHistory();
      setCaptions(fallbackCues);
      setBurnCaptions(true);
      setCaptionsVisible(true);
      setCaptionsSheetOpen(true);
      toast.success(`Sample captions ready (${fallbackCues.length} cues)`);
    } finally {
      setCaptioning(false);
      setJobProgress(0);
      setJobStepMsg('');
    }
  };

  // Pillar 4A: Real Modal GPU Mouth-Sync (LatentSync-1.5)
  const handleAiMouthSync = async () => {
    if (syncing || exporting) return;

    setPlaying(false);
    setSyncing(true);
    setJobProgress(10);
    setJobStepMsg('Checking video & audio tracks…');

    let dispatched = false;
    let chargedLocally = false;
    try {
      const latest = await flushPendingUploads();
      const activeV1Cloud =
        activeV1Match && hasCloudMedia(activeV1Match.segment)
          ? activeV1Match.segment
          : latest.v1.find(hasCloudMedia);
      const activeA1Cloud = latest.a1.find((s) => !s.muted && hasCloudMedia(s));

      if (!activeV1Cloud || !activeA1Cloud) {
        toast.error('Upload video and audio first', {
          description:
            'AI Mouth-Sync requires an uploaded video on V1 and an unmuted uploaded audio clip on A1.',
        });
        return;
      }

      if (
        onSpendTokens &&
        !onSpendTokens(TOKEN_COSTS.createMouthSync, 'AI Mouth-Sync')
      ) {
        return;
      }
      chargedLocally = true;
      setJobProgress(16);
      setJobStepMsg('Syncing mouth movement…');

      const projectId = await ensureProjectId();
      const { job } = await wonderApi.requestMouthSync(projectId, {
        videoAssetId: activeV1Cloud.assetId ?? null,
        videoR2Key: activeV1Cloud.r2Key ?? null,
        videoUrl: isRemoteHttpUrl(activeV1Cloud.sourceUrl)
          ? activeV1Cloud.sourceUrl
          : null,
        audioAssetId: activeA1Cloud.assetId ?? null,
        audioR2Key: activeA1Cloud.r2Key ?? null,
        audioUrl: isRemoteHttpUrl(activeA1Cloud.sourceUrl)
          ? activeA1Cloud.sourceUrl
          : null,
      });
      dispatched = true;

      const syncedUrl = await pollCreateJob(
        job.id,
        'Syncing mouth movement…'
      );

      if (!syncedUrl) {
        throw new Error('Mouth-Sync finished without a synced video output URL.');
      }

      pushHistory();
      const targetId = activeV1Cloud.segmentId;
      setV1Segments((prev) =>
        prev.map((seg) =>
          seg.segmentId === targetId
            ? {
                ...seg,
                sourceUrl: syncedUrl,
                r2Key: null,
                assetId: null,
              }
            : seg
        )
      );
      setV1Muted(false);

      void extractVideoMetadataAndThumbnails(
        syncedUrl,
        12,
        activeV1Cloud.thumbnails[0] ?? stageVideoImg
      ).then(({ thumbnails }) => {
        if (thumbnails.length > 0) {
          setV1Segments((prev) =>
            prev.map((seg) =>
              seg.segmentId === targetId ? { ...seg, thumbnails } : seg
            )
          );
        }
      });

      setMouthSynced(true);
      toast.success('AI Mouth-Sync complete', {
        description: 'Speaker lip movement locked to A1 vocal track.',
      });
    } catch (err) {
      if (chargedLocally && !dispatched) {
        onRefundTokens?.(
          TOKEN_COSTS.createMouthSync,
          'Reverted failed AI Mouth-Sync request'
        );
      }
      toast.error('AI Mouth-Sync failed', {
        description:
          err instanceof Error
            ? err.message
            : 'Unable to complete AI Mouth-Sync. Tokens are refunded automatically.',
      });
    } finally {
      setSyncing(false);
      setJobProgress(0);
      setJobStepMsg('');
    }
  };

  const exportCost = getExportTokenCost(resolution);

  // Pillar 4B: Real Modal FFmpeg Master Export + In-Page Playback Stage
  const handleExport = async () => {
    if (exporting || syncing) return;
    setPlaying(false);
    setExporting(true);
    setJobProgress(12);
    setJobStepMsg(`Checking timeline media…`);

    const fileName = `WONDER_${aspect.replace(':', 'x')}_${resolution}.mp4`;
    let dispatched = false;
    let chargedLocally = false;

    try {
      const latest = await flushPendingUploads();

      // M2 duration safety: block export while any required clip still has unknown/pending duration
      const pendingDurationSeg = [
        ...latest.v1,
        ...latest.v2,
        ...latest.a1.filter((s) => !s.muted),
        ...latest.a2.filter((s) => !s.muted),
      ].find((seg) => seg.durationPending);
      if (pendingDurationSeg) {
        toast.error('Clip duration still pending', {
          description: `"${pendingDurationSeg.title}" does not have a measured duration yet. Wait for probing to finish or remove it before exporting.`,
        });
        return;
      }

      // Pre-dispatch validation (C03, C05): validate every required segment BEFORE filtering or charging.
      const validation = validateExportTimeline(
        {
          v1Segments: latest.v1,
          v2Segments: latest.v2,
          a1Segments: latest.a1,
          a2Segments: latest.a2,
        },
        { hasCloudMediaFn: hasCloudMedia }
      );
      if (!validation.ok) {
        const primaryIssue = validation.issues[0];
        const heading =
          primaryIssue.code === 'INCOMPLETE_UPLOAD'
            ? 'Upload incomplete — cannot export yet'
            : primaryIssue.code === 'UNSUPPORTED_FREEZE_FRAME'
              ? 'Freeze frame hold cannot be exported yet'
              : primaryIssue.code === 'NARRATION_EXCEEDS_PICTURE'
                ? 'Audio is longer than picture'
                : 'Missing or invalid clip — cannot export';
        toast.error(heading, {
          description: primaryIssue.message,
        });
        return;
      }

      const cloudV1 = latest.v1.filter(hasCloudMedia);
      const cloudV2 = latest.v2.filter(hasCloudMedia);
      const cloudA1 = latest.a1.filter(hasCloudMedia);
      const cloudA2 = latest.a2.filter(hasCloudMedia);

      // Modal FFmpeg compositor runs whenever real cloud video media exists
      if (cloudV1.length > 0 || cloudV2.length > 0) {
        if (
          onSpendTokens &&
          !onSpendTokens(exportCost, `Export ${resolution}`)
        ) {
          return;
        }
        chargedLocally = true;
        setJobStepMsg(`Exporting ${resolution} video…`);

        const projectId = await ensureProjectId();

        const edl = serializeDraftToExportRequest({
          aspectRatio: aspect,
          resolution,
          projectFps: 30,
          v2LayoutMode,
          pipPlacement,
          canvasFitMode,
          captionStyle,
          captionPosY,
          captionPosition: captionPosY,
          v1Segments: cloudV1.length > 0 ? cloudV1 : cloudV2,
          v2Segments: cloudV1.length > 0 ? cloudV2 : [],
          a1Segments: cloudA1,
          a2Segments: cloudA2,
          burnCaptions,
          captions,
          v1Muted,
          v1MasterVolume,
          a1MasterVolume,
          a2MasterVolume,
          autoDuckA2,
          shotDialogue,
          derivedResults,
        });

        const { job } = await wonderApi.requestProjectExport(projectId, edl);
        dispatched = true;

        const outUrl = await pollCreateJob(
          job.id,
          `Exporting ${resolution} video…`
        );

        if (!outUrl) {
          throw new Error('Render finished without a downloadable output URL.');
        }

        setExportedFileName(fileName);
        setExportedVideoUrl(outUrl);
        setExportedStageOpen(true);
        toast.success('Master video exported', {
          description: fileName,
        });
        return;
      }

      // Built-in sample cards only (no tokens charged, clearly labeled as sample preview)
      setExportedFileName(fileName);
      setExportedVideoUrl(null);
      setExportedStageOpen(true);
      toast('Sample timeline preview — upload a video to render a downloadable MP4.');
    } catch (err) {
      if (chargedLocally && !dispatched) {
        onRefundTokens?.(exportCost, `Reverted failed Export ${resolution}`);
      }
      toast.error('Timeline export failed', {
        description:
          err instanceof Error ? err.message : 'Unable to export master video.',
      });
    } finally {
      setExporting(false);
      setJobProgress(0);
      setJobStepMsg('');
    }
  };

  // Viewport-adaptive monitor & stage proportions so nothing cuts off on compact laptops (e.g. 125%-150% DPI scaling)
  const isCompactH = !isMobile && viewportH < 770;
  const isUltraCompactH = !isMobile && viewportH < 675;

  // Keep mobile proportions untouched (user confirmed perfect); give desktop editors a generous, viewport-adaptive monitor
  const editingMonitorClass = isMobile
    ? aspect === '9:16'
      ? 'h-[210px] aspect-[9/16]'
      : aspect === '1:1'
        ? 'h-[200px] aspect-square'
        : 'w-full max-w-[380px] aspect-[16/9]'
    : aspect === '9:16'
      ? 'h-[clamp(250px,42dvh,450px)] aspect-[9/16]'
      : aspect === '1:1'
        ? 'h-[clamp(230px,40dvh,430px)] aspect-square'
        : 'h-[clamp(220px,38dvh,420px)] max-w-[min(92vw,760px)] aspect-[16/9]';

  const playbackMonitorClass =
    aspect === '9:16'
      ? 'h-full max-h-[62dvh] aspect-[9/16]'
      : aspect === '1:1'
        ? 'h-full max-h-[58dvh] aspect-square'
        : 'w-full max-w-3xl max-h-[58dvh] aspect-[16/9]';

  const hasV2 = overlayFrames.length > 0;
  const hasA2 = audioSlices2.length > 0;
  const extraLanes = (hasV2 ? 1 : 0) + (hasA2 ? 1 : 0);
  const compactScale = isUltraCompactH ? 0.76 : isCompactH ? 0.86 : 1;

  const baseStageHeightPx = isMobile
    ? extraLanes === 0
      ? 268
      : extraLanes === 1
        ? 292
        : 316
    : extraLanes === 0
      ? 228
      : extraLanes === 1
        ? 262
        : 292;
  const stageHeightPx = Math.round(baseStageHeightPx * compactScale);

  const v1Height = Math.round(
    (hasV2 ? (isMobile ? 76 : 68) : isMobile ? 128 : 102) * compactScale
  );
  const v2Height = Math.round((isMobile ? 64 : 58) * compactScale);
  const a1Height = Math.round(
    (hasA2 ? (isMobile ? 52 : 50) : isMobile ? 84 : 64) * compactScale
  );
  const a2Height = Math.round((isMobile ? 48 : 46) * compactScale);

  // True Painter's Z-Order Spine: T1 Captions (Top) ↑ V2 Overlay ↑ V1 Main Spine ── A1 Dialogue ↓ A2 Music
  const hasT1 = captions.length > 0 && captionsVisible;
  const v2Top = hasT1 ? '25%' : '20%';
  const v1Top = hasV2 ? (hasT1 ? '49%' : '46%') : hasT1 ? '36%' : hasA2 ? '28%' : '33%';
  const a1Top = hasV2 ? (hasA2 ? '72%' : '80%') : hasA2 ? '66%' : '77%';
  const a2Top = hasV2 ? '89%' : '87%';

  const updateSegmentTransition = (
    segId: string,
    transitionIn: SeamTransitionType,
    durationSec = 0.4,
    applyAll = false
  ) => {
    pushHistory();
    setV1Segments((prev) =>
      prev.map((seg, idx) => {
        if (idx === 0) return seg;
        if (applyAll || seg.segmentId === segId) {
          return {
            ...seg,
            transitionIn,
            transitionDurationSec: transitionIn === 'none' ? 0 : durationSec,
          };
        }
        return seg;
      })
    );
    toast.success(
      transitionIn === 'none'
        ? 'Seam reset to Hard Cut'
        : applyAll
          ? `Applied ${transitionIn.replace('_', ' ')} to all cuts`
          : `Transition set: ${transitionIn.replace('_', ' ')}`
    );
  };

  const updateAudioFade = (
    track: 'audio' | 'audio2',
    segId: string,
    fadeInSec: number,
    fadeOutSec: number
  ) => {
    const setter = track === 'audio' ? setA1Segments : setA2Segments;
    setter((prev) =>
      prev.map((s) =>
        s.segmentId === segId
          ? {
              ...s,
              fadeInSec: Number(Math.max(0, Math.min(3, fadeInSec)).toFixed(1)),
              fadeOutSec: Number(Math.max(0, Math.min(3, fadeOutSec)).toFixed(1)),
            }
          : s
      )
    );
  };

  const cyclePipCorner = () => {
    const order: PipCorner[] = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
    setPipPlacement((prev) => {
      const nextCorner = order[(order.indexOf(prev.corner) + 1) % order.length];
      return { ...prev, corner: nextCorner };
    });
  };

  const isA1ActiveAtRange = (startSec: number, endSec: number): boolean => {
    if (!autoDuckA2 || a1MasterVolume <= 0.01) return false;
    return a1Segments.some((seg) => {
      if (seg.muted || seg.volume <= 0.01) return false;
      const rate = clampPlaybackRate(seg.playbackRate);
      const segStart = seg.timelineStartSec;
      const segEnd = segStart + Math.max(0.5, (seg.trimOut - seg.trimIn) / rate);
      return segEnd > startSec + 0.05 && segStart < endSec - 0.05;
    });
  };

  const effectivePipCorner: PipCorner =
    pipPlacement.corner === 'bottom-right' && captions.length > 0 && captionsVisible
      ? 'top-right'
      : pipPlacement.corner;

  const pipCornerPosClass: Record<PipCorner, string> = {
    'top-left': 'top-2.5 left-2.5',
    'top-right': 'top-2.5 right-2.5',
    'bottom-left': 'bottom-2.5 left-2.5',
    'bottom-right': 'bottom-2.5 right-2.5',
  };

  const transitionTargetSegment = useMemo(
    () =>
      transitionTargetSegId
        ? v1Segments.find((s) => s.segmentId === transitionTargetSegId)
        : undefined,
    [transitionTargetSegId, v1Segments]
  );

  const menuTargetItem = contextMenu
    ? getTrackTiles(contextMenu.track)[contextMenu.index]
    : null;
  const menuTargetAudioSeg =
    contextMenu && (contextMenu.track === 'audio' || contextMenu.track === 'audio2')
      ? (contextMenu.track === 'audio' ? a1Segments : a2Segments).find(
          (s) => s.segmentId === contextMenu.segmentId
        )
      : undefined;

  const trimSegment = useMemo(() => {
    if (!trimTarget) return undefined;
    return getTrackSegments(trimTarget.track).find(
      (s) => s.segmentId === trimTarget.segmentId
    );
  }, [trimTarget, getTrackSegments]);

  // Shared Composite Video Monitor Renderer (V1 + V2 Cutaway/PiP + Color Look + Fades + Live Captions)
  const renderMonitorContent = () => {
    const showFullCutaway = Boolean(activeV2Match && v2LayoutMode === 'cutaway');
    const showCornerPip = Boolean(activeV2Match && v2LayoutMode === 'pip');

    const v1Seg = activeV1Match?.segment;
    const v2Seg = activeV2Match?.segment;
    const v1VideoSrc = v1Seg?.sourceUrl ?? undefined;
    const v2VideoSrc = v2Seg?.sourceUrl ?? undefined;
    const v1FallbackImg =
      currentV1Tile?.imageUrl ?? v1Seg?.thumbnails[0] ?? GALLERY_SEQUENCE[0];
    const v2FallbackImg =
      currentV2Tile?.imageUrl ?? v2Seg?.thumbnails[0] ?? stageVideoImg;

    const v1PanY = v1Seg?.panY ?? 50;
    const v1Zoom = v1Seg?.zoom ?? 1;
    const v1Filter = COLOR_LOOK_FILTERS[v1Seg?.colorLook ?? 'none'];
    const v1Opacity = v1Seg ? computeVideoFadeOpacity(v1Seg, v1LookupSec) : 1;

    const v2PanY = v2Seg?.panY ?? 50;
    const v2Zoom = v2Seg?.zoom ?? 1;
    const v2Filter = COLOR_LOOK_FILTERS[v2Seg?.colorLook ?? 'none'];
    const v2Opacity = v2Seg ? computeVideoFadeOpacity(v2Seg, clampedTimeSec) : 1;

    const v1MediaStyle: React.CSSProperties = {
      objectPosition:
        canvasFitMode === 'fill'
          ? `50% ${v1PanY}%`
          : !v1VideoSrc
            ? (currentV1Tile?.objectPos ?? '50% 16%')
            : undefined,
      transform: canvasFitMode === 'fill' && v1Zoom > 1 ? `scale(${v1Zoom})` : undefined,
      filter: v1Filter !== 'none' ? v1Filter : undefined,
      opacity: v1Opacity,
    };

    const v2MediaStyle: React.CSSProperties = {
      objectPosition:
        canvasFitMode === 'fill'
          ? `50% ${v2PanY}%`
          : !v2VideoSrc
            ? (currentV2Tile?.objectPos ?? '50% 16%')
            : undefined,
      transform: canvasFitMode === 'fill' && v2Zoom > 1 ? `scale(${v2Zoom})` : undefined,
      filter: v2Filter !== 'none' ? v2Filter : undefined,
      opacity: v2Opacity,
    };

    return (
      <>
        {/* Base V1 Layer (Fit / Fill / Blur) */}
        <div className="relative w-full h-full bg-black overflow-hidden">
          {canvasFitMode === 'blur' && (
            v1VideoSrc ? (
              <video
                ref={blurVideoElRef}
                src={v1VideoSrc}
                playsInline
                muted
                aria-hidden="true"
                style={{
                  filter: v1Filter !== 'none' ? v1Filter : undefined,
                  opacity: 0.65 * v1Opacity,
                }}
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-65 pointer-events-none"
              />
            ) : (
              <img
                src={v1FallbackImg}
                alt=""
                aria-hidden="true"
                style={{
                  filter: v1Filter !== 'none' ? v1Filter : undefined,
                  opacity: 0.65 * v1Opacity,
                }}
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-65 pointer-events-none"
              />
            )
          )}

          {v1VideoSrc ? (
            <video
              ref={videoElRef}
              src={v1VideoSrc}
              playsInline
              muted={!playing || v1Muted || isAudioOnlyPlayback}
              style={v1MediaStyle}
              className={
                canvasFitMode === 'blur'
                  ? 'relative z-[1] w-full h-full object-contain'
                  : canvasFitMode === 'fit'
                    ? 'w-full h-full object-contain bg-black'
                    : 'w-full h-full object-cover'
              }
            />
          ) : (
            <img
              src={v1FallbackImg}
              alt={`V1 ${formatTime(clampedTimeSec)}`}
              style={v1MediaStyle}
              className={
                canvasFitMode === 'blur'
                  ? 'relative z-[1] w-full h-full object-contain'
                  : canvasFitMode === 'fit'
                    ? 'w-full h-full object-contain bg-black'
                    : 'w-full h-full object-cover transition-[object-position] duration-150'
              }
            />
          )}
        </div>

        {/* V2 Layer: Full-Frame Cutaway OR Rounded Corner Picture-in-Picture */}
        {showFullCutaway && (
          <div className="absolute inset-0 z-10 bg-black overflow-hidden">
            {canvasFitMode === 'blur' && (
              v2VideoSrc ? (
                <video
                  ref={v2BlurVideoElRef}
                  src={v2VideoSrc}
                  muted
                  playsInline
                  aria-hidden="true"
                  style={{
                    filter: v2Filter !== 'none' ? v2Filter : undefined,
                    opacity: 0.65 * v2Opacity,
                  }}
                  className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-65 pointer-events-none"
                />
              ) : (
                <img
                  src={v2FallbackImg}
                  alt=""
                  aria-hidden="true"
                  style={{
                    filter: v2Filter !== 'none' ? v2Filter : undefined,
                    opacity: 0.65 * v2Opacity,
                  }}
                  className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-65 pointer-events-none"
                />
              )
            )}

            {v2VideoSrc ? (
              <video
                ref={v2VideoElRef}
                src={v2VideoSrc}
                muted
                playsInline
                style={v2MediaStyle}
                className={
                  canvasFitMode === 'blur'
                    ? 'relative z-[1] w-full h-full object-contain'
                    : canvasFitMode === 'fit'
                      ? 'w-full h-full object-contain bg-black'
                      : 'w-full h-full object-cover'
                }
              />
            ) : (
              <img
                src={v2FallbackImg}
                alt={`V2 Cutaway ${formatTime(clampedTimeSec)}`}
                style={v2MediaStyle}
                className={
                  canvasFitMode === 'blur'
                    ? 'relative z-[1] w-full h-full object-contain'
                    : canvasFitMode === 'fit'
                      ? 'w-full h-full object-contain bg-black'
                      : 'w-full h-full object-cover'
                }
              />
            )}
          </div>
        )}

        {showCornerPip && (
          <div
            onPointerDown={(e) => {
              if (playing) return;
              e.stopPropagation();
              setActiveTrack('video2');
              setPipDragging(true);
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!pipDragging || !monitorContainerRef.current) return;
              const rect = monitorContainerRef.current.getBoundingClientRect();
              const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
              const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
              const corner: PipCorner =
                ry < 0.5
                  ? rx < 0.5
                    ? 'top-left'
                    : 'top-right'
                  : rx < 0.5
                    ? 'bottom-left'
                    : 'bottom-right';
              setPipPlacement((prev) => (prev.corner === corner ? prev : { ...prev, corner }));
            }}
            onPointerUp={(e) => {
              if (!pipDragging) return;
              setPipDragging(false);
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // ignore
              }
            }}
            title="Drag PiP to snap to any corner"
            style={{ width: `${pipPlacement.scalePct}%`, opacity: v2Opacity }}
            className={`absolute ${pipCornerPosClass[effectivePipCorner]} aspect-video rounded-xl border shadow-studio overflow-hidden bg-black z-10 transition-all duration-150 ${
              !playing ? 'cursor-grab active:cursor-grabbing' : ''
            } ${
              activeTrack === 'video2' || pipDragging
                ? 'border-white ring-2 ring-ink/80'
                : 'border-white/80'
            }`}
          >
            {v2VideoSrc ? (
              <video
                ref={v2VideoElRef}
                src={v2VideoSrc}
                muted
                playsInline
                style={{
                  filter: v2Filter !== 'none' ? v2Filter : undefined,
                  transform: v2Zoom > 1 ? `scale(${v2Zoom})` : undefined,
                }}
                className="w-full h-full object-cover object-top pointer-events-none"
              />
            ) : (
              <img
                src={v2FallbackImg}
                alt={`V2 PiP ${formatTime(clampedTimeSec)}`}
                style={{
                  objectPosition: currentV2Tile?.objectPos ?? '50% 16%',
                  filter: v2Filter !== 'none' ? v2Filter : undefined,
                  transform: v2Zoom > 1 ? `scale(${v2Zoom})` : undefined,
                }}
                className="w-full h-full object-cover pointer-events-none"
              />
            )}
          </div>
        )}

        {/* Live Pan Y Reframe HUD Pill while dragging vertically in Fill mode */}
        {reframeDragging && !playing && (
          <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-25">
            <span className="px-2.5 py-1 rounded-full bg-black/80 text-white font-mono text-[10.5px] font-semibold tabular-nums shadow-studio">
              Pan Y: {Math.round(v1PanY)}%
            </span>
          </div>
        )}

        {/* Magnetic Center Snap Guides while dragging PiP */}
        {pipDragging && !playing && (
          <div className="pointer-events-none absolute inset-0 z-15" aria-hidden="true">
            <span className="absolute left-1/2 inset-y-0 w-[1px] border-l border-dashed border-white/75" />
            <span className="absolute top-1/2 inset-x-0 h-[1px] border-t border-dashed border-white/75" />
          </div>
        )}

        {/* 9:16 Social Safe-Zone Ghost Overlay (TikTok / Reels / Shorts UI Guides, Edit Mode Only) */}
        {showSafeZones && aspect === '9:16' && !playing && (
          <div className="pointer-events-none absolute inset-0 z-15 overflow-hidden" aria-hidden="true">
            {/* Top status / header margin */}
            <div className="absolute inset-x-0 top-0 h-[10%] bg-black/10 border-b border-dashed border-white/75" />
            {/* Right social action icons column */}
            <div className="absolute top-[10%] right-0 bottom-[20%] w-[16%] bg-black/10 border-l border-dashed border-white/75" />
            {/* Bottom caption & handle zone */}
            <div className="absolute inset-x-0 bottom-0 h-[20%] bg-black/10 border-t border-dashed border-white/75 flex items-center justify-center px-1">
              <span className="px-1.5 py-0.5 rounded bg-black/45 font-mono text-[8px] sm:text-[9px] uppercase tracking-wider text-white/95 truncate max-w-full">
                Safe Area
              </span>
            </div>
          </div>
        )}

        {/* Synchronized Editorial Captions (Style Presets + Vertical Position) */}
        {activeCaptionCue && (
          <div
            style={{ top: `${captionPosY}%`, transform: 'translateY(-50%)' }}
            className="pointer-events-none absolute inset-x-3 z-20 flex justify-center"
          >
            <span
              style={
                captionStyle === 'outline'
                  ? {
                      textShadow:
                        '0 2px 6px rgba(0,0,0,0.95), -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
                    }
                  : undefined
              }
              className={
                captionStyle === 'outline'
                  ? 'px-2 py-0.5 text-white text-sm sm:text-base font-extrabold uppercase tracking-tight text-center leading-snug max-w-[92%]'
                  : captionStyle === 'minimal'
                    ? 'px-2.5 py-0.5 rounded bg-black/35 backdrop-blur-[2px] text-white/95 text-xs sm:text-sm font-medium tracking-wide text-center leading-snug max-w-[92%]'
                    : 'px-3 py-1 rounded-lg bg-black/75 text-white text-xs sm:text-sm font-semibold text-center leading-snug max-w-[92%]'
              }
            >
              {activeCaptionCue.text}
            </span>
          </div>
        )}
      </>
    );
  };

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-y-auto no-scrollbar gap-2 pb-1"
      onClick={() => {
        if (contextMenu) setContextMenu(null);
      }}
    >
      <input
        ref={uploadVideoRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleUploadVideo}
      />
      <input
        ref={uploadAudioRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={handleUploadAudio}
      />

      {/* FULL IN-PAGE EXPORTED VIDEO STAGE (Matches VisualStudioWorkspace Back-Button Pattern) */}
      {exportedStageOpen && exportedFileName ? (
        <motion.div
          key="create-exported-stage"
          initial={reduce ? { opacity: 1 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="flex-1 min-h-0 flex flex-col justify-between gap-4 py-1 overflow-y-auto no-scrollbar"
        >
          {/* Top Bar with Back Button + Filename + Aspect/Resolution Badge */}
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-line shrink-0">
            <button
              type="button"
              onClick={() => setExportedStageOpen(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-semibold text-ink transition-colors tactile-press shrink-0"
            >
              <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs sm:text-sm font-semibold text-ink truncate">
                {exportedFileName}
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] px-2.5 py-0.5 rounded-full bg-canvas-recessed border border-line text-ink shrink-0">
                {aspect} · {resolution}
              </span>
            </div>
          </div>

          {/* Centered In-Page Exported Video Player */}
          <div className="my-auto w-full flex flex-col items-center justify-center py-2">
            {exportedVideoUrl ? (
              <video
                controls
                autoPlay
                playsInline
                src={exportedVideoUrl}
                className={`rounded-2xl bg-black border border-line shadow-studio-lg object-contain ${
                  aspect === '9:16'
                    ? 'h-[60dvh] aspect-[9/16]'
                    : aspect === '1:1'
                      ? 'h-[58dvh] aspect-square'
                      : 'w-full max-h-[62dvh] aspect-video'
                }`}
              />
            ) : (
              <div className="w-full max-w-2xl aspect-video rounded-2xl border border-line bg-canvas-recessed/50 flex flex-col items-center justify-center px-6 text-center space-y-2.5">
                <p className="text-sm sm:text-base font-semibold text-ink">
                  Sample Timeline Export Complete
                </p>
                <p className="text-xs sm:text-sm text-ink-secondary max-w-md leading-relaxed">
                  You exported the built-in sample cards ({aspect} · {resolution}). Upload an MP4/MOV or add a{' '}
                  <span className="font-semibold text-ink">Visual Studio</span> &amp;{' '}
                  <span className="font-semibold text-ink">Voice Studio</span> render to export and watch your rendered MP4 right here.
                </p>
              </div>
            )}
          </div>

          {/* Bottom Bar with Back to Timeline & Download MP4 */}
          <div className="pt-3.5 border-t border-line flex flex-wrap items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setExportedStageOpen(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-line-strong hover:border-ink bg-white text-xs sm:text-sm font-medium text-ink transition-colors"
            >
              <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
              <span>Back to Timeline</span>
            </button>

            {exportedVideoUrl && (
              <button
                type="button"
                disabled={downloadingExport}
                onClick={() => void handleDownloadExport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors tactile-press"
              >
                {downloadingExport ? (
                  <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <DownloadSimple weight="bold" className="w-3.5 h-3.5" />
                )}
                <span>{downloadingExport ? 'Downloading…' : 'Download MP4'}</span>
              </button>
            )}
          </div>
        </motion.div>
      ) : isEmpty ? (
        /* EMPTY STATE: Clean Upload & Pick Canvas before editing starts */
        <motion.div
          key="create-empty"
          initial={reduce ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="flex-1 flex flex-col items-center text-center px-4 py-4"
        >
          <div className="my-auto max-w-md w-full space-y-6">
            <div className="space-y-2">
              <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                Create Studio
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-ink">
                Start your timeline.
              </h2>
              <p className="text-xs sm:text-sm text-ink-secondary">
                Upload videos or audios from your device, or pull renders from Visual &amp; Voice Studio to edit on the concave strip.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                data-wonder-target="create-add-media"
                onClick={() => {
                  setMediaTab('visual');
                  setMediaOpen(true);
                }}
                className="p-5 rounded-2xl border border-line-strong hover:border-ink bg-white flex flex-col items-center justify-center gap-2 transition-colors tactile-press"
              >
                <FilmStrip weight="bold" className="w-6 h-6 text-ink" />
                <span className="text-xs sm:text-sm font-semibold text-ink">
                  Add Video
                </span>
                <span className="font-mono text-[10px] text-ink-muted">
                  Upload or Visuals
                </span>
              </button>

              <button
                type="button"
                data-wonder-target="create-audio-btn"
                onClick={() => {
                  setMediaTab('voice');
                  setMediaOpen(true);
                }}
                className="p-5 rounded-2xl border border-line-strong hover:border-ink bg-white flex flex-col items-center justify-center gap-2 transition-colors tactile-press"
              >
                <Waveform weight="bold" className="w-6 h-6 text-ink" />
                <span className="text-xs sm:text-sm font-semibold text-ink">
                  Add Audio
                </span>
                <span className="font-mono text-[10px] text-ink-muted">
                  Upload or Voices
                </span>
              </button>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={handleLoadSampleProject}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink underline underline-offset-4 transition-colors"
              >
                <span>Or load a sample project to test the curved editor</span>
              </button>
            </div>

            {drafts.length > 0 && (
              <div className="pt-4 border-t border-line text-left space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                    Saved Drafts ({drafts.length})
                  </span>
                </div>
                <div className="space-y-2 max-h-[210px] overflow-y-auto no-scrollbar">
                  {drafts.map((d) => {
                    const isRenaming = editingDraftId === d.id;
                    return (
                      <div
                        key={d.id}
                        className="p-2.5 rounded-2xl border border-line hover:border-line-strong bg-white flex items-center justify-between gap-2.5 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => !isRenaming && handleOpenDraft(d)}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                        >
                          <div className="w-11 h-9 rounded-xl overflow-hidden bg-canvas-recessed border border-line shrink-0 flex items-center justify-center">
                            {d.thumbnailUrl ? (
                              <img
                                src={d.thumbnailUrl}
                                alt=""
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <FilmStrip weight="bold" className="w-4 h-4 text-ink-muted" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            {isRenaming ? (
                              <div
                                className="flex items-center gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="text"
                                  value={editingDraftTitle}
                                  onChange={(e) => setEditingDraftTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleRenameDraft(d.id, editingDraftTitle);
                                    } else if (e.key === 'Escape') {
                                      setEditingDraftId(null);
                                      setEditingDraftTitle('');
                                    }
                                  }}
                                  maxLength={80}
                                  autoFocus
                                  aria-label="Rename draft"
                                  className="w-full min-w-0 px-2 py-0.5 rounded-lg border border-ink text-xs font-semibold text-ink bg-white focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleRenameDraft(d.id, editingDraftTitle)}
                                  aria-label="Save name"
                                  className="p-1 rounded-full bg-ink text-white shrink-0"
                                >
                                  <Check weight="bold" className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="text-xs font-semibold text-ink truncate">
                                  {d.title}
                                </div>
                                <div className="font-mono text-[10px] text-ink-muted truncate">
                                  {d.aspect} · {d.clipCount} {d.clipCount === 1 ? 'clip' : 'clips'} · {formatDraftSavedTime(d.updatedAt)}
                                </div>
                              </>
                            )}
                          </div>
                        </button>

                        {!isRenaming && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDraftId(d.id);
                                setEditingDraftTitle(d.title);
                              }}
                              aria-label={`Rename ${d.title}`}
                              className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                            >
                              <PencilSimple weight="bold" className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDraft(d.id)}
                              aria-label={`Delete ${d.title}`}
                              className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                            >
                              <Trash weight="bold" className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      ) : expandedPreview ? (
        /* EXPANDED PREVIEW STAGE (Opened only when user clicks Expand button) */
        <motion.div
          key="create-expanded-preview"
          initial={reduce ? false : { opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 py-2"
        >
          <div
            className={`relative rounded-2xl overflow-hidden bg-canvas-recessed border border-line shadow-studio-lg transition-all duration-300 ${playbackMonitorClass}`}
          >
            {renderMonitorContent()}
          </div>

          {/* Minimal Floating Preview Controls */}
          <div className="flex items-center gap-2.5 sm:gap-3 px-3.5 sm:px-4 py-2 rounded-full bg-white border border-line-strong shadow-pill">
            <button
              type="button"
              onClick={() => {
                if (!playing && clampedTimeSec >= Math.max(0.2, totalDurationSec - 0.08)) {
                  setPlayheadSec(0);
                }
                setPlaying((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
            >
              {playing ? (
                <>
                  <Pause weight="fill" className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play weight="fill" className="w-3.5 h-3.5" />
                  <span>Play</span>
                </>
              )}
            </button>

            <span className="font-mono text-xs font-semibold text-ink tabular-nums">
              {formatMonoTimestamp(clampedTimeSec)} / {formatMonoTimestamp(totalDurationSec)}
            </span>

            {mouthSynced && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-secondary">
                <Sparkle weight="fill" className="w-3 h-3 text-ink" />
                <span>Synced</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setExpandedPreview(false)}
              title="Back to timeline editor (Esc)"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-line-strong hover:border-ink bg-white text-xs font-semibold text-ink transition-colors"
            >
              <CornersIn weight="bold" className="w-3.5 h-3.5" />
              <span>Editor</span>
            </button>
          </div>
        </motion.div>
      ) : (
        /* EDITING MODE: Top Bar -> Monitor -> Transport/Track Strip -> Concave 3D Stage -> 8-Slot Bottom Bar */
        <>
          {/* 1. Wrap-Safe Top Bar (100% visible with zero horizontal scroll down to 320px) */}
          <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-1 pb-1 sm:pb-1.5 border-b border-line shrink-0">
            <div className="flex items-center gap-1 shrink-0">
              {/* Mobile (<640px): single 1-tap aspect cycle pill so Mix & Export fit on 1 line at 320px/360px */}
              <button
                type="button"
                onClick={() =>
                  setAspect((cur) =>
                    cur === '16:9' ? '9:16' : cur === '9:16' ? '1:1' : '16:9'
                  )
                }
                title="Cycle aspect ratio (16:9 · 9:16 · 1:1)"
                className="sm:hidden min-h-[34px] px-2 py-1.5 rounded-full font-mono text-[10px] font-semibold bg-ink text-white border border-ink whitespace-nowrap transition-colors"
              >
                {aspect}
              </button>

              {/* Desktop (sm+): full 3-pill aspect switcher */}
              <div className="hidden sm:flex items-center gap-1">
                {(['16:9', '9:16', '1:1'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspect(ratio)}
                    className={`px-2.5 py-1 rounded-full font-mono text-[11px] font-medium border whitespace-nowrap transition-colors ${
                      aspect === ratio
                        ? 'bg-ink text-white border-ink'
                        : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setResolution((r) => (r === '1080p' ? '4K' : '1080p'))}
                title="Toggle export resolution"
                className="min-h-[34px] sm:min-h-0 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full font-mono text-[10px] sm:text-[11px] font-semibold border border-line-strong hover:border-ink bg-white text-ink whitespace-nowrap transition-colors"
              >
                {resolution}
              </button>

              <button
                type="button"
                onClick={() =>
                  setCanvasFitMode((m) =>
                    m === 'fit' ? 'fill' : m === 'fill' ? 'blur' : 'fit'
                  )
                }
                title={
                  canvasFitMode === 'fit'
                    ? 'Showing full frame (Fit). Click to crop & reframe (Fill).'
                    : canvasFitMode === 'fill'
                      ? 'Center-cropped (Fill — drag monitor vertically to pan). Click for blurred backdrop (Blur).'
                      : 'Blurred backdrop (Blur). Click to show full frame (Fit).'
                }
                className={`min-h-[34px] sm:min-h-0 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full font-mono text-[10px] sm:text-[11px] font-semibold border whitespace-nowrap transition-colors ${
                  canvasFitMode !== 'fit'
                    ? 'bg-ink text-white border-ink'
                    : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                }`}
              >
                {canvasFitMode === 'fit' ? 'Fit' : canvasFitMode === 'fill' ? 'Fill' : 'Blur'}
              </button>

              {aspect === '9:16' && (
                <button
                  type="button"
                  onClick={() => setShowSafeZones((prev) => !prev)}
                  title="Toggle 9:16 TikTok / Reels / Shorts safe-zone ghost overlay"
                  className={`inline-flex items-center gap-1 min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-1 rounded-full font-mono text-[10px] font-semibold border whitespace-nowrap transition-colors ${
                    showSafeZones
                      ? 'bg-ink text-white border-ink'
                      : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                  }`}
                >
                  <Eye weight="bold" className="w-3 h-3 shrink-0" />
                  <span className="hidden sm:inline">Safe</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                data-wonder-target="create-add-media"
                onClick={() => {
                  setMediaTab('visual');
                  setMediaOpen(true);
                }}
                className="inline-flex items-center gap-0.5 sm:gap-1 min-h-[34px] sm:min-h-0 px-2 sm:px-3 py-1.5 sm:py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[10.5px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors"
              >
                <Plus weight="bold" className="w-3 h-3 shrink-0" />
                <span>Video</span>
              </button>

              <button
                type="button"
                data-wonder-target="create-audio-btn"
                onClick={() => {
                  setMediaTab('voice');
                  setMediaOpen(true);
                }}
                className="inline-flex items-center gap-0.5 sm:gap-1 min-h-[34px] sm:min-h-0 px-2 sm:px-3 py-1.5 sm:py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[10.5px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors"
              >
                <Waveform weight="bold" className="w-3 h-3 shrink-0" />
                <span>Audio</span>
              </button>

              <button
                type="button"
                onClick={() => setDraftsOpen(true)}
                aria-label="Project name and saved drafts"
                title={`Project: ${projectTitle} — Save or switch drafts`}
                className="inline-flex items-center gap-1 min-h-[34px] sm:min-h-0 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[10.5px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors"
              >
                <FolderSimple weight="bold" className="w-3 h-3 shrink-0" />
                <span className="hidden sm:inline max-w-[96px] truncate">
                  {projectTitle === 'Untitled Project' ? 'Drafts' : projectTitle}
                </span>
              </button>

              {currentDraftId && saveStatus !== 'idle' && (
                <span
                  role="status"
                  aria-live="polite"
                  title={
                    saveStatus === 'saving'
                      ? 'Saving project draft…'
                      : saveStatus === 'synced'
                        ? 'Project synced to cloud'
                        : 'Project saved locally'
                  }
                  className="inline-flex items-center gap-1 px-1 sm:px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted whitespace-nowrap shrink-0 select-none"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      saveStatus === 'saving'
                        ? 'bg-ink/50 animate-pulse'
                        : saveStatus === 'synced'
                          ? 'bg-ink'
                          : 'bg-ink/40'
                    }`}
                  />
                  <span className="hidden sm:inline">
                    {saveStatus === 'saving'
                      ? 'Saving…'
                      : saveStatus === 'synced'
                        ? 'Synced'
                        : 'Saved'}
                  </span>
                </span>
              )}

              <button
                type="button"
                onClick={() => setMixOpen(true)}
                aria-label="Audio mix and auto-ducking"
                title="Audio Mix & Auto-Duck"
                className="inline-flex items-center gap-1 min-h-[34px] sm:min-h-0 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[10.5px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors"
              >
                <SpeakerHigh weight="bold" className="w-3 h-3 shrink-0" />
                <span>Mix</span>
              </button>

              <button
                type="button"
                data-wonder-target="create-export-btn"
                disabled={exporting || syncing}
                onClick={handleExport}
                className="inline-flex items-center gap-1 sm:gap-1.5 min-h-[34px] sm:min-h-0 px-2.5 sm:px-3.5 py-1.5 sm:py-1 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-[10.5px] sm:text-xs font-semibold whitespace-nowrap transition-colors tactile-press"
              >
                <DownloadSimple weight="bold" className="w-3 sm:w-3.5 h-3 sm:h-3.5 shrink-0" />
                <span>
                  {exporting ? (
                    'Exporting…'
                  ) : (
                    <>
                      <span className="sm:hidden">{`Export · ${exportCost}t`}</span>
                      <span className="hidden sm:inline">{`Export · ${exportCost} tokens`}</span>
                    </>
                  )}
                </span>
              </button>
            </div>
          </div>

          {/* Live GPU Progress Strip (Only visible during GPU Mouth-Sync, Auto-Captions, or FFmpeg Export) */}
          {(syncing || exporting || captioning) && (
            <div className="shrink-0 px-3 py-1.5 rounded-full bg-canvas-recessed border border-line flex items-center justify-between gap-2 text-[11px] text-ink">
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate font-medium">
                <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin shrink-0 text-ink" />
                <span className="truncate">{jobStepMsg || 'Processing in studio…'}</span>
              </span>
              {jobProgress > 0 && (
                <span className="font-mono text-[10.5px] font-semibold tabular-nums shrink-0">
                  {Math.round(jobProgress)}%
                </span>
              )}
            </div>
          )}

          {/* 2. COMPACT PREVIEW MONITOR (V1 + V2 Cutaway/PiP + Reframe Pan Y + Safe Zones + Synchronized Captions) */}
          <div className="shrink-0 flex items-center justify-center pt-0.5">
            <div
              ref={monitorContainerRef}
              onPointerDown={(e) => {
                if (
                  canvasFitMode !== 'fill' ||
                  playing ||
                  pipDragging ||
                  !activeV1Match
                ) {
                  return;
                }
                e.currentTarget.setPointerCapture(e.pointerId);
                setReframeDragging(true);
                reframeStartRef.current = {
                  startY: e.clientY,
                  startPanY: activeV1Match.segment.panY ?? 50,
                  segId: activeV1Match.segment.segmentId,
                  historyPushed: false,
                };
              }}
              onPointerMove={(e) => {
                if (!reframeDragging || !reframeStartRef.current || !monitorContainerRef.current) {
                  return;
                }
                const rect = monitorContainerRef.current.getBoundingClientRect();
                const dy = e.clientY - reframeStartRef.current.startY;
                if (!reframeStartRef.current.historyPushed && Math.abs(dy) > 3) {
                  pushHistory();
                  reframeStartRef.current.historyPushed = true;
                }
                const nextPanY = Math.round(
                  Math.max(
                    0,
                    Math.min(
                      100,
                      reframeStartRef.current.startPanY -
                        (dy / Math.max(120, rect.height)) * 100
                    )
                  )
                );
                const targetId = reframeStartRef.current.segId;
                setV1Segments((prev) =>
                  prev.map((s) => (s.segmentId === targetId ? { ...s, panY: nextPanY } : s))
                );
              }}
              onPointerUp={(e) => {
                if (!reframeDragging) return;
                setReframeDragging(false);
                reframeStartRef.current = null;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }}
              onPointerCancel={() => {
                if (!reframeDragging) return;
                setReframeDragging(false);
                reframeStartRef.current = null;
              }}
              title={
                canvasFitMode === 'fill' && !playing && activeV1Match
                  ? 'Drag vertically to reframe (Pan Y)'
                  : undefined
              }
              className={`relative rounded-2xl overflow-hidden bg-canvas-recessed border border-line transition-all duration-300 select-none ${
                canvasFitMode === 'fill' && !playing && !pipDragging && activeV1Match
                  ? 'cursor-ns-resize touch-none'
                  : ''
              } ${editingMonitorClass}`}
            >
              {renderMonitorContent()}

              {/* Explicit Expand Preview Button (opens larger view only when clicked) */}
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedPreview(true);
                }}
                aria-label="Expand preview"
                title="Open bigger preview"
                className="absolute bottom-2 right-2 z-25 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/60 hover:bg-black/80 text-white backdrop-blur-sm border border-white/20 flex items-center justify-center transition-colors tactile-press"
              >
                <CornersOut weight="bold" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 3. Playback + Undo/Redo + Track Selector + V2 Mode / Burn CC Pills + Timecode Strip */}
          <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 px-0.5 shrink-0">
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setPlayheadSec(0);
                }}
                aria-label="Restart"
                title="Restart (00:00)"
                className="min-w-[34px] min-h-[34px] sm:min-w-0 sm:min-h-0 sm:w-7 sm:h-7 rounded-full border border-line-strong hover:border-ink text-ink flex items-center justify-center shrink-0 transition-colors"
              >
                <Rewind weight="fill" className="w-3 h-3" />
              </button>

              <button
                type="button"
                disabled={history.length === 0}
                onClick={handleUndo}
                aria-label="Undo (Ctrl+Z)"
                title="Undo (Ctrl+Z)"
                className="min-w-[34px] min-h-[34px] sm:min-w-0 sm:min-h-0 sm:w-7 sm:h-7 rounded-full border border-line-strong hover:border-ink disabled:opacity-30 text-ink flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowCounterClockwise weight="bold" className="w-3 h-3" />
              </button>

              <button
                type="button"
                disabled={future.length === 0}
                onClick={handleRedo}
                aria-label="Redo (Ctrl+Shift+Z)"
                title="Redo (Ctrl+Shift+Z)"
                className="min-w-[34px] min-h-[34px] sm:min-w-0 sm:min-h-0 sm:w-7 sm:h-7 rounded-full border border-line-strong hover:border-ink disabled:opacity-30 text-ink flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowClockwise weight="bold" className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!playing && clampedTimeSec >= Math.max(0.2, totalDurationSec - 0.08)) {
                    setPlayheadSec(0);
                  }
                  setPlaying((p) => !p);
                }}
                aria-label={playing ? 'Pause preview (Spacebar)' : 'Play preview inline (Spacebar)'}
                title={playing ? 'Pause (Spacebar)' : 'Play (Spacebar)'}
                className="inline-flex items-center gap-1 sm:gap-1.5 min-h-[34px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-full bg-ink hover:bg-accent-hover text-white text-[10.5px] sm:text-[11px] font-semibold shrink-0 transition-colors tactile-press"
              >
                {playing ? (
                  <>
                    <Pause weight="fill" className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play weight="fill" className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>Play</span>
                  </>
                )}
              </button>

              <div className="flex flex-wrap items-center gap-0.5 sm:gap-1">
                {frames.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('video')}
                    className={`inline-flex items-center gap-0.5 sm:gap-1 min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-0.5 rounded-full font-mono text-[9.5px] sm:text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'video'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <FilmStrip weight="bold" className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>V1</span>
                  </button>
                )}

                {hasV2 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('video2')}
                    className={`min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-0.5 rounded-full font-mono text-[9.5px] sm:text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'video2'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    V2
                  </button>
                )}

                {hasV2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setV2LayoutMode((prev) => (prev === 'cutaway' ? 'pip' : 'cutaway'))
                    }
                    title="Switch V2 overlay between full-frame Cutaway B-roll and corner Picture-in-Picture"
                    className="inline-flex items-center gap-1 min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-0.5 rounded-full border border-line-strong hover:border-ink bg-white font-mono text-[9.5px] sm:text-[10px] font-semibold text-ink whitespace-nowrap transition-colors"
                  >
                    <PictureInPicture weight="bold" className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>{v2LayoutMode === 'cutaway' ? 'V2: Cutaway' : 'V2: PiP'}</span>
                  </button>
                )}

                {audioSlices.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('audio')}
                    className={`inline-flex items-center gap-0.5 sm:gap-1 min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-0.5 rounded-full font-mono text-[9.5px] sm:text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'audio'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <Waveform weight="bold" className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>A1</span>
                  </button>
                )}

                {hasA2 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('audio2')}
                    className={`min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-0.5 rounded-full font-mono text-[9.5px] sm:text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'audio2'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    A2
                  </button>
                )}

                {captions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setBurnCaptions((prev) => !prev)}
                    title="Toggle burning editorial captions into exported MP4"
                    className={`inline-flex items-center gap-1 min-h-[34px] sm:min-h-0 px-2 py-1.5 sm:py-0.5 rounded-full font-mono text-[9.5px] sm:text-[10px] font-semibold border whitespace-nowrap transition-colors ${
                      burnCaptions
                        ? 'bg-ink text-white border-ink'
                        : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                    }`}
                  >
                    <span>{burnCaptions ? 'Burn CC: ON' : 'Burn CC: OFF'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 font-mono text-[10px] sm:text-[11px] text-ink shrink-0 ml-auto">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeSegmentObj?.color ?? CLIP_COLORS[0] }}
              />
              <span className="font-semibold tabular-nums whitespace-nowrap">
                {isMobile
                  ? `${formatTime(clampedTimeSec)} / ${formatTime(totalDurationSec)}`
                  : `${formatMonoTimestamp(clampedTimeSec)} / ${formatMonoTimestamp(totalDurationSec)}`}
              </span>
            </div>
          </div>

          {pendingDrop && (
            <div className="shrink-0 px-3 py-1.5 rounded-full bg-ink text-white text-[11px] flex items-center justify-between gap-2">
              <span className="truncate">
                {pendingDrop.mode === 'override'
                  ? `Tap any slice on ${pendingDrop.track.toUpperCase()} to OVERRIDE it`
                  : `Tap any slice on ${pendingDrop.track.toUpperCase()} to MOVE clip there`}
              </span>
              <button
                type="button"
                onClick={() => setPendingDrop(null)}
                className="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[10px] font-semibold shrink-0"
              >
                Cancel
              </button>
            </div>
          )}

          {/* 4. MIDDLE CONCAVE 3D CYLINDRICAL VIDEO & AUDIO STAGE */}
          <div className="flex-1 min-h-[172px] flex items-center justify-center overflow-hidden">
            <div
              ref={stageRef}
              style={{ height: `${stageHeightPx}px` }}
              className="relative w-full overflow-hidden"
            >
              <div
                onPointerDown={(e) => {
                  setPlaying(false);
                  dragRef.current = {
                    dragging: true,
                    moved: false,
                    startX: e.clientX,
                    startPos: clampedPos,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!dragRef.current.dragging) return;
                  const dx = e.clientX - dragRef.current.startX;
                  if (Math.abs(dx) > 5) {
                    dragRef.current.moved = true;
                    if (contextMenu) setContextMenu(null);
                  }
                  const sensitivity = isMobile ? 54 : 74;
                  const nextTilePos = Math.max(
                    0,
                    Math.min(maxPos, dragRef.current.startPos - dx / sensitivity)
                  );
                  setPlayheadSec(tileIndexToTimeSec(nextTilePos));
                }}
                onPointerUp={(e) => {
                  dragRef.current.dragging = false;
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }}
                onPointerCancel={() => {
                  dragRef.current.dragging = false;
                }}
                style={{
                  perspective: isMobile ? '540px' : '660px',
                  perspectiveOrigin: '50% 88%',
                }}
                className="relative h-full w-full overflow-hidden select-none cursor-grab active:cursor-grabbing touch-none"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 w-7 sm:w-14 z-20 bg-gradient-to-r from-white via-white/75 to-transparent"
                  aria-hidden="true"
                />
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 w-7 sm:w-14 z-20 bg-gradient-to-l from-white via-white/75 to-transparent"
                  aria-hidden="true"
                />

                {/* DaVinci Cut-Page Fixed Center Obsidian Playhead Needle */}
                <div
                  className="pointer-events-none absolute left-1/2 top-1.5 bottom-1.5 -translate-x-1/2 w-[2px] bg-ink z-30"
                  aria-hidden="true"
                >
                  <span className="absolute -top-1 -left-[4px] w-2.5 h-2.5 rounded-full bg-ink" />
                </div>

                <div
                  className="relative w-full h-full"
                  style={{ transformStyle: 'preserve-3d' }}
                >
                  {/* T1: TOPMOST CAPTION MICRO-RIBBON (Collapses to 4px hairline arc on compact mobile) */}
                  {hasT1 &&
                    captions.map((cue) => {
                      const cueCenterSec = (cue.startSec + cue.endSec) * 0.5;
                      const cueTileIdx = cueCenterSec;
                      const dist = cueTileIdx - clampedPos;
                      if (Math.abs(dist) > 4.6) return null;
                      const angleDeg = -(dist * STEP_DEG);
                      const isActiveCue =
                        clampedTimeSec >= cue.startSec && clampedTimeSec <= cue.endSec;
                      const fade = Math.max(
                        0.3,
                        1 - Math.max(0, Math.abs(dist) - 3.0) * 0.45
                      );
                      return (
                        <button
                          key={cue.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (dragRef.current.moved) return;
                            setPlayheadSec(cue.startSec);
                            setCaptionsSheetOpen(true);
                          }}
                          title={`Caption: ${cue.text}`}
                          style={{
                            width: `${Math.max(panelW * 0.9, Math.min(panelW * 2.1, (cue.endSec - cue.startSec) * panelW * 0.85))}px`,
                            height: isMobile ? '6px' : '18px',
                            left: '50%',
                            top: '8%',
                            opacity: fade,
                            transformOrigin: 'center center',
                            transform: `translate(-50%, -50%) translateZ(${cylinderR}px) rotateY(${angleDeg}deg) translateZ(-${cylinderR}px)`,
                            backfaceVisibility: 'hidden',
                          }}
                          className={`absolute rounded-full border px-1.5 flex items-center justify-center overflow-hidden transition-colors ${
                            isActiveCue
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-ink/50 hover:border-ink'
                          }`}
                        >
                          {!isMobile && (
                            <span className="font-mono text-[8.5px] font-semibold truncate">
                              {cue.text}
                            </span>
                          )}
                        </button>
                      );
                    })}

                  {/* V1 SEAM TRANSITION PILLS (Positioned cleanly inside WONDER's 3.4° splitGapDeg) */}
                  {v1Splits.map((splitIdx) => {
                    const dist = splitIdx - 0.5 - clampedPos;
                    if (Math.abs(dist) > 4.4) return null;
                    const segAtSplit = frames[splitIdx];
                    if (!segAtSplit) return null;
                    const v1Seg = v1Segments.find((s) => s.segmentId === segAtSplit.segmentId);
                    const hasTrans = Boolean(v1Seg?.transitionIn && v1Seg.transitionIn !== 'none');
                    const splitGapBefore = v1Splits.filter((s) => s < splitIdx).length * 3.4;
                    const activeSplitDeg =
                      v1Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const seamAngleDeg = -(
                      dist * STEP_DEG +
                      (splitGapBefore + 1.7 - activeSplitDeg)
                    );
                    return (
                      <button
                        key={`seam-${segAtSplit.segmentId}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (dragRef.current.moved) return;
                          setTransitionTargetSegId(segAtSplit.segmentId);
                        }}
                        title={
                          hasTrans
                            ? `Transition: ${v1Seg?.transitionIn} (${v1Seg?.transitionDurationSec ?? 0.4}s)`
                            : 'Add seam transition (Dissolve / Fade)'
                        }
                        style={{
                          left: '50%',
                          top: v1Top,
                          transformOrigin: 'center center',
                          transform: `translate(-50%, -50%) translateZ(${cylinderR + 2}px) rotateY(${seamAngleDeg}deg) translateZ(-${cylinderR + 2}px)`,
                          backfaceVisibility: 'hidden',
                        }}
                        className={`absolute z-20 w-[18px] h-[18px] rounded-md border flex items-center justify-center font-mono text-[9px] font-bold shadow-studio transition-colors ${
                          hasTrans
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink border-ink/70 hover:bg-ink hover:text-white'
                        }`}
                      >
                        {hasTrans ? '⧉' : '|'}
                      </button>
                    );
                  })}

                  {/* V1: MAIN VIDEO RIBBON */}
                  {frames.map((frame, idx) => {
                    const dist = idx - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = v1Splits.includes(idx);
                    const splitGapDeg = v1Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg =
                      v1Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const isCenter = Math.abs(dist) < 0.45;
                    const fade = Math.max(
                      0.25,
                      1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48
                    );

                    return (
                      <button
                        key={frame.id}
                        type="button"
                        onClick={(e) => {
                          if (dragRef.current.moved) return;
                          openClipMenu(e, 'video', idx);
                        }}
                        onContextMenu={(e) => openClipMenu(e, 'video', idx)}
                        style={{
                          width: `${panelW}px`,
                          height: `${v1Height}px`,
                          left: '50%',
                          top: v1Top,
                          opacity: fade,
                          transformOrigin: 'center center',
                          transform: `translate(-50%, -50%) translateZ(${cylinderR}px) rotateY(${angleDeg}deg) translateZ(-${cylinderR}px)`,
                          backfaceVisibility: 'hidden',
                        }}
                        className={`absolute overflow-hidden bg-white border-y border-r first:border-l transition-[filter,border-color] ${
                          activeTrack === 'video' ? 'border-ink' : 'border-ink/40'
                        } ${
                          isCenter
                            ? 'brightness-105'
                            : 'brightness-[0.94] hover:brightness-100'
                        }`}
                      >
                        <span
                          className="absolute top-0 inset-x-0 h-[3px] z-10"
                          style={{ backgroundColor: frame.color }}
                        />
                        <img
                          src={frame.imageUrl}
                          alt={`V1 ${formatTime(frame.startSec)}`}
                          style={{ objectPosition: frame.objectPos }}
                          className="w-full h-full object-cover pointer-events-none"
                          draggable={false}
                        />
                        <span
                          className={`absolute bottom-1 left-1/2 -translate-x-1/2 px-1.5 py-[1px] rounded font-mono text-[8.5px] leading-tight whitespace-nowrap ${
                            isCenter && activeTrack === 'video'
                              ? 'bg-ink text-white font-semibold'
                              : 'bg-white/90 text-ink'
                          }`}
                        >
                          {formatTime(frame.startSec)}
                        </span>
                        {isSegStart && (
                          <span
                            className="absolute left-0 top-0 bottom-0 w-[3px]"
                            style={{ backgroundColor: frame.color }}
                          />
                        )}
                      </button>
                    );
                  })}

                  {/* V2: STACKED OVERLAY VIDEO RIBBON */}
                  {overlayFrames.map((frame, idx) => {
                    const dist = idx - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = v2Splits.includes(idx);
                    const splitGapDeg = v2Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg =
                      v2Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const fade = Math.max(
                      0.25,
                      1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48
                    );

                    return (
                      <button
                        key={frame.id}
                        type="button"
                        onClick={(e) => {
                          if (dragRef.current.moved) return;
                          openClipMenu(e, 'video2', idx);
                        }}
                        onContextMenu={(e) => openClipMenu(e, 'video2', idx)}
                        style={{
                          width: `${panelW}px`,
                          height: `${v2Height}px`,
                          left: '50%',
                          top: v2Top,
                          opacity: fade,
                          transformOrigin: 'center center',
                          transform: `translate(-50%, -50%) translateZ(${cylinderR}px) rotateY(${angleDeg}deg) translateZ(-${cylinderR}px)`,
                          backfaceVisibility: 'hidden',
                        }}
                        className={`absolute overflow-hidden bg-white border-y border-r first:border-l transition-[filter,border-color] ${
                          activeTrack === 'video2' ? 'border-ink' : 'border-ink/40'
                        }`}
                      >
                        <span
                          className="absolute top-0 inset-x-0 h-[3px] z-10"
                          style={{ backgroundColor: frame.color }}
                        />
                        <img
                          src={frame.imageUrl}
                          alt={`V2 ${formatTime(frame.startSec)}`}
                          style={{ objectPosition: frame.objectPos }}
                          className="w-full h-full object-cover pointer-events-none"
                          draggable={false}
                        />
                        {isSegStart && (
                          <span
                            className="absolute left-0 top-0 bottom-0 w-[3px]"
                            style={{ backgroundColor: frame.color }}
                          />
                        )}
                      </button>
                    );
                  })}

                  {/* A1: PRIMARY VOICE RIBBON (Real Decoded Speech Waveforms — Drag to Move or Layer onto A2) */}
                  {audioSlices.map((slice, idx) => {
                    const slicePos = timeSecToTilePos(slice.startSec);
                    const dist = slicePos - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = a1Splits.includes(idx);
                    const splitGapDeg = a1Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg =
                      a1Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const isCenter = Math.abs(dist) < 0.45;
                    const isBeingDragged = Boolean(
                      audioDrag?.active &&
                        audioDrag.sourceTrack === 'audio' &&
                        audioDrag.segmentId === slice.segmentId
                    );
                    const fade = isBeingDragged
                      ? 0.25
                      : Math.max(0.25, 1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48);

                    return (
                      <button
                        key={slice.id}
                        type="button"
                        onPointerDown={(e) => {
                          if (e.button !== 0 || pendingDrop) return;
                          e.stopPropagation();
                          setPlaying(false);
                          audioDragMovedRef.current = false;
                          const seg = a1Segments.find((s) => s.segmentId === slice.segmentId);
                          if (!seg) return;
                          const rate = clampPlaybackRate(seg.playbackRate);
                          setAudioDrag({
                            sourceTrack: 'audio',
                            segmentId: seg.segmentId,
                            title: seg.title,
                            color: seg.color,
                            bars: slice.bars,
                            durationSec: Math.max(0.5, (seg.trimOut - seg.trimIn) / rate),
                            pointerId: e.pointerId,
                            startX: e.clientX,
                            startY: e.clientY,
                            clientX: e.clientX,
                            clientY: e.clientY,
                            targetTrack: 'audio',
                            targetStartSec: seg.timelineStartSec,
                            active: false,
                          });
                        }}
                        onClick={(e) => {
                          if (dragRef.current.moved || audioDragMovedRef.current) {
                            audioDragMovedRef.current = false;
                            return;
                          }
                          openClipMenu(e, 'audio', idx);
                        }}
                        onContextMenu={(e) => openClipMenu(e, 'audio', idx)}
                        title="Drag to move or drag down to layer under A1 · Tap for clip menu"
                        style={{
                          width: `${panelW}px`,
                          height: `${a1Height}px`,
                          left: '50%',
                          top: a1Top,
                          opacity: fade,
                          transformOrigin: 'center center',
                          transform: `translate(-50%, -50%) translateZ(${cylinderR}px) rotateY(${angleDeg}deg) translateZ(-${cylinderR}px)`,
                          backfaceVisibility: 'hidden',
                        }}
                        className={`absolute overflow-hidden border-y border-r first:border-l flex items-center justify-center gap-[3.5px] px-2 transition-colors cursor-grab active:cursor-grabbing ${
                          isBeingDragged
                            ? 'border-dashed border-ink bg-canvas-recessed'
                            : slice.stopped
                              ? 'bg-canvas-recessed/80'
                              : isCenter && activeTrack === 'audio'
                                ? 'bg-[#F4F4F5]'
                                : 'bg-white'
                        } ${activeTrack === 'audio' ? 'border-ink' : 'border-ink/40'}`}
                      >
                        <span
                          className="absolute top-0 inset-x-0 h-[3px]"
                          style={{ backgroundColor: slice.color }}
                        />
                        {isSegStart && (
                          <span className="pointer-events-none absolute top-1 left-1.5 z-10 max-w-[78px] truncate rounded px-1 py-0.5 bg-white/90 border border-line font-mono text-[8.5px] font-semibold text-ink leading-none">
                            ⋮ {slice.clipTitle}
                          </span>
                        )}
                        {slice.stopped ? (
                          <span className="w-full h-[2px] bg-ink/25 rounded-full" />
                        ) : (
                          slice.bars.map((h, bIdx) => (
                            <span
                              key={bIdx}
                              className="w-[3px] rounded-full"
                              style={{
                                backgroundColor: slice.color,
                                opacity:
                                  activeTrack === 'audio' || mouthSynced ? 0.92 : 0.62,
                                height: `${Math.max(
                                  8,
                                  Math.round(h * (hasA2 ? 0.3 : 0.42))
                                )}px`,
                              }}
                            />
                          ))
                        )}
                        {isSegStart && (
                          <span
                            className="absolute left-0 top-0 bottom-0 w-[3px]"
                            style={{ backgroundColor: slice.color }}
                          />
                        )}
                      </button>
                    );
                  })}

                  {/* A2: STACKED MUSIC / BED RIBBON (Drag to Reposition Under Any Section or Move to A1) */}
                  {audioSlices2.map((slice, idx) => {
                    const slicePos = timeSecToTilePos(slice.startSec);
                    const dist = slicePos - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = a2Splits.includes(idx);
                    const isSegEnd =
                      idx === audioSlices2.length - 1 ||
                      audioSlices2[idx + 1]?.segmentId !== slice.segmentId;
                    const a2SegObj = a2Segments.find((s) => s.segmentId === slice.segmentId);
                    const isDucked = isA1ActiveAtRange(slice.startSec, slice.endSec);
                    const hasFadeIn = Boolean(isSegStart && (a2SegObj?.fadeInSec ?? 0) > 0);
                    const hasFadeOut = Boolean(isSegEnd && (a2SegObj?.fadeOutSec ?? 0) > 0);
                    const peakEnergy = Math.max(...slice.bars, 0);
                    const hasBeatTransient = peakEnergy >= 72 && !slice.stopped;
                    const splitGapDeg = a2Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg =
                      a2Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const isCenter = Math.abs(dist) < 0.45;
                    const isBeingDragged = Boolean(
                      audioDrag?.active &&
                        audioDrag.sourceTrack === 'audio2' &&
                        audioDrag.segmentId === slice.segmentId
                    );
                    const fade = isBeingDragged
                      ? 0.25
                      : Math.max(0.25, 1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48);

                    return (
                      <button
                        key={slice.id}
                        type="button"
                        onPointerDown={(e) => {
                          if (e.button !== 0 || pendingDrop) return;
                          e.stopPropagation();
                          setPlaying(false);
                          audioDragMovedRef.current = false;
                          const seg = a2Segments.find((s) => s.segmentId === slice.segmentId);
                          if (!seg) return;
                          const rate = clampPlaybackRate(seg.playbackRate);
                          setAudioDrag({
                            sourceTrack: 'audio2',
                            segmentId: seg.segmentId,
                            title: seg.title,
                            color: seg.color,
                            bars: slice.bars,
                            durationSec: Math.max(0.5, (seg.trimOut - seg.trimIn) / rate),
                            pointerId: e.pointerId,
                            startX: e.clientX,
                            startY: e.clientY,
                            clientX: e.clientX,
                            clientY: e.clientY,
                            targetTrack: 'audio2',
                            targetStartSec: seg.timelineStartSec,
                            active: false,
                          });
                        }}
                        onClick={(e) => {
                          if (dragRef.current.moved || audioDragMovedRef.current) {
                            audioDragMovedRef.current = false;
                            return;
                          }
                          openClipMenu(e, 'audio2', idx);
                        }}
                        onContextMenu={(e) => openClipMenu(e, 'audio2', idx)}
                        title="Drag to align under any section or drag up to A1 · Tap for clip menu"
                        style={{
                          width: `${panelW}px`,
                          height: `${a2Height}px`,
                          left: '50%',
                          top: a2Top,
                          opacity: fade,
                          transformOrigin: 'center center',
                          transform: `translate(-50%, -50%) translateZ(${cylinderR}px) rotateY(${angleDeg}deg) translateZ(-${cylinderR}px)`,
                          backfaceVisibility: 'hidden',
                        }}
                        className={`absolute overflow-hidden border-y border-r first:border-l flex items-center justify-center gap-[3.5px] px-2 transition-colors cursor-grab active:cursor-grabbing ${
                          isBeingDragged
                            ? 'border-dashed border-ink bg-canvas-recessed'
                            : slice.stopped
                              ? 'bg-canvas-recessed/80'
                              : isCenter && activeTrack === 'audio2'
                                ? 'bg-[#F4F4F5]'
                                : 'bg-white'
                        } ${activeTrack === 'audio2' ? 'border-ink' : 'border-ink/40'}`}
                      >
                        <span
                          className="absolute top-0 inset-x-0 h-[3px]"
                          style={{ backgroundColor: slice.color }}
                        />
                        {isSegStart && (
                          <span className="pointer-events-none absolute top-1 left-1.5 z-10 max-w-[78px] truncate rounded px-1 py-0.5 bg-white/90 border border-line font-mono text-[8.5px] font-semibold text-ink leading-none">
                            ⋮ {slice.clipTitle}
                          </span>
                        )}
                        {hasFadeIn && (
                          <span
                            aria-hidden="true"
                            className="absolute top-[3px] left-0 w-0 h-0 border-t-[8px] border-t-ink/80 border-r-[8px] border-r-transparent"
                          />
                        )}
                        {hasFadeOut && (
                          <span
                            aria-hidden="true"
                            className="absolute top-[3px] right-0 w-0 h-0 border-t-[8px] border-t-ink/80 border-l-[8px] border-l-transparent"
                          />
                        )}
                        {slice.stopped ? (
                          <span className="w-full h-[2px] bg-ink/25 rounded-full" />
                        ) : (
                          slice.bars.map((h, bIdx) => (
                            <span
                              key={bIdx}
                              className="w-[3px] rounded-full transition-[height,opacity] duration-200"
                              style={{
                                backgroundColor: isDucked ? '#71717A' : slice.color,
                                opacity: isDucked
                                  ? 0.42
                                  : activeTrack === 'audio2'
                                    ? 0.92
                                    : 0.65,
                                height: `${Math.max(
                                  5,
                                  Math.round(h * (isDucked ? 0.14 : 0.3))
                                )}px`,
                              }}
                            />
                          ))
                        )}
                        {hasBeatTransient && (
                          <span
                            aria-hidden="true"
                            className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-ink/40"
                          />
                        )}
                        {isSegStart && (
                          <span
                            className="absolute left-0 top-0 bottom-0 w-[3px]"
                            style={{ backgroundColor: slice.color }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
                {/* Live Audio Drag-and-Drop Lane Rails & Exact Drop Position Preview */}
                {audioDrag?.active && (
                  <div
                    className="pointer-events-none absolute inset-x-3 bottom-1 z-35 flex flex-col gap-1"
                    aria-hidden="true"
                  >
                    <div
                      className={`h-8 rounded-xl border-2 border-dashed flex items-center justify-between px-3 transition-colors ${
                        audioDrag.targetTrack === 'audio'
                          ? 'border-ink bg-white/95 text-ink shadow-studio'
                          : 'border-line-strong bg-white/75 text-ink-muted'
                      }`}
                    >
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider">
                        A1 · Main Audio
                      </span>
                      {audioDrag.targetTrack === 'audio' && (
                        <span className="px-2 py-0.5 rounded-full bg-ink text-white font-mono text-[10px] font-semibold tabular-nums">
                          Drop at {formatMonoTimestamp(audioDrag.targetStartSec)}
                        </span>
                      )}
                    </div>

                    <div
                      className={`h-8 rounded-xl border-2 border-dashed flex items-center justify-between px-3 transition-colors ${
                        audioDrag.targetTrack === 'audio2'
                          ? 'border-ink bg-white/95 text-ink shadow-studio'
                          : 'border-line-strong bg-white/75 text-ink-muted'
                      }`}
                    >
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-wider">
                        A2 · Layer Underneath (Plays Together)
                      </span>
                      {audioDrag.targetTrack === 'audio2' && (
                        <span className="px-2 py-0.5 rounded-full bg-ink text-white font-mono text-[10px] font-semibold tabular-nums">
                          Layer at {formatMonoTimestamp(audioDrag.targetStartSec)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Floating Visual Ghost Card Following Pointer While Dragging Audio */}
                {audioDrag?.active && (
                  <div
                    style={{
                      left: `${audioDrag.clientX}px`,
                      top: `${audioDrag.clientY}px`,
                      transform: 'translate(-50%, -115%)',
                    }}
                    className="pointer-events-none fixed z-50 w-[176px] rounded-xl bg-white border-2 border-ink shadow-studio-lg overflow-hidden"
                    aria-hidden="true"
                  >
                    <div
                      className="h-[3px] w-full"
                      style={{ backgroundColor: audioDrag.color }}
                    />
                    <div className="px-2.5 py-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-semibold text-ink truncate">
                          {audioDrag.title}
                        </span>
                        <span className="font-mono text-[9.5px] text-ink-muted shrink-0 tabular-nums">
                          {audioDrag.durationSec.toFixed(1)}s
                        </span>
                      </div>
                      <div className="flex items-center justify-center gap-[3px] h-5">
                        {audioDrag.bars.slice(0, 8).map((h, i) => (
                          <span
                            key={i}
                            className="w-[3px] rounded-full"
                            style={{
                              backgroundColor: audioDrag.color,
                              height: `${Math.max(5, Math.round(h * 0.2))}px`,
                            }}
                          />
                        ))}
                      </div>
                      <div className="rounded-full bg-ink text-white px-2 py-0.5 text-center font-mono text-[9.5px] font-semibold tabular-nums">
                        {audioDrag.targetTrack === 'audio2'
                          ? `Layer A2 · ${formatMonoTimestamp(audioDrag.targetStartSec)}`
                          : `A1 · ${formatMonoTimestamp(audioDrag.targetStartSec)}`}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 5. CONTEXTUAL 8-SLOT BOTTOM BAR (Morphs cleanly by activeTrack: V1 | V2 | A1/A2) */}
          <div className="pt-1 sm:pt-2 border-t border-line shrink-0">
            <div className="grid grid-cols-4 sm:flex sm:flex-wrap sm:items-center sm:justify-center gap-1 sm:gap-2">
              <button
                type="button"
                data-wonder-target="create-split-btn"
                onClick={() => splitAt(activeTrack, activeIndex)}
                className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed text-ink transition-colors"
              >
                <Scissors weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Split
                </span>
              </button>

              <button
                type="button"
                disabled={!activeSegmentObj}
                onClick={() => openTrimForSegment(activeTrack, activeSegmentId)}
                className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
              >
                <SlidersHorizontal weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Trim
                </span>
              </button>

              {activeTrack === 'video2' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setV2LayoutMode((prev) => (prev === 'cutaway' ? 'pip' : 'cutaway'))
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl bg-canvas-recessed text-ink border border-line-strong transition-colors"
                  >
                    <PictureInPicture weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      {v2LayoutMode === 'cutaway' ? 'Cutaway' : 'PiP'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={v2LayoutMode !== 'pip'}
                    onClick={cyclePipCorner}
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    <CornersOut weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      Corner
                    </span>
                  </button>
                </>
              ) : activeTrack === 'audio' || activeTrack === 'audio2' ? (
                <>
                  <button
                    type="button"
                    data-wonder-target="create-move-btn"
                    disabled={!canMoveLeft}
                    onClick={() =>
                      activeSegmentId && moveSegment(activeTrack, activeSegmentId, -1)
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    <ArrowLeft weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      Move ←
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!canMoveRight}
                    onClick={() =>
                      activeSegmentId && moveSegment(activeTrack, activeSegmentId, 1)
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    <ArrowRight weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      Move →
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!activeSegmentObj}
                    onClick={() =>
                      activeSegmentId &&
                      moveAudioToOtherLane(activeTrack, activeSegmentId)
                    }
                    title={
                      activeTrack === 'audio'
                        ? 'Move audio clip to A2 layered lane'
                        : 'Move audio clip to A1 main lane'
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    <StackSimple weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      {activeTrack === 'audio' ? 'Layer A2' : 'Main A1'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!activeSegmentObj}
                    onClick={() =>
                      activeSegmentId &&
                      toggleAudioMuteSegment(activeTrack, activeSegmentId)
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    {(activeSegmentObj as AudioSegmentSpec | undefined)?.muted ? (
                      <SpeakerHigh weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    ) : (
                      <SpeakerSlash weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    )}
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      {(activeSegmentObj as AudioSegmentSpec | undefined)?.muted
                        ? 'Unmute'
                        : 'Mute'}
                    </span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    data-wonder-target="create-move-btn"
                    disabled={!canMoveLeft}
                    onClick={() =>
                      activeSegmentId && moveSegment(activeTrack, activeSegmentId, -1)
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    <ArrowLeft weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      Move ←
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!canMoveRight}
                    onClick={() =>
                      activeSegmentId && moveSegment(activeTrack, activeSegmentId, 1)
                    }
                    className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
                  >
                    <ArrowRight weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                      Move →
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                data-wonder-target="create-merge-btn"
                disabled={!canMerge}
                onClick={() =>
                  activeSegmentId && mergeSegment(activeTrack, activeSegmentId)
                }
                className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
              >
                <ArrowsInLineHorizontal weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Merge
                </span>
              </button>

              <button
                type="button"
                disabled={captioning}
                onClick={() => {
                  if (captions.length === 0) {
                    void handleGenerateCaptions();
                  } else {
                    setCaptionsSheetOpen(true);
                  }
                }}
                className={`flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl transition-colors ${
                  captions.length > 0
                    ? 'bg-canvas-recessed text-ink border border-line-strong'
                    : 'hover:bg-canvas-recessed text-ink'
                }`}
              >
                <ClosedCaptioning weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  {captioning
                    ? 'Captions…'
                    : captions.length > 0
                      ? `CC (${captions.length})`
                      : 'Captions'}
                </span>
              </button>

              <button
                type="button"
                data-wonder-target="create-delete-btn"
                onClick={() => deleteSliceOrClip(activeTrack, activeIndex, true)}
                title="Remove selected clip (Split first to cut part of a clip)"
                className="flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2 sm:py-2 rounded-xl hover:bg-canvas-recessed text-ink transition-colors"
              >
                <Trash weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Delete
                </span>
              </button>

              <button
                type="button"
                data-wonder-target="create-ai-btn"
                disabled={syncing || exporting}
                onClick={handleAiMouthSync}
                className={`flex flex-col items-center justify-center gap-0.5 sm:gap-1 px-1.5 py-1.5 sm:px-2.5 sm:py-2 rounded-xl transition-colors tactile-press ${
                  mouthSynced
                    ? 'bg-canvas-recessed text-ink border border-ink'
                    : 'bg-ink hover:bg-accent-hover text-white'
                }`}
              >
                <MagicWand weight="bold" className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="text-[10px] sm:text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  {syncing ? (
                    'Syncing…'
                  ) : mouthSynced ? (
                    'Synced'
                  ) : (
                    <>
                      <span className="sm:hidden">{`AI Sync · ${TOKEN_COSTS.createMouthSync}t`}</span>
                      <span className="hidden sm:inline">{`AI Sync · ${TOKEN_COSTS.createMouthSync} tokens`}</span>
                    </>
                  )}
                </span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* CLICK / RIGHT-CLICK CAPCUT ACTION MENU */}
      <AnimatePresence>
        {contextMenu && menuTargetItem && (
          <motion.div
            key={`${contextMenu.track}-${contextMenu.index}`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 6 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className="fixed z-50 w-[224px] rounded-2xl bg-white/98 backdrop-blur-xl border border-black/[0.1] shadow-studio-lg p-1.5 font-display"
          >
            <div className="px-2.5 py-1.5 border-b border-line flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: menuTargetItem.color }}
                />
                <span className="font-mono text-[10px] font-semibold text-ink truncate">
                  {contextMenu.track.toUpperCase()} · {formatMonoTimestamp(menuTargetItem.startSec)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setContextMenu(null)}
                aria-label="Close menu"
                className="text-ink-muted hover:text-ink"
              >
                <X weight="bold" className="w-3 h-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => openTrimForSegment(contextMenu.track, contextMenu.segmentId)}
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <SlidersHorizontal weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>Trim [In — Out]…</span>
            </button>

            <button
              type="button"
              onClick={() => splitAt(contextMenu.track, contextMenu.index)}
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <Scissors weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>Split / Cut Here</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPendingDrop({
                  track: contextMenu.track,
                  sourceSegmentId: menuTargetItem.segmentId,
                  sourceTitle: menuTargetItem.clipTitle,
                  mode: 'move',
                });
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <ArrowsLeftRight weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>Move Clip To…</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPendingDrop({
                  track: contextMenu.track,
                  sourceSegmentId: menuTargetItem.segmentId,
                  sourceTitle: menuTargetItem.clipTitle,
                  mode: 'override',
                });
                setContextMenu(null);
              }}
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <StackSimple weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>Drop &amp; Override Spot</span>
            </button>

            <button
              type="button"
              onClick={() => mergeSegment(contextMenu.track, menuTargetItem.segmentId)}
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <ArrowsInLineHorizontal weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>Merge with Neighbor</span>
            </button>

            {(contextMenu.track === 'video' || contextMenu.track === 'video2') && (
              <button
                type="button"
                onClick={() =>
                  void handleExtractAudioToA1(
                    contextMenu.track as 'video' | 'video2',
                    contextMenu.segmentId
                  )
                }
                className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
              >
                <Waveform weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
                <span>Extract Audio to A1</span>
              </button>
            )}

            {contextMenu.track === 'video' && (
              <button
                type="button"
                onClick={() => handleFreezeFrame(contextMenu.index)}
                className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
              >
                <Camera weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
                <span>Freeze 2s</span>
              </button>
            )}

            {(contextMenu.track === 'audio' || contextMenu.track === 'audio2') && (
              <button
                type="button"
                onClick={() =>
                  toggleAudioMuteSegment(
                    contextMenu.track as 'audio' | 'audio2',
                    contextMenu.segmentId
                  )
                }
                className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
              >
                {menuTargetAudioSeg?.muted ? (
                  <SpeakerHigh weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
                ) : (
                  <SpeakerSlash weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
                )}
                <span>{menuTargetAudioSeg?.muted ? 'Unmute Clip' : 'Mute Clip'}</span>
              </button>
            )}

            <div className="my-1 border-t border-line" />

            <button
              type="button"
              onClick={() => deleteSliceOrClip(contextMenu.track, contextMenu.index, true)}
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <Trash weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>Delete Entire Clip</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* NON-DESTRUCTIVE TRIM MODAL SHEET ([ Trim In — Trim Out ] + Magnetic Ripple) */}
      <StudioModalSheet
        open={trimOpen && Boolean(trimSegment)}
        onClose={() => setTrimOpen(false)}
        ariaLabel="Non-destructive clip trim"
        maxWidthClass="sm:max-w-md"
        zIndexClass="z-40"
      >
        {trimSegment && trimTarget && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-ink truncate">
                  Trim · {trimSegment.title}
                </h3>
                <p className="font-mono text-[11px] text-ink-secondary tabular-nums mt-0.5">
                  {formatMonoTimestamp(trimSegment.trimIn)} →{' '}
                  {formatMonoTimestamp(trimSegment.trimOut)} ·{' '}
                  {(
                    (trimSegment.trimOut - trimSegment.trimIn) /
                    clampPlaybackRate(trimSegment.playbackRate)
                  ).toFixed(1)}
                  s active ({clampPlaybackRate(trimSegment.playbackRate)}×)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTrimOpen(false)}
                aria-label="Close trim"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed shrink-0"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            {/* Visual Range Preview Strip (Real Thumbnails or Real Waveform Peaks) */}
            <div className="relative h-14 rounded-2xl border border-line bg-canvas-recessed overflow-hidden select-none">
              {'thumbnails' in trimSegment ? (
                <div className="absolute inset-0 flex">
                  {trimSegment.thumbnails.slice(0, 8).map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt=""
                      className="flex-1 h-full object-cover opacity-85"
                    />
                  ))}
                </div>
              ) : (
                <div className="absolute inset-0 flex items-center justify-between px-3 gap-[2px]">
                  {trimSegment.waveformPeaks.slice(0, 40).map((pk, i) => (
                    <span
                      key={i}
                      className="w-[3px] rounded-full bg-ink/75"
                      style={{ height: `${Math.max(8, Math.round(pk * 0.42))}px` }}
                    />
                  ))}
                </div>
              )}

              {/* Dimmed Trimmed-Out Regions + Obsidian Active Bracket */}
              <div
                className="absolute inset-y-0 left-0 bg-white/75 backdrop-blur-[1px]"
                style={{
                  width: `${
                    (trimSegment.trimIn / Math.max(0.5, trimSegment.sourceDurationSec)) * 100
                  }%`,
                }}
              />
              <div
                className="absolute inset-y-0 right-0 bg-white/75 backdrop-blur-[1px]"
                style={{
                  width: `${
                    (1 -
                      trimSegment.trimOut /
                        Math.max(0.5, trimSegment.sourceDurationSec)) *
                    100
                  }%`,
                }}
              />
              <div
                className="absolute inset-y-0 border-x-[4px] border-y-2 border-ink pointer-events-none"
                style={{
                  left: `${
                    (trimSegment.trimIn / Math.max(0.5, trimSegment.sourceDurationSec)) * 100
                  }%`,
                  right: `${
                    (1 -
                      trimSegment.trimOut /
                        Math.max(0.5, trimSegment.sourceDurationSec)) *
                    100
                  }%`,
                }}
              />
            </div>

            {/* Interactive [ Trim In — Trim Out ] Sliders */}
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="trim-in-range" className="font-medium text-ink">
                    Trim In (Start)
                  </label>
                  <span className="font-mono text-ink-secondary tabular-nums">
                    {formatMonoTimestamp(trimSegment.trimIn)}
                  </span>
                </div>
                <input
                  id="trim-in-range"
                  type="range"
                  min={0}
                  max={Math.max(0, trimSegment.sourceDurationSec - 0.5)}
                  step={0.1}
                  value={trimSegment.trimIn}
                  onChange={(e) =>
                    updateSegmentTrim(
                      trimTarget.track,
                      trimSegment.segmentId,
                      Math.min(Number(e.target.value), trimSegment.trimOut - 0.5),
                      trimSegment.trimOut
                    )
                  }
                  className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="trim-out-range" className="font-medium text-ink">
                    Trim Out (End)
                  </label>
                  <span className="font-mono text-ink-secondary tabular-nums">
                    {formatMonoTimestamp(trimSegment.trimOut)}
                  </span>
                </div>
                <input
                  id="trim-out-range"
                  type="range"
                  min={0.5}
                  max={Math.max(0.5, trimSegment.sourceDurationSec)}
                  step={0.1}
                  value={trimSegment.trimOut}
                  onChange={(e) =>
                    updateSegmentTrim(
                      trimTarget.track,
                      trimSegment.segmentId,
                      trimSegment.trimIn,
                      Math.max(Number(e.target.value), trimSegment.trimIn + 0.5)
                    )
                  }
                  className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                />
              </div>

              {/* Clip Speed Presets (Video & Audio) */}
              <div className="pt-2 border-t border-line space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">Playback Speed</span>
                  <span className="font-mono text-ink-secondary tabular-nums">
                    {clampPlaybackRate(trimSegment.playbackRate)}×
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {SPEED_PRESETS.map((rate) => {
                    const isActive =
                      Math.abs(clampPlaybackRate(trimSegment.playbackRate) - rate) < 0.01;
                    return (
                      <button
                        key={rate}
                        type="button"
                        onClick={() =>
                          updateSegmentSpeed(trimTarget.track, trimSegment.segmentId, rate)
                        }
                        className={`py-1.5 rounded-full font-mono text-[10.5px] font-semibold border transition-colors ${
                          isActive
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink border-line hover:border-line-strong'
                        }`}
                      >
                        {rate}×
                      </button>
                    );
                  })}
                </div>
              </div>

              {(trimTarget.track === 'video' || trimTarget.track === 'video2') && (
                <>
                  {/* Color Look Presets */}
                  <div className="pt-2 border-t border-line space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-ink">Color Look</span>
                      <span className="font-mono text-ink-secondary capitalize">
                        {COLOR_LOOK_OPTIONS.find(
                          (o) =>
                            o.id === ((trimSegment as VideoSegmentSpec).colorLook ?? 'none')
                        )?.label ?? 'Clean'}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                      {COLOR_LOOK_OPTIONS.map((look) => {
                        const isActive =
                          ((trimSegment as VideoSegmentSpec).colorLook ?? 'none') === look.id;
                        return (
                          <button
                            key={look.id}
                            type="button"
                            onClick={() =>
                              updateVideoSegmentProps(
                                trimTarget.track as 'video' | 'video2',
                                trimSegment.segmentId,
                                { colorLook: look.id },
                                true
                              )
                            }
                            className={`py-1.5 rounded-full text-[10.5px] font-semibold border transition-colors ${
                              isActive
                                ? 'bg-ink text-white border-ink'
                                : 'bg-white text-ink border-line hover:border-line-strong'
                            }`}
                          >
                            {look.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Reframe Zoom (1.0×–2.0×) */}
                  <div className="pt-2 border-t border-line space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="trim-video-zoom" className="font-medium text-ink">
                        Reframe Zoom
                      </label>
                      <span className="font-mono text-ink-secondary tabular-nums">
                        {((trimSegment as VideoSegmentSpec).zoom ?? 1).toFixed(2)}×
                      </span>
                    </div>
                    <input
                      id="trim-video-zoom"
                      type="range"
                      min={1}
                      max={2}
                      step={0.05}
                      value={(trimSegment as VideoSegmentSpec).zoom ?? 1}
                      onChange={(e) =>
                        updateVideoSegmentProps(
                          trimTarget.track as 'video' | 'video2',
                          trimSegment.segmentId,
                          { zoom: Number(Number(e.target.value).toFixed(2)) }
                        )
                      }
                      className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                    />
                  </div>

                  {/* Video Fade In / Fade Out (0–2.5s) */}
                  <div className="pt-2 border-t border-line grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="trim-v-fade-in" className="font-medium text-ink">
                          Video Fade In
                        </label>
                        <span className="font-mono text-ink-secondary tabular-nums">
                          {((trimSegment as VideoSegmentSpec).fadeInSec ?? 0).toFixed(1)}s
                        </span>
                      </div>
                      <input
                        id="trim-v-fade-in"
                        type="range"
                        min={0}
                        max={2.5}
                        step={0.1}
                        value={(trimSegment as VideoSegmentSpec).fadeInSec ?? 0}
                        onChange={(e) =>
                          updateVideoSegmentProps(
                            trimTarget.track as 'video' | 'video2',
                            trimSegment.segmentId,
                            { fadeInSec: Number(Number(e.target.value).toFixed(1)) }
                          )
                        }
                        className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="trim-v-fade-out" className="font-medium text-ink">
                          Video Fade Out
                        </label>
                        <span className="font-mono text-ink-secondary tabular-nums">
                          {((trimSegment as VideoSegmentSpec).fadeOutSec ?? 0).toFixed(1)}s
                        </span>
                      </div>
                      <input
                        id="trim-v-fade-out"
                        type="range"
                        min={0}
                        max={2.5}
                        step={0.1}
                        value={(trimSegment as VideoSegmentSpec).fadeOutSec ?? 0}
                        onChange={(e) =>
                          updateVideoSegmentProps(
                            trimTarget.track as 'video' | 'video2',
                            trimSegment.segmentId,
                            { fadeOutSec: Number(Number(e.target.value).toFixed(1)) }
                          )
                        }
                        className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                      />
                    </div>
                  </div>
                </>
              )}

              {(trimTarget.track === 'audio' || trimTarget.track === 'audio2') && (
                <div className="pt-2 border-t border-line grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="trim-fade-in" className="font-medium text-ink">
                        Fade In
                      </label>
                      <span className="font-mono text-ink-secondary tabular-nums">
                        {((trimSegment as AudioSegmentSpec).fadeInSec ?? 0).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      id="trim-fade-in"
                      type="range"
                      min={0}
                      max={2.5}
                      step={0.1}
                      value={(trimSegment as AudioSegmentSpec).fadeInSec ?? 0}
                      onChange={(e) =>
                        updateAudioFade(
                          trimTarget.track as 'audio' | 'audio2',
                          trimSegment.segmentId,
                          Number(e.target.value),
                          (trimSegment as AudioSegmentSpec).fadeOutSec ?? 0
                        )
                      }
                      className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="trim-fade-out" className="font-medium text-ink">
                        Fade Out
                      </label>
                      <span className="font-mono text-ink-secondary tabular-nums">
                        {((trimSegment as AudioSegmentSpec).fadeOutSec ?? 0).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      id="trim-fade-out"
                      type="range"
                      min={0}
                      max={2.5}
                      step={0.1}
                      value={(trimSegment as AudioSegmentSpec).fadeOutSec ?? 0}
                      onChange={(e) =>
                        updateAudioFade(
                          trimTarget.track as 'audio' | 'audio2',
                          trimSegment.segmentId,
                          (trimSegment as AudioSegmentSpec).fadeInSec ?? 0,
                          Number(e.target.value)
                        )
                      }
                      className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-line flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  updateSegmentTrim(
                    trimTarget.track,
                    trimSegment.segmentId,
                    0,
                    trimSegment.sourceDurationSec
                  )
                }
                className="px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-xs font-medium text-ink transition-colors"
              >
                Reset Full ({trimSegment.sourceDurationSec.toFixed(1)}s)
              </button>

              <button
                type="button"
                onClick={() => setTrimOpen(false)}
                className="px-5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
              >
                Done · Magnetic Ripple
              </button>
            </div>
          </div>
        )}
      </StudioModalSheet>

      {/* SEAM TRANSITION PICKER SHEET (V1 Cut-Point Transitions: Hard Cut / Dissolve / Dip) */}
      <StudioModalSheet
        open={Boolean(transitionTargetSegment)}
        onClose={() => setTransitionTargetSegId(null)}
        ariaLabel="Clip seam transition"
        maxWidthClass="sm:max-w-sm"
        zIndexClass="z-40"
      >
        {transitionTargetSegment && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-ink truncate">
                  Transition · {transitionTargetSegment.title}
                </h3>
                <p className="font-mono text-[11px] text-ink-secondary tabular-nums mt-0.5">
                  Applied at incoming V1 cut seam
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransitionTargetSegId(null)}
                aria-label="Close transition picker"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed shrink-0"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'none', label: 'Hard Cut', desc: 'Instant frame switch' },
                  { id: 'dissolve', label: 'Cross Dissolve', desc: 'Smooth blend' },
                  { id: 'fade_black', label: 'Dip to Black', desc: 'Editorial dark cut' },
                  { id: 'fade_white', label: 'Dip to White', desc: 'Bright flash cut' },
                ] as const
              ).map((opt) => {
                const active = (transitionTargetSegment.transitionIn ?? 'none') === opt.id;
                const curDur =
                  transitionTargetSegment.transitionDurationSec &&
                  transitionTargetSegment.transitionDurationSec > 0
                    ? transitionTargetSegment.transitionDurationSec
                    : 0.5;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      updateSegmentTransition(
                        transitionTargetSegment.segmentId,
                        opt.id,
                        opt.id === 'none' ? 0 : curDur,
                        false
                      )
                    }
                    className={`p-3 rounded-2xl border text-left transition-colors ${
                      active
                        ? 'bg-ink text-white border-ink'
                        : 'bg-white text-ink border-line hover:border-line-strong'
                    }`}
                  >
                    <div className="text-xs font-semibold leading-tight">{opt.label}</div>
                    <div
                      className={`text-[10.5px] mt-0.5 ${
                        active ? 'text-white/75' : 'text-ink-muted'
                      }`}
                    >
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            {(transitionTargetSegment.transitionIn ?? 'none') !== 'none' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">Transition Duration</span>
                  <span className="font-mono text-ink-secondary tabular-nums">
                    {(transitionTargetSegment.transitionDurationSec ?? 0.5).toFixed(1)}s
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {[0.3, 0.5, 0.8, 1.2].map((dur) => {
                    const isActive =
                      Math.abs((transitionTargetSegment.transitionDurationSec ?? 0.5) - dur) <
                      0.05;
                    return (
                      <button
                        key={dur}
                        type="button"
                        onClick={() =>
                          updateSegmentTransition(
                            transitionTargetSegment.segmentId,
                            transitionTargetSegment.transitionIn ?? 'dissolve',
                            dur,
                            false
                          )
                        }
                        className={`flex-1 py-1.5 rounded-full font-mono text-[11px] font-semibold border transition-colors ${
                          isActive
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink border-line hover:border-line-strong'
                        }`}
                      >
                        {dur.toFixed(1)}s
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-line flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const curType = transitionTargetSegment.transitionIn ?? 'none';
                  const curDur =
                    transitionTargetSegment.transitionDurationSec &&
                    transitionTargetSegment.transitionDurationSec > 0
                      ? transitionTargetSegment.transitionDurationSec
                      : 0.5;
                  updateSegmentTransition(
                    transitionTargetSegment.segmentId,
                    curType,
                    curType === 'none' ? 0 : curDur,
                    true
                  );
                }}
                className="px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-xs font-medium text-ink transition-colors"
              >
                Apply to All Cuts
              </button>

              <button
                type="button"
                onClick={() => setTransitionTargetSegId(null)}
                className="px-5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </StudioModalSheet>

      {/* AUDIO MIX & AUTO-DUCKING SHEET */}
      <StudioModalSheet
        open={mixOpen}
        onClose={() => setMixOpen(false)}
        ariaLabel="Audio mixer and auto-ducking"
        maxWidthClass="sm:max-w-sm"
        zIndexClass="z-40"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">Audio Mix &amp; Ducking</h3>
            <button
              type="button"
              onClick={() => setMixOpen(false)}
              aria-label="Close audio mix"
              className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
            >
              <X weight="bold" className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="mix-a1-vol" className="font-medium text-ink">
                  A1 · Voice Narration
                </label>
                <span className="font-mono text-ink-secondary tabular-nums">
                  {Math.round(a1MasterVolume * 100)}%
                </span>
              </div>
              <input
                id="mix-a1-vol"
                type="range"
                min={0}
                max={100}
                step={2}
                value={Math.round(a1MasterVolume * 100)}
                onChange={(e) => setA1MasterVolume(Number(e.target.value) / 100)}
                className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="mix-a2-vol" className="font-medium text-ink">
                  A2 · Music / Ambience Bed
                </label>
                <span className="font-mono text-ink-secondary tabular-nums">
                  {Math.round(a2MasterVolume * 100)}%
                </span>
              </div>
              <input
                id="mix-a2-vol"
                type="range"
                min={0}
                max={100}
                step={2}
                value={Math.round(a2MasterVolume * 100)}
                onChange={(e) => setA2MasterVolume(Number(e.target.value) / 100)}
                className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="mix-v1-vol" className="font-medium text-ink">
                  V1 · Original Video Audio
                </label>
                <button
                  type="button"
                  onClick={() => setV1Muted((m) => !m)}
                  className="font-mono text-[11px] font-semibold text-ink hover:underline tabular-nums"
                >
                  {v1Muted ? 'Muted' : `${Math.round(v1MasterVolume * 100)}%`}
                </button>
              </div>
              <input
                id="mix-v1-vol"
                type="range"
                min={0}
                max={100}
                step={2}
                value={v1Muted ? 0 : Math.round(v1MasterVolume * 100)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setV1Muted(val === 0);
                  setV1MasterVolume(val / 100);
                }}
                className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
              />
            </div>

            <button
              type="button"
              onClick={() => setAutoDuckA2((prev) => !prev)}
              className={`w-full p-3 rounded-2xl border text-left transition-colors flex items-center justify-between gap-3 ${
                autoDuckA2
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-ink border-line-strong hover:border-ink'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold">
                  Auto-Duck A2 under Voice
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    autoDuckA2 ? 'text-white/75' : 'text-ink-secondary'
                  }`}
                >
                  Smoothly lowers A2 &amp; V1 bed to 22% during A1 speech
                </div>
              </div>
              <span className="font-mono text-[11px] font-semibold shrink-0 inline-flex items-center gap-1">
                {autoDuckA2 && <Check weight="bold" className="w-3.5 h-3.5" />}
                <span>{autoDuckA2 ? 'ON' : 'OFF'}</span>
              </span>
            </button>
          </div>
        </div>
      </StudioModalSheet>

      {/* CAPTIONS CONTROLS SHEET (Burn on Export, Show/Hide, Regenerate, Clear) */}
      <StudioModalSheet
        open={captionsSheetOpen}
        onClose={() => setCaptionsSheetOpen(false)}
        ariaLabel="Auto-captions settings"
        maxWidthClass="sm:max-w-md"
        zIndexClass="z-40"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">
              Editorial Captions ({captions.length})
            </h3>
            <button
              type="button"
              onClick={() => setCaptionsSheetOpen(false)}
              aria-label="Close captions"
              className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
            >
              <X weight="bold" className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBurnCaptions((b) => !b)}
              className={`px-3 py-2.5 rounded-2xl border text-xs font-semibold flex items-center justify-between transition-colors ${
                burnCaptions
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-ink border-line-strong hover:border-ink'
              }`}
            >
              <span>Burn on Export</span>
              <span className="font-mono text-[10.5px]">{burnCaptions ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setCaptionsVisible((v) => !v)}
              className={`px-3 py-2.5 rounded-2xl border text-xs font-semibold flex items-center justify-between transition-colors ${
                captionsVisible
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-ink border-line-strong hover:border-ink'
              }`}
            >
              <span>Live Preview</span>
              <span className="font-mono text-[10.5px]">{captionsVisible ? 'SHOW' : 'HIDE'}</span>
            </button>
          </div>

          {/* Caption Style Presets + Vertical Position */}
          <div className="space-y-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink">Caption Style</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {CAPTION_STYLE_OPTIONS.map((opt) => {
                  const active = captionStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCaptionStyle(opt.id)}
                      className={`py-1.5 px-2 rounded-full text-[11px] font-semibold border transition-colors ${
                        active
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white text-ink border-line-strong hover:border-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-ink">Vertical Position</span>
                <span className="font-mono text-[10.5px] text-ink-secondary tabular-nums">
                  {CAPTION_POS_OPTIONS.find((p) => p.y === captionPosY)?.label ?? `${captionPosY}%`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {CAPTION_POS_OPTIONS.map((pos) => {
                  const active = captionPosY === pos.y;
                  return (
                    <button
                      key={pos.label}
                      type="button"
                      onClick={() => setCaptionPosY(pos.y)}
                      className={`py-1.5 px-2 rounded-full text-[11px] font-semibold border transition-colors ${
                        active
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white text-ink border-line-strong hover:border-ink'
                      }`}
                    >
                      {pos.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="max-h-[30vh] overflow-y-auto no-scrollbar space-y-1.5">
            {captions.map((cue) => (
              <div
                key={cue.id}
                className="px-3 py-2 rounded-xl border border-line focus-within:border-ink flex items-center justify-between gap-2 text-xs transition-colors"
              >
                <input
                  type="text"
                  value={cue.text}
                  onChange={(e) => {
                    const nextText = e.target.value;
                    setCaptions((prev) =>
                      prev.map((c) => (c.id === cue.id ? { ...c, text: nextText } : c))
                    );
                  }}
                  aria-label={`Edit caption at ${formatMonoTimestamp(cue.startSec)}`}
                  className="flex-1 min-w-0 bg-transparent text-ink font-medium focus:outline-none"
                />
                <span className="font-mono text-[10px] text-ink-muted shrink-0 tabular-nums">
                  {formatMonoTimestamp(cue.startSec)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-line flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                pushHistory();
                setCaptions([]);
                setBurnCaptions(false);
                setCaptionsSheetOpen(false);
                toast('Cleared timeline captions');
              }}
              className="px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-xs font-medium text-ink transition-colors"
            >
              Clear Captions
            </button>

            <button
              type="button"
              disabled={captioning}
              onClick={() => {
                setCaptionsSheetOpen(false);
                void handleGenerateCaptions();
              }}
              className="px-4 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
            >
              Re-Transcribe Audio
            </button>
          </div>
        </div>
      </StudioModalSheet>

      {/* Add / Stack Video & Audio Modal */}
      <StudioModalSheet
        open={mediaOpen}
        onClose={() => setMediaOpen(false)}
        ariaLabel={mediaTab === 'visual' ? 'Add or stack video' : 'Add or stack audio'}
        maxWidthClass="sm:max-w-md"
        zIndexClass="z-40"
      >
        <div className="space-y-4 flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-ink">
              {mediaTab === 'visual' ? 'Add or Stack Video' : 'Add or Stack Audio'}
            </h3>
            <button
              type="button"
              onClick={() => setMediaOpen(false)}
              aria-label="Close"
              className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
            >
              <X weight="bold" className="w-4 h-4" />
            </button>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-canvas-recessed self-start">
            {(
              [
                {
                  id: 'visual',
                  label: hasLoadedLibraryMedia
                    ? `Videos (${allVisualRenders.length})`
                    : 'Videos (…)',
                },
                {
                  id: 'voice',
                  label: hasLoadedLibraryMedia
                    ? `Audio (${allVoiceRenders.length})`
                    : 'Audio (…)',
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMediaTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  mediaTab === tab.id
                    ? 'bg-white text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              mediaTab === 'visual'
                ? uploadVideoRef.current?.click()
                : uploadAudioRef.current?.click()
            }
            className="w-full p-3.5 rounded-2xl border border-dashed border-line-strong hover:border-ink bg-canvas-recessed/50 flex items-center justify-center gap-2.5 text-xs font-semibold text-ink transition-colors shrink-0"
          >
            <UploadSimple weight="bold" className="w-4 h-4" />
            <span>
              {mediaTab === 'visual'
                ? 'Upload video from computer (MP4, MOV)'
                : 'Upload audio from computer (WAV, MP3)'}
            </span>
          </button>

          <div className="max-h-[42vh] overflow-y-auto no-scrollbar space-y-2.5">
            {(!hasLoadedLibraryMedia ||
              (loadingLibraryMedia &&
                (mediaTab === 'visual'
                  ? allVisualRenders.length === 0
                  : allVoiceRenders.length === 0))) && (
              <div className="space-y-2.5 animate-pulse" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="p-3 rounded-2xl border border-line flex items-center justify-between gap-2.5"
                  >
                    <div className="space-y-1.5 flex-1">
                      <div className="h-3.5 w-36 rounded-full bg-line" />
                      <div className="h-2.5 w-24 rounded-full bg-canvas-recessed" />
                    </div>
                    <div className="h-7 w-14 rounded-full bg-canvas-recessed" />
                  </div>
                ))}
              </div>
            )}

            {hasLoadedLibraryMedia &&
              !(loadingLibraryMedia && allVisualRenders.length === 0) &&
              mediaTab === 'visual' &&
              allVisualRenders.map((v) => (
                <div
                  key={v.id}
                  className="p-3 rounded-2xl border border-line flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={v.thumbnailUrl}
                      alt={v.title}
                      className="w-11 h-8 rounded-lg object-cover object-top bg-canvas-recessed shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-ink truncate">
                        {v.title}
                      </div>
                      <div className="text-[11px] text-ink-secondary">
                        {v.scope === 'body' ? 'Full Body' : 'Face'} · {v.resolution} ·{' '}
                        {v.durationPending || v.durationSec === null
                          ? 'Duration pending'
                          : `${v.durationSec.toFixed(1)}s`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => addVideoSegment(v, 'append')}
                      className="px-2.5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                    >
                      {v1Segments.length === 0 ? 'Add' : '+ End'}
                    </button>
                    {v1Segments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => addVideoSegment(v, 'stack')}
                        className="px-2.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-ink text-[11px] font-medium whitespace-nowrap transition-colors"
                      >
                        Stack V2
                      </button>
                    )}
                  </div>
                </div>
              ))}

            {hasLoadedLibraryMedia &&
              !loadingLibraryMedia &&
              mediaTab === 'visual' &&
              allVisualRenders.length === 0 && (
                <p className="text-xs text-ink-secondary text-center py-3">
                  Upload an MP4/MOV above or render a clip in Visual Studio to add videos here.
                </p>
              )}

            {hasLoadedLibraryMedia &&
              !(loadingLibraryMedia && allVoiceRenders.length === 0) &&
              mediaTab === 'voice' &&
              allVoiceRenders.map((a) => (
                <div
                  key={a.id}
                  className="p-3 rounded-2xl border border-line flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-ink truncate">
                      {a.title}
                    </div>
                    <div className="text-[11px] text-ink-secondary">
                      {a.voiceName} ·{' '}
                      {a.durationPending
                        ? 'Duration pending'
                        : `${(a.measuredDurationSec ?? a.durationSec).toFixed(1)}s`}{' '}
                      · {a.createdAt}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {a1Segments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => addAudioSegment(a, 'stack')}
                        className="px-2.5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                      >
                        Stack A2
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => addAudioSegment(a, 'append')}
                      className={`px-2.5 py-1.5 rounded-full text-[11px] whitespace-nowrap transition-colors ${
                        a1Segments.length === 0
                          ? 'bg-ink hover:bg-accent-hover text-white font-semibold'
                          : 'border border-line-strong hover:border-ink text-ink font-medium'
                      }`}
                    >
                      {a1Segments.length === 0 ? 'Add' : '+ End'}
                    </button>
                  </div>
                </div>
              ))}

            {hasLoadedLibraryMedia &&
              !loadingLibraryMedia &&
              mediaTab === 'voice' &&
              allVoiceRenders.length === 0 && (
                <p className="text-xs text-ink-secondary text-center py-3">
                  Upload a WAV/MP3 above or generate speech in Voice Studio to add vocal takes here.
                </p>
              )}
          </div>
        </div>
      </StudioModalSheet>

      {/* ONE-SHOT OPEN IN CREATE HANDOFF PLACEMENT CHOICE */}
      <StudioModalSheet
        open={Boolean(handoffPrompt)}
        onClose={() => setHandoffPrompt(null)}
        ariaLabel="Add asset to timeline"
        maxWidthClass="sm:max-w-sm"
        zIndexClass="z-50"
      >
        {handoffPrompt && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-ink">Open in Create</h3>
              <p className="text-xs text-ink-secondary">
                Choose where to place{' '}
                <span className="font-semibold text-ink">{handoffPrompt.title}</span>. Your existing
                timeline edits are preserved and undoable.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void applyHandoffPlacement(handoffPrompt, 'playhead')}
                className="flex-1 px-3 py-2 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
              >
                Insert at Playhead
              </button>
              <button
                type="button"
                onClick={() => void applyHandoffPlacement(handoffPrompt, 'append')}
                className="flex-1 px-3 py-2 rounded-full border border-line-strong text-ink text-xs font-semibold hover:border-ink transition-colors"
              >
                Append to End
              </button>
            </div>
          </div>
        )}
      </StudioModalSheet>

      {/* PROJECT NAME & SAVED DRAFTS SHEET */}
      <StudioModalSheet
        open={draftsOpen}
        onClose={() => setDraftsOpen(false)}
        ariaLabel="Project drafts"
        maxWidthClass="sm:max-w-md"
        zIndexClass="z-40"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-ink">Project &amp; Drafts</h3>
            <button
              type="button"
              onClick={() => setDraftsOpen(false)}
              aria-label="Close drafts"
              className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
            >
              <X weight="bold" className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2">
            <label htmlFor="create-project-title" className="block font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
              Current Project Name
            </label>
            <div className="flex items-center gap-2">
              <input
                id="create-project-title"
                type="text"
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveDraft();
                  }
                }}
                maxLength={80}
                placeholder="Name your project…"
                className="flex-1 min-w-0 px-3.5 py-2 rounded-full border border-line-strong focus:border-ink bg-white text-xs sm:text-sm font-medium text-ink focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleSaveDraft()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ink hover:bg-accent-hover text-white text-xs font-semibold transition-colors shrink-0"
              >
                <FloppyDisk weight="bold" className="w-3.5 h-3.5" />
                <span>Save Draft</span>
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-line space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                Saved Drafts ({drafts.length})
              </span>
              <button
                type="button"
                onClick={handleNewProject}
                className="text-xs font-semibold text-ink hover:underline"
              >
                + New Blank Timeline
              </button>
            </div>

            {drafts.length === 0 ? (
              <p className="text-xs text-ink-secondary py-4 text-center">
                No saved drafts yet. Name your project above and tap Save Draft to keep your timeline.
              </p>
            ) : (
              <div className="space-y-2 max-h-[42vh] overflow-y-auto no-scrollbar">
                {drafts.map((d) => {
                  const isCurrent = d.id === currentDraftId;
                  const isRenaming = editingDraftId === d.id;
                  return (
                    <div
                      key={d.id}
                      className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 transition-colors ${
                        isCurrent ? 'border-ink bg-canvas-recessed/50' : 'border-line bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => !isRenaming && handleOpenDraft(d)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <div className="w-11 h-9 rounded-xl overflow-hidden bg-canvas-recessed border border-line shrink-0 flex items-center justify-center">
                          {d.thumbnailUrl ? (
                            <img src={d.thumbnailUrl} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <FilmStrip weight="bold" className="w-4 h-4 text-ink-muted" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={editingDraftTitle}
                                onChange={(e) => setEditingDraftTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleRenameDraft(d.id, editingDraftTitle);
                                  } else if (e.key === 'Escape') {
                                    setEditingDraftId(null);
                                    setEditingDraftTitle('');
                                  }
                                }}
                                maxLength={80}
                                autoFocus
                                aria-label="Rename draft"
                                className="w-full min-w-0 px-2 py-0.5 rounded-lg border border-ink text-xs font-semibold text-ink bg-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleRenameDraft(d.id, editingDraftTitle)}
                                aria-label="Save draft name"
                                className="p-1 rounded-full bg-ink text-white shrink-0"
                              >
                                <Check weight="bold" className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="text-xs sm:text-sm font-semibold text-ink truncate">
                                {d.title}
                              </div>
                              <div className="font-mono text-[10.5px] text-ink-muted truncate">
                                {d.aspect} · {d.clipCount} {d.clipCount === 1 ? 'clip' : 'clips'} · {formatDraftSavedTime(d.updatedAt)}
                              </div>
                            </>
                          )}
                        </div>
                      </button>

                      {!isRenaming && (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDraftId(d.id);
                              setEditingDraftTitle(d.title);
                            }}
                            aria-label={`Rename ${d.title}`}
                            className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                          >
                            <PencilSimple weight="bold" className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDraft(d.id)}
                            aria-label={`Delete ${d.title}`}
                            className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                          >
                            <Trash weight="bold" className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </StudioModalSheet>
    </div>
  );
};
