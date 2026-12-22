export type AspectMode = '16:9' | '9:16' | '1:1';

export type ActiveTrack = 'video' | 'video2' | 'audio' | 'audio2';

export type V2LayoutMode = 'cutaway' | 'pip';

export type SeamTransitionType = 'none' | 'dissolve' | 'fade_black' | 'fade_white';

export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type CanvasFitMode = 'fit' | 'fill' | 'blur';

export type ColorLookPreset = 'none' | 'warm' | 'mono' | 'vivid' | 'cinematic';

export type CaptionStylePreset = 'pill' | 'outline' | 'minimal';

export type AudioRole = 'dialogue' | 'background' | 'original' | 'sfx';

export interface MediaOutputMetadata {
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  sampleRate?: number | null;
  hasAudio?: boolean | null;
  hasVideo?: boolean | null;
  codec?: string | null;
  sizeBytes?: number | null;
  actualSpeaker?: string | null;
  actualMode?: string | null;
  provider?: string | null;
}

export interface FreezeFrameSpec {
  sourceAssetId?: string | null;
  sourceAssetRevision?: number | string | null;
  sourceFrame?: number;
  sourceTimeSec?: number;
  holdFrames?: number;
  holdDurationSec?: number;
}

export interface ShotDialogueBinding {
  videoClipId: string;
  selectedAudioClipId?: string | null;
  relativeOffsetSec?: number;
  sourceRangeStartSec?: number;
  sourceRangeEndSec?: number;
  language?: string;
  originalSoundPolicy?: 'replace' | 'keep' | 'mute';
}

export interface DerivedResultRef {
  id?: string;
  sourceClipIds: string[];
  sourceRevisions?: Record<string, number | string>;
  settingsRevision?: number | string;
  status?: 'pending' | 'processing' | 'completed' | 'failed' | 'stale';
  generatedAssetId?: string | null;
}

export interface OpenInCreateHandoff {
  handoffId: string;
  assetId: string;
  kind: 'audio' | 'video';
  title: string;
  r2Key?: string | null;
  playbackUrl?: string | null;
  thumbnailUrl?: string | null;
  durationSec: number | null;
  durationPending?: boolean;
  outputMetadata?: MediaOutputMetadata | null;
  placement?: 'playhead' | 'append';
}

export interface PipPlacement {
  corner: PipCorner;
  scalePct: number;
  xPct?: number;
  yPct?: number;
}

export interface CaptionCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface VideoSegmentSpec {
  segmentId: string;
  title: string;
  color: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  assetRevision?: number | string | null;
  sourceDurationSec: number;
  durationPending?: boolean;
  outputMetadata?: MediaOutputMetadata | null;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  layoutMode?: V2LayoutMode;
  transitionIn?: SeamTransitionType;
  transitionDurationSec?: number;
  playbackRate?: number;
  panY?: number;
  zoom?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  colorLook?: ColorLookPreset;
  volume?: number;
  muted?: boolean;
  embedAudioMuted?: boolean;
  linkedAudioSegId?: string | null;
  linkGroupId?: string | null;
  isFreezeFrame?: boolean;
  freezeSpec?: FreezeFrameSpec | null;
  thumbnails: string[];
}

export interface AudioSegmentSpec {
  segmentId: string;
  title: string;
  color: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  assetRevision?: number | string | null;
  sourceDurationSec: number;
  durationPending?: boolean;
  outputMetadata?: MediaOutputMetadata | null;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  volume: number;
  muted?: boolean;
  duckUnderA1?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  playbackRate?: number;
  linkedAudioSegId?: string | null;
  linkGroupId?: string | null;
  audioRole?: AudioRole;
  waveformPeaks: number[];
}

export interface ExportTimelineEdl {
  schemaVersion?: 1 | 2;
  projectFps?: number;
  aspectRatio: AspectMode;
  resolution: '1080p' | '4K';
  v2LayoutMode: V2LayoutMode;
  pipPlacement?: PipPlacement;
  v1Segments: Array<Omit<VideoSegmentSpec, 'thumbnails'>>;
  v2Segments: Array<Omit<VideoSegmentSpec, 'thumbnails'>>;
  a1Segments: Array<Omit<AudioSegmentSpec, 'waveformPeaks'>>;
  a2Segments: Array<Omit<AudioSegmentSpec, 'waveformPeaks'>>;
  burnCaptions: boolean;
  captions: CaptionCue[];
  canvasFitMode?: CanvasFitMode;
  captionStyle?: CaptionStylePreset;
  captionPosY?: number;
  captionPosition?: string | number;
  shotDialogue?: ShotDialogueBinding[];
  derivedResults?: DerivedResultRef[];
  v1MasterVolume?: number;
  muteV1Audio?: boolean;
}

export type MergeRejectCode =
  | 'NOT_ENOUGH_CLIPS'
  | 'SEGMENT_NOT_FOUND'
  | 'FREEZE_FRAME_UNSUPPORTED'
  | 'DIFFERENT_SOURCE'
  | 'NON_CONTIGUOUS_SOURCE_RANGE'
  | 'TIMELINE_GAP'
  | 'DIFFERENT_SPEED'
  | 'INCOMPATIBLE_TRANSITION'
  | 'INCOMPATIBLE_EFFECTS'
  | 'INCOMPATIBLE_AUDIO'
  | 'INCOMPATIBLE_LINK'
  | 'SOURCE_DURATION_MISMATCH';

export interface MergeableSegment {
  segmentId: string;
  title?: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  sourceDurationSec: number;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  playbackRate?: number;
  layoutMode?: V2LayoutMode;
  transitionIn?: SeamTransitionType;
  transitionDurationSec?: number;
  panY?: number;
  zoom?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  colorLook?: ColorLookPreset;
  linkedAudioSegId?: string | null;
  isFreezeFrame?: boolean;
  volume?: number;
  muted?: boolean;
  duckUnderA1?: boolean;
  waveformPeaks?: number[];
}

export type MergeSegmentResult<T> =
  | { ok: true; segments: T[] }
  | { ok: false; code: MergeRejectCode; reason: string };

const CONTIGUITY_EPSILON_SEC = 0.05;
const FLOAT_EPSILON = 0.001;

function safeRate(rate?: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return 1;
  return Math.max(0.25, Math.min(4, rate));
}

function normalizeIdentityToken(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isFreezeFrameSegment(seg: {
  segmentId?: string | null;
  title?: string | null;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  isFreezeFrame?: boolean;
}): boolean {
  if (seg.isFreezeFrame === true) return true;
  const id = typeof seg.segmentId === 'string' ? seg.segmentId : '';
  if (id.startsWith('vfreeze-')) return true;
  const hasSource = Boolean(
    normalizeIdentityToken(seg.r2Key) ||
      normalizeIdentityToken(seg.assetId) ||
      normalizeIdentityToken(seg.sourceUrl)
  );
  if (!hasSource && typeof seg.title === 'string' && seg.title.includes('· Freeze')) {
    return true;
  }
  return false;
}

function hasCompatibleImmutableAsset(a: MergeableSegment, b: MergeableSegment): boolean {
  const assetA = normalizeIdentityToken(a.assetId);
  const assetB = normalizeIdentityToken(b.assetId);
  const keyA = normalizeIdentityToken(a.r2Key);
  const keyB = normalizeIdentityToken(b.r2Key);
  const urlA = normalizeIdentityToken(a.sourceUrl);
  const urlB = normalizeIdentityToken(b.sourceUrl);

  const hasAnyA = Boolean(assetA || keyA || urlA);
  const hasAnyB = Boolean(assetB || keyB || urlB);
  if (!hasAnyA || !hasAnyB) return false;

  // If both provide an identifier kind, they must agree strictly.
  if (assetA || assetB) {
    if (!assetA || !assetB || assetA !== assetB) return false;
  }
  if (keyA || keyB) {
    if (!keyA || !keyB || keyA !== keyB) return false;
  }
  if (assetA || keyA) {
    if (urlA && urlB && urlA !== urlB) return false;
    return true;
  }
  return Boolean(urlA && urlB && urlA === urlB);
}

/**
 * Pure C02 merge guard: only joins touching ranges of the same immutable asset
 * with equal speed/rate and compatible effects, gains, links, and transition state.
 * Preserves real sourceDurationSec without inflating it.
 */
export function mergeAdjacentSegments<T extends MergeableSegment>(
  list: T[],
  segmentId: string,
  options?: { layoutFn?: (items: T[]) => T[] }
): MergeSegmentResult<T> {
  if (list.length <= 1) {
    return {
      ok: false,
      code: 'NOT_ENOUGH_CLIPS',
      reason: 'Need at least two adjacent clips on this track to merge.',
    };
  }

  const idx = list.findIndex((s) => s.segmentId === segmentId);
  if (idx < 0) {
    return {
      ok: false,
      code: 'SEGMENT_NOT_FOUND',
      reason: 'Selected clip could not be found on this track.',
    };
  }

  const firstIdx = idx < list.length - 1 ? idx : idx - 1;
  const a = list[firstIdx];
  const b = list[firstIdx + 1];
  const labelA = a.title ? `"${a.title}"` : a.segmentId;
  const labelB = b.title ? `"${b.title}"` : b.segmentId;

  if (isFreezeFrameSegment(a) || isFreezeFrameSegment(b)) {
    return {
      ok: false,
      code: 'FREEZE_FRAME_UNSUPPORTED',
      reason: `Cannot merge freeze frame hold with ${labelA} / ${labelB}. Remove or keep freeze holds separate.`,
    };
  }

  if (!hasCompatibleImmutableAsset(a, b)) {
    return {
      ok: false,
      code: 'DIFFERENT_SOURCE',
      reason: `Cannot merge ${labelA} and ${labelB} because they do not come from the same immutable source asset.`,
    };
  }

  const rateA = safeRate(a.playbackRate);
  const rateB = safeRate(b.playbackRate);
  if (Math.abs(rateA - rateB) > FLOAT_EPSILON) {
    return {
      ok: false,
      code: 'DIFFERENT_SPEED',
      reason: `Cannot merge ${labelA} (${rateA}x) and ${labelB} (${rateB}x) because their playback speeds differ.`,
    };
  }

  if (Math.abs(b.trimIn - a.trimOut) > CONTIGUITY_EPSILON_SEC) {
    return {
      ok: false,
      code: 'NON_CONTIGUOUS_SOURCE_RANGE',
      reason: `Cannot merge ${labelA} (ends at ${a.trimOut.toFixed(2)}s) and ${labelB} (starts at ${b.trimIn.toFixed(2)}s) because their source ranges are not contiguous.`,
    };
  }

  const aTimelineEnd = a.timelineStartSec + Math.max(0, a.trimOut - a.trimIn) / rateA;
  if (Math.abs(b.timelineStartSec - aTimelineEnd) > CONTIGUITY_EPSILON_SEC) {
    return {
      ok: false,
      code: 'TIMELINE_GAP',
      reason: `Cannot merge ${labelA} and ${labelB} because there is a gap or overlap between them on the timeline.`,
    };
  }

  const transitionB = b.transitionIn ?? 'none';
  if (transitionB !== 'none') {
    return {
      ok: false,
      code: 'INCOMPATIBLE_TRANSITION',
      reason: `Cannot merge ${labelA} and ${labelB} because ${labelB} has a "${transitionB}" transition between them.`,
    };
  }

  if (
    Math.abs((a.volume ?? 1) - (b.volume ?? 1)) > FLOAT_EPSILON ||
    Boolean(a.muted) !== Boolean(b.muted) ||
    Boolean(a.duckUnderA1) !== Boolean(b.duckUnderA1)
  ) {
    return {
      ok: false,
      code: 'INCOMPATIBLE_AUDIO',
      reason: `Cannot merge ${labelA} and ${labelB} because their volume, mute, or ducking settings differ.`,
    };
  }

  if (
    (a.layoutMode ?? 'cutaway') !== (b.layoutMode ?? 'cutaway') ||
    Math.abs((a.panY ?? 50) - (b.panY ?? 50)) > FLOAT_EPSILON ||
    Math.abs((a.zoom ?? 1) - (b.zoom ?? 1)) > FLOAT_EPSILON ||
    (a.colorLook ?? 'none') !== (b.colorLook ?? 'none') ||
    (a.fadeOutSec ?? 0) > 0.01 ||
    (b.fadeInSec ?? 0) > 0.01
  ) {
    return {
      ok: false,
      code: 'INCOMPATIBLE_EFFECTS',
      reason: `Cannot merge ${labelA} and ${labelB} because their framing, color look, layout, or interior fades differ.`,
    };
  }

  if ((a.linkedAudioSegId ?? null) !== (b.linkedAudioSegId ?? null)) {
    return {
      ok: false,
      code: 'INCOMPATIBLE_LINK',
      reason: `Cannot merge ${labelA} and ${labelB} because their linked audio assignments differ.`,
    };
  }

  const realSourceDurationSec = Math.min(a.sourceDurationSec, b.sourceDurationSec);
  if (b.trimOut > realSourceDurationSec + CONTIGUITY_EPSILON_SEC) {
    return {
      ok: false,
      code: 'SOURCE_DURATION_MISMATCH',
      reason: `Cannot merge ${labelA} and ${labelB} because the combined range exceeds the real source duration (${realSourceDurationSec.toFixed(2)}s).`,
    };
  }

  const unified: T = {
    ...a,
    sourceDurationSec: a.sourceDurationSec,
    trimIn: a.trimIn,
    trimOut: Number(Math.min(a.sourceDurationSec, b.trimOut).toFixed(4)),
    ...(b.fadeOutSec !== undefined ? { fadeOutSec: b.fadeOutSec } : {}),
    ...(Array.isArray(a.waveformPeaks) && Array.isArray(b.waveformPeaks)
      ? { waveformPeaks: [...a.waveformPeaks, ...b.waveformPeaks] }
      : {}),
  };

  const next = [...list];
  next.splice(firstIdx, 2, unified);
  return {
    ok: true,
    segments: options?.layoutFn ? options.layoutFn(next) : next,
  };
}

export type ExportValidationCode =
  | 'INCOMPLETE_UPLOAD'
  | 'UNSUPPORTED_FREEZE_FRAME'
  | 'MISSING_SOURCE'
  | 'INVALID_TRIM_RANGE'
  | 'NARRATION_EXCEEDS_PICTURE';

export type ExportRecoveryAction =
  | 'retry'
  | 'relink'
  | 'remove'
  | 'trim_to_picture'
  | 'extend_picture';

export interface ExportValidationIssue {
  code: ExportValidationCode;
  track: 'v1' | 'v2' | 'a1' | 'a2';
  segmentId: string;
  title: string;
  message: string;
  recoveryActions: ExportRecoveryAction[];
  pictureEndSec?: number;
  narrationEndSec?: number;
}

export interface ExportValidationResult {
  ok: boolean;
  hasCloudMedia: boolean;
  pictureEndSec: number;
  narrationEndSec: number;
  issues: ExportValidationIssue[];
}

export interface ValidatableSegment {
  segmentId: string;
  title?: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  sourceDurationSec?: number;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  playbackRate?: number;
  muted?: boolean;
  isFreezeFrame?: boolean;
}

const DEFAULT_NARRATION_TOLERANCE_SEC = 0.1;

function defaultHasCloudMedia(seg: {
  r2Key?: string | null;
  assetId?: string | null;
  sourceUrl?: string | null;
}): boolean {
  const url = normalizeIdentityToken(seg.sourceUrl);
  const isRemote = Boolean(url && /^https?:\/\//i.test(url));
  return Boolean(
    normalizeIdentityToken(seg.r2Key) || normalizeIdentityToken(seg.assetId) || isRemote
  );
}

function segmentEndSec(seg: ValidatableSegment): number {
  const rate = safeRate(seg.playbackRate);
  return seg.timelineStartSec + Math.max(0, (seg.trimOut - seg.trimIn) / rate);
}

/**
 * Pure pre-dispatch export validator (C03, C05).
 * Runs BEFORE filtering cloud segments or charging tokens.
 */
export function validateExportTimeline(
  input: {
    v1Segments: ValidatableSegment[];
    v2Segments: ValidatableSegment[];
    a1Segments: ValidatableSegment[];
    a2Segments: ValidatableSegment[];
  },
  options?: {
    hasCloudMediaFn?: (seg: ValidatableSegment) => boolean;
    requireCloudMedia?: boolean;
    narrationToleranceSec?: number;
  }
): ExportValidationResult {
  const hasCloud = options?.hasCloudMediaFn ?? defaultHasCloudMedia;
  const requireCloud = options?.requireCloudMedia ?? false;
  const tolerance = options?.narrationToleranceSec ?? DEFAULT_NARRATION_TOLERANCE_SEC;

  const requiredTracks: Array<{ track: 'v1' | 'v2' | 'a1' | 'a2'; segments: ValidatableSegment[] }> = [
    { track: 'v1', segments: input.v1Segments },
    { track: 'v2', segments: input.v2Segments },
    { track: 'a1', segments: input.a1Segments.filter((s) => !s.muted) },
    { track: 'a2', segments: input.a2Segments.filter((s) => !s.muted) },
  ];

  const allRequired = requiredTracks.flatMap(({ track, segments }) =>
    segments.map((seg) => ({ track, seg }))
  );
  const anyCloud = allRequired.some(({ seg }) => hasCloud(seg));
  const shouldEnforceMissingSources = requireCloud || anyCloud;

  const issues: ExportValidationIssue[] = [];

  for (const { track, seg } of allRequired) {
    const title = (seg.title ?? '').trim() || seg.segmentId;
    const isCloud = hasCloud(seg);

    if (seg.sourceUrl?.startsWith('blob:') && !isCloud) {
      issues.push({
        code: 'INCOMPLETE_UPLOAD',
        track,
        segmentId: seg.segmentId,
        title,
        message: `"${title}" did not finish uploading to cloud storage. Retry upload, relink the file, or remove it before exporting.`,
        recoveryActions: ['retry', 'relink', 'remove'],
      });
      continue;
    }

    if (isFreezeFrameSegment(seg)) {
      issues.push({
        code: 'UNSUPPORTED_FREEZE_FRAME',
        track,
        segmentId: seg.segmentId,
        title,
        message: `"${title}" is a thumbnail-only freeze frame hold, which cannot be exported accurately yet. Remove or relink it as a real video clip before exporting.`,
        recoveryActions: ['remove', 'relink'],
      });
      continue;
    }

    if (shouldEnforceMissingSources && !isCloud) {
      issues.push({
        code: 'MISSING_SOURCE',
        track,
        segmentId: seg.segmentId,
        title,
        message: `"${title}" is missing a cloud media source. Retry upload, relink the clip, or remove it before exporting.`,
        recoveryActions: ['retry', 'relink', 'remove'],
      });
      continue;
    }

    if (!Number.isFinite(seg.trimIn) || !Number.isFinite(seg.trimOut) || seg.trimOut <= seg.trimIn) {
      issues.push({
        code: 'INVALID_TRIM_RANGE',
        track,
        segmentId: seg.segmentId,
        title,
        message: `"${title}" has an invalid trim range (${seg.trimIn}s to ${seg.trimOut}s). Adjust trim bounds or remove the clip.`,
        recoveryActions: ['relink', 'remove'],
      });
    }
  }

  const pictureSegs = input.v1Segments.length > 0 ? input.v1Segments : input.v2Segments;
  const pictureEndSec = Number(
    pictureSegs.reduce((max, s) => Math.max(max, segmentEndSec(s)), 0).toFixed(3)
  );
  const unmutedAudioEntries = [
    ...input.a1Segments.filter((s) => !s.muted).map((seg) => ({ track: 'a1' as const, seg })),
    ...input.a2Segments.filter((s) => !s.muted).map((seg) => ({ track: 'a2' as const, seg })),
  ];
  const narrationEndSec = Number(
    unmutedAudioEntries.reduce((max, entry) => Math.max(max, segmentEndSec(entry.seg)), 0).toFixed(3)
  );

  if (
    shouldEnforceMissingSources &&
    pictureSegs.length > 0 &&
    unmutedAudioEntries.length > 0 &&
    narrationEndSec > pictureEndSec + tolerance
  ) {
    const offending = unmutedAudioEntries.filter(
      (entry) => segmentEndSec(entry.seg) > pictureEndSec + tolerance
    );
    const primary = offending[0];
    const primaryTitle = (primary.seg.title ?? '').trim() || primary.seg.segmentId;
    issues.push({
      code: 'NARRATION_EXCEEDS_PICTURE',
      track: primary.track,
      segmentId: primary.seg.segmentId,
      title: primaryTitle,
      message: `Narration "${primaryTitle}" ends at ${narrationEndSec.toFixed(2)}s, but the picture ends at ${pictureEndSec.toFixed(2)}s. Extend the picture, trim the audio to ${pictureEndSec.toFixed(2)}s, or remove the clip before exporting.`,
      recoveryActions: ['trim_to_picture', 'extend_picture', 'remove'],
      pictureEndSec,
      narrationEndSec,
    });
  }

  return {
    ok: issues.length === 0,
    hasCloudMedia: anyCloud,
    pictureEndSec,
    narrationEndSec,
    issues,
  };
}

function normalizeGainValue(raw: unknown, fallback = 1): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  if (num < 0) return 0;
  const scaled = num > 2.5 ? num / 100 : num;
  return Math.min(2, scaled);
}

/**
 * Standardize on `v1MasterVolume` (C06). Read legacy `v1Volume` ONLY when
 * `v1MasterVolume` is absent (undefined or null). Preserve 0 and mute.
 */
export function resolveV1MasterVolume(payload: {
  v1MasterVolume?: unknown;
  v1Volume?: unknown;
  muteV1Audio?: unknown;
}): number {
  if (payload.muteV1Audio === true) return 0;
  if (payload.v1MasterVolume !== undefined && payload.v1MasterVolume !== null) {
    return normalizeGainValue(payload.v1MasterVolume, 1);
  }
  if (payload.v1Volume !== undefined && payload.v1Volume !== null) {
    return normalizeGainValue(payload.v1Volume, 1);
  }
  return 1;
}

export interface SerializeDraftToExportInput {
  aspectRatio: AspectMode;
  resolution: '1080p' | '4K';
  projectFps?: number;
  v2LayoutMode: V2LayoutMode;
  pipPlacement?: PipPlacement;
  canvasFitMode: CanvasFitMode;
  captionStyle: CaptionStylePreset;
  captionPosY: number;
  captionPosition?: string | number;
  v1Segments: VideoSegmentSpec[];
  v2Segments: VideoSegmentSpec[];
  a1Segments: AudioSegmentSpec[];
  a2Segments: AudioSegmentSpec[];
  burnCaptions: boolean;
  captions: CaptionCue[];
  v1Muted?: boolean;
  v1MasterVolume?: number;
  /** @deprecated Read-only fallback when `v1MasterVolume` is absent; never emitted. */
  v1Volume?: number;
  a1MasterVolume?: number;
  a2MasterVolume?: number;
  autoDuckA2?: boolean;
  shotDialogue?: ShotDialogueBinding[];
  derivedResults?: DerivedResultRef[];
}

function remoteOnlyUrl(url?: string | null): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('blob:')) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

/**
 * Single explicit pure serializer from editable draft state to the v2 export EDL contract.
 * Preserves all supported M2/edit fields, never emits legacy `v1Volume`, and strips
 * editor-only `thumbnails`, `waveformPeaks`, and ephemeral `blob:` URLs.
 */
export function serializeDraftToExportRequest(
  input: SerializeDraftToExportInput
): ExportTimelineEdl {
  const safeProjectFps =
    typeof input.projectFps === 'number' && Number.isFinite(input.projectFps) && input.projectFps > 0
      ? input.projectFps
      : 30;
  const resolvedV1Volume = resolveV1MasterVolume({
    v1MasterVolume: input.v1MasterVolume,
    v1Volume: input.v1Volume,
    muteV1Audio: input.v1Muted,
  });
  const muteV1Audio = Boolean(input.v1Muted) || resolvedV1Volume <= 0;
  const a1Master =
    typeof input.a1MasterVolume === 'number' && Number.isFinite(input.a1MasterVolume)
      ? Math.max(0, Math.min(2, input.a1MasterVolume))
      : 1;
  const a2Master =
    typeof input.a2MasterVolume === 'number' && Number.isFinite(input.a2MasterVolume)
      ? Math.max(0, Math.min(2, input.a2MasterVolume))
      : 1;

  const mapVideo = (seg: VideoSegmentSpec): Omit<VideoSegmentSpec, 'thumbnails'> => {
    const out: Omit<VideoSegmentSpec, 'thumbnails'> = {
      segmentId: seg.segmentId,
      title: seg.title,
      color: seg.color,
      sourceUrl: remoteOnlyUrl(seg.sourceUrl),
      r2Key: seg.r2Key ?? null,
      assetId: seg.assetId ?? null,
      sourceDurationSec: seg.sourceDurationSec,
      trimIn: seg.trimIn,
      trimOut: seg.trimOut,
      timelineStartSec: seg.timelineStartSec,
      layoutMode: seg.layoutMode ?? input.v2LayoutMode,
      transitionIn: seg.transitionIn ?? 'none',
      transitionDurationSec: seg.transitionDurationSec ?? 0.4,
      playbackRate: safeRate(seg.playbackRate),
      panY: seg.panY ?? 50,
      zoom: seg.zoom ?? 1,
      fadeInSec: seg.fadeInSec ?? 0,
      fadeOutSec: seg.fadeOutSec ?? 0,
      colorLook: seg.colorLook ?? 'none',
      linkedAudioSegId: seg.linkedAudioSegId ?? null,
      ...(seg.assetRevision !== undefined ? { assetRevision: seg.assetRevision } : {}),
      ...(seg.linkGroupId !== undefined ? { linkGroupId: seg.linkGroupId } : {}),
      ...(seg.embedAudioMuted !== undefined ? { embedAudioMuted: Boolean(seg.embedAudioMuted) } : {}),
      ...(seg.volume !== undefined ? { volume: seg.volume } : {}),
      ...(seg.muted !== undefined ? { muted: Boolean(seg.muted) } : {}),
      ...(seg.isFreezeFrame ? { isFreezeFrame: true } : {}),
      ...(seg.freezeSpec !== undefined ? { freezeSpec: seg.freezeSpec } : {}),
    };
    return out;
  };

  const mapAudio = (
    seg: AudioSegmentSpec,
    masterVol: number,
    isA2: boolean
  ): Omit<AudioSegmentSpec, 'waveformPeaks'> => {
    const duckVal =
      typeof input.autoDuckA2 === 'boolean' && isA2
        ? input.autoDuckA2 && seg.duckUnderA1 !== false
        : Boolean(seg.duckUnderA1);
    return {
      segmentId: seg.segmentId,
      title: seg.title,
      color: seg.color,
      sourceUrl: remoteOnlyUrl(seg.sourceUrl),
      r2Key: seg.r2Key ?? null,
      assetId: seg.assetId ?? null,
      sourceDurationSec: seg.sourceDurationSec,
      trimIn: seg.trimIn,
      trimOut: seg.trimOut,
      timelineStartSec: seg.timelineStartSec,
      volume: Number(Math.max(0, Math.min(2, seg.volume * masterVol)).toFixed(3)),
      muted: Boolean(seg.muted),
      duckUnderA1: isA2 ? duckVal : Boolean(seg.duckUnderA1),
      fadeInSec: seg.fadeInSec ?? 0,
      fadeOutSec: seg.fadeOutSec ?? 0,
      playbackRate: safeRate(seg.playbackRate),
      ...(seg.assetRevision !== undefined ? { assetRevision: seg.assetRevision } : {}),
      ...(seg.linkedAudioSegId !== undefined ? { linkedAudioSegId: seg.linkedAudioSegId } : {}),
      ...(seg.linkGroupId !== undefined ? { linkGroupId: seg.linkGroupId } : {}),
      ...(seg.audioRole !== undefined ? { audioRole: seg.audioRole } : {}),
    };
  };

  return {
    schemaVersion: 2,
    projectFps: safeProjectFps,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    v2LayoutMode: input.v2LayoutMode,
    ...(input.pipPlacement ? { pipPlacement: input.pipPlacement } : {}),
    canvasFitMode: input.canvasFitMode,
    captionStyle: input.captionStyle,
    captionPosY: input.captionPosY,
    captionPosition: input.captionPosition ?? input.captionPosY,
    v1Segments: input.v1Segments.map(mapVideo),
    v2Segments: input.v2Segments.map(mapVideo),
    a1Segments: input.a1Segments.map((s) => mapAudio(s, a1Master, false)),
    a2Segments: input.a2Segments.map((s) => mapAudio(s, a2Master, true)),
    burnCaptions: Boolean(input.burnCaptions && input.captions.length > 0),
    captions: input.burnCaptions ? input.captions.map((c) => ({ ...c })) : [],
    ...(input.shotDialogue !== undefined ? { shotDialogue: input.shotDialogue } : {}),
    ...(input.derivedResults !== undefined ? { derivedResults: input.derivedResults } : {}),
    muteV1Audio,
    v1MasterVolume: muteV1Audio ? 0 : Number(resolvedV1Volume.toFixed(3)),
  };
}

/**
 * Pure one-shot handoff deduplication helper. Ensures an exact `handoffId` is consumed
 * at most once even across remounts or duplicate triggers.
 */
export function consumeHandoffOnce(
  handoff: OpenInCreateHandoff | null | undefined,
  consumedIds: ReadonlyArray<string>
): {
  consumed: boolean;
  nextConsumedIds: string[];
  handoff: OpenInCreateHandoff | null;
} {
  if (!handoff || !handoff.handoffId || !handoff.assetId) {
    return { consumed: false, nextConsumedIds: [...consumedIds], handoff: null };
  }
  if (consumedIds.includes(handoff.handoffId)) {
    return { consumed: false, nextConsumedIds: [...consumedIds], handoff: null };
  }
  return {
    consumed: true,
    nextConsumedIds: [...consumedIds, handoff.handoffId].slice(-100),
    handoff,
  };
}
