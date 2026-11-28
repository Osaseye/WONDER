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
  bars: number[];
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
    bars: [26, 48, 72, 58, 86, 64, 92, 52, 78, 44, 84, 62, 74, 46, 80, 56, 68, 42, 76, 50, 64, 38, 54, 30],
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
