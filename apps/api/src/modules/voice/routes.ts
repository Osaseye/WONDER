import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from '../auth/middleware.js';
import { createAndDispatchJob } from '../jobs/service.js';
import { enforceRateLimit } from '../../config/limits.js';

const ttsSchema = z.object({
  script: z.string().min(1).max(5000),
  voiceId: z.string().min(1),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  stability: z.number().min(0).max(100).default(75),
  expressiveness: z.number().min(0).max(100).default(65),
  format: z.enum(['WAV 48kHz', 'MP3 320k']).default('WAV 48kHz'),
  projectId: z.string().uuid().optional(),
  title: z.string().trim().max(120).optional(),
});

const cloneSchema = z.object({
  name: z.string().min(1).max(80),
  accent: z.string().min(1).max(60).default('Nigerian English'),
  referenceAssetId: z.string().uuid(),
  consentConfirmed: z.literal(true),
});

const convertSchema = z.object({
  sourceAssetId: z.string().uuid(),
  targetVoiceId: z.string().min(1),
  format: z.enum(['WAV 48kHz', 'MP3 320k']).default('WAV 48kHz'),
  projectId: z.string().uuid().optional(),
  title: z.string().trim().max(120).optional(),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stock preset IDs — kept in exact sync with services/inference/voice_worker.py. */
export const KNOWN_STOCK_VOICE_PRESETS = new Set<string>([
  'tunde-ng',
  'clara-us',
  'oliver-uk',
  'zuri-za',
  'isla-au',
  // Legacy preset compatibility
  'amara-ng',
  'kemi-pidgin',
  'david-uk',
  'chidi-ng',
  'zainab-ng',
  'kofi-gh',
  'sade-uk',
]);

const UNREADY_VOICE_STYLE_REGEX =
  /^(analyzing|pending|processing|failed|queued|error)\b/i;

const VOICE_RECOVERY_OPTIONS = ['retry', 'select_alternate'] as const;

type AdminClient = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

export function isValidOwnedR2Key(r2Key: unknown, userId: string): r2Key is string {
  if (typeof r2Key !== 'string') return false;
  const trimmed = r2Key.trim();
  if (!trimmed || !userId) return false;
  if (trimmed.includes('..') || trimmed.includes('\\')) return false;
  return trimmed.startsWith(`users/${userId}/`) && trimmed.length > `users/${userId}/`.length;
}

export function isCustomVoiceStyleReady(style: unknown): boolean {
  if (typeof style !== 'string') return false;
  const trimmed = style.trim();
  if (!trimmed) return false;
  return !UNREADY_VOICE_STYLE_REGEX.test(trimmed);
}

type AssetResolution =
  | { ok: true; r2Key: string }
  | { ok: false; status: 422 | 503; code: string; error: string; retryable: boolean };

/** Resolve an owned asset UUID to its validated Cloudflare R2 object key. */
async function resolveOwnedAssetR2Key(
  supabase: AdminClient | null,
  assetId: string,
  userId: string,
  missingCode: string,
  missingMessage: string
): Promise<AssetResolution> {
  if (!supabase || !UUID_REGEX.test(assetId)) {
    return {
      ok: false,
      status: 422,
      code: missingCode,
      error: missingMessage,
      retryable: true,
    };
  }
  const { data, error } = await supabase
    .from('assets')
    .select('r2_key')
    .eq('id', assetId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      status: 503,
      code: 'ASSET_RESOLUTION_FAILED',
      error: 'Unable to verify the referenced audio asset right now. Please retry shortly.',
      retryable: true,
    };
  }

  const r2Key = typeof data?.r2_key === 'string' ? data.r2_key.trim() : '';
  if (!isValidOwnedR2Key(r2Key, userId)) {
    return {
      ok: false,
      status: 422,
      code: missingCode,
      error: missingMessage,
      retryable: true,
    };
  }

  return { ok: true, r2Key };
}

export type VoiceSelectionResolution =
  | { ok: true; kind: 'preset'; voiceId: string }
  | { ok: true; kind: 'custom'; voiceId: string; referenceR2Key: string }
  | {
      ok: false;
      status: 400 | 422 | 503;
      code:
        | 'UNKNOWN_VOICE_ID'
        | 'VOICE_PROFILE_UNRESOLVED'
        | 'VOICE_PROFILE_NOT_FOUND'
        | 'VOICE_PROFILE_NOT_READY'
        | 'VOICE_REFERENCE_MISSING'
        | 'VOICE_RESOLUTION_FAILED';
      error: string;
      retryable: boolean;
      recoveryOptions: typeof VOICE_RECOVERY_OPTIONS;
    };

/**
 * Distinguish known stock presets from owned, ready custom voice profiles.
 * Rejects unresolved, unowned, unready, or reference-less custom IDs before charging.
 */
export async function resolveVoiceSelection(
  supabase: AdminClient | null,
  rawVoiceId: string,
  userId: string
): Promise<VoiceSelectionResolution> {
  const voiceId = rawVoiceId.trim();
  if (!voiceId) {
    return {
      ok: false,
      status: 400,
      code: 'UNKNOWN_VOICE_ID',
      error:
        'No voice ID was provided. Please retry or explicitly select a stock preset or ready custom voice.',
      retryable: false,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  if (KNOWN_STOCK_VOICE_PRESETS.has(voiceId)) {
    return { ok: true, kind: 'preset', voiceId };
  }

  if (!UUID_REGEX.test(voiceId)) {
    return {
      ok: false,
      status: 400,
      code: 'UNKNOWN_VOICE_ID',
      error: `Voice "${voiceId}" is not a recognized preset or valid custom voice profile ID. Please retry or explicitly select another voice.`,
      retryable: false,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  if (!supabase) {
    return {
      ok: false,
      status: 422,
      code: 'VOICE_PROFILE_UNRESOLVED',
      error:
        'Custom voice profiles cannot be verified because the voice profile store is unavailable. No stock voice was substituted. Please retry or explicitly select a stock preset.',
      retryable: true,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  const { data: voice, error: voiceErr } = await supabase
    .from('voices')
    .select('id, user_id, style, is_custom, reference_asset_id')
    .eq('id', voiceId)
    .eq('user_id', userId)
    .maybeSingle();

  if (voiceErr) {
    return {
      ok: false,
      status: 503,
      code: 'VOICE_RESOLUTION_FAILED',
      error:
        'Unable to verify the selected custom voice profile right now. No tokens were charged. Please retry or choose another voice.',
      retryable: true,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  if (!voice) {
    return {
      ok: false,
      status: 422,
      code: 'VOICE_PROFILE_NOT_FOUND',
      error:
        'The selected custom voice profile was not found or does not belong to your account. Please refresh your voices to retry or explicitly select another voice.',
      retryable: true,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  if (!isCustomVoiceStyleReady(voice.style)) {
    return {
      ok: false,
      status: 422,
      code: 'VOICE_PROFILE_NOT_READY',
      error:
        'This custom voice profile is still analyzing or failed verification and is not ready for generation. Please wait and retry, or explicitly select another voice.',
      retryable: true,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  const refAssetId =
    typeof voice.reference_asset_id === 'string' ? voice.reference_asset_id.trim() : '';
  if (!refAssetId || !UUID_REGEX.test(refAssetId)) {
    return {
      ok: false,
      status: 422,
      code: 'VOICE_REFERENCE_MISSING',
      error:
        'This custom voice profile is missing its reference audio recording. Please re-clone the voice to retry or explicitly select another voice.',
      retryable: true,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  const refAsset = await resolveOwnedAssetR2Key(
    supabase,
    refAssetId,
    userId,
    'VOICE_REFERENCE_MISSING',
    'The reference audio file for this custom voice profile could not be found or is inaccessible. Please re-upload/re-clone the voice or explicitly select another voice.'
  );
  if (!refAsset.ok) {
    return {
      ok: false,
      status: refAsset.status,
      code:
        refAsset.code === 'ASSET_RESOLUTION_FAILED'
          ? 'VOICE_RESOLUTION_FAILED'
          : 'VOICE_REFERENCE_MISSING',
      error: refAsset.error,
      retryable: refAsset.retryable,
      recoveryOptions: VOICE_RECOVERY_OPTIONS,
    };
  }

  return { ok: true, kind: 'custom', voiceId, referenceR2Key: refAsset.r2Key };
}

export async function voiceRoutes(app: FastifyInstance) {
  app.get('/profiles', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) return { voices: [], mode: 'dev-fallback' };

    const { data, error } = await supabase
      .from('voices')
      .select('*')
      .or(`user_id.is.null,user_id.eq.${user.id}`)
      .order('created_at', { ascending: false });

    if (error) {
      return reply.status(500).send({ error: 'Failed to load voice profiles', details: error.message });
    }

    // Deduplicate custom voices by case-insensitive name in memory (keep newest; reads stay side-effect free)
    const seenCustomNames = new Set<string>();
    const deduped = (data ?? []).filter((row) => {
      if (!row.is_custom || row.user_id !== user.id) return true;
      const key = String(row.name ?? '').trim().toLowerCase();
      if (!key) return true;
      if (seenCustomNames.has(key)) {
        return false;
      }
      seenCustomNames.add(key);
      return true;
    });

    return { voices: deduped };
  });

  app.post('/tts', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = ttsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid TTS request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'voice', user.id, user.email)) return;

    const voiceResolution = await resolveVoiceSelection(
      getSupabaseAdmin(),
      parsed.data.voiceId,
      user.id
    );
    if (!voiceResolution.ok) {
      return reply.status(voiceResolution.status).send({
        error: voiceResolution.error,
        code: voiceResolution.code,
        retryable: voiceResolution.retryable,
        recoveryOptions: voiceResolution.recoveryOptions,
      });
    }

    const { title, ...ttsData } = parsed.data;
    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: parsed.data.projectId ?? null,
      type: 'voice_tts',
      inputPayload: {
        ...ttsData,
        voiceId: voiceResolution.voiceId,
        isCustomVoice: voiceResolution.kind === 'custom',
        ...(title ? { title } : {}),
        ...(voiceResolution.kind === 'custom'
          ? { referenceR2Key: voiceResolution.referenceR2Key }
          : {}),
      },
    });

    return reply.status(202).send({ job });
  });

  app.post('/clone', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = cloneSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid voice clone request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'voice', user.id, user.email)) return;
    const supabase = getSupabaseAdmin();

    if (supabase) {
      const refAsset = await resolveOwnedAssetR2Key(
        supabase,
        parsed.data.referenceAssetId,
        user.id,
        'VOICE_REFERENCE_MISSING',
        'The reference audio asset for voice cloning could not be found or does not belong to your account. Please re-upload a clear recording and retry.'
      );
      if (!refAsset.ok) {
        return reply.status(refAsset.status).send({
          error: refAsset.error,
          code: refAsset.code,
          retryable: refAsset.retryable,
          recoveryOptions: VOICE_RECOVERY_OPTIONS,
        });
      }
      const referenceR2Key = refAsset.r2Key;
      const cleanName = parsed.data.name.trim();
      const normalizedKey = cleanName.toLowerCase();

      const { data: allCustom } = await supabase
        .from('voices')
        .select('id, name')
        .eq('user_id', user.id)
        .eq('is_custom', true)
        .order('created_at', { ascending: false });

      const matching = (allCustom ?? []).filter(
        (v) => String(v.name ?? '').trim().toLowerCase() === normalizedKey
      );
      const primaryMatch = matching[0];

      // Never overwrite an existing voice profile before the clone job succeeds:
      // insert a new pending row and pass `replaceVoiceId` for completion promotion.
      const { data: voice, error } = await supabase
        .from('voices')
        .insert({
          user_id: user.id,
          name: cleanName,
          accent: parsed.data.accent,
          style: 'Analyzing Voice…',
          is_custom: true,
          consent_verified: true,
          reference_asset_id: parsed.data.referenceAssetId,
        })
        .select()
        .single();

      if (error || !voice) {
        return reply.status(500).send({ error: 'Failed to register voice clone', details: error?.message });
      }

      try {
        const job = await createAndDispatchJob({
          userId: user.id,
          userEmail: user.email,
          type: 'voice_clone',
          inputPayload: {
            ...parsed.data,
            name: cleanName,
            voiceProfileId: voice.id,
            isUpdate: false,
            ...(primaryMatch ? { replaceVoiceId: primaryMatch.id } : {}),
            ...(referenceR2Key ? { referenceR2Key } : {}),
          },
        });

        return reply.status(202).send({ voice, job });
      } catch (dispatchErr) {
        await supabase
          .from('voices')
          .delete()
          .eq('id', voice.id)
          .eq('user_id', user.id);
        throw dispatchErr;
      }
    }

    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      type: 'voice_clone',
      inputPayload: {
        ...parsed.data,
      },
    });
    return reply.status(202).send({ job, mode: 'dev-fallback' });
  });

  app.post('/convert', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = convertSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid voice conversion request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'voice', user.id, user.email)) return;
    const supabase = getSupabaseAdmin();

    const voiceResolution = await resolveVoiceSelection(
      supabase,
      parsed.data.targetVoiceId,
      user.id
    );
    if (!voiceResolution.ok) {
      return reply.status(voiceResolution.status).send({
        error: voiceResolution.error,
        code: voiceResolution.code,
        retryable: voiceResolution.retryable,
        recoveryOptions: voiceResolution.recoveryOptions,
      });
    }

    let sourceR2Key: string | undefined;
    if (supabase) {
      const sourceAsset = await resolveOwnedAssetR2Key(
        supabase,
        parsed.data.sourceAssetId,
        user.id,
        'SOURCE_ASSET_NOT_FOUND',
        'The source audio clip could not be found or does not belong to your account. Please re-upload it and retry.'
      );
      if (!sourceAsset.ok) {
        return reply.status(sourceAsset.status).send({
          error: sourceAsset.error,
          code: sourceAsset.code,
          retryable: sourceAsset.retryable,
          recoveryOptions: VOICE_RECOVERY_OPTIONS,
        });
      }
      sourceR2Key = sourceAsset.r2Key;
    }

    const { title, ...convertData } = parsed.data;
    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: parsed.data.projectId ?? null,
      type: 'voice_convert',
      inputPayload: {
        ...convertData,
        targetVoiceId: voiceResolution.voiceId,
        isCustomVoice: voiceResolution.kind === 'custom',
        ...(title ? { title } : {}),
        ...(sourceR2Key ? { sourceR2Key } : {}),
        ...(voiceResolution.kind === 'custom'
          ? { targetReferenceR2Key: voiceResolution.referenceR2Key }
          : {}),
      },
    });

    return reply.status(202).send({ job });
  });

  app.delete('/profiles/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: 'Invalid voice profile ID' });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { deleted: true, id, mode: 'dev-fallback' };
    }

    const { error } = await supabase
      .from('voices')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return reply.status(500).send({ error: 'Failed to delete voice profile', details: error.message });
    }

    // Also prune internal voice_clone registration jobs tied to this deleted profile
    void supabase
      .from('jobs')
      .delete()
      .eq('user_id', user.id)
      .eq('type', 'voice_clone')
      .contains('input_payload', { voiceProfileId: id });

    return { deleted: true, id };
  });
}
