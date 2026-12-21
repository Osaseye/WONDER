import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from '../auth/middleware.js';
import { createAndDispatchJob } from '../jobs/service.js';
import { enforceRateLimit } from '../../config/limits.js';

const visualGenerateSchema = z.object({
  scope: z.enum(['face', 'body']).default('face'),
  sourceAssetIds: z.array(z.string().uuid()).min(1).max(4),
  drivingVideoAssetId: z.string().uuid(),
  resolution: z.enum(['1080p', '4K']).default('1080p'),
  projectId: z.string().uuid().optional(),
});

export async function visualRoutes(app: FastifyInstance) {
  app.post('/generate', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = visualGenerateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'Invalid visual generation payload',
        issues: parsed.error.issues,
      });
    }

    const user = request.authUser!;
    if (!enforceRateLimit(reply, 'visual', user.id, user.email)) return;
    const jobType = parsed.data.scope === 'body' ? 'visual_body' : 'visual_face';

    // Resolve uploaded asset UUIDs to their Cloudflare R2 object keys for Modal GPU workers
    let sourceR2Keys: string[] = [];
    let drivingVideoR2Key: string | undefined;

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const allIds = [...parsed.data.sourceAssetIds, parsed.data.drivingVideoAssetId];
      const { data: rows } = await supabase
        .from('assets')
        .select('id, r2_key')
        .in('id', allIds)
        .eq('user_id', user.id);

      const keyMap = new Map((rows ?? []).map((r) => [r.id as string, r.r2_key as string]));
      sourceR2Keys = parsed.data.sourceAssetIds
        .map((id) => keyMap.get(id))
        .filter((k): k is string => Boolean(k));
      drivingVideoR2Key = keyMap.get(parsed.data.drivingVideoAssetId);

      if (sourceR2Keys.length !== parsed.data.sourceAssetIds.length || !drivingVideoR2Key) {
        return reply.status(400).send({
          error: 'One or more uploaded Visual Studio assets could not be verified for your account. Please re-upload and try again.',
          code: 'INVALID_OR_UNOWNED_ASSET',
        });
      }
    }

    const job = await createAndDispatchJob({
      userId: user.id,
      userEmail: user.email,
      projectId: parsed.data.projectId ?? null,
      type: jobType,
      inputPayload: {
        ...parsed.data,
        sourceR2Keys,
        drivingVideoR2Key,
      },
    });

    return reply.status(202).send({ job });
  });
}
