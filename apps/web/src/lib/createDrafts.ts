import type {
  AspectMode,
  AudioSegmentSpec,
  CanvasFitMode,
  CaptionCue,
  CaptionStylePreset,
  PipPlacement,
  V2LayoutMode,
  VideoSegmentSpec,
} from '@/lib/createTimelineTypes';

export interface StudioProjectDraft {
  id: string;
  cloudProjectId?: string | null;
  title: string;
  updatedAt: string;
  aspect: AspectMode;
  resolution: '1080p' | '4K';
  canvasFitMode: CanvasFitMode;
  v2LayoutMode: V2LayoutMode;
  pipPlacement: PipPlacement;
  v1Segments: VideoSegmentSpec[];
  v2Segments: VideoSegmentSpec[];
  a1Segments: AudioSegmentSpec[];
  a2Segments: AudioSegmentSpec[];
  captions: CaptionCue[];
  burnCaptions: boolean;
  captionStyle: CaptionStylePreset;
  captionPosY: number;
  v1Muted: boolean;
  v1MasterVolume: number;
  a1MasterVolume: number;
  a2MasterVolume: number;
  autoDuckA2: boolean;
  mouthSynced: boolean;
  durationSec: number;
  clipCount: number;
  thumbnailUrl?: string | null;
}

const STORAGE_KEY = 'wonder_create_drafts_v1';

function sanitizeSegmentForStorage<T extends { sourceUrl?: string | null }>(seg: T): T {
  // Never persist ephemeral browser blob: URLs across reloads
  if (seg.sourceUrl && seg.sourceUrl.startsWith('blob:')) {
    return { ...seg, sourceUrl: null };
  }
  return seg;
}

function sanitizeVideoForStorage(seg: VideoSegmentSpec): VideoSegmentSpec {
  const clean = sanitizeSegmentForStorage(seg);
  // Keep at most 4 thumbnails per segment to stay well within localStorage quota
  const safeThumbs = (clean.thumbnails ?? [])
    .filter((t) => typeof t === 'string' && !t.startsWith('blob:'))
    .slice(0, 4);
  return {
    ...clean,
    thumbnails: safeThumbs,
  };
}

export function createDraftId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `draft-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `draft-${Math.random().toString(36).slice(2, 12)}`;
}

export function loadCreateDrafts(): StudioProjectDraft[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as StudioProjectDraft[])
      .filter((d) => d && typeof d.id === 'string' && typeof d.title === 'string')
      .sort((a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0'));
  } catch {
    return [];
  }
}

function persistDrafts(drafts: StudioProjectDraft[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts.slice(0, 20)));
  } catch {
    // If localStorage is near quota, trim thumbnail arrays further and retry once
    try {
      const compact = drafts.slice(0, 12).map((d) => ({
        ...d,
        thumbnailUrl: d.thumbnailUrl?.startsWith('data:') ? null : d.thumbnailUrl,
        v1Segments: d.v1Segments.map((s) => ({ ...s, thumbnails: [] })),
        v2Segments: d.v2Segments.map((s) => ({ ...s, thumbnails: [] })),
      }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota failure gracefully
    }
  }
}

export function saveCreateDraft(draft: StudioProjectDraft): StudioProjectDraft[] {
  const sanitized: StudioProjectDraft = {
    ...draft,
    title: draft.title.trim() || 'Untitled Project',
    updatedAt: new Date().toISOString(),
    v1Segments: draft.v1Segments.map(sanitizeVideoForStorage),
    v2Segments: draft.v2Segments.map(sanitizeVideoForStorage),
    a1Segments: draft.a1Segments.map(sanitizeSegmentForStorage),
    a2Segments: draft.a2Segments.map(sanitizeSegmentForStorage),
    thumbnailUrl:
      draft.thumbnailUrl && !draft.thumbnailUrl.startsWith('blob:')
        ? draft.thumbnailUrl
        : null,
  };
  const existing = loadCreateDrafts().filter((d) => d.id !== sanitized.id);
  const next = [sanitized, ...existing];
  persistDrafts(next);
  return next;
}

export function renameCreateDraft(draftId: string, nextTitle: string): StudioProjectDraft[] {
  const cleanTitle = nextTitle.trim();
  if (!cleanTitle) return loadCreateDrafts();
  const next = loadCreateDrafts().map((d) =>
    d.id === draftId ? { ...d, title: cleanTitle, updatedAt: new Date().toISOString() } : d
  );
  persistDrafts(next);
  return next;
}

export function deleteCreateDraft(draftId: string): StudioProjectDraft[] {
  const next = loadCreateDrafts().filter((d) => d.id !== draftId);
  persistDrafts(next);
  return next;
}

export function formatDraftSavedTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Saved';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
