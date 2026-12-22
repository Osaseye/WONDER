import {
  resolveV1MasterVolume,
  type AspectMode,
  type AudioSegmentSpec,
  type CanvasFitMode,
  type CaptionCue,
  type CaptionStylePreset,
  type DerivedResultRef,
  type PipPlacement,
  type ShotDialogueBinding,
  type V2LayoutMode,
  type VideoSegmentSpec,
} from './createTimelineTypes';
import { getActiveAccountScope, getScopedStorageKey } from './accountStorage';

export interface StudioProjectDraft {
  id: string;
  draftVersion?: 1 | 2;
  projectFps?: number;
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
  shotDialogue?: ShotDialogueBinding[];
  derivedResults?: DerivedResultRef[];
  consumedHandoffIds?: string[];
  durationSec: number;
  clipCount: number;
  thumbnailUrl?: string | null;
}

const DEFAULT_PIP_PLACEMENT: PipPlacement = { corner: 'bottom-right', scalePct: 30 };

/**
 * Pure non-destructive loader for legacy v1 and versioned v2 Create Studio drafts.
 * - Never mutates the raw input object or rewrites storage on read.
 * - Preserves mix settings (including explicit `v1MasterVolume: 0`, reading legacy `v1Volume` only if absent).
 * - Never infers a specific speaker from an ambiguous lane or a per-shot sync binding from legacy `mouthSynced`.
 */
export function normalizeDraftForLoad(
  raw: unknown,
  cloudMeta?: { id?: string; cloudProjectId?: string | null; title?: string; updatedAt?: string }
): StudioProjectDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawId = typeof r.id === 'string' && r.id.trim() ? r.id : cloudMeta?.id;
  if (!rawId) return null;

  const hasVolumeInput =
    r.v1MasterVolume !== undefined ||
    r.v1Volume !== undefined ||
    r.v1Muted !== undefined ||
    r.muteV1Audio !== undefined;
  const v1MasterVolume = hasVolumeInput
    ? resolveV1MasterVolume({
        v1MasterVolume: r.v1MasterVolume,
        v1Volume: r.v1Volume,
        muteV1Audio: r.muteV1Audio,
      })
    : 0.85;

  const rawPip = r.pipPlacement && typeof r.pipPlacement === 'object'
    ? (r.pipPlacement as Partial<PipPlacement>)
    : null;
  const pipPlacement: PipPlacement = rawPip
    ? {
        corner:
          rawPip.corner === 'top-left' ||
          rawPip.corner === 'top-right' ||
          rawPip.corner === 'bottom-left' ||
          rawPip.corner === 'bottom-right'
            ? rawPip.corner
            : DEFAULT_PIP_PLACEMENT.corner,
        scalePct:
          typeof rawPip.scalePct === 'number' && Number.isFinite(rawPip.scalePct)
            ? rawPip.scalePct
            : DEFAULT_PIP_PLACEMENT.scalePct,
        ...(typeof rawPip.xPct === 'number' ? { xPct: rawPip.xPct } : {}),
        ...(typeof rawPip.yPct === 'number' ? { yPct: rawPip.yPct } : {}),
      }
    : { ...DEFAULT_PIP_PLACEMENT };

  const copySegList = <T>(val: unknown): T[] =>
    Array.isArray(val) ? val.map((item) => ({ ...(item as T) })) : [];

  const draftVersion: 1 | 2 = r.draftVersion === 2 ? 2 : 1;
  const projectFps =
    typeof r.projectFps === 'number' && Number.isFinite(r.projectFps) && r.projectFps > 0
      ? r.projectFps
      : 30;

  return {
    id: rawId,
    draftVersion,
    projectFps,
    cloudProjectId:
      cloudMeta?.cloudProjectId !== undefined
        ? cloudMeta.cloudProjectId
        : typeof r.cloudProjectId === 'string'
          ? r.cloudProjectId
          : null,
    title:
      (typeof cloudMeta?.title === 'string' && cloudMeta.title.trim()) ||
      (typeof r.title === 'string' && r.title.trim()) ||
      'Untitled Project',
    updatedAt:
      (typeof cloudMeta?.updatedAt === 'string' && cloudMeta.updatedAt) ||
      (typeof r.updatedAt === 'string' && r.updatedAt) ||
      new Date(0).toISOString(),
    aspect: r.aspect === '9:16' || r.aspect === '1:1' || r.aspect === '16:9' ? r.aspect : '16:9',
    resolution: r.resolution === '4K' ? '4K' : '1080p',
    canvasFitMode:
      r.canvasFitMode === 'fill' || r.canvasFitMode === 'blur' ? r.canvasFitMode : 'fit',
    v2LayoutMode: r.v2LayoutMode === 'pip' ? 'pip' : 'cutaway',
    pipPlacement,
    v1Segments: copySegList<VideoSegmentSpec>(r.v1Segments),
    v2Segments: copySegList<VideoSegmentSpec>(r.v2Segments),
    a1Segments: copySegList<AudioSegmentSpec>(r.a1Segments),
    a2Segments: copySegList<AudioSegmentSpec>(r.a2Segments),
    captions: copySegList<CaptionCue>(r.captions),
    burnCaptions: Boolean(r.burnCaptions),
    captionStyle:
      r.captionStyle === 'outline' || r.captionStyle === 'minimal' ? r.captionStyle : 'pill',
    captionPosY:
      typeof r.captionPosY === 'number' && Number.isFinite(r.captionPosY) ? r.captionPosY : 84,
    v1Muted: Boolean(r.v1Muted ?? r.muteV1Audio),
    v1MasterVolume,
    a1MasterVolume:
      typeof r.a1MasterVolume === 'number' && Number.isFinite(r.a1MasterVolume)
        ? r.a1MasterVolume
        : 1,
    a2MasterVolume:
      typeof r.a2MasterVolume === 'number' && Number.isFinite(r.a2MasterVolume)
        ? r.a2MasterVolume
        : 0.6,
    autoDuckA2: r.autoDuckA2 !== false,
    mouthSynced: Boolean(r.mouthSynced),
    // Never infer per-shot dialogue bindings from legacy `mouthSynced` boolean or ambiguous lanes
    shotDialogue: Array.isArray(r.shotDialogue)
      ? r.shotDialogue.map((b) => ({ ...(b as ShotDialogueBinding) }))
      : [],
    derivedResults: Array.isArray(r.derivedResults)
      ? r.derivedResults.map((d) => ({ ...(d as DerivedResultRef) }))
      : [],
    consumedHandoffIds: Array.isArray(r.consumedHandoffIds)
      ? r.consumedHandoffIds.filter((id): id is string => typeof id === 'string')
      : [],
    durationSec:
      typeof r.durationSec === 'number' && Number.isFinite(r.durationSec) ? r.durationSec : 0,
    clipCount:
      typeof r.clipCount === 'number' && Number.isFinite(r.clipCount) ? r.clipCount : 0,
    thumbnailUrl: typeof r.thumbnailUrl === 'string' ? r.thumbnailUrl : null,
  };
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
    return parsed
      .map((item) => normalizeDraftForLoad(item))
      .filter((d): d is StudioProjectDraft => Boolean(d))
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
  const sanitized = buildSanitizedDraft(draft);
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
    draftVersion: 2,
    projectFps:
      typeof draft.projectFps === 'number' && Number.isFinite(draft.projectFps) && draft.projectFps > 0
        ? draft.projectFps
        : 30,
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
    const { wonderApi } = await import('@/services/api');
    const res = await wonderApi.listProjects();
    const remoteDrafts: StudioProjectDraft[] = [];

    for (const proj of res.projects ?? []) {
      const tl = proj.timeline as { createDraftV1?: unknown } | null | undefined;
      if (tl && tl.createDraftV1 && typeof tl.createDraftV1 === 'object') {
        const normalized = normalizeDraftForLoad(tl.createDraftV1, {
          id: `cloud-${proj.id}`,
          cloudProjectId: proj.id,
          title: proj.title || undefined,
          updatedAt: proj.updated_at || undefined,
        });
        if (normalized) {
          remoteDrafts.push(normalized);
        }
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
    const { wonderApi } = await import('@/services/api');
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
      const { wonderApi } = await import('@/services/api');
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
      const { wonderApi } = await import('@/services/api');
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
