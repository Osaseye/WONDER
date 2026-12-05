import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Play,
  Pause,
  Rewind,
  Scissors,
  Trash,
  ArrowCounterClockwise,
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
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { StudioModalSheet } from '@/components/common/StudioOverlay';
import type { StudioRender, VisualRender } from '@/data/studioVoices';
import { loadStudioPreferences } from '@/lib/studioSettings';
import { uploadFileToR2 } from '@/services/api';
import { TOKEN_COSTS, getExportTokenCost } from '@/data/billingConfig';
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

interface VideoFrame {
  id: string;
  segmentId: string;
  clipTitle: string;
  color: string;
  imageUrl: string;
  videoUrl?: string;
  objectPos: string;
  overlaid?: boolean;
}

interface AudioSlice {
  id: string;
  segmentId: string;
  clipTitle: string;
  color: string;
  bars: number[];
  stopped?: boolean;
  overlaid?: boolean;
}

type AspectMode = '16:9' | '9:16' | '1:1';
type ActiveTrack = 'video' | 'video2' | 'audio' | 'audio2';

interface ContextMenuState {
  track: ActiveTrack;
  index: number;
  x: number;
  y: number;
}

interface PendingDropState {
  track: ActiveTrack;
  sourceSegmentId: string;
  sourceTitle: string;
  mode: 'move' | 'override';
}

interface EditorSnapshot {
  frames: VideoFrame[];
  overlayFrames: VideoFrame[];
  audioSlices: AudioSlice[];
  audioSlices2: AudioSlice[];
}

interface CreateStudioWorkspaceProps {
  voiceRenders: StudioRender[];
  visualRenders: VisualRender[];
  onSpendTokens?: (cost: number, actionLabel: string) => boolean;
}

const STEP_DEG = 14;

function groupIntoSegments<T extends { segmentId: string }>(items: T[]): T[][] {
  const groups: T[][] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last[0].segmentId === item.segmentId) {
      last.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups;
}

function buildVideoFrames(
  visual: VisualRender | undefined,
  segmentId: string,
  color: string,
  count: number,
  seedOffset = 0
): VideoFrame[] {
  const baseImg = visual?.thumbnailUrl ?? stageVideoImg;
  const positions = [
    '42% 16%',
    '46% 16%',
    '50% 16%',
    '54% 16%',
    '57% 16%',
    '52% 16%',
    '48% 16%',
    '44% 16%',
  ];
  const gallerySequence = [baseImg, faceMorphB, creatorPodcastImg, faceMorphA];
  const title = visual?.title ?? 'Studio Clip';

  return Array.from({ length: count }, (_, idx) => ({
    id: `${segmentId}-f-${idx}`,
    segmentId,
    clipTitle: title,
    color,
    imageUrl: visual?.videoUrl
      ? baseImg
      : gallerySequence[(Math.floor(idx / 3) + seedOffset) % gallerySequence.length],
    videoUrl: visual?.videoUrl ?? undefined,
    objectPos: positions[(idx + seedOffset) % positions.length],
  }));
}

function buildAudioSlices(
  voice: StudioRender | undefined,
  segmentId: string,
  color: string,
  count: number,
  seedOffset = 0
): AudioSlice[] {
  const sourceBars = voice?.bars ?? [
    28, 54, 76, 46, 88, 62, 92, 48, 78, 40, 84, 58, 70, 44, 80, 50,
  ];
  const title = voice?.title ?? 'Voice Track';

  return Array.from({ length: count }, (_, idx) => ({
    id: `${segmentId}-a-${idx}`,
    segmentId,
    clipTitle: title,
    color,
    bars: Array.from({ length: 8 }, (_, b) => {
      const sample = sourceBars[(idx * 3 + b + seedOffset) % sourceBars.length];
      return Math.max(20, Math.min(96, sample));
    }),
  }));
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `00:${String(s).padStart(2, '0')}`;
}

export const CreateStudioWorkspace: React.FC<CreateStudioWorkspaceProps> = ({
  voiceRenders,
  visualRenders,
  onSpendTokens,
}) => {
  const reduce = useReducedMotion();
  const [aspect, setAspect] = useState<AspectMode>('16:9');
  const [resolution, setResolution] = useState<'1080p' | '4K'>(
    () => loadStudioPreferences().defaultVideoResolution
  );
  const [activeTrack, setActiveTrack] = useState<ActiveTrack>('video');
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [viewportH, setViewportH] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 820
  );

  // Starts empty so user can upload/pick videos & audios cleanly, or load a sample in 1 click
  const [frames, setFrames] = useState<VideoFrame[]>([]);
  const [overlayFrames, setOverlayFrames] = useState<VideoFrame[]>([]);
  const [audioSlices, setAudioSlices] = useState<AudioSlice[]>([]);
  const [audioSlices2, setAudioSlices2] = useState<AudioSlice[]>([]);
  const [history, setHistory] = useState<EditorSnapshot[]>([]);

  const [wheelPos, setWheelPos] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [pendingDrop, setPendingDrop] = useState<PendingDropState | null>(null);

  const [mouthSynced, setMouthSynced] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);

  const [mediaOpen, setMediaOpen] = useState<boolean>(false);
  const [mediaTab, setMediaTab] = useState<'visual' | 'voice'>('visual');
  const [exporting, setExporting] = useState<boolean>(false);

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
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const uploadVideoRef = useRef<HTMLInputElement | null>(null);
  const uploadAudioRef = useRef<HTMLInputElement | null>(null);

  const isEmpty =
    frames.length === 0 &&
    overlayFrames.length === 0 &&
    audioSlices.length === 0 &&
    audioSlices2.length === 0;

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

  const panelW = isMobile ? 86 : 94;
  const cylinderR =
    Math.round(panelW / 2 / Math.tan(((STEP_DEG / 2) * Math.PI) / 180)) - 1;

  const maxPos = Math.max(
    0,
    Math.max(frames.length, overlayFrames.length, audioSlices.length, audioSlices2.length) - 1
  );
  const clampedPos = Math.max(0, Math.min(maxPos, wheelPos));
  const activeIndex = Math.round(clampedPos);

  const activeOverlayFrame = overlayFrames[activeIndex];
  const currentFrame =
    activeOverlayFrame ??
    frames[Math.min(activeIndex, Math.max(0, frames.length - 1))];
  const currentAudio =
    audioSlices[Math.min(activeIndex, Math.max(0, audioSlices.length - 1))];
  const currentAudio2 = audioSlices2[activeIndex];

  const getTrackItems = (track: ActiveTrack): Array<VideoFrame | AudioSlice> => {
    if (track === 'video') return frames;
    if (track === 'video2') return overlayFrames;
    if (track === 'audio') return audioSlices;
    return audioSlices2;
  };

  const activeTrackItems = getTrackItems(activeTrack);
  const activeSegments = useMemo(
    () => groupIntoSegments(activeTrackItems),
    [activeTrackItems]
  );
  const activeItem =
    activeTrackItems[Math.min(activeIndex, Math.max(0, activeTrackItems.length - 1))];
  const activeSegmentId = activeItem?.segmentId;
  const activeSegIdx = activeSegments.findIndex(
    (seg) => seg[0]?.segmentId === activeSegmentId
  );

  const canMoveLeft = activeSegIdx > 0;
  const canMoveRight = activeSegIdx >= 0 && activeSegIdx < activeSegments.length - 1;
  const canMerge = activeSegments.length > 1 && activeSegIdx >= 0;

  const computeSplitStarts = <T extends { segmentId: string }>(arr: T[]) => {
    const indices: number[] = [];
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].segmentId !== arr[i - 1].segmentId) indices.push(i);
    }
    return indices;
  };

  const v1Splits = useMemo(() => computeSplitStarts(frames), [frames]);
  const v2Splits = useMemo(() => computeSplitStarts(overlayFrames), [overlayFrames]);
  const a1Splits = useMemo(() => computeSplitStarts(audioSlices), [audioSlices]);
  const a2Splits = useMemo(() => computeSplitStarts(audioSlices2), [audioSlices2]);

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let last = performance.now();
    let pos = clampedPos;

    const tick = (now: number) => {
      const dt = (now - last) * 0.001;
      last = now;
      pos = Math.min(maxPos, pos + dt * 1.15);
      setWheelPos(pos);
      if (pos >= maxPos) {
        setPlaying(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, maxPos]);

  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || !currentFrame?.videoUrl) return;
    if (playing) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
      if (Number.isFinite(vid.duration) && vid.duration > 0 && maxPos > 0) {
        vid.currentTime = (clampedPos / maxPos) * vid.duration;
      }
    }
  }, [playing, clampedPos, maxPos, currentFrame?.videoUrl]);

  const pushHistory = () => {
    setHistory((prev) => [
      ...prev.slice(-12),
      { frames, overlayFrames, audioSlices, audioSlices2 },
    ]);
  };

  const handleUndo = () => {
    const last = history[history.length - 1];
    if (!last) return;
    setFrames(last.frames);
    setOverlayFrames(last.overlayFrames);
    setAudioSlices(last.audioSlices);
    setAudioSlices2(last.audioSlices2);
    setHistory((prev) => prev.slice(0, -1));
    toast('Undid last edit');
  };

  const handleLoadSampleProject = () => {
    videoColorIdxRef.current = 1;
    audioColorIdxRef.current = 1;
    setFrames(buildVideoFrames(visualRenders[0], 'vseg-1', CLIP_COLORS[0], 10, 0));
    setAudioSlices(buildAudioSlices(voiceRenders[0], 'aseg-1', CLIP_COLORS[0], 10, 0));
    setOverlayFrames([]);
    setAudioSlices2([]);
    setWheelPos(3);
    setActiveTrack('video');
    toast.success('Sample timeline loaded');
  };

  const updateTrack = (
    track: ActiveTrack,
    updater: <T extends { id: string; segmentId: string; color: string }>(arr: T[]) => T[]
  ) => {
    if (track === 'video') setFrames((prev) => updater(prev));
    else if (track === 'video2') setOverlayFrames((prev) => updater(prev));
    else if (track === 'audio') setAudioSlices((prev) => updater(prev));
    else setAudioSlices2((prev) => updater(prev));
  };

  const splitAt = (track: ActiveTrack, idx: number) => {
    setContextMenu(null);
    const items = getTrackItems(track);
    if (idx <= 0 || idx >= items.length) {
      toast('Slide to a middle frame to split');
      return;
    }
    const targetSeg = items[idx].segmentId;
    if (items[idx - 1].segmentId !== targetSeg) {
      toast('Already split right here');
      return;
    }
    pushHistory();
    const newSegId = `${track}-seg-${idCounterRef.current++}`;
    updateTrack(track, (prev) =>
      prev.map((item, i) =>
        i >= idx && item.segmentId === targetSeg ? { ...item, segmentId: newSegId } : item
      )
    );
    toast.success(`Split at ${formatTime(idx)}`);
  };

  const moveSegment = (track: ActiveTrack, segmentId: string, direction: -1 | 1) => {
    setContextMenu(null);
    const items = getTrackItems(track);
    const segs = groupIntoSegments(items);
    const idx = segs.findIndex((s) => s[0]?.segmentId === segmentId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= segs.length) return;

    pushHistory();
    updateTrack(track, (prev) => {
      const grouped = groupIntoSegments(prev);
      const [moved] = grouped.splice(idx, 1);
      grouped.splice(targetIdx, 0, moved);
      return grouped.flat();
    });
    toast.success(direction < 0 ? 'Moved clip earlier' : 'Moved clip later');
  };

  const applyPendingDrop = (targetTrack: ActiveTrack, targetIndex: number) => {
    if (!pendingDrop || pendingDrop.track !== targetTrack) return;
    pushHistory();

    updateTrack(targetTrack, (prev) => {
      const moving = prev.filter((item) => item.segmentId === pendingDrop.sourceSegmentId);
      if (moving.length === 0) return prev;
      const remaining = prev.filter((item) => item.segmentId !== pendingDrop.sourceSegmentId);
      const start = Math.max(0, Math.min(remaining.length, targetIndex));
      if (pendingDrop.mode === 'move') {
        return [...remaining.slice(0, start), ...moving, ...remaining.slice(start)];
      }
      return [
        ...remaining.slice(0, start),
        ...moving,
        ...remaining.slice(start + moving.length),
      ];
    });

    setWheelPos(targetIndex);
    toast.success(
      pendingDrop.mode === 'override'
        ? `Overrode ${targetTrack.toUpperCase()} at ${formatTime(targetIndex)}`
        : `Moved "${pendingDrop.sourceTitle}" to ${formatTime(targetIndex)}`
    );
    setPendingDrop(null);
  };

  const mergeSegment = (track: ActiveTrack, segmentId: string) => {
    setContextMenu(null);
    const items = getTrackItems(track);
    const segs = groupIntoSegments(items);
    const idx = segs.findIndex((s) => s[0]?.segmentId === segmentId);
    if (segs.length <= 1 || idx < 0) return;

    const neighborIdx = idx < segs.length - 1 ? idx + 1 : idx - 1;
    const keepSeg = segs[Math.min(idx, neighborIdx)];
    const absorbSeg = segs[Math.max(idx, neighborIdx)];
    const unifiedId = keepSeg[0].segmentId;
    const unifiedColor = keepSeg[0].color;
    const absorbedId = absorbSeg[0].segmentId;

    pushHistory();
    updateTrack(track, (prev) =>
      prev.map((item) =>
        item.segmentId === absorbedId
          ? { ...item, segmentId: unifiedId, color: unifiedColor }
          : item
      )
    );
    toast.success('Merged into one unified clip');
  };

  const deleteAt = (track: ActiveTrack, idx: number) => {
    setContextMenu(null);
    const items = getTrackItems(track);
    const target = items[idx];
    if (!target) return;
    pushHistory();
    updateTrack(track, (prev) => prev.filter((item) => item.id !== target.id));
    if (track === 'video2' && overlayFrames.length <= 1) setActiveTrack('video');
    if (track === 'audio2' && audioSlices2.length <= 1) setActiveTrack('audio');
    toast.success(`Deleted slice at ${formatTime(idx)}`);
  };

  const toggleAudioStopAt = (track: 'audio' | 'audio2', idx: number) => {
    setContextMenu(null);
    const items = track === 'audio' ? audioSlices : audioSlices2;
    const target = items[idx];
    if (!target) return;
    pushHistory();
    const nextStopped = !target.stopped;
    const setter = track === 'audio' ? setAudioSlices : setAudioSlices2;
    setter((prev) =>
      prev.map((a) => (a.id === target.id ? { ...a, stopped: nextStopped } : a))
    );
    toast(nextStopped ? `Muted audio at ${formatTime(idx)}` : `Resumed audio at ${formatTime(idx)}`);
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

    setActiveTrack(track);
    setWheelPos(idx);

    const menuW = 216;
    const menuH = 240;
    const x = Math.max(12, Math.min(window.innerWidth - menuW - 12, e.clientX - menuW / 2));
    const y = Math.max(68, Math.min(window.innerHeight - menuH - 16, e.clientY - menuH - 12));
    setContextMenu({ track, index: idx, x, y });
  };

  const handleAddVisual = (v: VisualRender, mode: 'append' | 'stack') => {
    pushHistory();
    const segId = `vseg-${idCounterRef.current++}`;
    const color = CLIP_COLORS[videoColorIdxRef.current++ % CLIP_COLORS.length];
    const newFrames = buildVideoFrames(
      v,
      segId,
      color,
      frames.length === 0 ? 10 : 6,
      idCounterRef.current
    );

    if (mode === 'stack' && frames.length > 0) {
      setOverlayFrames((prev) => [...prev, ...newFrames]);
      setActiveTrack('video2');
      setWheelPos(Math.max(0, overlayFrames.length));
      toast.success(`Stacked "${v.title}" as Video Layer 2`);
    } else {
      const insertAt = frames.length;
      setFrames((prev) => [...prev, ...newFrames]);
      setActiveTrack('video');
      setWheelPos(insertAt === 0 ? 2 : insertAt);
      toast.success(`Added "${v.title}" to video ribbon`);
    }
    setMouthSynced(false);
    setMediaOpen(false);
  };

  const handleAddVoice = (a: StudioRender, mode: 'stack' | 'append') => {
    pushHistory();
    const segId = `aseg-${idCounterRef.current++}`;
    const color = CLIP_COLORS[audioColorIdxRef.current++ % CLIP_COLORS.length];
    const newSlices = buildAudioSlices(
      a,
      segId,
      color,
      audioSlices.length === 0 ? 10 : 6,
      idCounterRef.current
    );

    if (mode === 'stack' && audioSlices.length > 0) {
      setAudioSlices2((prev) => [...prev, ...newSlices]);
      setActiveTrack('audio2');
      setWheelPos(Math.max(0, audioSlices2.length));
      toast.success(`Stacked "${a.title}" underneath Audio 1`);
    } else {
      const insertAt = audioSlices.length;
      setAudioSlices((prev) => [...prev, ...newSlices]);
      setActiveTrack('audio');
      setWheelPos(insertAt === 0 ? 2 : insertAt);
      toast.success(`Added "${a.title}" to audio ribbon`);
    }
    setMouthSynced(false);
    setMediaOpen(false);
  };

  const handleUploadVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    handleAddVisual(
      {
        id: `upload-v-${idCounterRef.current++}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        scope: 'body',
        durationSec: 6,
        resolution: '1080p',
        createdAt: 'Computer',
        thumbnailUrl: stageVideoImg,
        videoUrl: url,
      },
      'append'
    );
    e.target.value = '';

    // Upload directly to Cloudflare R2 (wonder-media) + register in Supabase Postgres
    uploadFileToR2(file, { kind: 'video', originStudio: 'create' })
      .then((asset) => {
        toast.success('Synced to Cloudflare R2', {
          description: `${asset.name} stored in wonder-media.`,
        });
      })
      .catch(() => {
        // Local blob preview still works offline/unauthenticated
      });
  };

  const handleUploadAudio = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    handleAddVoice(
      {
        id: `upload-a-${idCounterRef.current++}`,
        title: file.name.replace(/\.[^.]+$/, ''),
        voiceName: 'Computer Audio',
        mode: 'Convert',
        durationSec: 6,
        format: 'WAV 48kHz',
        createdAt: 'Computer',
        bars: Array.from({ length: 24 }, (_, idx) => 30 + ((idx * 37 + 19) % 64)),
      },
      audioSlices.length > 0 && audioSlices2.length === 0 ? 'stack' : 'append'
    );
    e.target.value = '';

    // Upload directly to Cloudflare R2 (wonder-media) + register in Supabase Postgres
    uploadFileToR2(file, { kind: 'audio', originStudio: 'create' })
      .then((asset) => {
        toast.success('Audio synced to Cloudflare R2', {
          description: `${asset.name} stored in wonder-media.`,
        });
      })
      .catch(() => {
        // Local audio slice still works offline/unauthenticated
      });
  };

  const exportCost = getExportTokenCost(resolution);

  const handleAiMouthSync = () => {
    if (onSpendTokens && !onSpendTokens(TOKEN_COSTS.createMouthSync, 'AI Mouth-Sync')) {
      return;
    }
    setSyncing(true);
    window.setTimeout(() => {
      setSyncing(false);
      setMouthSynced(true);
      toast.success('AI Mouth-Sync locked', {
        description: 'Aligned active audio ribbons to speaker mouth movement.',
      });
    }, 600);
  };

  const handleExport = () => {
    if (
      onSpendTokens &&
      !onSpendTokens(exportCost, `Export ${resolution}`)
    ) {
      return;
    }
    setExporting(true);
    window.setTimeout(() => {
      setExporting(false);
      toast.success('Combined master video exported', {
        description: `WONDER_${aspect.replace(':', 'x')}_${resolution}.mp4`,
      });
    }, 800);
  };

  // Viewport-adaptive monitor & stage proportions so nothing cuts off on compact laptops (e.g. 125%-150% DPI scaling)
  const isCompactH = !isMobile && viewportH < 770;
  const isUltraCompactH = !isMobile && viewportH < 675;

  const editingMonitorClass = isUltraCompactH
    ? aspect === '9:16'
      ? 'h-[138px] aspect-[9/16]'
      : aspect === '1:1'
        ? 'h-[134px] aspect-square'
        : 'h-[132px] aspect-[16/9]'
    : isCompactH
      ? aspect === '9:16'
        ? 'h-[168px] aspect-[9/16]'
        : aspect === '1:1'
          ? 'h-[162px] aspect-square'
          : 'h-[156px] aspect-[16/9]'
      : aspect === '9:16'
        ? 'h-[210px] sm:h-[206px] aspect-[9/16]'
        : aspect === '1:1'
          ? 'h-[200px] sm:h-[200px] aspect-square'
          : 'w-full max-w-[380px] sm:w-auto sm:h-[192px] sm:max-w-full aspect-[16/9]';

  // Full-stage cinematic preview when hitting Play (clears all editing chrome!)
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

  const v1Height = Math.round((hasV2 ? (isMobile ? 76 : 68) : isMobile ? 128 : 102) * compactScale);
  const v2Height = Math.round((isMobile ? 64 : 58) * compactScale);
  const a1Height = Math.round((hasA2 ? (isMobile ? 52 : 50) : isMobile ? 84 : 64) * compactScale);
  const a2Height = Math.round((isMobile ? 48 : 46) * compactScale);

  const v1Top = hasV2 ? '20%' : hasA2 ? '25%' : '32%';
  const v2Top = hasA2 ? '45%' : '54%';
  const a1Top = hasV2 ? (hasA2 ? '68%' : '80%') : hasA2 ? '63%' : '77%';
  const a2Top = hasV2 ? '88%' : '86%';

  const menuTargetItem = contextMenu
    ? getTrackItems(contextMenu.track)[contextMenu.index]
    : null;

  const isAudioSelected = activeTrack === 'audio' || activeTrack === 'audio2';
  const activeAudioStopped =
    activeTrack === 'audio' ? currentAudio?.stopped : currentAudio2?.stopped;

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

      {/* EMPTY STATE: Clean Upload & Pick Canvas before editing starts */}
      {isEmpty ? (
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
          </div>
        </motion.div>
      ) : playing ? (
        /* FULL-STAGE CLEAN PLAYBACK MODE (Clears all editing chrome while playing!) */
        <motion.div
          key="create-playing"
          initial={reduce ? false : { opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 py-2"
        >
          <div
            className={`relative rounded-2xl overflow-hidden bg-canvas-recessed border border-line shadow-studio-lg transition-all duration-300 ${playbackMonitorClass}`}
          >
            {currentFrame?.videoUrl ? (
              <video
                ref={videoElRef}
                src={currentFrame.videoUrl}
                muted
                playsInline
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <img
                src={currentFrame?.imageUrl ?? stageVideoImg}
                alt={`Playing ${formatTime(activeIndex)}`}
                style={{ objectPosition: currentFrame?.objectPos ?? '50% 16%' }}
                className="w-full h-full object-cover"
              />
            )}
          </div>

          {/* Minimal Floating Playback Bar */}
          <div className="flex items-center gap-3 px-4 py-2 rounded-full bg-white border border-line-strong shadow-pill">
            <button
              type="button"
              onClick={() => setPlaying(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
            >
              <Pause weight="fill" className="w-3.5 h-3.5" />
              <span>Pause &amp; Edit</span>
            </button>

            <span className="font-mono text-xs font-semibold text-ink tabular-nums">
              {formatTime(activeIndex)} / {formatTime(maxPos)}
            </span>

            {mouthSynced && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-ink-secondary">
                <Sparkle weight="fill" className="w-3 h-3 text-[#FFB36A]" />
                <span>Synced</span>
              </span>
            )}
          </div>
        </motion.div>
      ) : (
        /* EDITING MODE: Video pushed to top → Concave Stage in middle → Ample Bottom Controls */
        <>
          {/* 1. Single-Line Top Bar (Scroll-safe on narrow mobile widths) */}
          <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-line shrink-0 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1 shrink-0">
              {(['16:9', '9:16', '1:1'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspect(ratio)}
                  className={`px-2 sm:px-2.5 py-1 rounded-full font-mono text-[10px] sm:text-[11px] font-medium border whitespace-nowrap transition-colors ${
                    aspect === ratio
                      ? 'bg-ink text-white border-ink'
                      : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                data-wonder-target="create-add-media"
                onClick={() => {
                  setMediaTab('visual');
                  setMediaOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[11px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors"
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
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full border border-line-strong hover:border-ink bg-white text-[11px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors"
              >
                <Waveform weight="bold" className="w-3 h-3 shrink-0" />
                <span>Audio</span>
              </button>

              <button
                type="button"
                data-wonder-target="create-export-btn"
                disabled={exporting}
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-colors tactile-press"
              >
                <DownloadSimple weight="bold" className="w-3.5 h-3.5 shrink-0" />
                <span>{exporting ? 'Exporting...' : `Export · ${exportCost}t`}</span>
              </button>
            </div>
          </div>

          {/* 2. COMPACT PREVIEW PUSHED TO TOP (Zero Wasted Space Above, Zero Head Clipping!) */}
          <div className="shrink-0 flex items-center justify-center pt-0.5">
            <div
              className={`relative rounded-2xl overflow-hidden bg-canvas-recessed border border-line transition-all duration-300 ${editingMonitorClass}`}
            >
              {currentFrame?.videoUrl ? (
                <video
                  ref={videoElRef}
                  src={currentFrame.videoUrl}
                  muted
                  playsInline
                  className="w-full h-full object-cover object-top"
                />
              ) : (
                <img
                  src={currentFrame?.imageUrl ?? stageVideoImg}
                  alt={`Frame ${formatTime(activeIndex)}`}
                  style={{ objectPosition: currentFrame?.objectPos ?? '50% 16%' }}
                  className="w-full h-full object-cover transition-[object-position] duration-150"
                />
              )}
            </div>
          </div>

          {/* 3. Playback + Track + Timecode Strip */}
          <div className="flex items-center justify-between gap-2 px-0.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setWheelPos(0);
                }}
                aria-label="Restart"
                className="w-7 h-7 rounded-full border border-line-strong hover:border-ink text-ink flex items-center justify-center shrink-0 transition-colors"
              >
                <Rewind weight="fill" className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (clampedPos >= maxPos - 0.05) setWheelPos(0);
                  setPlaying(true);
                }}
                aria-label="Play fullscreen preview"
                title="Play full preview"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold shrink-0 transition-colors tactile-press"
              >
                <Play weight="fill" className="w-3 h-3" />
                <span>Play</span>
              </button>

              <div className="flex items-center gap-1 ml-0.5">
                {frames.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('video')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'video'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <FilmStrip weight="bold" className="w-3 h-3" />
                    <span>V1</span>
                  </button>
                )}

                {hasV2 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('video2')}
                    className={`px-2 py-0.5 rounded-full font-mono text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'video2'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    V2
                  </button>
                )}

                {audioSlices.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('audio')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'audio'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <Waveform weight="bold" className="w-3 h-3" />
                    <span>A1</span>
                  </button>
                )}

                {hasA2 && (
                  <button
                    type="button"
                    onClick={() => setActiveTrack('audio2')}
                    className={`px-2 py-0.5 rounded-full font-mono text-[10px] whitespace-nowrap transition-colors ${
                      activeTrack === 'audio2'
                        ? 'bg-ink text-white font-semibold'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    A2
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[11px] text-ink shrink-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeItem?.color ?? CLIP_COLORS[0] }}
              />
              <span className="font-semibold tabular-nums">
                {formatTime(activeIndex)} / {formatTime(maxPos)}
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
                  const next = dragRef.current.startPos - dx / sensitivity;
                  setWheelPos(Math.max(0, Math.min(maxPos, next)));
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
                  {/* V1: MAIN VIDEO */}
                  {frames.map((frame, idx) => {
                    const dist = idx - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = v1Splits.includes(idx);
                    const splitGapDeg = v1Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg = v1Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const isCenter = Math.abs(dist) < 0.45;
                    const fade = Math.max(0.25, 1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48);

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
                        } ${isCenter ? 'brightness-105' : 'brightness-[0.94] hover:brightness-100'}`}
                      >
                        <span
                          className="absolute top-0 inset-x-0 h-[3px] z-10"
                          style={{ backgroundColor: frame.color }}
                        />
                        <img
                          src={frame.imageUrl}
                          alt={`V1 ${formatTime(idx)}`}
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
                          {formatTime(idx)}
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

                  {/* V2: STACKED OVERLAY VIDEO */}
                  {overlayFrames.map((frame, idx) => {
                    const dist = idx - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = v2Splits.includes(idx);
                    const splitGapDeg = v2Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg = v2Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const fade = Math.max(0.25, 1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48);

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
                          alt={`V2 ${formatTime(idx)}`}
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

                  {/* A1: PRIMARY AUDIO */}
                  {audioSlices.map((slice, idx) => {
                    const dist = idx - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = a1Splits.includes(idx);
                    const splitGapDeg = a1Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg = a1Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const isCenter = Math.abs(dist) < 0.45;
                    const fade = Math.max(0.25, 1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48);

                    return (
                      <button
                        key={slice.id}
                        type="button"
                        onClick={(e) => {
                          if (dragRef.current.moved) return;
                          openClipMenu(e, 'audio', idx);
                        }}
                        onContextMenu={(e) => openClipMenu(e, 'audio', idx)}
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
                        className={`absolute overflow-hidden border-y border-r first:border-l flex items-center justify-center gap-[3.5px] px-2 transition-colors ${
                          slice.stopped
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
                        {slice.stopped ? (
                          <span className="w-full h-[2px] bg-ink/25 rounded-full" />
                        ) : (
                          slice.bars.map((h, bIdx) => (
                            <span
                              key={bIdx}
                              className="w-[3px] rounded-full"
                              style={{
                                backgroundColor: slice.color,
                                opacity: activeTrack === 'audio' || mouthSynced ? 0.92 : 0.6,
                                height: `${Math.max(8, Math.round(h * (hasA2 ? 0.3 : 0.42)))}px`,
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

                  {/* A2: STACKED SECOND AUDIO */}
                  {audioSlices2.map((slice, idx) => {
                    const dist = idx - clampedPos;
                    if (Math.abs(dist) > 4.6) return null;
                    const isSegStart = a2Splits.includes(idx);
                    const splitGapDeg = a2Splits.filter((s) => s <= idx).length * 3.4;
                    const activeSplitDeg = a2Splits.filter((s) => s <= clampedPos).length * 3.4;
                    const angleDeg = -(dist * STEP_DEG + (splitGapDeg - activeSplitDeg));
                    const isCenter = Math.abs(dist) < 0.45;
                    const fade = Math.max(0.25, 1 - Math.max(0, Math.abs(dist) - 3.0) * 0.48);

                    return (
                      <button
                        key={slice.id}
                        type="button"
                        onClick={(e) => {
                          if (dragRef.current.moved) return;
                          openClipMenu(e, 'audio2', idx);
                        }}
                        onContextMenu={(e) => openClipMenu(e, 'audio2', idx)}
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
                        className={`absolute overflow-hidden border-y border-r first:border-l flex items-center justify-center gap-[3.5px] px-2 transition-colors ${
                          slice.stopped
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
                        {slice.stopped ? (
                          <span className="w-full h-[2px] bg-ink/25 rounded-full" />
                        ) : (
                          slice.bars.map((h, bIdx) => (
                            <span
                              key={bIdx}
                              className="w-[3px] rounded-full"
                              style={{
                                backgroundColor: slice.color,
                                opacity: activeTrack === 'audio2' ? 0.92 : 0.65,
                                height: `${Math.max(8, Math.round(h * 0.3))}px`,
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
                </div>
              </div>
            </div>
          </div>

          {/* 5. AMPLE, ZERO-CUTOFF BOTTOM CONTROLS (Clean 2-Row Grid on Mobile, Wrapped Row on Desktop) */}
          <div className="pt-1.5 sm:pt-2 border-t border-line shrink-0">
            <div className="grid grid-cols-4 sm:flex sm:flex-wrap sm:items-center sm:justify-center gap-1.5 sm:gap-2">
              <button
                type="button"
                data-wonder-target="create-split-btn"
                onClick={() => splitAt(activeTrack, activeIndex)}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed text-ink transition-colors"
              >
                <Scissors weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Split
                </span>
              </button>

              <button
                type="button"
                data-wonder-target="create-move-btn"
                disabled={!canMoveLeft}
                onClick={() => activeSegmentId && moveSegment(activeTrack, activeSegmentId, -1)}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
              >
                <ArrowLeft weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Move ←
                </span>
              </button>

              <button
                type="button"
                disabled={!canMoveRight}
                onClick={() => activeSegmentId && moveSegment(activeTrack, activeSegmentId, 1)}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
              >
                <ArrowRight weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Move →
                </span>
              </button>

              <button
                type="button"
                data-wonder-target="create-merge-btn"
                disabled={!canMerge}
                onClick={() => activeSegmentId && mergeSegment(activeTrack, activeSegmentId)}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
              >
                <ArrowsInLineHorizontal weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Merge
                </span>
              </button>

              <button
                type="button"
                data-wonder-target="create-delete-btn"
                onClick={() => deleteAt(activeTrack, activeIndex)}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed text-ink transition-colors"
              >
                <Trash weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Delete
                </span>
              </button>

              <button
                type="button"
                disabled={history.length === 0}
                onClick={handleUndo}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed disabled:opacity-30 text-ink transition-colors"
              >
                <ArrowCounterClockwise weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  Undo
                </span>
              </button>

              {isAudioSelected ? (
                <button
                  type="button"
                  onClick={() =>
                    toggleAudioStopAt(activeTrack as 'audio' | 'audio2', activeIndex)
                  }
                  className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed text-ink transition-colors"
                >
                  {activeAudioStopped ? (
                    <SpeakerHigh weight="bold" className="w-4 h-4" />
                  ) : (
                    <SpeakerSlash weight="bold" className="w-4 h-4" />
                  )}
                  <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                    {activeAudioStopped ? 'Resume' : 'Mute'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setResolution((r) => (r === '1080p' ? '4K' : '1080p'))}
                  className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl hover:bg-canvas-recessed text-ink-secondary hover:text-ink transition-colors"
                >
                  <span className="font-mono text-xs font-bold leading-4">{resolution}</span>
                  <span className="text-[10.5px] font-medium leading-none whitespace-nowrap">
                    Quality
                  </span>
                </button>
              )}

              <button
                type="button"
                data-wonder-target="create-ai-btn"
                disabled={syncing}
                onClick={handleAiMouthSync}
                className={`flex flex-col items-center justify-center gap-1 px-2.5 py-2 rounded-xl transition-colors tactile-press ${
                  mouthSynced
                    ? 'bg-canvas-recessed text-ink border border-ink'
                    : 'bg-ink hover:bg-accent-hover text-white'
                }`}
              >
                <MagicWand weight="bold" className="w-4 h-4" />
                <span className="text-[10.5px] font-semibold leading-none whitespace-nowrap">
                  {syncing ? 'Syncing…' : mouthSynced ? 'Synced' : `AI Sync · ${TOKEN_COSTS.createMouthSync}t`}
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
          className="fixed z-50 w-[216px] rounded-2xl bg-white/98 backdrop-blur-xl border border-black/[0.1] shadow-studio-lg p-1.5 font-display"
        >
          <div className="px-2.5 py-1.5 border-b border-line flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: menuTargetItem.color }}
              />
              <span className="font-mono text-[10px] font-semibold text-ink truncate">
                {contextMenu.track.toUpperCase()} · {formatTime(contextMenu.index)}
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
            <span>Merge with Next</span>
          </button>

          {(contextMenu.track === 'audio' || contextMenu.track === 'audio2') && (
            <button
              type="button"
              onClick={() =>
                toggleAudioStopAt(contextMenu.track as 'audio' | 'audio2', contextMenu.index)
              }
              className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
            >
              <SpeakerSlash weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
              <span>
                {(menuTargetItem as AudioSlice).stopped
                  ? 'Resume Audio Here'
                  : 'Stop Audio Here'}
              </span>
            </button>
          )}

          <div className="my-1 border-t border-line" />

          <button
            type="button"
            onClick={() => deleteAt(contextMenu.track, contextMenu.index)}
            className="w-full px-2.5 py-2 rounded-xl hover:bg-canvas-recessed text-left text-xs font-medium text-ink flex items-center gap-2 transition-colors"
          >
            <Trash weight="bold" className="w-3.5 h-3.5 text-ink-secondary" />
            <span>Delete This Slice</span>
          </button>
        </motion.div>
      )}
      </AnimatePresence>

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
                  { id: 'visual', label: `Videos (${visualRenders.length})` },
                  { id: 'voice', label: `Audio (${voiceRenders.length})` },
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
              {mediaTab === 'visual' &&
                visualRenders.map((v) => (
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
                          {v.scope === 'body' ? 'Full Body' : 'Face'} · {v.resolution}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAddVisual(v, 'append')}
                        className="px-2.5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                      >
                        {frames.length === 0 ? 'Add' : '+ End'}
                      </button>
                      {frames.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleAddVisual(v, 'stack')}
                          className="px-2.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-ink text-[11px] font-medium whitespace-nowrap transition-colors"
                        >
                          Stack V2
                        </button>
                      )}
                    </div>
                  </div>
                ))}

              {mediaTab === 'voice' &&
                voiceRenders.map((a) => (
                  <div
                    key={a.id}
                    className="p-3 rounded-2xl border border-line flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-ink truncate">
                        {a.title}
                      </div>
                      <div className="text-[11px] text-ink-secondary">
                        {a.voiceName} · {a.durationSec}s
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {audioSlices.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleAddVoice(a, 'stack')}
                          className="px-2.5 py-1.5 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                        >
                          Stack A2
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAddVoice(a, 'append')}
                        className={`px-2.5 py-1.5 rounded-full text-[11px] whitespace-nowrap transition-colors ${
                          audioSlices.length === 0
                            ? 'bg-ink hover:bg-accent-hover text-white font-semibold'
                            : 'border border-line-strong hover:border-ink text-ink font-medium'
                        }`}
                      >
                        {audioSlices.length === 0 ? 'Add' : '+ End'}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
        </div>
      </StudioModalSheet>
    </div>
  );
};
