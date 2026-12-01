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
import { InsufficientTokensError } from './modules/jobs/service.js';

const app = Fastify({
  logger: true,
});

app.setErrorHandler((err, _request, reply) => {
  if (err instanceof InsufficientTokensError) {
    return reply.status(402).send({
      error: 'Insufficient tokens',
      code: 'INSUFFICIENT_TOKENS',
      required: err.required,
      available: err.available,
    });
  }
  const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
  return reply.status(statusCode).send({
    error: err instanceof Error ? err.message : 'Internal server error',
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
      cloudflareR2: isR2Configured ? `connected (${env.R2_BUCKET})` : `pending_keys (${env.R2_BUCKET})`,
      inferenceProvider: env.INFERENCE_PROVIDER,
    },
    timestamp: new Date().toISOString(),
  };
});

// Phase 1 Core API Routes
await app.register(authRoutes, { prefix: '/api/v1/auth' });
await app.register(assetRoutes, { prefix: '/api/v1/assets' });
await app.register(projectRoutes, { prefix: '/api/v1/projects' });
await app.register(jobRoutes, { prefix: '/api/v1/jobs' });
await app.register(voiceRoutes, { prefix: '/api/v1/voice' });
await app.register(visualRoutes, { prefix: '/api/v1/visual' });
await app.register(billingRoutes, { prefix: '/api/v1/billing' });

const start = async () => {
  try {
    await app.listen({ port: env.PORT, host: '0.0.0.0' });
    app.log.info(`WONDER API running on http://localhost:${env.PORT}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

start();
