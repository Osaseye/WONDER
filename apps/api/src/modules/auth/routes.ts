import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { requireAuth } from './middleware.js';

const onboardingSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  role: z.string().min(1).max(60),
  languages: z.array(z.string().min(1)).default([]),
  goals: z.array(z.string().min(1)).default([]),
});

export async function authRoutes(app: FastifyInstance) {
  app.get('/me', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = request.authUser!;
    const supabase = getSupabaseAdmin();

    if (!supabase) {
      return {
        profile: {
          id: user.id,
          email: user.email,
          displayName: 'Dev Creator',
          role: 'Creator',
          languages: ['Nigerian English'],
          goals: ['Voice', 'Visual', 'Create'],
          tier: 'starter',
          creditsRemaining: 10000,
          onboardingCompleted: true,
        },
        mode: 'dev-fallback',
      };
    }

    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single();

    if (error) {
      return reply.status(404).send({ error: 'Profile not found', details: error.message });
    }

    return { profile: data };
  });

  app.put('/onboarding', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = onboardingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid onboarding payload', issues: parsed.error.issues });
    }

    const user = request.authUser!;
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return { saved: true, profile: { id: user.id, ...parsed.data, onboardingCompleted: true } };
    }

    const { data, error } = await supabase
      .from('profiles')
      .update({
        display_name: parsed.data.displayName,
        role: parsed.data.role,
        languages: parsed.data.languages,
        goals: parsed.data.goals,
        onboarding_completed: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id)
      .select()
      .single();

    if (error) {
      return reply.status(500).send({ error: 'Failed to save onboarding', details: error.message });
    }

    return { saved: true, profile: data };
  });
}
