/**
 * WONDER Core Shared Types (v2.0 — Phase 1 Backend + Studio Integration)
 * Voice • Visual • Create
 */

export type StudioType = 'overview' | 'voice' | 'visual' | 'create';
export type PlanTier = 'starter' | 'creator' | 'studio';
export type AspectRatio = '16:9' | '9:16' | '1:1';
export type ExportResolution = '1080p' | '4K';

export interface UserProfile {
  id: string;
  email: string;
  displayName?: string;
  role?: string;
  languages: string[];
  goals: string[];
  tier: PlanTier;
  creditsRemaining: number;
  onboardingCompleted: boolean;
  createdAt: string;
}

export type AssetKind = 'audio' | 'video' | 'image';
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

export interface MediaAsset {
  id: string;
  userId: string;
  projectId?: string | null;
  name: string;
  kind: AssetKind;
  mimeType: string;
  r2Key: string;
  publicUrl?: string | null;
  sizeBytes: number;
  durationSeconds?: number | null;
  durationSec?: number | null;
  durationPending?: boolean;
  assetRevision?: number | string | null;
  outputMetadata?: MediaOutputMetadata | null;
  originStudio: StudioType;
  createdAt: string;
}

export interface VoiceProfile {
  id: string;
  userId?: string | null;
  name: string;
  accent: string;
  style: string;
  isCustom: boolean;
  consentVerified: boolean;
  referenceAssetId?: string | null;
  createdAt: string;
}

export interface TimelineClip {
  id: string;
  segmentId: string;
  assetId?: string;
  clipTitle: string;
  color: string;
  startSec: number;
  durationSec: number;
  stopped?: boolean;
  overlaid?: boolean;
}

export interface CreateTimelineState {
  aspectRatio: AspectRatio;
  resolution: ExportResolution;
  mouthSynced: boolean;
  videoLane1: TimelineClip[];
  videoLane2: TimelineClip[];
  audioLane1: TimelineClip[];
  audioLane2: TimelineClip[];
}

export type ProjectStatus = 'draft' | 'processing' | 'completed' | 'failed';

export interface StudioProject {
  id: string;
  userId: string;
  title: string;
  status: ProjectStatus;
  activeStudio: StudioType;
  timeline: CreateTimelineState;
  lastExportAssetId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type JobType =
  | 'voice_tts'
  | 'voice_clone'
  | 'voice_convert'
  | 'visual_face'
  | 'visual_body'
  | 'mouth_sync'
  | 'create_export';

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface InferenceJob {
  id: string;
  userId: string;
  projectId?: string | null;
  type: JobType;
  status: JobStatus;
  provider: 'mock' | 'modal' | 'fal' | 'ffmpeg';
  progressPercent: number;
  stepMessage?: string | null;
  inputPayload: Record<string, unknown>;
  outputAssetId?: string | null;
  outputR2Key?: string | null;
  outputUrl?: string | null;
  outputMetadata?: MediaOutputMetadata | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
}

// --- Shared API & Export Contract DTOs ---

export interface CaptionCueDto {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface PipPlacementDto {
  corner: PipCorner;
  scalePct: number;
}

export type V2LayoutMode = 'cutaway' | 'pip';
export type CanvasFitMode = 'fit' | 'fill' | 'blur';
export type CaptionStyle = 'pill' | 'outline' | 'minimal';

export interface ExportVideoSegmentDto {
  segmentId: string;
  title: string;
  color: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  assetRevision?: number | string | null;
  sourceDurationSec?: number;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  playbackRate?: number;
  transitionIn?: string | null;
  transitionDurationSec?: number;
  layoutMode?: V2LayoutMode;
  panY?: number;
  zoom?: number;
  colorLook?: string | null;
  fadeInSec?: number;
  fadeOutSec?: number;
  volume?: number;
  muted?: boolean;
  embedAudioMuted?: boolean;
  linkedAudioSegId?: string | null;
  linkGroupId?: string | null;
  isFreezeFrame?: boolean;
  freezeSpec?: FreezeFrameSpec | null;
}

export interface ExportAudioSegmentDto {
  segmentId: string;
  title: string;
  color: string;
  sourceUrl?: string | null;
  r2Key?: string | null;
  assetId?: string | null;
  assetRevision?: number | string | null;
  sourceDurationSec?: number;
  trimIn: number;
  trimOut: number;
  timelineStartSec: number;
  playbackRate?: number;
  volume: number;
  muted?: boolean;
  duckUnderA1?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  linkedAudioSegId?: string | null;
  linkGroupId?: string | null;
  audioRole?: AudioRole;
}

export interface ExportTimelineEdlDto {
  schemaVersion?: 1 | 2;
  projectFps?: number;
  aspectRatio: AspectRatio;
  resolution: ExportResolution;
  v2LayoutMode: V2LayoutMode;
  pipPlacement?: PipPlacementDto;
  canvasFitMode: CanvasFitMode;
  captionStyle: CaptionStyle;
  captionPosY: number;
  captionPosition?: string | number;
  v1Segments: ExportVideoSegmentDto[];
  v2Segments: ExportVideoSegmentDto[];
  a1Segments: ExportAudioSegmentDto[];
  a2Segments: ExportAudioSegmentDto[];
  burnCaptions: boolean;
  captions: CaptionCueDto[];
  shotDialogue?: ShotDialogueBinding[];
  derivedResults?: DerivedResultRef[];
  muteV1Audio?: boolean;
  v1MasterVolume?: number;
  videoR2Keys?: string[];
  audioR2Keys?: string[];
  videoAssetIds?: string[];
  audioAssetIds?: string[];
}

export interface AssetPlaybackUrlResponse {
  assetId: string;
  r2Key: string;
  downloadUrl: string;
  playbackUrl: string;
  expiresIn: number;
  expiresInSeconds?: number;
  name?: string;
  mimeType?: string;
  kind?: AssetKind;
  metadata?: MediaOutputMetadata & {
    sizeBytes?: number;
    mimeType?: string;
    kind?: AssetKind;
  };
}

export interface NormalizedAssetDto {
  id: string;
  userId: string;
  projectId?: string | null;
  name: string;
  kind: AssetKind;
  mimeType: string;
  r2Key: string;
  publicUrl?: string | null;
  downloadUrl?: string | null;
  sizeBytes: number;
  durationSeconds?: number | null;
  originStudio: StudioType;
  createdAt: string;
}

export interface ApiErrorDto {
  error: string;
  code?: string;
  requestId?: string;
  details?: string;
  issues?: unknown[];
  required?: number;
  available?: number;
  activeCount?: number;
  limit?: number;
}

