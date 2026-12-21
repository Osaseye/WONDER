import type { JobType } from '../types.js';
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
function resolveModalBaseUrl(type: JobType): string | undefined {
  if (type.startsWith('voice_')) {
    return env.MODAL_VOICE_ENDPOINT_URL ?? env.MODAL_ENDPOINT_URL;
  }
  if (type.startsWith('visual_')) {
    return env.MODAL_VISUAL_ENDPOINT_URL ?? env.MODAL_ENDPOINT_URL;
  }
  return env.MODAL_CREATE_ENDPOINT_URL ?? env.MODAL_ENDPOINT_URL;
}

export function getInferenceProviderReadiness(type: JobType): {
  ready: boolean;
  reason?: string;
} {
  if (env.INFERENCE_PROVIDER === 'modal') {
    const modalBaseUrl = resolveModalBaseUrl(type);
    if (!modalBaseUrl) {
      return {
        ready: false,
        reason: `GPU inference endpoint is not configured for ${type}.`,
      };
    }
    return { ready: true };
  }

  if (env.INFERENCE_PROVIDER === 'mock' && env.NODE_ENV !== 'production') {
    return { ready: true };
  }

  return {
    ready: false,
    reason: `Inference provider "${env.INFERENCE_PROVIDER}" is not active in this environment.`,
  };
}

export async function dispatchInferenceJob(
  req: DispatchJobRequest
): Promise<DispatchJobResult> {
  const readiness = getInferenceProviderReadiness(req.type);
  if (!readiness.ready) {
    throw new Error(readiness.reason || 'Inference provider unavailable');
  }

  const webhookUrl = `${env.API_PUBLIC_URL.replace(/\/$/, '')}/api/v1/jobs/${req.jobId}/webhook`;

  const modalBaseUrl = resolveModalBaseUrl(req.type);
  if (env.INFERENCE_PROVIDER === 'modal' && modalBaseUrl) {
    const res = await fetch(`${modalBaseUrl.replace(/\/$/, '')}/${req.type}`, {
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
      stepMessage: 'Processing in studio...',
    };
  }

  // Only reachable in non-production explicit mock mode
  return {
    provider: 'mock',
    accepted: true,
    stepMessage: 'Queued for processing...',
  };
}
