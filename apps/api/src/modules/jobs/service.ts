import type { JobType } from '@wonder/types';
import { getSupabaseAdmin } from '../../db/supabase.js';
import { dispatchInferenceJob } from '../../services/inference.js';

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

  if (supabase) {
    const { error } = await supabase.from('jobs').insert({
      id: jobId,
      user_id: params.userId,
      project_id: params.projectId ?? null,
      type: params.type,
      status: 'queued',
      provider: 'mock',
      progress_percent: 0,
      step_message: 'Queued for processing',
      input_payload: params.inputPayload,
    });
    if (error) {
      throw new Error(`Failed to persist job in Supabase: ${error.message}`);
    }
  }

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
    stepMessage: dispatch.stepMessage,
    createdAt: now,
  };
}
