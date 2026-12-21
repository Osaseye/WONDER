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
import {
  InsufficientTokensError,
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

  app.get('/health', async () => {
    return {
      status: 'ok',
      brand: 'WONDER API',
      version: '1.0.0',
      pillars: ['Voice', 'Visual', 'Create'],
      integrations: {
        supabase: isSupabaseConfigured ? 'connected' : 'pending_env',
        cloudflareR2: isR2Configured
          ? `connected (${env.R2_BUCKET})`
          : `pending_keys (${env.R2_BUCKET})`,
        inferenceProvider: env.INFERENCE_PROVIDER,
      },
      timestamp: new Date().toISOString(),
    };
  });

  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(assetRoutes, { prefix: '/api/v1/assets' });
  await app.register(projectRoutes, { prefix: '/api/v1/projects' });
  await app.register(jobRoutes, { prefix: '/api/v1/jobs' });
  await app.register(voiceRoutes, { prefix: '/api/v1/voice' });
  await app.register(visualRoutes, { prefix: '/api/v1/visual' });
  await app.register(billingRoutes, { prefix: '/api/v1/billing' });

  return app;
}
