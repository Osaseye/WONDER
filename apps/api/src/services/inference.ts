import type { JobType } from '@wonder/types';
import { env } from '../config/env.js';

export interface DispatchJobRequest {
  jobId: string;
  userId: string;
  type: JobType;
  inputPayload: Record<string, unknown>;
}

export interface DispatchJobResult {
  provider: 'mock' | 'modal' | 'fal' | 'ffmpeg';
  accepted: boolean;
  externalRunId?: string;
  stepMessage: string;
}

/**
 * Pluggable GPU Inference Adapter.
 * - Phase 1 (`mock`): immediately accepts jobs for end-to-end API testing without GPU spend.
 * - Phase 2 (`modal`): dispatches to your serverless Modal Python/PyTorch GPU endpoints ($30/mo free tier).
 * - Phase 2 (`fal`): optional managed API fallback for instant LivePortrait / TTS / Lip-Sync.
 */
export async function dispatchInferenceJob(
  req: DispatchJobRequest
): Promise<DispatchJobResult> {
  const webhookUrl = `${env.API_PUBLIC_URL.replace(/\/$/, '')}/api/v1/jobs/${req.jobId}/webhook`;

  if (env.INFERENCE_PROVIDER === 'modal' && env.MODAL_ENDPOINT_URL) {
    const res = await fetch(`${env.MODAL_ENDPOINT_URL.replace(/\/$/, '')}/${req.type}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.MODAL_AUTH_TOKEN ? { Authorization: `Bearer ${env.MODAL_AUTH_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        jobId: req.jobId,
        userId: req.userId,
        type: req.type,
        payload: req.inputPayload,
        webhookUrl,
        webhookSecret: env.WORKER_WEBHOOK_SECRET,
      }),
    });

    if (!res.ok) {
      throw new Error(`Modal worker rejected job (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json().catch(() => ({}))) as { runId?: string };
    return {
      provider: 'modal',
      accepted: true,
      externalRunId: data.runId,
      stepMessage: 'Dispatched to Modal serverless GPU worker',
    };
  }

  // Default: Phase 1 local/dev mock provider
  return {
    provider: 'mock',
    accepted: true,
    stepMessage: 'Queued on local mock inference adapter (plug in Modal in Phase 2)',
  };
}
