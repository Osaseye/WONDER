/**
 * WONDER Core Shared Types (v1.1 Blueprint)
 * Voice • Visual • Create
 */

// 1. Creative Pillars and Studios
export type StudioType = 'overview' | 'voice' | 'visual' | 'create';

export interface StudioInfo {
  id: StudioType;
  label: string;
  tagline: string;
  isAvailable: boolean;
  accentColor: string;
}

// 2. Project Models (One Project, Three Studios)
export type ProjectStatus = 'draft' | 'processing' | 'completed' | 'failed';

export interface ProjectAsset {
  id: string;
  projectId: string;
  name: string;
  type: 'audio' | 'video' | 'image' | 'text';
  url: string;
  sizeBytes: number;
  durationSeconds?: number;
  originStudio: StudioType;
  createdAt: string;
}

export interface ProjectOutput {
  id: string;
  projectId: string;
  operationId: string;
  studio: StudioType;
  name: string;
  mediaType: 'audio' | 'image' | 'video';
  url: string;
  thumbnailUrl?: string;
  provenance: {
    sourceAssetIds: string[];
    watermarked: boolean;
    c2paSigned: boolean;
  };
  createdAt: string;
}

export interface Project {
  id: string;
  userId: string;
  title: string;
  description?: string;
  coverUrl?: string;
  status: ProjectStatus;
  primaryStudio: StudioType;
  activeStudio: StudioType;
  assetsCount: number;
  lastEditedAt: string;
  createdAt: string;
}

// 3. Inference & Job Queue
export type JobType = 'voice_tts' | 'voice_conversion' | 'face_transform' | 'motion_transform' | 'video_render';
export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface JobProgress {
  jobId: string;
  projectId: string;
  status: JobStatus;
  progressPercent: number;
  stepMessage?: string;
  error?: string;
  resultUrl?: string;
}

// 4. Credits & Billing
export interface CreditBalance {
  userId: string;
  availableCredits: number;
  tier: 'free' | 'creator' | 'pro' | 'studio';
}

export interface CreditTransaction {
  id: string;
  userId: string;
  amount: number;
  type: 'deduction' | 'refund' | 'topup' | 'subscription_grant';
  reason: string;
  jobId?: string;
  timestamp: string;
}

