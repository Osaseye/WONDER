import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from '../auth/middleware.js';
import { createAndDispatchJob } from '../jobs/service.js';

const clipSchema = z.object({
  id: z.string(),
  segmentId: z.string(),
  assetId: z.string().uuid().optional(),
  clipTitle: z.string(),
  color: z.string(),
  startSec: z.number().nonnegative().default(0),
  durationSec: z.number().positive().default(1),
  stopped: z.boolean().optional(),
  overlaid: z.boolean().optional(),
});

const timelineSchema = z.object({
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  resolution: z.enum(['1080p', '4K']).default('1080p'),
  mouthSynced: z.boolean().default(false),
  videoLane1: z.array(clipSchema).default([]),
  videoLane2: z.array(clipSchema).default([]),
  audioLane1: z.array(clipSchema).default([]),
  audioLane2: z.array(clipSchema).default([]),
});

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

  // Trigger AI Mouth-Sync job on a Create Studio project
  app.post('/:id/mouth-sync', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;

    const job = await createAndDispatchJob({
      userId: user.id,
      projectId: id,
      type: 'mouth_sync',
      inputPayload: (request.body as Record<string, unknown>) ?? {},
    });

    return reply.status(202).send({ job });
  });

  // Trigger FFmpeg final render/export job on a Create Studio project
  app.post('/:id/export', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.authUser!;
    const body = (request.body as Record<string, unknown>) ?? {};

    const job = await createAndDispatchJob({
      userId: user.id,
      projectId: id,
      type: 'create_export',
      inputPayload: body,
    });

    return reply.status(202).send({ job });
  });
}
