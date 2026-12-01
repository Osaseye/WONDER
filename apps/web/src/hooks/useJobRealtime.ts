import { useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';
import { wonderApi } from '@/services/api';

export interface LiveJobState {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progressPercent: number;
  stepMessage: string;
  outputUrl?: string | null;
  errorMessage?: string | null;
  transport: 'websocket' | 'poll';
}

/**
 * Subscribes to real-time GPU job progress via Supabase Realtime WebSockets
 * (with automatic HTTP polling fallback if Realtime is unavailable).
 */
export function useJobRealtime(
  jobId: string | null,
  onTerminal?: (job: LiveJobState) => void
) {
  const [liveJob, setLiveJob] = useState<LiveJobState | null>(null);
  const onTerminalRef = useRef(onTerminal);

  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);

  useEffect(() => {
    if (!jobId) {
      return;
    }

    let active = true;
    let settled = false;
    const supabase = getSupabaseClient();
    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;

    const applyUpdate = (
      row: {
        status?: string;
        progress_percent?: number;
        progressPercent?: number;
        step_message?: string | null;
        stepMessage?: string | null;
        output_url?: string | null;
        outputUrl?: string | null;
        error_message?: string | null;
        errorMessage?: string | null;
      },
      transport: 'websocket' | 'poll'
    ) => {
      if (!active) return;
      const next: LiveJobState = {
        id: jobId,
        status: (row.status as LiveJobState['status']) ?? 'processing',
        progressPercent: row.progress_percent ?? row.progressPercent ?? 10,
        stepMessage:
          row.step_message ?? row.stepMessage ?? 'Running on Modal GPU worker...',
        outputUrl: row.output_url ?? row.outputUrl ?? null,
        errorMessage: row.error_message ?? row.errorMessage ?? null,
        transport,
      };
      setLiveJob(next);
      if (!settled && (next.status === 'completed' || next.status === 'failed')) {
        settled = true;
        onTerminalRef.current?.(next);
      }
    };

    if (supabase) {
      channel = supabase
        .channel(`wonder-job-${jobId}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'jobs',
            filter: `id=eq.${jobId}`,
          },
          (payload) => {
            applyUpdate(payload.new as Record<string, unknown>, 'websocket');
          }
        )
        .subscribe();
    }

    // Light backup poll every 3s in case a network blocks WebSockets
    const pollId = window.setInterval(async () => {
      try {
        const res = await wonderApi.getJob(jobId);
        applyUpdate(res.job, 'poll');
        if (res.job.status === 'completed' || res.job.status === 'failed') {
          window.clearInterval(pollId);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(pollId);
      if (supabase && channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [jobId]);

  return jobId ? liveJob : null;
}
