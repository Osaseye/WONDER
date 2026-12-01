import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(4000),
  CORS_ORIGINS: z
    .string()
    .default(
      'http://localhost:5173,http://localhost:5174,http://localhost:5175,https://wonder-ng.vercel.app'
    ),

  // Supabase
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),

  // Cloudflare R2 (wonder-media)
  R2_ACCOUNT_ID: z.string().default('44b002b4c60b30d7824a59b1975a0349'),
  R2_BUCKET: z.string().default('wonder-media'),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_PUBLIC_BASE_URL: z.string().url().optional(),

  // Pluggable GPU Inference Provider
  INFERENCE_PROVIDER: z.enum(['mock', 'modal', 'fal']).default('mock'),
  MODAL_ENDPOINT_URL: z.string().url().optional(),
  MODAL_VOICE_ENDPOINT_URL: z.string().url().optional(),
  MODAL_VISUAL_ENDPOINT_URL: z.string().url().optional(),
  MODAL_CREATE_ENDPOINT_URL: z.string().url().optional(),
  MODAL_AUTH_TOKEN: z.string().optional(),
  FAL_KEY: z.string().optional(),
  WORKER_WEBHOOK_SECRET: z.string().default('wonder-dev-webhook-secret'),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

export const allowedCorsOrigins = env.CORS_ORIGINS.split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export const isSupabaseConfigured = Boolean(
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
);

export const isR2Configured = Boolean(
  env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY
);
