import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from '../auth/middleware.js';
import { createAndDispatchJob } from '../jobs/service.js';
import { enforceRateLimit } from '../../config/limits.js';
import { reportGpuAlert } from '../../services/observability.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AdminClient = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

function cleanOptionalString(val: string | null | undefined): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const FORBIDDEN_ASSET_KEY_ERROR = {
  error: 'Asset key does not belong to your account.',
  code: 'FORBIDDEN_ASSET_KEY',
} as const;

const FORBIDDEN_MEDIA_URL_ERROR = {
  error: 'Media URL does not belong to your account.',
  code: 'FORBIDDEN_MEDIA_URL',
} as const;

function isOwnedR2Key(r2Key: string, userId: string): boolean {
  if (!userId) return false;
  const prefix = `users/${userId}/`;
  if (!r2Key.startsWith(prefix)) return false;
  return !r2Key.split('/').includes('..');
}

function isOwnedR2MediaUrl(rawUrl: string, userId: string): boolean {
  if (!userId) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  let hostMatchesR2 = false;
  if (env.R2_PUBLIC_BASE_URL) {
    try {
      const publicBase = new URL(env.R2_PUBLIC_BASE_URL);
      if (parsed.origin === publicBase.origin) {
        const basePath = publicBase.pathname.replace(/\/+$/, '');
        if (!basePath || parsed.pathname === basePath || parsed.pathname.startsWith(`${basePath}/`)) {
          hostMatchesR2 = true;
        }
      }
    } catch {
      // Ignore malformed R2_PUBLIC_BASE_URL config
    }
  }

  if (
    !hostMatchesR2 &&
    parsed.protocol === 'https:' &&
    (parsed.hostname === 'r2.cloudflarestorage.com' ||
      parsed.hostname.endsWith('.r2.cloudflarestorage.com'))
  ) {
    hostMatchesR2 = true;
  }

  if (!hostMatchesR2) return false;

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return false;
  }

  if (decodedPath.split('/').includes('..')) return false;
  return decodedPath.includes(`/users/${userId}/`);
}

function validateOwnedMediaUrl(
  rawUrl: string | null | undefined,
  userId: string
): { ok: true; url?: string } | { ok: false } {
  const cleaned = cleanOptionalString(rawUrl);
  if (!cleaned) return { ok: true, url: undefined };
  if (cleaned.startsWith('blob:')) return { ok: true, url: undefined };
  if (!isOwnedR2MediaUrl(cleaned, userId)) return { ok: false };
  return { ok: true, url: cleaned };
}

/**
 * Batch-resolve owned asset UUIDs in `public.assets` to their Cloudflare R2 object keys.
 */
async function resolveOwnedAssetR2Keys(
  supabase: AdminClient | null,
  userId: string,
  assetIds: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!supabase) return result;

  const uniqueValidIds = Array.from(
    new Set(
      assetIds
        .map((id) => cleanOptionalString(id))
        .filter((id): id is string => Boolean(id && UUID_REGEX.test(id)))
    )
  );

  if (uniqueValidIds.length === 0) return result;

  const { data: rows } = await supabase
    .from('assets')
    .select('id, r2_key')
    .in('id', uniqueValidIds)
    .eq('user_id', userId);

  for (const row of rows ?? []) {
    if (typeof row.id === 'string' && typeof row.r2_key === 'string' && row.r2_key) {
      result.set(row.id, row.r2_key);
    }
  }
  return result;
}

const clipSchema = z
  .object({
    id: z.string(),
    segmentId: z.string(),
    assetId: z.string().uuid().optional(),
    clipTitle: z.string(),
    color: z.string(),
    startSec: z.number().nonnegative().default(0),
    durationSec: z.number().positive().default(1),
    stopped: z.boolean().optional(),
    overlaid: z.boolean().optional(),
  })
  .passthrough();

const timelineSchema = z
  .object({
    aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
    resolution: z.enum(['1080p', '4K']).default('1080p'),
    mouthSynced: z.boolean().default(false),
    videoLane1: z.array(clipSchema).default([]),
    videoLane2: z.array(clipSchema).default([]),
    audioLane1: z.array(clipSchema).default([]),
    audioLane2: z.array(clipSchema).default([]),
  })
  .passthrough();

const createProjectSchema = z.object({
  title: z.string().min(1).max(120).default('Untitled WONDER Project'),
  activeStudio: z.enum(['overview', 'voice', 'visual', 'create']).default('create'),
  timeline: timelineSchema.optional(),
});

const updateProjectSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  activeStudio: z.enum(['overview', 'voice', 'visual', 'create']).optional(),
  timeline: timelineSchema.optional(),
});

const mouthSyncPayloadSchema = z
  .object({
    videoAssetId: z.string().nullable().optional(),
    videoR2Key: z.string().nullable().optional(),
    videoUrl: z.string().nullable().optional(),
    audioAssetId: z.string().nullable().optional(),
    audioR2Key: z.string().nullable().optional(),
    audioUrl: z.string().nullable().optional(),
    inferenceSteps: z.number().int().min(1).max(100).optional(),
  })
  .passthrough();

const videoSegmentSchema = z
  .object({
    segmentId: z.string().default(() => crypto.randomUUID()),
    title: z.string().default('Video Clip'),
    color: z.string().default('#18181B'),
    sourceUrl: z.string().nullable().optional(),
    r2Key: z.string().nullable().optional(),
    assetId: z.string().nullable().optional(),
    sourceDurationSec: z.number().nonnegative().optional(),
    trimIn: z.number().nonnegative().default(0),
    trimOut: z.number().positive().default(5),
    timelineStartSec: z.number().nonnegative().default(0),
    layoutMode: z.enum(['cutaway', 'pip']).optional(),
  })
  .passthrough();

const audioSegmentSchema = z
  .object({
    segmentId: z.string().default(() => crypto.randomUUID()),
    title: z.string().default('Audio Clip'),
    color: z.string().default('#18181B'),
    sourceUrl: z.string().nullable().optional(),
    r2Key: z.string().nullable().optional(),
    assetId: z.string().nullable().optional(),
    sourceDurationSec: z.number().nonnegative().optional(),
    trimIn: z.number().nonnegative().default(0),
    trimOut: z.number().positive().default(5),
    timelineStartSec: z.number().nonnegative().default(0),
    volume: z.number().min(0).max(200).default(1),
    muted: z.boolean().optional(),
    duckUnderA1: z.boolean().optional(),
  })
  .passthrough();

const captionCueSchema = z.object({
  id: z.string().default(() => `cap-${crypto.randomUUID().slice(0, 6)}`),
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
  text: z.string(),
});

const pipPlacementSchema = z.object({
  corner: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']).default('top-right'),
  scalePct: z.number().min(18).max(50).default(32),
});

const exportPayloadSchema = z
  .object({
    aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
    resolution: z.enum(['1080p', '4K']).default('1080p'),
    v2LayoutMode: z.enum(['cutaway', 'pip']).default('cutaway'),
    pipPlacement: pipPlacementSchema.optional(),
    canvasFitMode: z.enum(['fit', 'fill', 'blur']).default('fit'),
    captionStyle: z.enum(['pill', 'outline', 'minimal']).default('pill'),
    captionPosY: z.number().min(10).max(95).default(84),
    v1Segments: z.array(videoSegmentSchema).default([]),
    v2Segments: z.array(videoSegmentSchema).default([]),
    a1Segments: z.array(audioSegmentSchema).default([]),
    a2Segments: z.array(audioSegmentSchema).default([]),
    burnCaptions: z.boolean().default(false),
    captions: z.array(captionCueSchema).default([]),
    muteV1Audio: z.boolean().optional(),
    v1MasterVolume: z.number().min(0).max(2).optional(),
    videoR2Keys: z.array(z.string()).optional(),
    audioR2Keys: z.array(z.string()).optional(),
    videoAssetIds: z.array(z.string()).optional(),
    audioAssetIds: z.array(z.string()).optional(),
  })
  .passthrough();

const autoCaptionsSchema = z.object({
  audioAssetId: z.string().nullable().optional(),
  audioR2Key: z.string().nullable().optional(),
  audioUrl: z.string().nullable().optional(),
  videoAssetId: z.string().nullable().optional(),
  videoR2Key: z.string().nullable().optional(),
  videoUrl: z.string().nullable().optional(),
});

export async function projectRoutes(app: FastifyInstance) {
  app.get('/', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) return { projects: [], mode: 'dev-fallback' };

    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(50);

    if (error) {
      return reply.status(500).send({ error: 'Failed to list projects', details: error.message });
    }
    return { projects: data };
  });

  app.post('/', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = createProjectSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid project payload', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    const defaultTimeline = parsed.data.timeline ?? {
      aspectRatio: '16:9',
      resolution: '1080p',
      mouthSynced: false,
      videoLane1: [],
      videoLane2: [],
      audioLane1: [],
      audioLane2: [],
    };

    if (!supabase) {
      return reply.status(201).send({
        project: {
          id: crypto.randomUUID(),
          userId: user.id,
          title: parsed.data.title,
          status: 'draft',
          activeStudio: parsed.data.activeStudio,
          timeline: defaultTimeline,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        mode: 'dev-fallback',
      });
    }

    const { data, error } = await supabase
      .from('projects')
      .insert({
        user_id: user.id,
        title: parsed.data.title,
        active_studio: parsed.data.activeStudio,
        timeline: defaultTimeline,
      })
      .select()
      .single();

    if (error) {
      return reply.status(500).send({ error: 'Failed to create project', details: error.message });
    }
    return reply.status(201).send({ project: data });
  });

  // 1-Click Auto-Captions via Modal Faster-Whisper (`POST /api/v1/projects/auto-captions`)
  app.post('/auto-captions', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = autoCaptionsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid auto-captions payload',
        issues: parsed.error.issues,
      });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'captions', user.id, user.email)) return;
    const supabase = getSupabaseAdmin();
    const keyMap = await resolveOwnedAssetR2Keys(supabase, user.id, [
      parsed.data.audioAssetId,
      parsed.data.videoAssetId,
    ]);

    const audioAssetId = cleanOptionalString(parsed.data.audioAssetId);
    const videoAssetId = cleanOptionalString(parsed.data.videoAssetId);

    const directAudioR2Key = cleanOptionalString(parsed.data.audioR2Key);
    const directVideoR2Key = cleanOptionalString(parsed.data.videoR2Key);

    if (
      (directAudioR2Key && !isOwnedR2Key(directAudioR2Key, user.id)) ||
      (directVideoR2Key && !isOwnedR2Key(directVideoR2Key, user.id))
    ) {
      return reply.status(403).send(FORBIDDEN_ASSET_KEY_ERROR);
    }

    const audioUrlCheck = validateOwnedMediaUrl(parsed.data.audioUrl, user.id);
    const videoUrlCheck = validateOwnedMediaUrl(parsed.data.videoUrl, user.id);
    if (!audioUrlCheck.ok || !videoUrlCheck.ok) {
      return reply.status(403).send(FORBIDDEN_MEDIA_URL_ERROR);
    }

    const audioR2Key = directAudioR2Key ?? (audioAssetId ? keyMap.get(audioAssetId) : undefined);
    const videoR2Key = directVideoR2Key ?? (videoAssetId ? keyMap.get(videoAssetId) : undefined);
    const audioUrl = audioUrlCheck.url;
    const videoUrl = videoUrlCheck.url;

    const modalBaseUrl = env.MODAL_CREATE_ENDPOINT_URL ?? env.MODAL_ENDPOINT_URL;
    const hasMediaSource = Boolean(audioR2Key || audioUrl || videoR2Key || videoUrl);

    if (!hasMediaSource) {
      return reply.status(400).send({
        error: 'No uploaded audio or video clip found to transcribe.',
        code: 'NO_MEDIA_SOURCE',
      });
    }

    if (env.INFERENCE_PROVIDER !== 'modal' || !modalBaseUrl) {
      return reply.status(503).send({
        error: 'Auto-captions service is currently unavailable.',
        code: 'CAPTIONS_UNAVAILABLE',
      });
    }

    const res = await fetch(`${modalBaseUrl.replace(/\/$/, '')}/auto_captions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.MODAL_AUTH_TOKEN ? { Authorization: `Bearer ${env.MODAL_AUTH_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        ...(audioR2Key ? { audioR2Key } : {}),
        ...(audioUrl ? { audioUrl } : {}),
        ...(videoR2Key ? { videoR2Key } : {}),
        ...(videoUrl ? { videoUrl } : {}),
      }),
      signal: AbortSignal.timeout(90_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      reportGpuAlert('auto_captions_worker_error', {
        userId: user.id,
        status: res.status,
        details: errText.slice(0, 300),
      });
      return reply.status(502).send({
        error: `Auto-captions worker error (${res.status})`,
        details: errText.slice(0, 400),
      });
    }

    const data = (await res.json().catch(() => ({}))) as {
      captions?: Array<{
        id?: string;
        startSec?: number;
        endSec?: number;
        text?: string;
      }>;
    };

    const captions = (Array.isArray(data.captions) ? data.captions : [])
      .map((cue, idx) => ({
        id: typeof cue.id === 'string' && cue.id.trim() ? cue.id.trim() : `cap-${idx}`,
        startSec: Number(cue.startSec ?? 0),
        endSec: Number(cue.endSec ?? 0),
        text: String(cue.text ?? '').trim(),
      }))
      .filter((cue) => cue.text.length > 0 && Number.isFinite(cue.startSec) && Number.isFinite(cue.endSec));

    return { captions };
  });

  app.patch('/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = updateProjectSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid update payload', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { project: { id, ...parsed.data, updatedAt: new Date().toISOString() }, mode: 'dev-fallback' };
    }

    const { data, error } = await supabase
      .from('projects')
      .update({
        ...(parsed.data.title ? { title: parsed.data.title } : {}),
        ...(parsed.data.activeStudio ? { active_studio: parsed.data.activeStudio } : {}),
        ...(parsed.data.timeline ? { timeline: parsed.data.timeline } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .select()
      .single();

    if (error || !data) {
      return reply.status(404).send({ error: 'Project not found or update failed' });
    }
    return { project: data };
  });

  app.delete('/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { deleted: true, id, mode: 'dev-fallback' };
    }

    const { error } = await supabase
      .from('projects')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return reply.status(500).send({ error: 'Failed to delete project', details: error.message });
    }
    return { deleted: true, id };
  });

  // Trigger AI Mouth-Sync job on a Create Studio project
  // Note: `public.jobs` check constraint requires `type = 'mouth_sync'` (which dispatches to `/mouth_sync` on `wonder-create-engine`).
  app.post('/:id/mouth-sync', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = mouthSyncPayloadSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid mouth-sync payload',
        issues: parsed.error.issues,
      });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'export', user.id, user.email)) return;
    const supabase = getSupabaseAdmin();

    const videoAssetId = cleanOptionalString(parsed.data.videoAssetId);
    const audioAssetId = cleanOptionalString(parsed.data.audioAssetId);

    const keyMap = await resolveOwnedAssetR2Keys(supabase, user.id, [
      videoAssetId,
      audioAssetId,
    ]);

    const directVideoR2Key = cleanOptionalString(parsed.data.videoR2Key);
    const directAudioR2Key = cleanOptionalString(parsed.data.audioR2Key);

    if (
      (directVideoR2Key && !isOwnedR2Key(directVideoR2Key, user.id)) ||
      (directAudioR2Key && !isOwnedR2Key(directAudioR2Key, user.id))
    ) {
      return reply.status(403).send(FORBIDDEN_ASSET_KEY_ERROR);
    }

    const videoUrlCheck = validateOwnedMediaUrl(parsed.data.videoUrl, user.id);
    const audioUrlCheck = validateOwnedMediaUrl(parsed.data.audioUrl, user.id);
    if (!videoUrlCheck.ok || !audioUrlCheck.ok) {
      return reply.status(403).send(FORBIDDEN_MEDIA_URL_ERROR);
    }

    const videoR2Key = directVideoR2Key ?? (videoAssetId ? keyMap.get(videoAssetId) : undefined);
    const audioR2Key = directAudioR2Key ?? (audioAssetId ? keyMap.get(audioAssetId) : undefined);
    const videoUrl = videoUrlCheck.url;
    const audioUrl = audioUrlCheck.url;

    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: UUID_REGEX.test(id) ? id : null,
      type: 'mouth_sync',
      inputPayload: {
        ...(videoAssetId ? { videoAssetId } : {}),
        ...(videoR2Key ? { videoR2Key } : {}),
        ...(videoUrl ? { videoUrl } : {}),
        ...(audioAssetId ? { audioAssetId } : {}),
        ...(audioR2Key ? { audioR2Key } : {}),
        ...(audioUrl ? { audioUrl } : {}),
        ...(parsed.data.inferenceSteps !== undefined
          ? { inferenceSteps: parsed.data.inferenceSteps }
          : {}),
      },
    });

    return reply.status(202).send({ job });
  });

  // Trigger FFmpeg final render/export job on a Create Studio project
  app.post('/:id/export', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = exportPayloadSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid export payload',
        issues: parsed.error.issues,
      });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'export', user.id, user.email)) return;
    const supabase = getSupabaseAdmin();
    const data = parsed.data;

    // Validate all directly supplied R2 keys and remote URLs before resolving assets or dispatching
    const allSegments = [
      ...data.v1Segments,
      ...data.v2Segments,
      ...data.a1Segments,
      ...data.a2Segments,
    ];

    const directVideoR2Keys = (data.videoR2Keys ?? [])
      .map((k) => cleanOptionalString(k))
      .filter((k): k is string => Boolean(k));
    const directAudioR2Keys = (data.audioR2Keys ?? [])
      .map((k) => cleanOptionalString(k))
      .filter((k): k is string => Boolean(k));

    for (const key of [...directVideoR2Keys, ...directAudioR2Keys]) {
      if (!isOwnedR2Key(key, user.id)) {
        return reply.status(403).send(FORBIDDEN_ASSET_KEY_ERROR);
      }
    }

    for (const seg of allSegments) {
      const directSegKey = cleanOptionalString(seg.r2Key);
      if (directSegKey && !isOwnedR2Key(directSegKey, user.id)) {
        return reply.status(403).send(FORBIDDEN_ASSET_KEY_ERROR);
      }
      const urlCheck = validateOwnedMediaUrl(seg.sourceUrl, user.id);
      if (!urlCheck.ok) {
        return reply.status(403).send(FORBIDDEN_MEDIA_URL_ERROR);
      }
    }

    const allSegmentAssetIds: Array<string | null | undefined> = [
      ...data.v1Segments.map((s) => s.assetId),
      ...data.v2Segments.map((s) => s.assetId),
      ...data.a1Segments.map((s) => s.assetId),
      ...data.a2Segments.map((s) => s.assetId),
      ...(data.videoAssetIds ?? []),
      ...(data.audioAssetIds ?? []),
    ];

    const keyMap = await resolveOwnedAssetR2Keys(supabase, user.id, allSegmentAssetIds);

    const resolveVideoSeg = (seg: z.infer<typeof videoSegmentSchema>) => {
      const assetId = cleanOptionalString(seg.assetId);
      const r2Key = cleanOptionalString(seg.r2Key) ?? (assetId ? keyMap.get(assetId) : undefined);
      const urlCheck = validateOwnedMediaUrl(seg.sourceUrl, user.id);
      const sourceUrl = urlCheck.ok ? urlCheck.url : undefined;
      const {
        thumbnails: _omitThumbs,
        assetId: _omitAssetId,
        r2Key: _omitR2Key,
        sourceUrl: _omitSourceUrl,
        ...rest
      } = seg as Record<string, unknown>;
      void _omitThumbs;
      void _omitAssetId;
      void _omitR2Key;
      void _omitSourceUrl;
      return {
        ...rest,
        ...(assetId ? { assetId } : {}),
        ...(r2Key ? { r2Key } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
      };
    };

    const resolveAudioSeg = (seg: z.infer<typeof audioSegmentSchema>) => {
      const assetId = cleanOptionalString(seg.assetId);
      const r2Key = cleanOptionalString(seg.r2Key) ?? (assetId ? keyMap.get(assetId) : undefined);
      const urlCheck = validateOwnedMediaUrl(seg.sourceUrl, user.id);
      const sourceUrl = urlCheck.ok ? urlCheck.url : undefined;
      const {
        waveformPeaks: _omitPeaks,
        assetId: _omitAssetId,
        r2Key: _omitR2Key,
        sourceUrl: _omitSourceUrl,
        ...rest
      } = seg as Record<string, unknown>;
      void _omitPeaks;
      void _omitAssetId;
      void _omitR2Key;
      void _omitSourceUrl;
      return {
        ...rest,
        ...(assetId ? { assetId } : {}),
        ...(r2Key ? { r2Key } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
      };
    };

    const v1Segments = data.v1Segments.map(resolveVideoSeg);
    const v2Segments = data.v2Segments.map(resolveVideoSeg);
    const a1Segments = data.a1Segments.map(resolveAudioSeg);
    const a2Segments = data.a2Segments.map(resolveAudioSeg);

    const legacyVideoR2Keys = [
      ...directVideoR2Keys,
      ...(data.videoAssetIds ?? [])
        .map((aid) => keyMap.get(aid))
        .filter((k): k is string => Boolean(k)),
    ];
    const legacyAudioR2Keys = [
      ...directAudioR2Keys,
      ...(data.audioAssetIds ?? [])
        .map((aid) => keyMap.get(aid))
        .filter((k): k is string => Boolean(k)),
    ];

    const validProjectId = UUID_REGEX.test(id) ? id : null;

    const exportSnapshot = {
      aspectRatio: data.aspectRatio,
      resolution: data.resolution,
      v2LayoutMode: data.v2LayoutMode,
      ...(data.pipPlacement ? { pipPlacement: data.pipPlacement } : {}),
      canvasFitMode: data.canvasFitMode,
      captionStyle: data.captionStyle,
      captionPosY: data.captionPosY,
      v1Segments,
      v2Segments,
      a1Segments,
      a2Segments,
      burnCaptions: data.burnCaptions,
      captions: data.captions,
      ...(data.muteV1Audio !== undefined ? { muteV1Audio: data.muteV1Audio } : {}),
      ...(data.v1MasterVolume !== undefined ? { v1MasterVolume: data.v1MasterVolume } : {}),
    };

    // Preserve editable `createDraftV1` in `projects.timeline`; record export snapshot under `lastExport` only
    if (supabase && validProjectId) {
      const { data: existingProj } = await supabase
        .from('projects')
        .select('timeline')
        .eq('id', validProjectId)
        .eq('user_id', user.id)
        .maybeSingle();

      const existingTimeline =
        existingProj?.timeline && typeof existingProj.timeline === 'object'
          ? (existingProj.timeline as Record<string, unknown>)
          : {};

      await supabase
        .from('projects')
        .update({
          timeline: {
            ...existingTimeline,
            lastExport: {
              ...exportSnapshot,
              exportedAt: new Date().toISOString(),
            },
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', validProjectId)
        .eq('user_id', user.id);
    }

    const inputPayload: Record<string, unknown> = {
      ...exportSnapshot,
      ...(legacyVideoR2Keys.length > 0 ? { videoR2Keys: legacyVideoR2Keys } : {}),
      ...(legacyAudioR2Keys.length > 0 ? { audioR2Keys: legacyAudioR2Keys } : {}),
    };

    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: validProjectId,
      type: 'create_export',
      inputPayload,
    });

    return reply.status(202).send({ job });
  });
}
