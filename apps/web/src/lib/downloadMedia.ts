/**
 * Downloads a remote or blob media URL directly to the user's device without
 * opening a new media-player tab (browsers ignore `download` on cross-origin
 * links, whereas same-origin `blob:` URLs always trigger a real file download).
 */
export function sanitizeDownloadFilename(rawName: string, fallbackExt: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = cleaned || 'WONDER_Export';
  const ext = fallbackExt.replace(/^\./, '').toLowerCase();
  if (ext && !base.toLowerCase().endsWith(`.${ext}`)) {
    return `${base}.${ext}`;
  }
  return base;
}

export function inferMediaExtension(
  url: string,
  fallback: 'mp4' | 'wav' | 'mp3' = 'wav'
): string {
  try {
    const pathname = new URL(url, window.location.origin).pathname.toLowerCase();
    const match = pathname.match(/\.([a-z0-9]{2,5})$/);
    if (match?.[1]) return match[1];
  } catch {
    // Ignore invalid URL syntax
  }
  return fallback;
}

export async function downloadMediaFile(url: string, filename: string): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 5000);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
