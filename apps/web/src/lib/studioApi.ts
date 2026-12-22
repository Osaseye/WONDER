/**
 * Typed frontend <-> backend job contracts for WONDER Inference Engines.
 * Supports both Face-Only (FaceEngine) and Full-Body (FaceEngine + MotionEngine)
 * transfer with optional multi-angle reference images for higher identity fidelity.
 */

export type EngineJobStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type VisualTransferScope = 'face' | 'body';

export interface VisualJobRequest {
  scope: VisualTransferScope;
  sourceImageName: string;
  extraReferenceImageNames: string[];
  drivingVideoName: string;
  identityPreservation: number; // 0..100
  motionOrExpressionTransfer: number; // 0..100
  lipSyncLock: boolean;
  temporalConsistency: boolean;
  resolution: '720p' | '1080p' | '4K';
}

export interface VisualJobResult {
  jobId: string;
  status: EngineJobStatus;
  scope: VisualTransferScope;
  outputFileName: string;
  resolution: '720p' | '1080p' | '4K';
  createdAt: string;
}

export async function submitVisualJob(
  req: VisualJobRequest
): Promise<VisualJobResult> {
  // Simulated async job round-trip; swap with fetch('/api/visual/jobs', ...) when backend is live
  await new Promise((resolve) => window.setTimeout(resolve, 850));
  const baseName = req.sourceImageName.replace(/\.[^.]+$/, '').replace(/[^\w-]/g, '');
  const tag = req.scope === 'body' ? 'FullBody' : 'Face';
  return {
    jobId: `vis_${Date.now()}`,
    status: 'completed',
    scope: req.scope,
    outputFileName: `${baseName || 'Wonder'}_${tag}_${req.resolution}.mp4`,
    resolution: req.resolution,
    createdAt: 'Just now',
  };
}
