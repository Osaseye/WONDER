import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from '../auth/middleware.js';
import { createAndDispatchJob } from '../jobs/service.js';

const ttsSchema = z.object({
  script: z.string().min(1).max(5000),
  voiceId: z.string().min(1),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  stability: z.number().min(0).max(100).default(75),
  expressiveness: z.number().min(0).max(100).default(65),
  format: z.enum(['WAV 48kHz', 'MP3 320k']).default('WAV 48kHz'),
  projectId: z.string().uuid().optional(),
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
});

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
    return { voices: data };
  });

  app.post('/tts', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = ttsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid TTS request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const job = await createAndDispatchJob({
      userId: user.id,
      projectId: parsed.data.projectId ?? null,
      type: 'voice_tts',
      inputPayload: parsed.data,
    });

    return reply.status(202).send({ job });
  });

  app.post('/clone', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = cloneSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid voice clone request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();

    if (supabase) {
      const { data: voice, error } = await supabase
        .from('voices')
        .insert({
          user_id: user.id,
          name: parsed.data.name,
          accent: parsed.data.accent,
          style: 'Consent-Verified Clone',
          is_custom: true,
          consent_verified: true,
          reference_asset_id: parsed.data.referenceAssetId,
        })
        .select()
        .single();

      if (error) {
        return reply.status(500).send({ error: 'Failed to register voice clone', details: error.message });
      }

      const job = await createAndDispatchJob({
        userId: user.id,
        type: 'voice_clone',
        inputPayload: { ...parsed.data, voiceProfileId: voice.id },
      });

      return reply.status(202).send({ voice, job });
    }

    const job = await createAndDispatchJob({
      userId: user.id,
      type: 'voice_clone',
      inputPayload: parsed.data,
    });
    return reply.status(202).send({ job, mode: 'dev-fallback' });
  });

  app.post('/convert', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = convertSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid voice conversion request', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const job = await createAndDispatchJob({
      userId: user.id,
      projectId: parsed.data.projectId ?? null,
      type: 'voice_convert',
      inputPayload: parsed.data,
    });

    return reply.status(202).send({ job });
  });
}
