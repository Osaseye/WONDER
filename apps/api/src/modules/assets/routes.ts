import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import {
  buildR2Key,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
} from '../../services/r2.js';
import { isR2Configured } from '../../config/env.js';
import { requireAuth } from '../auth/middleware.js';

const uploadUrlSchema = z.object({
  filename: z.string().min(1).max(160),
  contentType: z.string().min(3).max(120),
  kind: z.enum(['audio', 'video', 'image']),
  originStudio: z.enum(['overview', 'voice', 'visual', 'create']).default('create'),
  sizeBytes: z.number().int().nonnegative().default(0),
  projectId: z.string().uuid().optional(),
});

const confirmAssetSchema = z.object({
  r2Key: z.string().min(1),
  name: z.string().min(1).max(160),
  kind: z.enum(['audio', 'video', 'image']),
  mimeType: z.string().min(3).max(120),
  sizeBytes: z.number().int().nonnegative().default(0),
  durationSeconds: z.number().nonnegative().optional(),
  originStudio: z.enum(['overview', 'voice', 'visual', 'create']).default('create'),
  projectId: z.string().uuid().optional(),
  publicUrl: z.string().url().nullable().optional(),
});

export async function assetRoutes(app: FastifyInstance) {
  // 1. Issue a direct-to-Cloudflare-R2 presigned PUT URL
  app.post('/upload-url', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = uploadUrlSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid upload request', issues: parsed.error.issues });
    }

    if (!isR2Configured) {
      return reply.status(503).send({
        error: 'Cloudflare R2 credentials not configured yet',
        hint: 'Add R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY to apps/api/.env (bucket wonder-media is already provisioned).',
      });
    }

    const user = request.authUser!;
    const key = buildR2Key(user.id, parsed.data.originStudio, parsed.data.filename);
    const signed = await createPresignedUploadUrl({
      key,
      contentType: parsed.data.contentType,
    });

    return {
      uploadUrl: signed.uploadUrl,
      r2Key: signed.key,
      publicUrl: signed.publicUrl,
      expiresInSeconds: 900,
    };
  });

  // 2. Confirm completed R2 upload and register asset in Supabase Postgres
  app.post('/confirm', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = confirmAssetSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid asset payload', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return {
        asset: {
          id: crypto.randomUUID(),
          userId: user.id,
          ...parsed.data,
          createdAt: new Date().toISOString(),
        },
        mode: 'dev-fallback',
      };
    }

    const { data, error } = await supabase
      .from('assets')
      .insert({
        user_id: user.id,
        project_id: parsed.data.projectId ?? null,
        name: parsed.data.name,
        kind: parsed.data.kind,
        mime_type: parsed.data.mimeType,
        r2_key: parsed.data.r2Key,
        public_url: parsed.data.publicUrl ?? null,
        size_bytes: parsed.data.sizeBytes,
        duration_seconds: parsed.data.durationSeconds ?? null,
        origin_studio: parsed.data.originStudio,
      })
      .select()
      .single();

    if (error) {
      return reply.status(500).send({ error: 'Failed to save asset', details: error.message });
    }

    return reply.status(201).send({ asset: data });
  });

  // 3. List user's assets (optionally filtered by kind or studio)
  app.get('/', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authUser!;
    const query = request.query as { kind?: string; originStudio?: string };
    const supabase = getSupabaseAdmin();

    if (!supabase) {
      return { assets: [], mode: 'dev-fallback' };
    }

    let req = supabase
      .from('assets')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (query.kind) req = req.eq('kind', query.kind);
    if (query.originStudio) req = req.eq('origin_studio', query.originStudio);

    const { data, error } = await req;
    if (error) {
      return reply.status(500).send({ error: 'Failed to fetch assets', details: error.message });
    }

    return { assets: data };
  });

  // 4. Generate a temporary signed GET URL for private R2 playback/download
  app.get('/:id/download-url', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();

    if (!supabase || !isR2Configured) {
      return reply.status(503).send({ error: 'Supabase and R2 must be configured for signed downloads' });
    }

    const { data, error } = await supabase
      .from('assets')
      .select('r2_key, name, mime_type')
      .eq('id', id)
      .eq('user_id', user.id)
      .single();

    if (error || !data) {
      return reply.status(404).send({ error: 'Asset not found' });
    }

    const downloadUrl = await createPresignedDownloadUrl(data.r2_key, 3600);
    return { downloadUrl, name: data.name, mimeType: data.mime_type, expiresInSeconds: 3600 };
  });
}
