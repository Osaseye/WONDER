import type { FastifyReply } from 'fastify';

const DEFAULT_ADMIN_EMAILS = ['sadebowale092@gmail.com'];

const ADMIN_EMAIL_SET = new Set<string>([
  ...DEFAULT_ADMIN_EMAILS,
  ...(process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
]);

const STAFF_ROLES = new Set<string>(['admin', 'staff']);

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAIL_SET.has(email.trim().toLowerCase());
}

export function isStaffRole(
  role?: string | null,
  email?: string | null
): boolean {
  if (role && STAFF_ROLES.has(role.trim().toLowerCase())) {
    return true;
  }
  return isAdminEmail(email);
}

export type PlanTierId = 'starter' | 'creator' | 'studio';

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const PLAN_STORAGE_QUOTA_BYTES: Record<PlanTierId, number> = {
  starter: 500 * MB,
  creator: 15 * GB,
  studio: 100 * GB,
};

export const MAX_UPLOAD_SIZE_BYTES: Record<'image' | 'audio' | 'video', number> = {
  image: 25 * MB,
  audio: 100 * MB,
  video: 250 * MB,
};

export const PLAN_CONCURRENT_JOB_LIMIT: Record<PlanTierId, number> = {
  starter: 1,
  creator: 2,
  studio: 4,
};

export function getPlanStorageQuotaBytes(tier?: string | null): number {
  if (tier === 'creator') return PLAN_STORAGE_QUOTA_BYTES.creator;
  if (tier === 'studio') return PLAN_STORAGE_QUOTA_BYTES.studio;
  return PLAN_STORAGE_QUOTA_BYTES.starter;
}

export function getPlanConcurrentJobLimit(tier?: string | null): number {
  if (tier === 'creator') return PLAN_CONCURRENT_JOB_LIMIT.creator;
  if (tier === 'studio') return PLAN_CONCURRENT_JOB_LIMIT.studio;
  return PLAN_CONCURRENT_JOB_LIMIT.starter;
}

export type RateLimitBucket = 'visual' | 'voice' | 'export' | 'captions' | 'upload';

export const RATE_LIMIT_RULES: Record<RateLimitBucket, { max: number; windowMs: number; label: string }> = {
  visual: { max: 5, windowMs: 10 * 60_000, label: 'Visual Studio generations' },
  voice: { max: 20, windowMs: 10 * 60_000, label: 'Voice Studio generations' },
  export: { max: 10, windowMs: 10 * 60_000, label: 'Create Studio exports' },
  captions: { max: 15, windowMs: 10 * 60_000, label: 'Auto-captions requests' },
  upload: { max: 40, windowMs: 10 * 60_000, label: 'Media uploads' },
};

const requestLog = new Map<string, number[]>();

export function checkRateLimit(
  bucket: RateLimitBucket,
  userId: string,
  email?: string | null,
  role?: string | null
): { allowed: true } | { allowed: false; retryAfterSec: number; message: string } {
  if (isStaffRole(role, email)) {
    return { allowed: true };
  }

  const rule = RATE_LIMIT_RULES[bucket];
  const key = `${bucket}:${userId}`;
  const now = Date.now();
  const windowStart = now - rule.windowMs;
  const recent = (requestLog.get(key) ?? []).filter((ts) => ts > windowStart);

  if (recent.length >= rule.max) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + rule.windowMs - now) / 1000));
    requestLog.set(key, recent);
    return {
      allowed: false,
      retryAfterSec,
      message: `Rate limit reached for ${rule.label}. Please wait ${retryAfterSec}s before trying again.`,
    };
  }

  recent.push(now);
  requestLog.set(key, recent);
  return { allowed: true };
}

export function enforceRateLimit(
  reply: FastifyReply,
  bucket: RateLimitBucket,
  userId: string,
  email?: string | null,
  role?: string | null
): boolean {
  const result = checkRateLimit(bucket, userId, email, role);
  if (!result.allowed) {
    reply
      .header('Retry-After', String(result.retryAfterSec))
      .status(429)
      .send({
        error: result.message,
        code: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
      });
    return false;
  }
  return true;
}
