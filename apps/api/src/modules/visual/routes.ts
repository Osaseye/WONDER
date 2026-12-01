import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import { createAndDispatchJob } from '../jobs/service.js';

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
    const jobType = parsed.data.scope === 'body' ? 'visual_body' : 'visual_face';

    const job = await createAndDispatchJob({
      userId: user.id,
      projectId: parsed.data.projectId ?? null,
      type: jobType,
      inputPayload: parsed.data,
    });

    return reply.status(202).send({ job });
  });
}
