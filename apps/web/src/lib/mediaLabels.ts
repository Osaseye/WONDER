const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LEADING_TS_PATTERN = /^\d{9,14}[-_]/;
const LONG_HASH_PATTERN = /^[a-z0-9]{16,}$/i;
const MACHINE_TOKEN_PATTERN = /^(?:v\d{4,}|vid|aud|clip|media|file)[-_]?[a-z0-9]{8,}$/i;

/**
 * Turns raw uploaded filenames (UUIDs, Unix timestamps, TikTok/camera hashes)
 * into clean, human-readable labels suitable for toasts, clip badges, and UI.
 */
export function formatHumanMediaName(
  rawName: string | null | undefined,
  fallback = 'Studio Clip'
): string {
  if (!rawName || typeof rawName !== 'string') return fallback;

  // Strip path segments and file extension
  const base = rawName.split(/[\\/]/).pop() ?? rawName;
  const withoutExt = base.replace(/\.[^.]{1,6}$/, '').trim();
  if (!withoutExt) return fallback;

  // Strip leading Unix timestamp prefixes (e.g. "1796583321-...")
  const strippedTs = withoutExt.replace(LEADING_TS_PATTERN, '').trim();
  const candidate = strippedTs || withoutExt;

  // Reject raw UUIDs, pure digits, or opaque machine hashes
  if (
    UUID_PATTERN.test(candidate) ||
    /^\d+$/.test(candidate) ||
    LONG_HASH_PATTERN.test(candidate) ||
    MACHINE_TOKEN_PATTERN.test(candidate)
  ) {
    return fallback;
  }

  // Replace separators with clean spaces and collapse whitespace
  const readable = candidate
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!readable || readable.length < 2) return fallback;
  return readable.length > 36 ? `${readable.slice(0, 35).trim()}…` : readable;
}
