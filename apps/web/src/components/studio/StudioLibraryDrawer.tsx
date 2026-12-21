import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  X,
  Play,
  DownloadSimple,
  ArrowUpRight,
  SignOut,
  Check,
  ArrowsClockwise,
  FilmSlate,
  Waveform,
  Trash,
  GearSix,
  CircleNotch,
  PencilSimple,
  MagnifyingGlass,
  WarningCircle,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { StudioSlideDrawer } from '@/components/common/StudioOverlay';
import { WONDER_PLANS, type PlanTier } from '@/data/billingConfig';
import type { StudioRender, StudioVoice } from '@/data/studioVoices';
import { getSupabaseClient } from '@/lib/supabase';
import {
  downloadMediaFile,
  inferMediaExtension,
  sanitizeDownloadFilename,
} from '@/lib/downloadMedia';
import { wonderApi, type JobRecord } from '@/services/api';
import {
  computeVisualEtaSec,
  formatElapsedClock,
  formatEtaShort,
  type SavingVisualJob,
} from '@/lib/visualEta';

export interface SavingVoiceClone {
  tempId: string;
  name: string;
  accent: string;
}

interface StudioLibraryDrawerProps {
  open: boolean;
  onClose: () => void;
  voices: StudioVoice[];
  savingVoices?: SavingVoiceClone[];
  savingVisuals?: SavingVisualJob[];
  defaultTab?: 'creations' | 'voices' | 'renders';
  selectedVoiceId: string;
  onSelectVoice: (id: string) => void;
  onDeleteVoice?: (voice: StudioVoice) => void | Promise<void>;
  onStartNewClone: () => void;
  renders: StudioRender[];
  activeRenderId: string | null;
  onPlayRender: (id: string) => void;
  onRenameRender?: (id: string, title: string) => void;
  onDeleteRender?: (id: string) => void;
  onPlayCreationAudio: (job: {
    id: string;
    title: string;
    outputUrl: string;
  }) => void;
  roleLabel: string;
  planTier: PlanTier;
  tokenBalance: number;
  balanceLoading?: boolean;
  onUpgradeClick: () => void;
}

type StudioFilter = 'all' | 'voice' | 'visual' | 'create';

const JOB_TYPE_LABELS: Record<JobRecord['type'], string> = {
  voice_tts: 'Voice TTS',
  voice_clone: 'Voice Clone',
  voice_convert: 'Voice Convert',
  visual_face: 'Face Transfer',
  visual_body: 'Full-Body Transfer',
  create_mouth_sync: 'AI Mouth-Sync',
  create_export: 'Create Export',
};

function isVideoJob(type: JobRecord['type']): boolean {
  return (
    type === 'visual_face' ||
    type === 'visual_body' ||
    type === 'create_mouth_sync' ||
    type === 'create_export'
  );
}

function isAudioJob(type: JobRecord['type']): boolean {
  return type === 'voice_tts' || type === 'voice_clone' || type === 'voice_convert';
}

function matchesFilter(type: JobRecord['type'], filter: StudioFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'voice') return type.startsWith('voice_');
  if (filter === 'visual') return type.startsWith('visual_');
  return type.startsWith('create_');
}

const CREATIONS_PAGE_SIZE = 15;

export const StudioLibraryDrawer: React.FC<StudioLibraryDrawerProps> = ({
  open,
  onClose,
  voices,
  savingVoices = [],
  savingVisuals = [],
  defaultTab,
  selectedVoiceId,
  onSelectVoice,
  onDeleteVoice,
  onStartNewClone,
  renders,
  activeRenderId,
  onPlayRender,
  onRenameRender,
  onDeleteRender,
  onPlayCreationAudio,
  roleLabel,
  planTier,
  tokenBalance,
  balanceLoading = false,
  onUpgradeClick,
}) => {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<'creations' | 'voices' | 'renders'>('creations');
  const [filter, setFilter] = useState<StudioFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(CREATIONS_PAGE_SIZE);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [hasLoadedJobs, setHasLoadedJobs] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [expandedVideoJobId, setExpandedVideoJobId] = useState<string | null>(null);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editingJobTitle, setEditingJobTitle] = useState('');
  const [savingJobRename, setSavingJobRename] = useState(false);
  const [editingRenderId, setEditingRenderId] = useState<string | null>(null);
  const [editingRenderTitle, setEditingRenderTitle] = useState('');
  const [deletingJobIds, setDeletingJobIds] = useState<Record<string, boolean>>({});
  const [deletingVoiceIds, setDeletingVoiceIds] = useState<Record<string, boolean>>({});
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [refreshedUrls, setRefreshedUrls] = useState<Record<string, string>>({});
  const refreshedIdsRef = useRef<Set<string>>(new Set());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (savingVisuals.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [savingVisuals.length]);

  const fetchCreations = useCallback(async () => {
    setLoadingJobs(true);
    setFetchError(null);
    try {
      const res = await wonderApi.listJobs();
      setJobs((res.jobs ?? []).filter((j) => j.type !== 'voice_clone'));
      setFetchError(null);
    } catch (err) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setFetchError(
        offline
          ? 'You appear to be offline. Reconnect and retry to load your creations.'
          : err instanceof Error && err.message
            ? err.message
            : 'Unable to load creations right now. Please try again.'
      );
    } finally {
      setLoadingJobs(false);
      setHasLoadedJobs(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    if (defaultTab) {
      Promise.resolve().then(() => {
        if (active) setTab(defaultTab);
      });
    }
    wonderApi
      .listJobs()
      .then((res) => {
        if (active) {
          setJobs((res.jobs ?? []).filter((j) => j.type !== 'voice_clone'));
          setFetchError(null);
        }
      })
      .catch((err) => {
        if (active) {
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          setFetchError(
            offline
              ? 'You appear to be offline. Reconnect and retry to load your creations.'
              : err instanceof Error && err.message
                ? err.message
                : 'Unable to load creations right now. Please try again.'
          );
        }
      })
      .finally(() => {
        if (active) {
          setHasLoadedJobs(true);
        }
      });
    return () => {
      active = false;
    };
  }, [open, defaultTab, savingVisuals.length]);

  const handleDeleteCreation = async (jobId: string) => {
    if (deletingJobIds[jobId]) return;
    setDeletingJobIds((prev) => ({ ...prev, [jobId]: true }));
    try {
      await wonderApi.deleteJob(jobId);
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      setExpandedVideoJobId((prev) => (prev === jobId ? null : prev));
      if (editingJobId === jobId) {
        setEditingJobId(null);
        setEditingJobTitle('');
      }
      toast.success('Creation deleted');
    } catch (err) {
      toast.error('Failed to delete creation', {
        description: err instanceof Error ? err.message : 'Try again shortly.',
      });
    } finally {
      setDeletingJobIds((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
    }
  };

  const handleDeleteVoiceItem = async (voice: StudioVoice) => {
    if (!onDeleteVoice || deletingVoiceIds[voice.id]) return;
    setDeletingVoiceIds((prev) => ({ ...prev, [voice.id]: true }));
    try {
      await onDeleteVoice(voice);
    } finally {
      setDeletingVoiceIds((prev) => {
        const next = { ...prev };
        delete next[voice.id];
        return next;
      });
    }
  };

  const handleSaveJobRename = async (jobId: string) => {
    const trimmed = editingJobTitle.trim();
    if (!trimmed) {
      setEditingJobId(null);
      setEditingJobTitle('');
      return;
    }
    setSavingJobRename(true);
    try {
      const res = await wonderApi.renameJob(jobId, trimmed);
      setJobs((prev) =>
        prev.map((j) => {
          if (j.id !== jobId) return j;
          if (res?.job) return res.job;
          return {
            ...j,
            input_payload: { ...(j.input_payload ?? {}), title: trimmed },
            inputPayload: { ...(j.inputPayload ?? {}), title: trimmed },
          };
        })
      );
      onRenameRender?.(jobId, trimmed);
      setEditingJobId(null);
      setEditingJobTitle('');
      toast.success('Creation renamed');
    } catch (err) {
      toast.error('Failed to rename creation', {
        description: err instanceof Error ? err.message : 'Try again shortly.',
      });
    } finally {
      setSavingJobRename(false);
    }
  };

  const handleSaveRenderRename = (renderId: string) => {
    const trimmed = editingRenderTitle.trim();
    if (trimmed && onRenameRender) {
      onRenameRender(renderId, trimmed);
      toast.success('Audio renamed');
    }
    setEditingRenderId(null);
    setEditingRenderTitle('');
  };

  const handleDownloadMedia = async (
    id: string,
    url: string,
    rawTitle: string,
    fallbackExt: 'mp4' | 'wav' | 'mp3'
  ) => {
    if (downloadingIds[id]) return;
    setDownloadingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const ext = inferMediaExtension(url, fallbackExt);
      const filename = sanitizeDownloadFilename(rawTitle, ext);
      await downloadMediaFile(url, filename);
      toast.success('Download started', { description: filename });
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const handleSignOut = async () => {
    try {
      const sb = getSupabaseClient();
      if (sb) await sb.auth.signOut();
    } catch {
      // Ignore sign-out network errors
    }
    onClose();
    navigate('/signin');
  };

  const currentPlan =
    WONDER_PLANS.find((p) => p.id === planTier) ?? WONDER_PLANS[0];
  const tokenMeterPct = Math.min(
    100,
    Math.round((tokenBalance / Math.max(1, currentPlan.monthlyTokens)) * 100)
  );
  const savingVisualJobIds = new Set(
    savingVisuals.map((v) => v.jobId).filter((id): id is string => Boolean(id))
  );
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const visibleSavingVisuals =
    filter === 'all' || filter === 'visual'
      ? savingVisuals.filter((v) => {
          if (!normalizedSearch) return true;
          const haystack = `${v.title} ${v.scope === 'body' ? 'full-body transfer' : 'face transfer'}`.toLowerCase();
          return haystack.includes(normalizedSearch);
        })
      : [];
  const filteredJobs = jobs.filter((j) => {
    if (savingVisualJobIds.has(j.id) || !matchesFilter(j.type, filter)) return false;
    if (!normalizedSearch) return true;
    const rawTitle = j.input_payload?.title ?? j.inputPayload?.title;
    const customTitle = typeof rawTitle === 'string' ? rawTitle.trim() : '';
    const typeLabel = JOB_TYPE_LABELS[j.type] ?? j.type;
    const haystack = `${customTitle} ${typeLabel} ${j.type} ${j.status}`.toLowerCase();
    return haystack.includes(normalizedSearch);
  });
  const paginatedJobs = filteredJobs.slice(0, visibleCount);
  const hasMoreJobs = filteredJobs.length > visibleCount;
  const isCreationsLoading =
    visibleSavingVisuals.length === 0 &&
    (!hasLoadedJobs || (loadingJobs && jobs.length === 0 && !fetchError));
  const totalCreationCount =
    jobs.filter((j) => !savingVisualJobIds.has(j.id)).length + savingVisuals.length;
  const totalVoiceCount = voices.length + savingVoices.length;

  return (
    <StudioSlideDrawer open={open} onClose={onClose} ariaLabel="Studio library">
        {/* Top Bar */}
        <div className="px-4 sm:px-8 h-16 sm:h-20 shrink-0 border-b border-line flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-canvas-recessed min-w-0 overflow-x-auto no-scrollbar">
            {(
              [
                {
                  id: 'creations',
                  label: hasLoadedJobs
                    ? `Creations (${totalCreationCount})`
                    : savingVisuals.length > 0
                      ? `Creations (${savingVisuals.length})`
                      : 'Creations (…)',
                },
                { id: 'voices', label: `Voices (${totalVoiceCount})` },
                { id: 'renders', label: `Session (${renders.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                  tab === item.id
                    ? 'bg-white text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {item.id === 'creations' && savingVisuals.length > 0 && (
                  <CircleNotch weight="bold" className="w-3 h-3 animate-spin text-ink shrink-0" />
                )}
                {item.id === 'voices' && savingVoices.length > 0 && (
                  <CircleNotch weight="bold" className="w-3 h-3 animate-spin text-ink shrink-0" />
                )}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className="w-9 h-9 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors shrink-0"
          >
            <X weight="bold" className="w-4 h-4" />
          </button>
        </div>

        {/* Airy Scrollable Drawer Body (Hidden Scrollbar) */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-4 sm:px-8 py-5 sm:py-6">
          <AnimatePresence mode="wait" initial={false}>
          {tab === 'creations' && (
            <motion.div
              key="tab-creations"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 flex-wrap">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'voice', label: 'Voice' },
                      { id: 'visual', label: 'Visual' },
                      { id: 'create', label: 'Create' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setFilter(f.id);
                        setVisibleCount(CREATIONS_PAGE_SIZE);
                      }}
                      className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                        filter === f.id
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white text-ink-secondary border-line hover:border-line-strong hover:text-ink'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={fetchCreations}
                  disabled={loadingJobs}
                  aria-label="Refresh creations"
                  className="p-2 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors disabled:opacity-50"
                >
                  <ArrowsClockwise
                    weight="bold"
                    className={`w-3.5 h-3.5 ${loadingJobs ? 'animate-spin' : ''}`}
                  />
                </button>
              </div>

              {/* Compact Search Input */}
              <div className="relative">
                <MagnifyingGlass
                  weight="bold"
                  className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleCount(CREATIONS_PAGE_SIZE);
                  }}
                  placeholder="Search creations by title or type…"
                  aria-label="Search creations"
                  className="w-full pl-8 pr-8 py-2 rounded-xl bg-white border border-line text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setVisibleCount(CREATIONS_PAGE_SIZE);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                  >
                    <X weight="bold" className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Offline / Fetch Error Banner */}
              {fetchError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl border border-line-strong bg-canvas-recessed flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <WarningCircle weight="fill" className="w-4 h-4 text-ink shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-ink">
                        Unable to sync creations
                      </p>
                      <p className="text-[11px] text-ink-secondary leading-relaxed break-words">
                        {fetchError}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchCreations()}
                    disabled={loadingJobs}
                    className="px-3 py-1.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-[11px] font-semibold transition-colors shrink-0"
                  >
                    {loadingJobs ? 'Retrying…' : 'Retry'}
                  </button>
                </div>
              )}

              {isCreationsLoading ? (
                <div className="divide-y divide-line border-y border-line animate-pulse" aria-busy="true">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="py-4 flex items-center justify-between gap-3">
                      <div className="space-y-2 flex-1">
                        <div className="h-3.5 w-32 rounded-full bg-line" />
                        <div className="h-2.5 w-24 rounded-full bg-canvas-recessed" />
                      </div>
                      <div className="h-7 w-16 rounded-full bg-canvas-recessed" />
                    </div>
                  ))}
                </div>
              ) : filteredJobs.length === 0 && visibleSavingVisuals.length === 0 ? (
                fetchError ? null : normalizedSearch ? (
                  <div className="py-12 text-center space-y-2.5 border-y border-line">
                    <p className="text-sm font-semibold text-ink">
                      No matching creations
                    </p>
                    <p className="text-xs text-ink-secondary max-w-[280px] mx-auto">
                      No creations matched &ldquo;{searchQuery.trim()}&rdquo;.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="inline-flex items-center px-3.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-xs font-semibold text-ink transition-colors"
                    >
                      Clear search
                    </button>
                  </div>
                ) : (
                  <div className="py-12 text-center space-y-2 border-y border-line">
                    <p className="text-sm font-semibold text-ink">
                      No {filter === 'all' ? '' : `${filter} `}creations yet
                    </p>
                    <p className="text-xs text-ink-secondary max-w-[280px] mx-auto">
                      Your Voice, Visual, and Create renders saved in your studio appear here for instant replay and download.
                    </p>
                  </div>
                )
              ) : (
                <div className="space-y-4">
                <div className="divide-y divide-line border-y border-line">
                  {visibleSavingVisuals.map((saving) => {
                    const elapsedSec = Math.max(0, Math.floor((nowMs - saving.startedAt) / 1000));
                    const etaSec = computeVisualEtaSec(saving, nowMs);
                    const etaText =
                      etaSec <= 4 ? 'Almost done…' : `${formatEtaShort(etaSec)} left`;
                    return (
                      <div key={saving.tempId} className="py-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-ink min-w-0">
                                <FilmSlate weight="bold" className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                                <span className="truncate">{saving.title}</span>
                              </span>
                            </div>
                            <div className="font-mono text-[11px] text-ink-muted truncate">
                              {saving.scope === 'body' ? 'Full-Body Transfer' : 'Face Transfer'} · {saving.resolution} · {saving.stepMessage}
                            </div>
                          </div>

                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-canvas-recessed border border-line font-mono text-[10.5px] font-semibold text-ink shrink-0 tabular-nums">
                            <CircleNotch weight="bold" className="w-3 h-3 animate-spin" />
                            <span>Saving… {saving.progressPercent}%</span>
                          </span>
                        </div>

                        <div className="w-full h-1 rounded-full bg-line overflow-hidden">
                          <div
                            className="h-full bg-ink rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(8, Math.min(100, saving.progressPercent))}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-ink-secondary tabular-nums">
                          <span className="font-semibold text-ink">{etaText}</span>
                          <span className="text-ink-muted">{formatElapsedClock(elapsedSec)} elapsed</span>
                        </div>
                      </div>
                    );
                  })}
                  {paginatedJobs.map((job) => {
                    const outUrl = job.output_url ?? job.outputUrl ?? null;
                    const createdRaw = job.created_at ?? job.createdAt;
                    const dateLabel = createdRaw
                      ? new Date(createdRaw).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'Recent';
                    const tokenCost = job.token_cost ?? job.tokenCost ?? 0;
                    const isVideo = isVideoJob(job.type);
                    const isAudio = isAudioJob(job.type);
                    const expanded = expandedVideoJobId === job.id;
                    const rawTitle = job.input_payload?.title ?? job.inputPayload?.title;
                    const customTitle =
                      typeof rawTitle === 'string' ? rawTitle.trim() : '';
                    const displayTitle =
                      customTitle || JOB_TYPE_LABELS[job.type] || job.type;
                    const isEditingJob = editingJobId === job.id;
                    const isDeletingJob = Boolean(deletingJobIds[job.id]);

                    return (
                      <div
                        key={job.id}
                        className={`py-4 space-y-2 transition-opacity ${
                          isDeletingJob ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            {isEditingJob ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editingJobTitle}
                                  onChange={(e) => setEditingJobTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleSaveJobRename(job.id);
                                    } else if (e.key === 'Escape') {
                                      setEditingJobId(null);
                                      setEditingJobTitle('');
                                    }
                                  }}
                                  maxLength={120}
                                  autoFocus
                                  disabled={savingJobRename}
                                  aria-label="Rename creation"
                                  className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-white border border-ink text-[13px] font-semibold text-ink focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={savingJobRename}
                                  onClick={() => void handleSaveJobRename(job.id)}
                                  aria-label="Save name"
                                  className="p-1.5 rounded-full bg-ink text-white hover:bg-accent-hover disabled:opacity-50 transition-colors shrink-0"
                                >
                                  <Check weight="bold" className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={savingJobRename}
                                  onClick={() => {
                                    setEditingJobId(null);
                                    setEditingJobTitle('');
                                  }}
                                  aria-label="Cancel rename"
                                  className="p-1.5 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors shrink-0"
                                >
                                  <X weight="bold" className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-ink min-w-0">
                                  {isVideo ? (
                                    <FilmSlate weight="bold" className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                                  ) : (
                                    <Waveform weight="bold" className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                                  )}
                                  <span className="truncate">{displayTitle}</span>
                                </span>
                                <span
                                  className={`font-mono text-[10px] uppercase tracking-[0.08em] px-2 py-0.5 rounded-full border shrink-0 ${
                                    job.status === 'completed'
                                      ? 'bg-ink text-white border-ink'
                                      : job.status === 'failed'
                                        ? 'bg-white text-ink-muted border-line-strong'
                                        : 'bg-canvas-recessed text-ink border-line'
                                  }`}
                                >
                                  {job.status}
                                </span>
                              </div>
                            )}

                            <div className="font-mono text-[11px] text-ink-muted">
                              {customTitle ? `${JOB_TYPE_LABELS[job.type] ?? job.type} · ` : ''}
                              {dateLabel}
                              {tokenCost > 0 ? ` · ${tokenCost} tokens` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {isDeletingJob ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-canvas-recessed border border-line font-mono text-[10.5px] font-semibold text-ink shrink-0">
                                <CircleNotch weight="bold" className="w-3 h-3 animate-spin" />
                                <span>Deleting…</span>
                              </span>
                            ) : (
                              <>
                                {job.status === 'completed' && outUrl && (
                                  <>
                                    {(isAudio || isVideo) && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isAudio) {
                                            onPlayCreationAudio({
                                              id: job.id,
                                              title: displayTitle,
                                              outputUrl: outUrl,
                                            });
                                          } else {
                                            setExpandedVideoJobId((prev) =>
                                              prev === job.id ? null : job.id
                                            );
                                          }
                                        }}
                                        aria-label={isAudio ? `Play ${displayTitle}` : `Preview ${displayTitle}`}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-line-strong hover:border-ink text-[11px] font-semibold text-ink transition-colors"
                                      >
                                        <Play weight="fill" className="w-3 h-3" />
                                        <span>{isAudio ? 'Play' : expanded ? 'Hide' : 'Preview'}</span>
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      disabled={Boolean(downloadingIds[job.id])}
                                      onClick={() =>
                                        void handleDownloadMedia(
                                          job.id,
                                          outUrl,
                                          displayTitle,
                                          isVideo ? 'mp4' : 'wav'
                                        )
                                      }
                                      aria-label={
                                        downloadingIds[job.id]
                                          ? `Downloading ${displayTitle}`
                                          : `Download ${displayTitle}`
                                      }
                                      className="p-2 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed disabled:opacity-60 transition-colors"
                                    >
                                      {downloadingIds[job.id] ? (
                                        <CircleNotch weight="bold" className="w-4 h-4 animate-spin text-ink" />
                                      ) : (
                                        <DownloadSimple weight="bold" className="w-4 h-4" />
                                      )}
                                    </button>
                                  </>
                                )}

                                {!isEditingJob && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingJobId(job.id);
                                      setEditingJobTitle(displayTitle);
                                    }}
                                    aria-label={`Rename ${displayTitle}`}
                                    className="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                                  >
                                    <PencilSimple weight="bold" className="w-4 h-4" />
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleDeleteCreation(job.id)}
                                  aria-label={`Delete ${displayTitle}`}
                                  className="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                                >
                                  <Trash weight="bold" className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {expanded && outUrl && isVideo && (
                          <video
                            controls
                            playsInline
                            src={refreshedUrls[job.id] ?? outUrl}
                            onError={() => {
                              if (refreshedIdsRef.current.has(job.id)) return;
                              refreshedIdsRef.current.add(job.id);
                              void wonderApi
                                .refreshJobMediaUrl(job.id)
                                .then((res) => {
                                  if (res.url) {
                                    setRefreshedUrls((prev) => ({
                                      ...prev,
                                      [job.id]: res.url,
                                    }));
                                  }
                                })
                                .catch(() => {});
                            }}
                            className="w-full rounded-xl border border-line bg-black aspect-video mt-2"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
                {hasMoreJobs && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      Showing {paginatedJobs.length} of {filteredJobs.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleCount((prev) => prev + CREATIONS_PAGE_SIZE)
                      }
                      className="px-4 py-1.5 rounded-full border border-line-strong hover:border-ink bg-white text-xs font-semibold text-ink transition-colors"
                    >
                      Show more
                    </button>
                  </div>
                )}
                </div>
              )}
            </motion.div>
          )}

          {tab === 'voices' && (
            <motion.div
              key="tab-voices"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-6"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                  Custom Cloned Voices
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onStartNewClone();
                    onClose();
                  }}
                  className="text-xs font-semibold text-ink hover:underline"
                >
                  + New clone
                </button>
              </div>

              {voices.length === 0 && savingVoices.length === 0 ? (
                <div className="py-12 text-center space-y-3 border-y border-line">
                  <p className="text-sm font-semibold text-ink">No saved voices yet</p>
                  <p className="text-xs text-ink-secondary max-w-[260px] mx-auto">
                    Clone a consent-verified voice profile to see it listed in your library.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onStartNewClone();
                      onClose();
                    }}
                    className="inline-flex items-center px-4 py-2 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
                  >
                    + Clone a voice
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-line border-y border-line">
                  {savingVoices.map((saving) => (
                    <div
                      key={saving.tempId}
                      className="py-4 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-[15px] font-semibold text-ink flex items-center gap-2">
                          <span className="truncate">{saving.name}</span>
                        </div>
                        <div className="text-xs text-ink-secondary truncate">
                          {saving.accent} · Analyzing voice profile…
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-canvas-recessed border border-line font-mono text-[10.5px] font-semibold text-ink shrink-0">
                        <CircleNotch weight="bold" className="w-3 h-3 animate-spin" />
                        <span>Saving…</span>
                      </span>
                    </div>
                  ))}

                  {voices.map((voice) => {
                    const selected = voice.id === selectedVoiceId;
                    const isDeletingVoice = Boolean(deletingVoiceIds[voice.id]);
                    return (
                      <div
                        key={voice.id}
                        className={`py-5 flex items-center justify-between gap-3 transition-opacity ${
                          isDeletingVoice ? 'opacity-60' : ''
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isDeletingVoice}
                          onClick={() => {
                            onSelectVoice(voice.id);
                            onClose();
                          }}
                          className="flex-1 min-w-0 text-left hover:opacity-75 disabled:pointer-events-none transition-opacity"
                        >
                          <div className="space-y-1">
                            <div className="text-[15px] font-semibold text-ink flex items-center gap-2">
                              <span className="truncate">{voice.name}</span>
                              {voice.isCustom && (
                                <span className="font-mono text-[10px] text-ink-muted shrink-0">
                                  CLONED
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-ink-secondary truncate">
                              {voice.accent} · {voice.style}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isDeletingVoice ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-canvas-recessed border border-line font-mono text-[10.5px] font-semibold text-ink shrink-0">
                              <CircleNotch weight="bold" className="w-3 h-3 animate-spin" />
                              <span>Deleting…</span>
                            </span>
                          ) : (
                            <>
                              {selected && (
                                <span className="w-7 h-7 rounded-full bg-ink text-white flex items-center justify-center">
                                  <Check weight="bold" className="w-3.5 h-3.5" />
                                </span>
                              )}
                              {onDeleteVoice && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteVoiceItem(voice)}
                                  aria-label={`Delete ${voice.name}`}
                                  className="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                                >
                                  <Trash weight="bold" className="w-4 h-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}

          {tab === 'renders' && (
            <motion.div
              key="tab-renders"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-6"
            >
              <span className="block font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                Current Session Masters
              </span>

              {renders.length === 0 ? (
                <div className="py-12 text-center space-y-2 border-y border-line">
                  <p className="text-sm font-semibold text-ink">No audio renders yet</p>
                  <p className="text-xs text-ink-secondary max-w-[260px] mx-auto">
                    Generate or convert a voice first, then click play here whenever you want to listen.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-line border-y border-line">
                  {renders.map((item) => {
                    const active = item.id === activeRenderId;
                    const isEditingRender = editingRenderId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="py-5 flex items-center justify-between gap-3"
                      >
                        {isEditingRender ? (
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            <input
                              type="text"
                              value={editingRenderTitle}
                              onChange={(e) => setEditingRenderTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveRenderRename(item.id);
                                } else if (e.key === 'Escape') {
                                  setEditingRenderId(null);
                                  setEditingRenderTitle('');
                                }
                              }}
                              maxLength={120}
                              autoFocus
                              aria-label="Rename session audio"
                              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white border border-ink text-[14px] font-semibold text-ink focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveRenderRename(item.id)}
                              aria-label="Save name"
                              className="p-1.5 rounded-full bg-ink text-white hover:bg-accent-hover transition-colors shrink-0"
                            >
                              <Check weight="bold" className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRenderId(null);
                                setEditingRenderTitle('');
                              }}
                              aria-label="Cancel rename"
                              className="p-1.5 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors shrink-0"
                            >
                              <X weight="bold" className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onPlayRender(item.id)}
                            className="flex items-center gap-4 min-w-0 text-left flex-1"
                          >
                            <span
                              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                active
                                  ? 'bg-ink text-white border-ink'
                                  : 'bg-white text-ink border-line-strong'
                              }`}
                            >
                              <Play weight="fill" className="w-3.5 h-3.5 ml-0.5" />
                            </span>
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-[15px] font-semibold text-ink truncate">
                                {item.title}
                              </div>
                              <div className="text-xs text-ink-secondary truncate">
                                {item.voiceName} · {item.format} · {item.createdAt}
                              </div>
                            </div>
                          </button>
                        )}

                        <div className="flex items-center gap-1 shrink-0">
                          {onRenameRender && !isEditingRender && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRenderId(item.id);
                                setEditingRenderTitle(item.title);
                              }}
                              aria-label={`Rename ${item.title}`}
                              className="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                            >
                              <PencilSimple weight="bold" className="w-4 h-4" />
                            </button>
                          )}

                          {item.audioUrl ? (
                            <button
                              type="button"
                              disabled={Boolean(downloadingIds[item.id])}
                              onClick={() =>
                                void handleDownloadMedia(
                                  item.id,
                                  item.audioUrl!,
                                  item.title,
                                  item.format.includes('MP3') ? 'mp3' : 'wav'
                                )
                              }
                              aria-label={
                                downloadingIds[item.id]
                                  ? `Downloading ${item.title}`
                                  : `Download ${item.title}`
                              }
                              className="p-2 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed disabled:opacity-60 transition-colors"
                            >
                              {downloadingIds[item.id] ? (
                                <CircleNotch weight="bold" className="w-4 h-4 animate-spin text-ink" />
                              ) : (
                                <DownloadSimple weight="bold" className="w-4 h-4" />
                              )}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                toast.success('Export ready', {
                                  description: `Downloading ${item.title} (${item.format}).`,
                                })
                              }
                              aria-label={`Download ${item.title}`}
                              className="p-2 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors"
                            >
                              <DownloadSimple weight="bold" className="w-4 h-4" />
                            </button>
                          )}

                          {onDeleteRender && (
                            <button
                              type="button"
                              onClick={() => onDeleteRender(item.id)}
                              aria-label={`Delete ${item.title}`}
                              className="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-canvas-recessed transition-colors"
                            >
                              <Trash weight="bold" className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
          </AnimatePresence>
        </div>

        {/* Bottom Plan & Account Footer */}
        <div className="px-4 sm:px-8 py-5 sm:py-6 border-t border-line space-y-4 bg-white">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">
                {currentPlan.name} · {currentPlan.priceLabel}
                {currentPlan.priceNgn > 0 ? '/mo' : ''}
              </span>
              {balanceLoading ? (
                <span
                  className="inline-block h-3 w-24 rounded-full bg-line-strong/70 animate-pulse"
                  aria-label="Loading token balance"
                />
              ) : (
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {tokenBalance.toLocaleString()} tokens remaining
                </span>
              )}
            </div>
            <div className="h-[2px] w-full bg-line rounded-full overflow-hidden">
              <div
                className="h-full bg-ink transition-all duration-300"
                style={{ width: `${balanceLoading ? 0 : tokenMeterPct}%` }}
              />
            </div>
            <button
              type="button"
              onClick={onUpgradeClick}
              className="w-full inline-flex items-center justify-between text-xs font-semibold text-ink hover:opacity-75 transition-opacity pt-1"
            >
              <span>
                {planTier === 'starter'
                  ? 'Upgrade to Creator · ₦18,000/mo'
                  : 'Buy Top-Up Pack'}
              </span>
              <ArrowUpRight weight="bold" className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="pt-4 border-t border-line flex items-center justify-between text-xs">
            <span className="text-ink-secondary">{roleLabel} Workspace</span>
            <div className="flex items-center gap-4">
              <Link
                to="/settings"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                <GearSix weight="bold" className="w-3.5 h-3.5" />
                <span>Settings</span>
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                <SignOut weight="bold" className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
    </StudioSlideDrawer>
  );
};
