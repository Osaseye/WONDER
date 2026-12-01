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
  outputUrl?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
}
