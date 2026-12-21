import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env, isR2Configured } from '../../config/env.js';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { createPresignedDownloadUrl } from '../../services/r2.js';
import { requireAuth } from '../auth/middleware.js';
import { reportGpuAlert } from '../../services/observability.js';

function extractOwnedR2KeyFromUrl(
  url: string | null | undefined,
  userId: string
): string | null {
  if (!url || !userId) return null;
  try {
    const parsed = new URL(url);
    const decoded = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
    const needle = `users/${userId}/`;
    const idx = decoded.indexOf(needle);
    if (idx >= 0) {
      return decoded.slice(idx);
    }
  } catch {
    // Ignore malformed URLs
  }
  return null;
}

const webhookSchema = z.object({
  status: z.enum(['processing', 'completed', 'failed']),
  progressPercent: z.number().int().min(0).max(100).optional(),
  stepMessage: z.string().max(240).optional(),
  outputUrl: z.string().url().optional(),
  outputAssetId: z.string().uuid().optional(),
  errorMessage: z.string().max(500).optional(),
});

const renameJobSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STALE_JOB_MS = 12 * 60 * 1000;

async function reconcileStaleJobs(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  rows: Array<Record<string, unknown>>
): Promise<Array<Record<string, unknown>>> {
  const now = Date.now();
  const staleRows = rows.filter((row) => {
    const status = String(row.status ?? '');
    if (status !== 'queued' && status !== 'processing') return false;
    const rawTs = (row.updated_at ?? row.created_at) as string | undefined;
    if (!rawTs) return false;
    const ts = Date.parse(rawTs);
    return Number.isFinite(ts) && now - ts > STALE_JOB_MS;
  });

  if (staleRows.length === 0) return rows;

  const reconciledIds = new Set<string>();
  const nowIso = new Date().toISOString();

  for (const stale of staleRows) {
    const jobId = String(stale.id);
    const { data: updated } = await supabase
      .from('jobs')
      .update({
        status: 'failed',
        step_message: 'Render timed out',
        error_message: 'Render timed out on GPU — tokens refunded.',
        updated_at: nowIso,
      })
      .eq('id', jobId)
      .in('status', ['queued', 'processing'])
      .select('id, user_id, token_cost, type')
      .maybeSingle();

    if (updated) {
      reconciledIds.add(jobId);
      reportGpuAlert('job_stale_timeout', {
        jobId,
        userId: updated.user_id,
        type: updated.type,
        tokenCost: updated.token_cost,
      });
      if (typeof updated.token_cost === 'number' && updated.token_cost > 0) {
        await supabase.rpc('refund_user_tokens', {
          p_user_id: updated.user_id,
          p_amount: updated.token_cost,
          p_reason: `Refund: timed out ${updated.type} job`,
          p_job_id: jobId,
        });
      }
    }
  }

  return rows.map((row) =>
    reconciledIds.has(String(row.id))
      ? {
          ...row,
          status: 'failed',
          step_message: 'Render timed out',
          error_message: 'Render timed out on GPU — tokens refunded.',
          updated_at: nowIso,
        }
      : row
  );
}

export async function jobRoutes(app: FastifyInstance) {
  // List recent jobs for current user
  app.get('/', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) return { jobs: [], mode: 'dev-fallback' };

    const { data, error } = await supabase
      .from('jobs')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      return reply.status(500).send({ error: 'Failed to list jobs', details: error.message });
    }
    const reconciled = await reconcileStaleJobs(
      supabase,
      (data ?? []) as Array<Record<string, unknown>>
    );
    return { jobs: reconciled };
  });

  // Poll a single job status
  app.get('/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return {
        job: {
          id,
          status: 'completed',
          progressPercent: 100,
          stepMessage: 'Mock job complete',
        },
        mode: 'dev-fallback',
      };
    }

    const { data, error } = await supabase
      .from('jobs')
      .select('*')
      .eq('id', id)
      .eq('user_id', user.id)
      .single();

    if (error || !data) {
      return reply.status(404).send({ error: 'Job not found' });
    }
    const [reconciled] = await reconcileStaleJobs(supabase, [
      data as Record<string, unknown>,
    ]);
    return { job: reconciled };
  });

  // Rename an owned creation / job record
  app.patch('/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: 'Invalid job ID' });
    }

    const parsed = renameJobSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid title', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return {
        job: {
          id,
          input_payload: { title: parsed.data.title },
        },
        mode: 'dev-fallback',
      };
    }

    const { data: existing, error: fetchError } = await supabase
      .from('jobs')
      .select('id, input_payload')
      .eq('id', id)
      .eq('user_id', user.id)
      .single();

    if (fetchError || !existing) {
      return reply.status(404).send({ error: 'Job not found' });
    }

    const mergedPayload = {
      ...((existing.input_payload as Record<string, unknown> | null) ?? {}),
      title: parsed.data.title,
    };

    const { data: updated, error: updateError } = await supabase
      .from('jobs')
      .update({
        input_payload: mergedPayload,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('user_id', user.id)
      .select('*')
      .single();

    if (updateError || !updated) {
      return reply.status(500).send({ error: 'Failed to rename creation', details: updateError?.message });
    }

    return { job: updated };
  });

  // Delete an owned creation / job record
  app.delete('/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: 'Invalid job ID' });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { deleted: true, id, mode: 'dev-fallback' };
    }

    const { error } = await supabase
      .from('jobs')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id);

    if (error) {
      return reply.status(500).send({ error: 'Failed to delete creation', details: error.message });
    }

    return { deleted: true, id };
  });

  // Mint a fresh owner-checked signed R2 playback URL for a completed job (even after 24h link expiry)
  app.get('/:id/media-url', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase || !isR2Configured) {
      return reply.status(503).send({ error: 'Media refresh service unavailable' });
    }

    const { data: job, error } = await supabase
      .from('jobs')
      .select('id, output_url, output_asset_id')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (error || !job) {
      return reply.status(404).send({ error: 'Creation not found' });
    }

    let r2Key: string | null = null;
    if (job.output_asset_id) {
      const { data: asset } = await supabase
        .from('assets')
        .select('r2_key')
        .eq('id', job.output_asset_id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (asset?.r2_key) r2Key = String(asset.r2_key);
    }

    if (!r2Key) {
      r2Key = extractOwnedR2KeyFromUrl(job.output_url as string | null, user.id);
    }

    if (!r2Key) {
      if (job.output_url) {
        return { url: job.output_url, refreshed: false };
      }
      return reply.status(404).send({ error: 'No stored media key found for this creation' });
    }

    const freshUrl = await createPresignedDownloadUrl(r2Key, 3600);
    await supabase
      .from('jobs')
      .update({ output_url: freshUrl, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', user.id);

    return { url: freshUrl, refreshed: true, expiresInSeconds: 3600 };
  });

  // Signed GPU Worker Callback Webhook (Modal / RunPod / FFmpeg calls this when done)
  app.post('/:id/webhook', async (request, reply) => {
    const secret = request.headers['x-wonder-webhook-secret'];
    if (secret !== env.WORKER_WEBHOOK_SECRET) {
      return reply.status(401).send({ error: 'Invalid worker webhook secret' });
    }

    const { id } = request.params as { id: string };
    const parsed = webhookSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid webhook payload', issues: parsed.error.issues });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { acknowledged: true, jobId: id, mode: 'dev-fallback' };
    }

    // Guard terminal states: only transition queued/processing jobs so duplicate or late callbacks never overwrite completed/failed jobs
    const { data: jobRow, error } = await supabase
      .from('jobs')
      .update({
        status: parsed.data.status,
        progress_percent:
          parsed.data.progressPercent ?? (parsed.data.status === 'completed' ? 100 : undefined),
        step_message: parsed.data.stepMessage,
        output_url: parsed.data.outputUrl,
        output_asset_id: parsed.data.outputAssetId,
        error_message: parsed.data.errorMessage,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .in('status', ['queued', 'processing'])
      .select('user_id, token_cost, type, input_payload')
      .maybeSingle();

    if (error) {
      return reply.status(500).send({ error: 'Failed to update job', details: error.message });
    }

    if (!jobRow) {
      return { acknowledged: true, jobId: id, ignored: 'terminal_or_missing' };
    }

    // Persist acoustic pitch/clarity summary onto the cloned voice profile on completion,
    // or remove newly created orphaned voice rows if cloning failed before completion.
    if (jobRow && jobRow.type === 'voice_clone') {
      const payloadObj = (jobRow.input_payload ?? {}) as Record<string, unknown>;
      const voiceProfileId =
        typeof payloadObj.voiceProfileId === 'string' ? payloadObj.voiceProfileId : null;

      if (voiceProfileId && UUID_REGEX.test(voiceProfileId)) {
        if (parsed.data.status === 'completed') {
          const styleSummary = parsed.data.stepMessage
            ? parsed.data.stepMessage.replace(/^Voice analyzed:\s*/i, '').slice(0, 80)
            : 'Consent-Verified Clone';
          await supabase
            .from('voices')
            .update({ style: styleSummary })
            .eq('id', voiceProfileId)
            .eq('user_id', jobRow.user_id);
        } else if (parsed.data.status === 'failed' && payloadObj.isUpdate === false) {
          await supabase
            .from('voices')
            .delete()
            .eq('id', voiceProfileId)
            .eq('user_id', jobRow.user_id);
        }
      }
    }

    // Automatically refund exact tokens if Modal worker reported job failure
    if (parsed.data.status === 'failed' && jobRow && jobRow.token_cost > 0) {
      const { error: refundErr } = await supabase.rpc('refund_user_tokens', {
        p_user_id: jobRow.user_id,
        p_amount: jobRow.token_cost,
        p_reason: `Refund: failed ${jobRow.type} job`,
        p_job_id: id,
      });
      if (refundErr) {
        reportGpuAlert('job_refund_failed', {
          jobId: id,
          userId: jobRow.user_id,
          tokenCost: jobRow.token_cost,
          error: refundErr.message,
        });
      }
    }

    return { acknowledged: true, jobId: id };
  });
}
