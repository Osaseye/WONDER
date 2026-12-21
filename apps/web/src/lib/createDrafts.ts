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
import { wonderApi } from '@/services/api';
import { getActiveAccountScope, getScopedStorageKey } from '@/lib/accountStorage';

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

const STORAGE_KEY_BASE = 'wonder_create_drafts_v2';

function getDraftStorageKey(): string {
  return getScopedStorageKey(STORAGE_KEY_BASE);
}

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
    const raw = window.localStorage.getItem(getDraftStorageKey());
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
  const key = getDraftStorageKey();
  try {
    window.localStorage.setItem(key, JSON.stringify(drafts.slice(0, 20)));
  } catch {
    // If localStorage is near quota, trim thumbnail arrays further and retry once
    try {
      const compact = drafts.slice(0, 12).map((d) => ({
        ...d,
        thumbnailUrl: d.thumbnailUrl?.startsWith('data:') ? null : d.thumbnailUrl,
        v1Segments: d.v1Segments.map((s) => ({ ...s, thumbnails: [] })),
        v2Segments: d.v2Segments.map((s) => ({ ...s, thumbnails: [] })),
      }));
      window.localStorage.setItem(key, JSON.stringify(compact));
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

function buildSanitizedDraft(draft: StudioProjectDraft): StudioProjectDraft {
  return {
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
}

/**
 * Pull saved Creative Studio drafts from Supabase `projects` table and merge with local cache
 * so drafts follow the user across desktop and mobile.
 */
export async function syncDraftsFromCloud(): Promise<StudioProjectDraft[]> {
  const local = loadCreateDrafts();
  // Never sync cloud projects into a guest session
  if (getActiveAccountScope() === 'guest') return local;
  try {
    const res = await wonderApi.listProjects();
    const remoteDrafts: StudioProjectDraft[] = [];

    for (const proj of res.projects ?? []) {
      const tl = proj.timeline as { createDraftV1?: StudioProjectDraft } | null | undefined;
      if (tl && tl.createDraftV1 && typeof tl.createDraftV1 === 'object') {
        const d = tl.createDraftV1;
        remoteDrafts.push({
          ...d,
          id: d.id || `cloud-${proj.id}`,
          cloudProjectId: proj.id,
          title: proj.title || d.title || 'Untitled Project',
          updatedAt: proj.updated_at || d.updatedAt || new Date().toISOString(),
        });
      }
    }

    // Account-scoped cache only holds this signed-in user's unsynced local drafts
    const mergedByKey = new Map<string, StudioProjectDraft>();
    for (const d of local) {
      mergedByKey.set(d.cloudProjectId || d.id, d);
    }
    for (const rd of remoteDrafts) {
      const key = rd.cloudProjectId || rd.id;
      const existing = mergedByKey.get(key);
      if (!existing || Date.parse(rd.updatedAt || '0') >= Date.parse(existing.updatedAt || '0')) {
        mergedByKey.set(key, rd);
      }
    }

    const merged = Array.from(mergedByKey.values()).sort(
      (a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0')
    );
    persistDrafts(merged);
    return merged;
  } catch {
    return local;
  }
}

export async function saveCreateDraftCloud(
  draft: StudioProjectDraft
): Promise<{ drafts: StudioProjectDraft[]; cloudProjectId: string | null; synced: boolean }> {
  const sanitized = buildSanitizedDraft(draft);
  let nextLocal = saveCreateDraft(sanitized);

  try {
    let cloudId = sanitized.cloudProjectId ?? null;
    if (cloudId) {
      await wonderApi.updateProject(cloudId, {
        title: sanitized.title,
        timeline: { createDraftV1: sanitized },
      });
    } else {
      const created = await wonderApi.createProject({
        title: sanitized.title,
        timeline: { createDraftV1: sanitized },
      });
      cloudId = created.project?.id ?? null;
    }

    if (cloudId) {
      const withCloud: StudioProjectDraft = { ...sanitized, cloudProjectId: cloudId };
      nextLocal = saveCreateDraft(withCloud);
      return { drafts: nextLocal, cloudProjectId: cloudId, synced: true };
    }
  } catch {
    // Keep local draft saved even when offline
  }

  return { drafts: nextLocal, cloudProjectId: sanitized.cloudProjectId ?? null, synced: false };
}

export async function renameCreateDraftCloud(
  draftId: string,
  nextTitle: string
): Promise<StudioProjectDraft[]> {
  const cleanTitle = nextTitle.trim();
  if (!cleanTitle) return loadCreateDrafts();
  const target = loadCreateDrafts().find((d) => d.id === draftId);
  const next = renameCreateDraft(draftId, cleanTitle);

  if (target?.cloudProjectId) {
    try {
      const updated = next.find((d) => d.id === draftId);
      await wonderApi.updateProject(target.cloudProjectId, {
        title: cleanTitle,
        ...(updated ? { timeline: { createDraftV1: updated } } : {}),
      });
    } catch {
      // Local rename still succeeded
    }
  }
  return next;
}

export async function deleteCreateDraftCloud(draftId: string): Promise<StudioProjectDraft[]> {
  const target = loadCreateDrafts().find((d) => d.id === draftId);
  const next = deleteCreateDraft(draftId);
  if (target?.cloudProjectId) {
    try {
      await wonderApi.deleteProject(target.cloudProjectId);
    } catch {
      // Ignore network failure on remote delete
    }
  }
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
