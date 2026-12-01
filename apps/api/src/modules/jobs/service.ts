import type { JobType } from '../../types.js';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { dispatchInferenceJob } from '../../services/inference.js';
import { calculateJobTokenCost } from '../billing/pricing.js';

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

export interface CreateJobParams {
  userId: string;
  projectId?: string | null;
  type: JobType;
  inputPayload: Record<string, unknown>;
}

export async function createAndDispatchJob(params: CreateJobParams) {
  const supabase = getSupabaseAdmin();
  const jobId = crypto.randomUUID();
  const now = new Date().toISOString();
  const cost = calculateJobTokenCost(params.type, params.inputPayload);
  let remainingBalance: number | undefined;

  if (supabase) {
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
      await supabase
        .from('jobs')
        .update({
          provider: dispatch.provider,
          status: 'processing',
          progress_percent: 10,
          step_message: dispatch.stepMessage,
          updated_at: new Date().toISOString(),
        })
        .eq('id', jobId);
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
      createdAt: now,
    };
  } catch (err) {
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
