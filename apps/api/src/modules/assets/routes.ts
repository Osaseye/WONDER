import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import {
  buildR2Key,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  deleteR2Object,
  headR2Object,
} from '../../services/r2.js';
import { isR2Configured } from '../../config/env.js';
import {
  enforceRateLimit,
  getPlanStorageQuotaBytes,
  isAdminEmail,
  MAX_UPLOAD_SIZE_BYTES,
} from '../../config/limits.js';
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
    if (!enforceRateLimit(reply, 'upload', user.id, user.email)) return;

    const admin = isAdminEmail(user.email);
    const maxSingleBytes = MAX_UPLOAD_SIZE_BYTES[parsed.data.kind];
    if (!admin && parsed.data.sizeBytes > maxSingleBytes) {
      return reply.status(413).send({
        error: `File exceeds the ${Math.round(maxSingleBytes / (1024 * 1024))} MB limit for ${parsed.data.kind} uploads.`,
        code: 'FILE_TOO_LARGE',
        maxBytes: maxSingleBytes,
      });
    }

    const supabase = getSupabaseAdmin();
    if (supabase && !admin) {
      const [profileRes, usageRes] = await Promise.all([
        supabase.from('profiles').select('tier').eq('id', user.id).maybeSingle(),
        supabase.from('assets').select('size_bytes').eq('user_id', user.id),
      ]);
      const tier = (profileRes.data?.tier as string | undefined) ?? 'starter';
      const quotaBytes = getPlanStorageQuotaBytes(tier);
      const usedBytes = (usageRes.data ?? []).reduce(
        (sum, row) => sum + (Number(row.size_bytes) || 0),
        0
      );
      if (usedBytes + parsed.data.sizeBytes > quotaBytes) {
        return reply.status(413).send({
          error: `Storage quota reached for your ${tier} plan (${Math.round(quotaBytes / (1024 * 1024))} MB). Delete old media in Library or upgrade your plan.`,
          code: 'STORAGE_QUOTA_EXCEEDED',
          usedBytes,
          quotaBytes,
          tier,
        });
      }
    }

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
    const expectedPrefix = `users/${user.id}/`;
    if (!parsed.data.r2Key.startsWith(expectedPrefix)) {
      return reply.status(403).send({
        error: 'Asset key does not belong to the authenticated account.',
        code: 'FORBIDDEN_ASSET_KEY',
      });
    }

    let verifiedSizeBytes = parsed.data.sizeBytes;
    if (isR2Configured) {
      const head = await headR2Object(parsed.data.r2Key);
      if (!head.exists) {
        return reply.status(400).send({
          error: 'Uploaded file was not found in cloud storage. Please re-upload.',
          code: 'UPLOAD_OBJECT_MISSING',
        });
      }
      verifiedSizeBytes = head.contentLength;
      const admin = isAdminEmail(user.email);
      const maxSingleBytes = MAX_UPLOAD_SIZE_BYTES[parsed.data.kind];
      if (!admin && verifiedSizeBytes > maxSingleBytes) {
        await deleteR2Object(parsed.data.r2Key).catch(() => {});
        return reply.status(413).send({
          error: `Uploaded file exceeds the ${Math.round(maxSingleBytes / (1024 * 1024))} MB limit.`,
          code: 'FILE_TOO_LARGE',
        });
      }
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return {
        asset: {
          id: crypto.randomUUID(),
          userId: user.id,
          ...parsed.data,
          sizeBytes: verifiedSizeBytes,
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
        size_bytes: verifiedSizeBytes,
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

  // 5. Storage quota & usage summary
  app.get('/usage', { preHandler: [requireAuth] }, async (request) => {
    const user = request.authUser!;
    const admin = isAdminEmail(user.email);
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return {
        usedBytes: 0,
        quotaBytes: getPlanStorageQuotaBytes('starter'),
        tier: 'starter',
        isAdmin: admin,
        assetCount: 0,
      };
    }

    const [profileRes, assetsRes] = await Promise.all([
      supabase.from('profiles').select('tier').eq('id', user.id).maybeSingle(),
      supabase.from('assets').select('size_bytes').eq('user_id', user.id),
    ]);
    const tier = (profileRes.data?.tier as string | undefined) ?? 'starter';
    const rows = assetsRes.data ?? [];
    const usedBytes = rows.reduce((sum, row) => sum + (Number(row.size_bytes) || 0), 0);

    return {
      usedBytes,
      quotaBytes: getPlanStorageQuotaBytes(tier),
      tier,
      isAdmin: admin,
      assetCount: rows.length,
    };
  });

  // 6. Delete owned asset from R2 and Supabase (frees storage quota)
  app.delete('/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { deleted: true, id, mode: 'dev-fallback' };
    }

    const { data: asset } = await supabase
      .from('assets')
      .select('id, r2_key')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!asset) {
      return reply.status(404).send({ error: 'Asset not found' });
    }

    if (asset.r2_key) {
      await deleteR2Object(String(asset.r2_key)).catch(() => {});
    }

    const { error } = await supabase
      .from('assets')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return reply.status(500).send({ error: 'Failed to delete asset', details: error.message });
    }

    return { deleted: true, id };
  });
}
