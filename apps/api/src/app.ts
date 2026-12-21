import Fastify from 'fastify';
import cors from '@fastify/cors';
import {
  allowedCorsOrigins,
  env,
  isR2Configured,
  isSupabaseConfigured,
} from './config/env.js';
import { authRoutes } from './modules/auth/routes.js';
import { assetRoutes } from './modules/assets/routes.js';
import { jobRoutes } from './modules/jobs/routes.js';
import { projectRoutes } from './modules/projects/routes.js';
import { voiceRoutes } from './modules/voice/routes.js';
import { visualRoutes } from './modules/visual/routes.js';
import { billingRoutes } from './modules/billing/routes.js';
import { observabilityRoutes } from './modules/observability/routes.js';
import { getSupabaseAdmin } from './db/supabase.js';
import { getInferenceProviderReadiness } from './services/inference.js';
import {
  InsufficientTokensError,
  JobRateLimitExceededError,
  TooManyActiveJobsError,
} from './modules/jobs/service.js';
import {
  initApiObservability,
  reportServerError,
} from './services/observability.js';

export async function buildApp() {
  initApiObservability();
  const app = Fastify({
    logger: true,
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof InsufficientTokensError) {
      return reply.status(402).send({
        error: 'Insufficient tokens',
        code: 'INSUFFICIENT_TOKENS',
        required: err.required,
        available: err.available,
      });
    }
    if (err instanceof TooManyActiveJobsError) {
      return reply.status(429).send({
        error: err.message,
        code: 'CONCURRENT_JOB_LIMIT',
        activeCount: err.activeCount,
        limit: err.limit,
      });
    }
    if (err instanceof JobRateLimitExceededError) {
      return reply
        .header('Retry-After', String(err.retryAfterSec))
        .status(429)
        .send({
          error: err.message,
          code: 'RATE_LIMITED',
          retryAfterSec: err.retryAfterSec,
        });
    }
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      reportServerError(`${request.method} ${request.url.split('?')[0]}`, err, {
        statusCode,
        requestId: request.id,
        userId: request.authUser?.id ?? null,
      });
      return reply.status(statusCode).send({
        error: 'Internal server error. Please try again.',
        code: 'INTERNAL_SERVER_ERROR',
        requestId: request.id,
      });
    }
    return reply.status(statusCode).send({
      error: err instanceof Error ? err.message : 'Request failed',
      requestId: request.id,
    });
  });

  await app.register(cors, {
    origin: allowedCorsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // Fast liveness probe (no external I/O)
  app.get('/health', async () => {
    return {
      status: 'ok',
      brand: 'WONDER API',
      version: '1.0.0',
      pillars: ['Voice', 'Visual', 'Create'],
      integrations: {
        supabase: isSupabaseConfigured ? 'configured' : 'pending_env',
        cloudflareR2: isR2Configured
          ? `configured (${env.R2_BUCKET})`
          : `pending_keys (${env.R2_BUCKET})`,
        inferenceProvider: env.INFERENCE_PROVIDER,
      },
      timestamp: new Date().toISOString(),
    };
  });

  // Deep readiness probe: verifies Supabase connectivity, R2 config, and Modal/inference provider readiness
  app.get('/ready', async (_request, reply) => {
    const supabase = getSupabaseAdmin();
    let supabaseCheck: {
      ok: boolean;
      status: 'connected' | 'unconfigured' | 'error';
      latencyMs?: number;
      error?: string;
    };

    if (!isSupabaseConfigured || !supabase) {
      supabaseCheck = { ok: false, status: 'unconfigured' };
    } else {
      const startedAt = Date.now();
      try {
        const { error } = await supabase.from('profiles').select('id').limit(1);
        const latencyMs = Date.now() - startedAt;
        if (error) {
          supabaseCheck = {
            ok: false,
            status: 'error',
            latencyMs,
            error: error.message,
          };
        } else {
          supabaseCheck = {
            ok: true,
            status: 'connected',
            latencyMs,
          };
        }
      } catch (err) {
        supabaseCheck = {
          ok: false,
          status: 'error',
          latencyMs: Date.now() - startedAt,
          error: err instanceof Error ? err.message : 'Supabase connectivity check failed',
        };
      }
    }

    const r2Check = {
      ok: isR2Configured,
      status: isR2Configured ? ('configured' as const) : ('unconfigured' as const),
      bucket: env.R2_BUCKET,
    };

    const voiceReadiness = getInferenceProviderReadiness('voice_tts');
    const visualReadiness = getInferenceProviderReadiness('visual_face');
    const createReadiness = getInferenceProviderReadiness('create_export');
    const inferenceOk =
      voiceReadiness.ready && visualReadiness.ready && createReadiness.ready;

    const inferenceCheck = {
      ok: inferenceOk,
      provider: env.INFERENCE_PROVIDER,
      pillars: {
        voice: voiceReadiness,
        visual: visualReadiness,
        create: createReadiness,
      },
    };

    const ready = supabaseCheck.ok && r2Check.ok && inferenceCheck.ok;

    return reply.status(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'degraded',
      brand: 'WONDER API',
      version: '1.0.0',
      checks: {
        supabase: supabaseCheck,
        r2: r2Check,
        inference: inferenceCheck,
      },
      timestamp: new Date().toISOString(),
    });
  });

  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(assetRoutes, { prefix: '/api/v1/assets' });
  await app.register(projectRoutes, { prefix: '/api/v1/projects' });
  await app.register(jobRoutes, { prefix: '/api/v1/jobs' });
  await app.register(voiceRoutes, { prefix: '/api/v1/voice' });
  await app.register(visualRoutes, { prefix: '/api/v1/visual' });
  await app.register(billingRoutes, { prefix: '/api/v1/billing' });
  await app.register(observabilityRoutes, { prefix: '/api/v1/observability' });

  return app;
}
