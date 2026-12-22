import type { JobType } from '../../types.js';
import { getSupabaseAdmin } from '../../db/supabase.js';
import {
  dispatchInferenceJob,
  getInferenceProviderReadiness,
} from '../../services/inference.js';
import { calculateJobTokenCost } from '../billing/pricing.js';
import {
  getPlanConcurrentJobLimit,
  isStaffRole,
  RATE_LIMIT_RULES,
  type RateLimitBucket,
} from '../../config/limits.js';
import { reportGpuAlert } from '../../services/observability.js';

export class InsufficientTokensError extends Error {
  statusCode = 402;
  required: number;
  available: number;

  constructor(required: number, available: number) {
    super(`Insufficient tokens: requires ${required}, available ${available}`);
    this.name = 'InsufficientTokensError';
    this.required = required;
    this.available = available;
  }
}

export class TooManyActiveJobsError extends Error {
  statusCode = 429;
  activeCount: number;
  limit: number;

  constructor(activeCount: number, limit: number) {
    super(
      `You already have ${activeCount} active job${activeCount === 1 ? '' : 's'} running (plan limit: ${limit}). Wait for a job to finish before starting another.`
    );
    this.name = 'TooManyActiveJobsError';
    this.activeCount = activeCount;
    this.limit = limit;
  }
}

export class JobRateLimitExceededError extends Error {
  statusCode = 429;
  retryAfterSec: number;
  bucket: RateLimitBucket;

  constructor(label: string, retryAfterSec: number, bucket: RateLimitBucket) {
    super(`Rate limit reached for ${label}. Please wait ${retryAfterSec}s before trying again.`);
    this.name = 'JobRateLimitExceededError';
    this.retryAfterSec = retryAfterSec;
    this.bucket = bucket;
  }
}

export interface CreateJobParams {
  userId: string;
  userEmail?: string | null;
  userRole?: string | null;
  projectId?: string | null;
  type: JobType;
  inputPayload: Record<string, unknown>;
}

function getRateLimitGroupForJobType(type: JobType): {
  bucket: RateLimitBucket;
  jobTypes: JobType[];
} {
  if (type === 'visual_face' || type === 'visual_body') {
    return { bucket: 'visual', jobTypes: ['visual_face', 'visual_body'] };
  }
  if (type === 'voice_tts' || type === 'voice_clone' || type === 'voice_convert') {
    return { bucket: 'voice', jobTypes: ['voice_tts', 'voice_clone', 'voice_convert'] };
  }
  return { bucket: 'export', jobTypes: ['create_export', 'mouth_sync', 'create_mouth_sync'] };
}

export async function createAndDispatchJob(params: CreateJobParams) {
  const readiness = getInferenceProviderReadiness(params.type);
  if (!readiness.ready) {
    const err = new Error(readiness.reason || 'Inference provider unavailable') as Error & {
      statusCode?: number;
    };
    err.statusCode = 503;
    throw err;
  }

  const supabase = getSupabaseAdmin();
  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();
  const cost = calculateJobTokenCost(params.type, params.inputPayload);
  let remainingBalance: number | undefined;

  if (supabase) {
    // 0. Load profile tier & role (gracefully handle deployments without profiles.role column)
    let profileTier: string | null = null;
    let profileRole: string | null = params.userRole ?? null;
    const profileWithRole = await supabase
      .from('profiles')
      .select('tier, role')
      .eq('id', params.userId)
      .maybeSingle();

    if (!profileWithRole.error && profileWithRole.data) {
      profileTier = (profileWithRole.data as { tier?: string | null }).tier ?? null;
      profileRole = (profileWithRole.data as { role?: string | null }).role ?? profileRole;
    } else if (profileWithRole.error) {
      const fallbackProfile = await supabase
        .from('profiles')
        .select('tier')
        .eq('id', params.userId)
        .maybeSingle();
      profileTier = fallbackProfile.data?.tier ?? null;
    }

    const isStaff = isStaffRole(profileRole, params.userEmail);

    // 0b. Enforce concurrent active GPU job cap AND Supabase-backed sliding-window rate limit (bypassed for staff/admin)
    if (!isStaff) {
      const nowMs = Date.now();
      const fifteenMinAgo = new Date(nowMs - 15 * 60_000).toISOString();
      const { bucket, jobTypes } = getRateLimitGroupForJobType(params.type);
      const rateRule = RATE_LIMIT_RULES[bucket];
      const windowStartIso = new Date(nowMs - rateRule.windowMs).toISOString();

      const [activeRes, windowRes] = await Promise.all([
        supabase
          .from('jobs')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', params.userId)
          .in('status', ['queued', 'processing'])
          .gte('created_at', fifteenMinAgo),
        supabase
          .from('jobs')
          .select('created_at', { count: 'exact' })
          .eq('user_id', params.userId)
          .in('type', jobTypes)
          .gte('created_at', windowStartIso)
          .order('created_at', { ascending: true })
          .limit(1),
      ]);

      const limit = getPlanConcurrentJobLimit(profileTier);
      const activeCount = activeRes.count ?? 0;
      if (activeCount >= limit) {
        throw new TooManyActiveJobsError(activeCount, limit);
      }

      const recentCount = windowRes.count ?? 0;
      if (recentCount >= rateRule.max) {
        const oldestRaw = windowRes.data?.[0]?.created_at as string | undefined;
        const oldestMs = oldestRaw ? Date.parse(oldestRaw) : NaN;
        const retryAfterSec = Number.isFinite(oldestMs)
          ? Math.max(1, Math.ceil((oldestMs + rateRule.windowMs - nowMs) / 1000))
          : Math.max(1, Math.ceil(rateRule.windowMs / 1000));
        throw new JobRateLimitExceededError(rateRule.label, retryAfterSec, bucket);
      }
    }

    // 1. Persist job first so ledger row can reference job_id
    const { error } = await supabase.from('jobs').insert({
      id: jobId,
      user_id: params.userId,
      project_id: params.projectId ?? null,
      type: params.type,
      status: 'queued',
      provider: 'mock',
      progress_percent: 0,
      token_cost: cost.tokens,
      step_message: 'Verifying token balance',
      input_payload: params.inputPayload,
    });
    if (error) {
      throw new Error(`Failed to persist job in Supabase: ${error.message}`);
    }

    // 2. Atomically check & deduct tokens BEFORE dispatching to Modal GPU
    if (cost.tokens > 0) {
      const { data: deductData, error: deductErr } = await supabase.rpc(
        'deduct_user_tokens',
        {
          p_user_id: params.userId,
          p_amount: cost.tokens,
          p_reason: cost.reason,
          p_job_id: jobId,
        }
      );

      if (deductErr) {
        await supabase
          .from('jobs')
          .update({ status: 'failed', error_message: deductErr.message })
          .eq('id', jobId);
        throw new Error(`Token deduction failed: ${deductErr.message}`);
      }

      const row = Array.isArray(deductData) ? deductData[0] : deductData;
      if (!row?.ok) {
        await supabase
          .from('jobs')
          .update({
            status: 'failed',
            error_message: `Insufficient tokens (required ${cost.tokens}, available ${row?.new_balance ?? 0})`,
          })
          .eq('id', jobId);
        throw new InsufficientTokensError(cost.tokens, row?.new_balance ?? 0);
      }

      remainingBalance = row.new_balance;
    }
  }

  try {
    const dispatch = await dispatchInferenceJob({
      jobId,
      userId: params.userId,
      type: params.type,
      inputPayload: params.inputPayload,
    });

    if (supabase) {
      // Only move queued -> processing so a fast worker completion callback is never overwritten
      await supabase
        .from('jobs')
        .update({
          provider: dispatch.provider,
          status: 'processing',
          progress_percent: 10,
          step_message: dispatch.stepMessage,
          updated_at: new Date().toISOString(),
        })
        .eq('id', jobId)
        .eq('status', 'queued');
    }

    return {
      id: jobId,
      userId: params.userId,
      projectId: params.projectId ?? null,
      type: params.type,
      status: 'processing' as const,
      provider: dispatch.provider,
      progressPercent: 10,
      tokenCost: cost.tokens,
      remainingBalance,
      stepMessage: dispatch.stepMessage,
      outputAssetId: null,
      outputR2Key: null,
      outputMetadata: null,
      createdAt: now,
    };
  } catch (err) {
    reportGpuAlert('job_dispatch_failed', {
      jobId,
      userId: params.userId,
      type: params.type,
      error: err instanceof Error ? err.message : String(err),
    });
    // Immediate automatic refund if dispatch itself fails
    if (supabase && cost.tokens > 0) {
      await supabase.rpc('refund_user_tokens', {
        p_user_id: params.userId,
        p_amount: cost.tokens,
        p_reason: `Refund: ${cost.reason} (dispatch failed)`,
        p_job_id: jobId,
      });
      await supabase
        .from('jobs')
        .update({
          status: 'failed',
          error_message: err instanceof Error ? err.message : String(err),
          updated_at: new Date().toISOString(),
        })
        .eq('id', jobId);
    }
    throw err;
  }
}
