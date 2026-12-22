import stageVideoImg from '@/assets/stage-video.jpg';
import type { MediaOutputMetadata } from '@/lib/createTimelineTypes';

export interface StudioVoice {
  id: string;
  name: string;
  accent: string;
  gender?: 'Male' | 'Female';
  style: string;
  isCustom?: boolean;
  isSaving?: boolean;
}

export interface StudioRender {
  id: string;
  title: string;
  voiceName: string;
  mode: 'TTS' | 'Clone' | 'Convert';
  /** Measured duration in seconds (0 when pending; never a hardcoded estimate). */
  durationSec: number;
  measuredDurationSec?: number | null;
  durationPending?: boolean;
  format: 'WAV 48kHz' | 'MP3 320k';
  createdAt: string;
  scriptText?: string;
  audioUrl?: string | null;
  r2Key?: string | null;
  outputR2Key?: string | null;
  assetId?: string | null;
  outputMetadata?: MediaOutputMetadata | null;
  bars: number[];
}

export interface VisualRender {
  id: string;
  title: string;
  scope: 'face' | 'body';
  durationSec: number | null;
  durationPending?: boolean;
  resolution: '720p' | '1080p' | '4K';
  createdAt: string;
  thumbnailUrl: string;
  videoUrl?: string | null;
  r2Key?: string | null;
  outputR2Key?: string | null;
  assetId?: string | null;
  outputMetadata?: MediaOutputMetadata | null;
}

export interface OnboardingProfile {
  role?: string;
  goals?: string[];
  languages?: string[];
  tone?: string;
  consentAcceptedAt?: string;
  hasVoiceSample?: boolean;
  uploadedFileName?: string | null;
}

export const STARTER_VOICES: StudioVoice[] = [
  {
    id: 'tunde-ng',
    name: 'Tunde',
    accent: 'Nigerian',
    gender: 'Male',
    style: 'Male · Warm Narration',
  },
  {
    id: 'clara-us',
    name: 'Clara',
    accent: 'American',
    gender: 'Female',
    style: 'Female · Studio Broadcast',
  },
  {
    id: 'oliver-uk',
    name: 'Oliver',
    accent: 'British',
    gender: 'Male',
    style: 'Male · Crisp Documentary',
  },
  {
    id: 'zuri-za',
    name: 'Zuri',
    accent: 'South African',
    gender: 'Female',
    style: 'Female · Expressive Story',
  },
  {
    id: 'isla-au',
    name: 'Isla',
    accent: 'Australian',
    gender: 'Female',
    style: 'Female · Calm Editorial',
  },
];

export const INITIAL_RENDERS: StudioRender[] = [];

export const INITIAL_VISUAL_RENDERS: VisualRender[] = [
  {
    id: 'visual-1',
    title: 'Gallery_Performance_Face',
    scope: 'face',
    durationSec: null,
    durationPending: true,
    resolution: '720p',
    createdAt: 'Sample',
    thumbnailUrl: stageVideoImg,
    videoUrl: null,
  },
];

export function loadOnboardingProfile(): OnboardingProfile {
  try {
    const raw = window.localStorage.getItem('wonder_onboarding_profile');
    if (!raw) return {};
    return JSON.parse(raw) as OnboardingProfile;
  } catch {
    return {};
  }
}
