let activeScope = 'guest';

const SCOPED_KEY_PREFIXES = [
  'wonder_create_drafts_v2',
  'wonder_studio_preferences_v2',
  'wonder_hidden_preset_voices_v2',
  'wonder_onboarding_profile_v2',
];

const LEGACY_UNSCOPED_KEYS = [
  'wonder_create_drafts_v1',
  'wonder_studio_preferences',
  'wonder_hidden_preset_voices',
  'wonder_onboarding_profile',
];

export function setActiveAccountScope(userId: string | null | undefined): string {
  const clean = typeof userId === 'string' && userId.trim().length > 0 ? userId.trim() : 'guest';
  activeScope = clean;
  return activeScope;
}

export function getActiveAccountScope(): string {
  return activeScope;
}

export function getScopedStorageKey(baseKey: string, explicitScope?: string): string {
  const scope = explicitScope?.trim() || activeScope || 'guest';
  return `${baseKey}::${scope}`;
}

export function clearActiveAccountCaches(): void {
  if (typeof window === 'undefined') return;
  try {
    const scope = activeScope || 'guest';
    for (const prefix of SCOPED_KEY_PREFIXES) {
      window.localStorage.removeItem(`${prefix}::${scope}`);
    }
    for (const legacy of LEGACY_UNSCOPED_KEYS) {
      window.localStorage.removeItem(legacy);
    }
  } catch {
    // Ignore storage access errors
  }
  activeScope = 'guest';
}
