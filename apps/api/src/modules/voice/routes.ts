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

type AdminClient = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

/** Resolve an owned asset UUID to its Cloudflare R2 object key. */
async function resolveAssetR2Key(
  supabase: AdminClient | null,
  assetId: string,
  userId: string
): Promise<string | undefined> {
  if (!supabase || !UUID_REGEX.test(assetId)) return undefined;
  const { data } = await supabase
    .from('assets')
    .select('r2_key')
    .eq('id', assetId)
    .eq('user_id', userId)
    .maybeSingle();
  return (data?.r2_key as string | undefined) ?? undefined;
}

/** Resolve a cloned voice UUID to its reference audio R2 key. */
async function resolveVoiceReferenceR2Key(
  supabase: AdminClient | null,
  voiceId: string,
  userId: string
): Promise<string | undefined> {
  if (!supabase || !UUID_REGEX.test(voiceId)) return undefined;
  const { data: voice } = await supabase
    .from('voices')
    .select('reference_asset_id')
    .eq('id', voiceId)
    .eq('user_id', userId)
    .maybeSingle();
  const refAssetId = voice?.reference_asset_id as string | undefined;
  if (!refAssetId) return undefined;
  return resolveAssetR2Key(supabase, refAssetId, userId);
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

    // Deduplicate custom voices by case-insensitive name (keep newest, prune stale duplicates)
    const seenCustomNames = new Set<string>();
    const duplicateIdsToDelete: string[] = [];
    const deduped = (data ?? []).filter((row) => {
      if (!row.is_custom || row.user_id !== user.id) return true;
      const key = String(row.name ?? '').trim().toLowerCase();
      if (!key) return true;
      if (seenCustomNames.has(key)) {
        duplicateIdsToDelete.push(String(row.id));
        return false;
      }
      seenCustomNames.add(key);
      return true;
    });

    if (duplicateIdsToDelete.length > 0) {
      void supabase
        .from('voices')
        .delete()
        .in('id', duplicateIdsToDelete)
        .eq('user_id', user.id);
    }

    return { voices: deduped };
  });

  app.post('/tts', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = ttsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid TTS request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'voice', user.id, user.email)) return;
    const referenceR2Key = await resolveVoiceReferenceR2Key(
      getSupabaseAdmin(),
      parsed.data.voiceId,
      user.id
    );

    const { title, ...ttsData } = parsed.data;
    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: parsed.data.projectId ?? null,
      type: 'voice_tts',
      inputPayload: {
        ...ttsData,
        ...(title ? { title } : {}),
        ...(referenceR2Key ? { referenceR2Key } : {}),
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
    const referenceR2Key = await resolveAssetR2Key(
      supabase,
      parsed.data.referenceAssetId,
      user.id
    );

    if (supabase) {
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
      const extraDuplicateIds = matching.slice(1).map((v) => String(v.id));

      if (extraDuplicateIds.length > 0) {
        await supabase
          .from('voices')
          .delete()
          .in('id', extraDuplicateIds)
          .eq('user_id', user.id);
      }

      let voice;
      let error;
      const isUpdate = Boolean(primaryMatch);

      if (primaryMatch) {
        const res = await supabase
          .from('voices')
          .update({
            name: cleanName,
            accent: parsed.data.accent,
            style: 'Analyzing Voice…',
            consent_verified: true,
            reference_asset_id: parsed.data.referenceAssetId,
          })
          .eq('id', primaryMatch.id)
          .eq('user_id', user.id)
          .select()
          .single();
        voice = res.data;
        error = res.error;
      } else {
        const res = await supabase
          .from('voices')
          .insert({
            user_id: user.id,
            name: cleanName,
            accent: parsed.data.accent,
            style: 'Consent-Verified Clone',
            is_custom: true,
            consent_verified: true,
            reference_asset_id: parsed.data.referenceAssetId,
          })
          .select()
          .single();
        voice = res.data;
        error = res.error;
      }

      if (error || !voice) {
        return reply.status(500).send({ error: 'Failed to register voice clone', details: error?.message });
      }

      const job = await createAndDispatchJob({
        userId: user.id,
        userEmail: user.email,
        type: 'voice_clone',
        inputPayload: {
          ...parsed.data,
          name: cleanName,
          voiceProfileId: voice.id,
          isUpdate,
          ...(referenceR2Key ? { referenceR2Key } : {}),
        },
      });

      return reply.status(202).send({ voice, job });
    }

    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      type: 'voice_clone',
      inputPayload: {
        ...parsed.data,
        ...(referenceR2Key ? { referenceR2Key } : {}),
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
    const [sourceR2Key, targetReferenceR2Key] = await Promise.all([
      resolveAssetR2Key(supabase, parsed.data.sourceAssetId, user.id),
      resolveVoiceReferenceR2Key(supabase, parsed.data.targetVoiceId, user.id),
    ]);

    const { title, ...convertData } = parsed.data;
    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: parsed.data.projectId ?? null,
      type: 'voice_convert',
      inputPayload: {
        ...convertData,
        ...(title ? { title } : {}),
        ...(sourceR2Key ? { sourceR2Key } : {}),
        ...(targetReferenceR2Key ? { targetReferenceR2Key } : {}),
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
