import { getScopedStorageKey } from '@/lib/accountStorage';

export interface StudioPreferences {
  defaultAudioFormat: 'WAV 48kHz' | 'MP3 320k';
  defaultVideoResolution: '1080p' | '4K';
  defaultControlPresetId: 'exact-me' | 'podcast' | 'hype-ad' | 'calm-story';
}

const SETTINGS_STORAGE_BASE = 'wonder_studio_preferences_v2';
export const HIDDEN_PRESETS_STORAGE_KEY = 'wonder_hidden_preset_voices_v2';

export const DEFAULT_STUDIO_PREFERENCES: StudioPreferences = {
  defaultAudioFormat: 'WAV 48kHz',
  defaultVideoResolution: '1080p',
  defaultControlPresetId: 'exact-me',
};

export function loadStudioPreferences(): StudioPreferences {
  try {
    const raw = window.localStorage.getItem(getScopedStorageKey(SETTINGS_STORAGE_BASE));
    if (!raw) return DEFAULT_STUDIO_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<StudioPreferences>;
    return {
      defaultAudioFormat:
        parsed.defaultAudioFormat === 'MP3 320k' ? 'MP3 320k' : 'WAV 48kHz',
      defaultVideoResolution:
        parsed.defaultVideoResolution === '4K' ? '4K' : '1080p',
      defaultControlPresetId:
        parsed.defaultControlPresetId === 'podcast' ||
        parsed.defaultControlPresetId === 'hype-ad' ||
        parsed.defaultControlPresetId === 'calm-story'
          ? parsed.defaultControlPresetId
          : 'exact-me',
    };
  } catch {
    return DEFAULT_STUDIO_PREFERENCES;
  }
}

export function saveStudioPreferences(next: StudioPreferences): void {
  try {
    window.localStorage.setItem(getScopedStorageKey(SETTINGS_STORAGE_BASE), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}
