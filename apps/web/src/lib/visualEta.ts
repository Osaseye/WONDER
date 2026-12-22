export interface SavingVisualJob {
  tempId: string;
  jobId?: string;
  title: string;
  scope: 'face' | 'body';
  resolution: '720p' | '1080p' | '4K';
  progressPercent: number;
  stepMessage: string;
  startedAt: number;
  estimatedTotalSec: number;
}

export function computeVisualEtaSec(job: SavingVisualJob, nowMs: number): number {
  const elapsedSec = Math.max(0, Math.floor((nowMs - job.startedAt) / 1000));
  if (job.progressPercent >= 95) return 3;
  if (job.progressPercent >= 35) {
    const measuredRem = Math.round(
      elapsedSec * ((100 - job.progressPercent) / Math.max(1, job.progressPercent))
    );
    const baselineRem = Math.max(5, job.estimatedTotalSec - elapsedSec);
    return Math.max(4, Math.round(measuredRem * 0.7 + baselineRem * 0.3));
  }
  return Math.max(8, job.estimatedTotalSec - elapsedSec);
}

export function formatEtaShort(sec: number): string {
  if (sec <= 4) return 'Almost done';
  if (sec < 60) return `~${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `~${m}m ${s}s` : `~${m}m`;
}

export function formatElapsedClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
