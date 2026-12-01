import stageVideoImg from '@/assets/stage-video.jpg';

export interface StudioVoice {
  id: string;
  name: string;
  accent: string;
  style: string;
  isCustom?: boolean;
}

export interface StudioRender {
  id: string;
  title: string;
  voiceName: string;
  mode: 'TTS' | 'Clone' | 'Convert';
  durationSec: number;
  format: 'WAV 48kHz' | 'MP3 320k';
  createdAt: string;
  scriptText?: string;
  audioUrl?: string | null;
  bars: number[];
}

export interface VisualRender {
  id: string;
  title: string;
  scope: 'face' | 'body';
  durationSec: number;
  resolution: '1080p' | '4K';
  createdAt: string;
  thumbnailUrl: string;
  videoUrl?: string | null;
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
    accent: 'Nigerian English',
    style: 'Warm Narration',
  },
  {
    id: 'amara-ng',
    name: 'Amara',
    accent: 'Nigerian English',
    style: 'Conversational',
  },
  {
    id: 'kemi-pidgin',
    name: 'Kemi',
    accent: 'Pidgin',
    style: 'Expressive Studio',
  },
  {
    id: 'david-uk',
    name: 'David',
    accent: 'British',
    style: 'Documentary',
  },
  {
    id: 'clara-us',
    name: 'Clara',
    accent: 'American',
    style: 'Broadcast',
  },
];

export const INITIAL_RENDERS: StudioRender[] = [
  {
    id: 'render-1',
    title: 'Welcome_Intro_Master',
    voiceName: 'Tunde',
    mode: 'TTS',
    durationSec: 14,
    format: 'WAV 48kHz',
    createdAt: 'Just now',
    scriptText:
      'Welcome to WONDER. Transform the way you sound, look, and create with studio-grade AI.',
    bars: [26, 48, 72, 58, 86, 64, 92, 52, 78, 44, 84, 62, 74, 46, 80, 56, 68, 42, 76, 50, 64, 38, 54, 30],
  },
];

export const INITIAL_VISUAL_RENDERS: VisualRender[] = [
  {
    id: 'visual-1',
    title: 'Gallery_Performance_Face',
    scope: 'face',
    durationSec: 16,
    resolution: '1080p',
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
