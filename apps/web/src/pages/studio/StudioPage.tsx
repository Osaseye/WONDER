import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  CaretDown,
  SlidersHorizontal,
  Sparkle,
  Microphone,
  Stop,
  UploadSimple,
  ShieldCheck,
  Check,
  Stack,
  X,
  Coins,
  Trash,
  GearSix,
  CircleNotch,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { BrandLogo } from '@/components/common/BrandLogo';
import { StudioModalSheet } from '@/components/common/StudioOverlay';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import {
  StudioLibraryDrawer,
  type SavingVoiceClone,
} from '@/components/studio/StudioLibraryDrawer';
import {
  computeVisualEtaSec,
  formatEtaShort,
  type SavingVisualJob,
} from '@/lib/visualEta';
import { StudioTransportDock } from '@/components/studio/StudioTransportDock';
import { StudioAssistant } from '@/components/studio/StudioAssistant';
import {
  VisualStudioWorkspace,
  type BackgroundVisualRequest,
} from '@/components/studio/VisualStudioWorkspace';
import type { MediaOutputMetadata, OpenInCreateHandoff } from '@/lib/createTimelineTypes';
import { CreateStudioWorkspace } from '@/components/studio/CreateStudioWorkspace';
import { TokensModal } from '@/components/studio/TokensModal';
import { getSupabaseClient } from '@/lib/supabase';
import { setActiveAccountScope } from '@/lib/accountStorage';
import { loadStudioPreferences } from '@/lib/studioSettings';
import {
  formatTransactionTimestamp,
  useTokenRealtime,
} from '@/hooks/useTokenRealtime';
import { uploadFileToR2, wonderApi } from '@/services/api';
import { startStudioWavRecording, type WavRecorderSession } from '@/lib/wavRecorder';
import {
  VOICE_CONTROL_PRESETS,
  inferVoiceControlsFromPrompt,
  type VoiceControlRecommendation,
} from '@/lib/voiceControlAdvisor';
import {
  TOKEN_COSTS,
  WONDER_PLANS,
  WONDER_TOPUP_PACKS,
  getTtsTokenCost,
  type PlanTier,
  type TokenTransaction,
} from '@/data/billingConfig';
import {
  INITIAL_RENDERS,
  INITIAL_VISUAL_RENDERS,
  STARTER_VOICES,
  loadOnboardingProfile,
  type StudioRender,
  type StudioVoice,
  type VisualRender,
} from '@/data/studioVoices';

type EngineTab = 'voice' | 'visual' | 'create';
type VoiceMode = 'tts' | 'clone' | 'convert';
type OpenSheet = 'none' | 'voice' | 'settings';

type StudioLocationState = {
  initialStudio?: EngineTab;
  pendingVoiceClone?: {
    name: string;
    accent: string;
    file: File;
    consentConfirmed?: boolean;
  };
} | null;

const MAX_CLONE_RECORD_SECONDS = 60;
const MAX_TTS_CHARS = 5000;
const HIDDEN_PRESETS_KEY = 'wonder_hidden_preset_voices';

const SAMPLE_SCRIPTS = [
  {
    label: 'Intro',
    text: 'Welcome to WONDER. Transform the way you sound, look, and create with studio-grade AI built for modern storytellers.',
  },
  {
    label: 'Podcast',
    text: 'Good morning Lagos. Today we explore how independent creators are building global studios straight from their desk.',
  },
  {
    label: 'AudioSeal',
    text: 'Every vocal master rendered inside Voice Studio carries an imperceptible AudioSeal provenance signature.',
  },
];

function loadHiddenPresetIds(): string[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function buildSortedStarterVoices(preferredLanguages: string[], hiddenIds: string[]): StudioVoice[] {
  const hidden = new Set(hiddenIds);
  const pool = STARTER_VOICES.filter((v) => !hidden.has(v.id));
  if (preferredLanguages.length === 0) return pool;
  const matchesPref = (accent: string) =>
    preferredLanguages.some(
      (lang) =>
        lang.toLowerCase().includes(accent.toLowerCase()) ||
        accent.toLowerCase().includes(lang.toLowerCase())
    );
  return [...pool].sort((a, b) => {
    const aMatch = matchesPref(a.accent) ? 0 : 1;
    const bMatch = matchesPref(b.accent) ? 0 : 1;
    return aMatch - bMatch;
  });
}

function dedupeCustomVoices(customList: StudioVoice[]): StudioVoice[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const out: StudioVoice[] = [];
  for (const voice of customList) {
    const cleanNameKey = voice.name.trim().toLowerCase();
    if (!voice.id || seenIds.has(voice.id) || (cleanNameKey && seenNames.has(cleanNameKey))) {
      continue;
    }
    seenIds.add(voice.id);
    if (cleanNameKey) seenNames.add(cleanNameKey);
    out.push(voice);
  }
  return out;
}

export const StudioPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const onboardingCloneHandledRef = useRef(false);
  const profile = useMemo(() => loadOnboardingProfile(), []);
  const initialPrefs = useMemo(() => loadStudioPreferences(), []);
  const initialControlPreset = useMemo(
    () =>
      VOICE_CONTROL_PRESETS.find((p) => p.id === initialPrefs.defaultControlPresetId) ??
      VOICE_CONTROL_PRESETS[0],
    [initialPrefs.defaultControlPresetId]
  );

  const initialLocationState = location.state as StudioLocationState;
  const initialEngineFromState: EngineTab =
    initialLocationState?.initialStudio === 'visual' ||
    initialLocationState?.initialStudio === 'create' ||
    initialLocationState?.initialStudio === 'voice'
      ? initialLocationState.initialStudio
      : 'voice';

  const [engine, setEngineState] = useState<EngineTab>(initialEngineFromState);
  const [visitedEngines, setVisitedEngines] = useState<Record<EngineTab, boolean>>(() => ({
    voice: initialEngineFromState === 'voice',
    visual: initialEngineFromState === 'visual',
    create: initialEngineFromState === 'create',
  }));
  const setEngine = useCallback((next: EngineTab) => {
    setEngineState(next);
    setVisitedEngines((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
  }, []);
  const [mobileEngineOpen, setMobileEngineOpen] = useState(false);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('tts');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryDefaultTab, setLibraryDefaultTab] = useState<
    'creations' | 'voices' | 'renders' | undefined
  >(undefined);
  const [openSheet, setOpenSheet] = useState<OpenSheet>('none');
  const [dockVisible, setDockVisible] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // Voices & delivery controls
  const [hiddenPresetIds, setHiddenPresetIds] = useState<string[]>(() => loadHiddenPresetIds());
  const [voices, setVoices] = useState<StudioVoice[]>(() =>
    buildSortedStarterVoices(profile.languages ?? [], loadHiddenPresetIds())
  );
  const [savingVoices, setSavingVoices] = useState<SavingVoiceClone[]>([]);
  const [savingVisuals, setSavingVisuals] = useState<SavingVisualJob[]>([]);
  const [headerClockMs, setHeaderClockMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (savingVisuals.length === 0) return;
    const id = window.setInterval(() => setHeaderClockMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [savingVisuals.length]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(voices[0]?.id ?? 'tunde-ng');
  const [speed, setSpeed] = useState(initialControlPreset.speed);
  const [stability, setStability] = useState(initialControlPreset.stability);
  const [expressiveness, setExpressiveness] = useState(initialControlPreset.expressiveness);
  const [format, setFormat] = useState<'WAV 48kHz' | 'MP3 320k'>(initialPrefs.defaultAudioFormat);
  const [controlPrompt, setControlPrompt] = useState('');
  const [controlAdvice, setControlAdvice] = useState<string | null>(null);

  // TTS state
  const [ttsTitle, setTtsTitle] = useState('');
  const [script, setScript] = useState(SAMPLE_SCRIPTS[0].text);
  const [generating, setGenerating] = useState(false);

  // Clone state
  const [cloneName, setCloneName] = useState('');
  const [cloneRecording, setCloneRecording] = useState(false);
  const [cloneSeconds, setCloneSeconds] = useState(0);
  const [cloneReady, setCloneReady] = useState(false);
  const [cloneFile, setCloneFile] = useState<string | null>(null);
  const [cloneFileObj, setCloneFileObj] = useState<File | null>(null);
  const [cloneConsentChecked, setCloneConsentChecked] = useState(false);
  const cloneInputRef = useRef<HTMLInputElement | null>(null);
  const wavRecorderRef = useRef<WavRecorderSession | null>(null);

  // Convert state
  const [convertTitle, setConvertTitle] = useState('');
  const [convertFile, setConvertFile] = useState<string | null>(null);
  const [convertFileObj, setConvertFileObj] = useState<File | null>(null);
  const convertInputRef = useRef<HTMLInputElement | null>(null);

  // Renders & transport
  const [renders, setRenders] = useState<StudioRender[]>(INITIAL_RENDERS);
  const [visualRenders, setVisualRenders] = useState<VisualRender[]>(INITIAL_VISUAL_RENDERS);
  const [pendingCreateHandoff, setPendingCreateHandoff] = useState<OpenInCreateHandoff | null>(null);
  const handleHandoffConsumed = useCallback((handoffId: string) => {
    setPendingCreateHandoff((prev) => (prev?.handoffId === handoffId ? null : prev));
  }, []);
  const [activeRenderId, setActiveRenderId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  // Live Token Economy & Billing State
  const [userId, setUserId] = useState<string | null>(null);
  const [tokenBalance, setTokenBalance] = useState<number>(0);
  const [balanceLoaded, setBalanceLoaded] = useState<boolean>(false);
  const [planTier, setPlanTier] = useState<PlanTier>('starter');
  const [tokenTransactions, setTokenTransactions] = useState<TokenTransaction[]>([]);
  const [tokensModalOpen, setTokensModalOpen] = useState(false);
  const [tokenShortfall, setTokenShortfall] = useState<{
    required: number;
    actionLabel: string;
  } | null>(null);

  const refreshVoicesFromApi = useCallback(() => {
    wonderApi
      .listVoiceProfiles()
      .then((res) => {
        const customRaw: StudioVoice[] = (res.voices ?? [])
          .filter((v) => v.is_custom)
          .map((v) => ({
            id: v.id,
            name: v.name,
            accent: v.accent,
            style: v.style,
            isCustom: true,
          }));
        const uniqueCustom = dedupeCustomVoices(customRaw);
        const currentHidden = loadHiddenPresetIds();
        const presets = buildSortedStarterVoices(profile.languages ?? [], currentHidden);
        setVoices([...uniqueCustom, ...presets]);
      })
      .catch(() => {});
  }, [profile.languages]);

  // Load authenticated user, live balance, ledger, and cloned voice profiles (idempotent across logins)
  useEffect(() => {
    const sb = getSupabaseClient();
    let sub: { unsubscribe: () => void } | null = null;
    if (sb) {
      sb.auth
        .getUser()
        .then(({ data }) => {
          const uid = data.user?.id ?? null;
          setActiveAccountScope(uid);
          setUserId(uid);
        })
        .catch(() => {});

      const { data: authListener } = sb.auth.onAuthStateChange((event, session) => {
        const uid = session?.user?.id ?? null;
        setActiveAccountScope(uid);
        setUserId(uid);
        if (event === 'SIGNED_IN') {
          refreshVoicesFromApi();
        }
      });
      sub = authListener.subscription;
    }

    wonderApi
      .getBillingBalance()
      .then((res) => {
        setTokenBalance(res.creditsRemaining);
        setPlanTier(res.tier);
        if (res.transactions.length > 0) {
          setTokenTransactions(
            res.transactions.map((t) => ({
              id: t.id,
              amount: t.amount,
              type: t.type,
              reason: t.reason,
              createdAt: formatTransactionTimestamp(t.created_at),
            }))
          );
        }
      })
      .catch(() => {
        // Keep starter 50-token local fallback when unauthenticated or offline
        setTokenBalance(50);
      })
      .finally(() => {
        setBalanceLoaded(true);
      });

    refreshVoicesFromApi();

    return () => {
      sub?.unsubscribe();
    };
  }, [refreshVoicesFromApi]);

  const handleRealtimeBalance = useCallback(
    (update: { creditsRemaining?: number; tier?: PlanTier }) => {
      if (typeof update.creditsRemaining === 'number') {
        setTokenBalance(update.creditsRemaining);
        setBalanceLoaded(true);
      }
      if (update.tier) {
        setPlanTier(update.tier);
      }
    },
    []
  );

  const optimisticTxTimestampsRef = useRef<Map<string, number>>(new Map());

  const handleRealtimeTransaction = useCallback((tx: TokenTransaction) => {
    setTokenTransactions((prev) => {
      if (prev.some((existing) => existing.id === tx.id)) {
        return prev;
      }
      const now = Date.now();
      const matchIdx = prev.findIndex((existing) => {
        const isOptimistic =
          existing.id.startsWith('tx-') || existing.id.startsWith('refund-local-');
        if (!isOptimistic) return false;
        if (existing.type !== tx.type || existing.amount !== tx.amount) return false;
        const createdMs =
          optimisticTxTimestampsRef.current.get(existing.id) ??
          Number(existing.id.replace(/^(?:tx|refund-local)-/, ''));
        return Number.isFinite(createdMs) && Math.abs(now - createdMs) <= 15_000;
      });
      if (matchIdx !== -1) {
        optimisticTxTimestampsRef.current.delete(prev[matchIdx].id);
        const next = [...prev];
        next[matchIdx] = tx;
        return next;
      }
      return [tx, ...prev.slice(0, 24)];
    });
  }, []);

  useTokenRealtime({
    userId,
    onBalanceUpdate: handleRealtimeBalance,
    onTransactionInsert: handleRealtimeTransaction,
  });

  const tokenBalanceRef = useRef(tokenBalance);
  useEffect(() => {
    tokenBalanceRef.current = tokenBalance;
  }, [tokenBalance]);

  const consumeTokens = useCallback((cost: number, actionLabel: string): boolean => {
    if (tokenBalanceRef.current < cost) {
      setTokenShortfall({ required: cost, actionLabel });
      setTokensModalOpen(true);
      toast('Not enough tokens', {
        description: `${actionLabel} requires ${cost} tokens. Buy a Top-Up Pack or upgrade.`,
      });
      return false;
    }
    const now = Date.now();
    const optimisticId = `tx-${now}`;
    optimisticTxTimestampsRef.current.set(optimisticId, now);
    setTokenShortfall(null);
    setTokenBalance((prev) => Math.max(0, prev - cost));
    setTokenTransactions((prev) => [
      {
        id: optimisticId,
        amount: -cost,
        type: 'deduction',
        reason: actionLabel,
        createdAt: formatTransactionTimestamp(now),
      },
      ...prev.slice(0, 24),
    ]);
    return true;
  }, []);

  const refundLocalOptimistic = useCallback((cost: number, reason: string) => {
    const now = Date.now();
    const optimisticId = `refund-local-${now}`;
    optimisticTxTimestampsRef.current.set(optimisticId, now);
    setTokenBalance((prev) => prev + cost);
    setTokenTransactions((prev) => [
      {
        id: optimisticId,
        amount: cost,
        type: 'refund',
        reason,
        createdAt: formatTransactionTimestamp(now),
      },
      ...prev.slice(0, 24),
    ]);
  }, []);

  const handleBuyPack = async (packId: string) => {
    const pack = WONDER_TOPUP_PACKS.find((p) => p.id === packId);
    if (!pack) return;
    try {
      const checkout = await wonderApi.initializePaystackCheckout({
        packId,
        callbackUrl: `${window.location.origin}/studio`,
      });
      setTokenShortfall(null);
      window.location.assign(checkout.authorizationUrl);
    } catch (err) {
      toast.error('Checkout unavailable', {
        description:
          err instanceof Error
            ? err.message
            : 'Unable to start Paystack checkout. No tokens were charged or credited.',
      });
    }
  };

  const handleUpgradePlan = async (targetPlan: PlanTier) => {
    const plan = WONDER_PLANS.find((p) => p.id === targetPlan);
    if (!plan) return;
    if (plan.priceNgn <= 0) {
      toast('You are on the Starter plan.');
      return;
    }
    try {
      const checkout = await wonderApi.initializePaystackCheckout({
        planId: targetPlan,
        callbackUrl: `${window.location.origin}/studio`,
      });
      setTokenShortfall(null);
      window.location.assign(checkout.authorizationUrl);
    } catch (err) {
      toast.error('Plan upgrade unavailable', {
        description:
          err instanceof Error
            ? err.message
            : 'Unable to start Paystack checkout. Your plan and balance were not changed.',
      });
    }
  };

  const selectedVoice: StudioVoice = voices.find((v) => v.id === selectedVoiceId) ??
    voices[0] ?? { id: '', name: 'No voice', accent: 'Clone or restore a voice', style: '' };
  const activeRender = activeRenderId
    ? renders.find((r) => r.id === activeRenderId) ?? null
    : null;
  const remainingTtsChars = Math.max(0, MAX_TTS_CHARS - script.length);
  const ttsTokenCost = getTtsTokenCost(script);

  const clonePreviewUrl = useMemo(
    () => (cloneFileObj ? URL.createObjectURL(cloneFileObj) : null),
    [cloneFileObj]
  );
  useEffect(() => {
    if (!clonePreviewUrl) return;
    return () => URL.revokeObjectURL(clonePreviewUrl);
  }, [clonePreviewUrl]);

  const convertPreviewUrl = useMemo(
    () => (convertFileObj ? URL.createObjectURL(convertFileObj) : null),
    [convertFileObj]
  );
  useEffect(() => {
    if (!convertPreviewUrl) return;
    return () => URL.revokeObjectURL(convertPreviewUrl);
  }, [convertPreviewUrl]);

  const handleDeleteVoice = async (voice: StudioVoice) => {
    if (voice.isCustom) {
      try {
        await wonderApi.deleteVoiceProfile(voice.id);
      } catch (err) {
        toast.error('Failed to delete voice', {
          description: err instanceof Error ? err.message : 'Please try again.',
        });
        return;
      }
    } else {
      const nextHidden = Array.from(new Set([...hiddenPresetIds, voice.id]));
      setHiddenPresetIds(nextHidden);
      try {
        window.localStorage.setItem(HIDDEN_PRESETS_KEY, JSON.stringify(nextHidden));
      } catch {
        // Ignore storage errors
      }
    }

    setVoices((prev) => {
      const next = prev.filter((v) => v.id !== voice.id);
      if (selectedVoiceId === voice.id && next[0]) {
        setSelectedVoiceId(next[0].id);
      }
      return next;
    });

    toast.success(voice.isCustom ? 'Voice deleted' : 'Preset hidden', {
      description: voice.isCustom
        ? `${voice.name} was removed from your workspace.`
        : `${voice.name} hidden (you can restore presets anytime).`,
    });
  };

  const handleRestorePresets = () => {
    setHiddenPresetIds([]);
    try {
      window.localStorage.removeItem(HIDDEN_PRESETS_KEY);
    } catch {
      // Ignore storage errors
    }
    setVoices((prev) => {
      const custom = prev.filter((v) => v.isCustom);
      return [...custom, ...buildSortedStarterVoices(profile.languages ?? [], [])];
    });
    toast.success('Built-in presets restored');
  };

  const applyVoiceControlPreset = useCallback((rec: VoiceControlRecommendation) => {
    setSpeed(rec.speed);
    setStability(rec.stability);
    setExpressiveness(rec.expressiveness);
    setControlAdvice(rec.explanation);
    toast.success(`Controls set · ${rec.label}`, {
      description: `${rec.speed.toFixed(2)}x speed · ${rec.stability}% stability · ${rec.expressiveness}% expressiveness`,
    });
  }, []);

  const stopMicRecording = useCallback(async (): Promise<File | null> => {
    setCloneRecording(false);
    const session = wavRecorderRef.current;
    wavRecorderRef.current = null;
    if (!session) return null;
    try {
      const recordedFile = await session.stop();
      setCloneFileObj(recordedFile);
      setCloneFile(recordedFile.name);
      setCloneReady(true);
      return recordedFile;
    } catch {
      return null;
    }
  }, []);

  const startMicRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Microphone unavailable', {
        description: 'Upload a WAV or MP3 reference clip instead.',
      });
      return;
    }
    try {
      wavRecorderRef.current?.cancel();
      const session = await startStudioWavRecording();
      wavRecorderRef.current = session;
      setCloneFile(null);
      setCloneFileObj(null);
      setCloneReady(false);
      setCloneSeconds(0);
      setCloneRecording(true);
    } catch {
      toast('Microphone permission denied', {
        description: 'Allow mic access or upload an audio clip instead.',
      });
    }
  };

  useEffect(() => {
    return () => {
      wavRecorderRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (!cloneRecording) return;
    let elapsed = 0;
    const id = window.setInterval(() => {
      elapsed += 1;
      setCloneSeconds(elapsed);
      if (elapsed >= MAX_CLONE_RECORD_SECONDS) {
        window.clearInterval(id);
        void stopMicRecording();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [cloneRecording, stopMicRecording]);

  const extractJobOutputFields = (rawJob: unknown): {
    outputAssetId: string | null;
    outputR2Key: string | null;
    outputMetadata: MediaOutputMetadata | null;
    measuredDurationSec: number | null;
  } => {
    const obj = (rawJob && typeof rawJob === 'object' ? rawJob : {}) as Record<string, unknown>;
    const rawAssetId = obj.outputAssetId ?? obj.output_asset_id;
    const outputAssetId = typeof rawAssetId === 'string' && rawAssetId.trim() ? rawAssetId.trim() : null;
    const rawKey = obj.outputR2Key ?? obj.output_r2_key;
    const outputR2Key = typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim() : null;
    const rawMeta = obj.outputMetadata ?? obj.output_metadata;
    let outputMetadata: MediaOutputMetadata | null = null;
    let measuredDurationSec: number | null = null;
    if (rawMeta && typeof rawMeta === 'object') {
      const m = rawMeta as Record<string, unknown>;
      const rawDur = m.durationSec ?? m.duration_sec;
      if (typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0) {
        measuredDurationSec = Math.round(rawDur * 1000) / 1000;
      }
      outputMetadata = {
        durationSec: measuredDurationSec,
        width: typeof m.width === 'number' && m.width > 0 ? m.width : null,
        height: typeof m.height === 'number' && m.height > 0 ? m.height : null,
        fps: typeof m.fps === 'number' && m.fps > 0 ? m.fps : null,
        sampleRate: typeof m.sampleRate === 'number' && m.sampleRate > 0 ? m.sampleRate : null,
        hasAudio: typeof m.hasAudio === 'boolean' ? m.hasAudio : null,
        hasVideo: typeof m.hasVideo === 'boolean' ? m.hasVideo : null,
        codec: typeof m.codec === 'string' && m.codec ? m.codec : null,
        actualSpeaker: typeof m.actualSpeaker === 'string' ? m.actualSpeaker : null,
        actualMode: typeof m.actualMode === 'string' ? m.actualMode : null,
        provider: typeof m.provider === 'string' ? m.provider : null,
        sizeBytes: typeof m.sizeBytes === 'number' && m.sizeBytes >= 0 ? m.sizeBytes : null,
      };
    }
    return { outputAssetId, outputR2Key, outputMetadata, measuredDurationSec };
  };

  const pollAudioJob = useCallback(
    async (
      jobId: string,
      fallbackError: string
    ): Promise<{
      outputUrl: string | null;
      outputAssetId: string | null;
      outputR2Key: string | null;
      outputMetadata: MediaOutputMetadata | null;
      measuredDurationSec: number | null;
      stepMessage: string | null;
    }> => {
      for (let attempt = 0; attempt < 90; attempt++) {
        await new Promise((r) => window.setTimeout(r, 1000));
        const polled = await wonderApi.getJob(jobId);
        const outputUrl = polled.job.outputUrl ?? polled.job.output_url ?? null;
        const stepMessage = polled.job.stepMessage ?? polled.job.step_message ?? null;
        const errorMsg = polled.job.errorMessage ?? polled.job.error_message;
        if (polled.job.status === 'completed') {
          const extra = extractJobOutputFields(polled.job);
          return { outputUrl, stepMessage, ...extra };
        }
        if (polled.job.status === 'failed') {
          throw new Error(errorMsg || fallbackError);
        }
      }
      throw new Error('Still processing — check Creations in Library shortly.');
    },
    []
  );

  const handleGenerateTts = async () => {
    const trimmed = script.trim();
    if (!trimmed) {
      toast('Script is empty', {
        description: 'Write or paste text before generating audio.',
      });
      return;
    }

    if (!selectedVoice.id) {
      toast('Select a voice', {
        description: 'Clone a voice or restore built-in presets first.',
      });
      return;
    }

    if (!consumeTokens(ttsTokenCost, `Voice TTS (${trimmed.length} chars)`)) {
      return;
    }

    const customTitle = ttsTitle.trim();
    const fallbackTitle =
      trimmed.split(/\s+/).slice(0, 3).join('_').replace(/[^\w]/g, '') || 'Voice_Master';
    const resolvedTitle = customTitle || fallbackTitle;

    setOpenSheet('none');
    setGenerating(true);

    let jobDispatched = false;
    try {
      const { job } = await wonderApi.requestVoiceTts({
        script: trimmed,
        voiceId: selectedVoice.id,
        speed,
        stability,
        expressiveness,
        format,
        title: customTitle || undefined,
      });
      jobDispatched = true;
      const {
        outputUrl: resolvedAudioUrl,
        outputAssetId,
        outputR2Key,
        outputMetadata,
        measuredDurationSec,
      } = await pollAudioJob(job.id, 'Voice synthesis failed');
      if (!resolvedAudioUrl) {
        throw new Error('No audio file returned. Please try again.');
      }

      const newRender: StudioRender = {
        id: job.id,
        title: resolvedTitle,
        voiceName: selectedVoice.name,
        mode: 'TTS',
        durationSec: measuredDurationSec ?? 0,
        measuredDurationSec,
        durationPending: measuredDurationSec === null,
        format,
        createdAt: 'Just now',
        scriptText: trimmed,
        audioUrl: resolvedAudioUrl,
        r2Key: outputR2Key,
        outputR2Key,
        assetId: outputAssetId,
        outputMetadata,
        bars: Array.from({ length: 24 }, (_, idx) =>
          Math.round(28 + ((idx * 37 + trimmed.length * 13) % 66))
        ),
      };
      setRenders((prev) => [newRender, ...prev]);
      setActiveRenderId(newRender.id);
      setDockVisible(true);
      setIsPlaying(true);
      setTtsTitle('');
      toast.success('Audio ready', {
        description: `${selectedVoice.name} · ${format}.`,
      });
    } catch (err) {
      if (!jobDispatched) {
        refundLocalOptimistic(ttsTokenCost, 'Reverted failed Voice TTS request');
      }
      const message = err instanceof Error ? err.message : 'Unable to generate audio';
      toast.error('Voice synthesis failed', { description: message });
    } finally {
      setGenerating(false);
    }
  };

  const startBackgroundVoiceClone = useCallback(
    (name: string, accent: string, fileToSave: File, consentConfirmed: boolean): boolean => {
      const cleanName = name.trim();
      if (!cleanName) return false;
      if (consentConfirmed !== true) {
        toast('Speaker consent required', {
          description: 'Confirm you are the speaker or have explicit permission before cloning.',
        });
        return false;
      }

      if (!consumeTokens(TOKEN_COSTS.voiceClone, `Voice Clone (${cleanName})`)) {
        return false;
      }

      const tempId = `saving-${Date.now()}`;
      setSavingVoices((prev) => [
        { tempId, name: cleanName, accent },
        ...prev.filter((item) => item.name.trim().toLowerCase() !== cleanName.toLowerCase()),
      ]);
      toast('Saving voice profile in Library…', {
        description: `${cleanName} is being analyzed in the background — you can keep creating right away.`,
      });

      void (async () => {
        let jobDispatched = false;
        try {
          const asset = await uploadFileToR2(fileToSave, {
            kind: 'audio',
            originStudio: 'voice',
          });
          const res = await wonderApi.requestVoiceClone({
            name: cleanName,
            accent,
            referenceAssetId: asset.id,
            consentConfirmed,
          });
          jobDispatched = true;
          const { stepMessage } = await pollAudioJob(res.job.id, 'Voice cloning failed');

          const analysisLabel =
            stepMessage && stepMessage.includes('Hz')
              ? stepMessage.replace(/^Voice analyzed:\s*/i, '')
              : 'Acoustic Clone Ready';

          const newVoice: StudioVoice = {
            id: res.voice?.id || `custom-${Date.now()}`,
            name: cleanName,
            accent,
            style: analysisLabel,
            isCustom: true,
          };
          setVoices((prev) => {
            const presets = prev.filter((v) => !v.isCustom);
            const nextCustom = dedupeCustomVoices([
              newVoice,
              ...prev.filter((v) => v.isCustom),
            ]);
            return [...nextCustom, ...presets];
          });
          setSelectedVoiceId(newVoice.id);
          toast.success('Voice profile ready in Library', {
            description: stepMessage || `${cleanName} is now active in Voice Studio.`,
          });
        } catch (err) {
          if (!jobDispatched) {
            refundLocalOptimistic(TOKEN_COSTS.voiceClone, 'Reverted failed Voice Clone request');
          }
          const message = err instanceof Error ? err.message : 'Unable to save voice clone';
          toast.error('Voice cloning failed', { description: message });
        } finally {
          setSavingVoices((prev) => prev.filter((item) => item.tempId !== tempId));
        }
      })();

      return true;
    },
    [consumeTokens, pollAudioJob, refundLocalOptimistic]
  );

  const startBackgroundVisualRender = useCallback(
    (req: BackgroundVisualRequest): boolean => {
      // X01 client boundary: match API gate — only 720p native is verified; block unverified 1080p/4K tiers.
      const verifiedVisualResolutions: ReadonlyArray<'720p' | '1080p' | '4K'> = ['720p'];
      if (!verifiedVisualResolutions.includes(req.resolution)) {
        toast.error('Visual resolution tier unavailable', {
          description: `${req.resolution} is disabled until a verified output tier matches the active engine (max 720p native). No tokens were charged.`,
        });
        return false;
      }

      const actionLabel = `${req.scope === 'body' ? 'Full-Body' : 'Face'} Transfer (${req.resolution})`;
      if (!consumeTokens(req.cost, actionLabel)) {
        return false;
      }

      const tempId = `saving-visual-${Date.now()}`;
      const startedAt = Date.now();
      const safeDur = Math.max(3, Math.min(180, req.drivingDurationSec || 10));
      const secPerVideoSec =
        req.resolution === '4K'
          ? req.scope === 'body'
            ? 7.5
            : 5.5
          : req.scope === 'body'
            ? 5.0
            : 3.4;
      const estimatedTotalSec = Math.max(35, Math.min(360, Math.round(28 + safeDur * secPerVideoSec)));
      const updateSaving = (patch: Partial<SavingVisualJob>) => {
        setSavingVisuals((prev) =>
          prev.map((item) => (item.tempId === tempId ? { ...item, ...patch } : item))
        );
      };

      setSavingVisuals((prev) => [
        {
          tempId,
          title: req.title,
          scope: req.scope,
          resolution: req.resolution,
          progressPercent: 10,
          stepMessage: 'Preparing source photo & driving video…',
          startedAt,
          estimatedTotalSec,
        },
        ...prev,
      ]);

      toast('Generating video in Library…', {
        description: `${req.title} (~${formatEtaShort(estimatedTotalSec).replace(/^~/, '')} est.) — keep creating while it renders.`,
      });

      void (async () => {
        let jobDispatched = false;
        try {
          let resolvedSourceId = req.sourceAssetId;
          let resolvedDrivingId = req.drivingAssetId;

          if (!resolvedSourceId && req.sourceUploadPromise) {
            updateSaving({ progressPercent: 14, stepMessage: 'Uploading source photo…' });
            resolvedSourceId = await req.sourceUploadPromise;
          }
          if (!resolvedDrivingId && req.drivingUploadPromise) {
            updateSaving({ progressPercent: 18, stepMessage: 'Uploading driving video…' });
            resolvedDrivingId = await req.drivingUploadPromise;
          }

          const awaitedAngles =
            req.extraAngleUploadPromises.length > 0
              ? (await Promise.all(req.extraAngleUploadPromises)).filter(
                  (id): id is string => Boolean(id)
                )
              : [];
          const allExtraAngleIds = Array.from(
            new Set([...req.extraAngleAssetIds, ...awaitedAngles])
          );

          if (!resolvedSourceId || !resolvedDrivingId) {
            throw new Error(
              'Media upload did not finish. Please re-upload your source photo and driving video and try again.'
            );
          }

          updateSaving({ progressPercent: 22, stepMessage: 'Queued on Visual GPU…' });
          const { job } = await wonderApi.requestVisualGenerate({
            scope: req.scope,
            sourceAssetIds: [resolvedSourceId, ...allExtraAngleIds],
            drivingVideoAssetId: resolvedDrivingId,
            resolution: req.resolution,
          });
          jobDispatched = true;
          updateSaving({ jobId: job.id, progressPercent: 26, stepMessage: 'Rendering video…' });

          // Poll until completed or failed (up to ~12 min for longer swaps)
          let finalUrl: string | null = null;
          let finalAssetId: string | null = null;
          let finalR2Key: string | null = null;
          let finalMetadata: MediaOutputMetadata | null = null;
          let finalDurationSec: number | null = null;
          for (let attempt = 0; attempt < 280; attempt += 1) {
            await new Promise((r) => window.setTimeout(r, 2500));
            const res = await wonderApi.getJob(job.id);
            const j = res.job;
            const prog = j.progressPercent ?? j.progress_percent;
            const step = j.stepMessage ?? j.step_message;
            const outUrl = j.outputUrl ?? j.output_url ?? null;
            const errMsg = j.errorMessage ?? j.error_message;

            const patch: Partial<SavingVisualJob> = {};
            if (typeof prog === 'number') patch.progressPercent = prog;
            if (step) patch.stepMessage = step;
            if (Object.keys(patch).length > 0) updateSaving(patch);

            if (j.status === 'completed') {
              if (!outUrl) {
                throw new Error('Render finished without a generated video output URL.');
              }
              const extra = extractJobOutputFields(j);
              finalUrl = outUrl;
              finalAssetId = extra.outputAssetId;
              finalR2Key = extra.outputR2Key;
              finalMetadata = extra.outputMetadata;
              finalDurationSec = extra.measuredDurationSec;
              break;
            }
            if (j.status === 'failed') {
              throw new Error(
                errMsg || 'Unable to process transfer. Try clear front lighting.'
              );
            }
          }

          if (!finalUrl) {
            throw new Error('Video render timed out. Check Library → Creations shortly.');
          }

          setVisualRenders((prev) => [
            {
              id: job.id,
              title: req.title,
              scope: req.scope,
              durationSec: finalDurationSec,
              durationPending: finalDurationSec === null,
              resolution: req.resolution,
              createdAt: 'Just now',
              thumbnailUrl: req.sourcePreviewUrl,
              videoUrl: finalUrl,
              r2Key: finalR2Key,
              outputR2Key: finalR2Key,
              assetId: finalAssetId,
              outputMetadata: finalMetadata,
            },
            ...prev,
          ]);
          toast.success('Video ready in Library', {
            description: `${req.title} finished in ${req.resolution}.`,
            action: {
              label: 'Open Library',
              onClick: () => {
                setLibraryDefaultTab('creations');
                setLibraryOpen(true);
              },
            },
          });
        } catch (err) {
          if (!jobDispatched) {
            refundLocalOptimistic(req.cost, `Reverted failed ${actionLabel}`);
          }
          const message = err instanceof Error ? err.message : 'Unable to process video transfer.';
          toast.error('Video render failed', { description: message });
        } finally {
          setSavingVisuals((prev) => prev.filter((item) => item.tempId !== tempId));
        }
      })();

      return true;
    },
    [consumeTokens, refundLocalOptimistic]
  );

  // Receive optional voice profile handoff from Onboarding Step 4 and save cleanly in the background
  useEffect(() => {
    if (onboardingCloneHandledRef.current) return;
    const state = location.state as StudioLocationState;
    const pending = state?.pendingVoiceClone;
    if (!pending?.name || !pending?.file) return;

    onboardingCloneHandledRef.current = true;
    navigate('/studio', { replace: true, state: null });
    if (pending.consentConfirmed !== true) {
      toast('Speaker consent required', {
        description: 'Confirm speaker consent in Voice Cloning before saving your voice profile.',
      });
      return;
    }
    const pendingAccent =
      pending.accent || profile.languages?.[0] || 'Nigerian English';
    Promise.resolve().then(() => {
      startBackgroundVoiceClone(pending.name, pendingAccent, pending.file, true);
    });
  }, [location.state, navigate, profile.languages, startBackgroundVoiceClone]);

  const handleSaveClone = async () => {
    if (!cloneConsentChecked) {
      toast('Speaker consent required', {
        description: 'Confirm you are the speaker or have explicit permission before cloning.',
      });
      return;
    }

    const name = cloneName.trim();
    if (!name) {
      toast('Name your voice profile', {
        description: 'Enter a short name before saving.',
      });
      return;
    }

    // Automatically stop active microphone recording and flush lossless WAV when Save is pressed
    let fileToSave = cloneFileObj;
    if (cloneRecording) {
      fileToSave = await stopMicRecording();
    }

    if (!fileToSave) {
      toast('Add a reference sample', {
        description: 'Record a voice sample or upload an audio clip first.',
      });
      return;
    }

    const accent = profile.languages?.[0] ?? 'Nigerian English';
    if (!startBackgroundVoiceClone(name, accent, fileToSave, cloneConsentChecked)) {
      return;
    }

    // Immediately clear the Clone screen and return to TTS while saving in the background!
    setCloneName('');
    setCloneReady(false);
    setCloneFile(null);
    setCloneFileObj(null);
    setCloneSeconds(0);
    setCloneConsentChecked(false);
    setVoiceMode('tts');
  };

  const handleConvertVoice = async () => {
    if (!convertFile || !convertFileObj) {
      toast('Select a source recording', {
        description: 'Upload a vocal take to convert.',
      });
      return;
    }

    if (!selectedVoice.id) {
      toast('Select a target voice', {
        description: 'Clone a voice or restore built-in presets first.',
      });
      return;
    }

    if (!consumeTokens(TOKEN_COSTS.voiceConvert, `Voice Conversion (${selectedVoice.name})`)) {
      return;
    }

    const customTitle = convertTitle.trim();
    const fallbackTitle = `${convertFile.replace(/\.[^.]+$/, '')}_${selectedVoice.name}`;
    const resolvedTitle = customTitle || fallbackTitle;

    setOpenSheet('none');
    setGenerating(true);

    let jobDispatched = false;
    try {
      const uploaded = await uploadFileToR2(convertFileObj, {
        kind: 'audio',
        originStudio: 'voice',
      });
      const { job } = await wonderApi.requestVoiceConvert({
        sourceAssetId: uploaded.id,
        targetVoiceId: selectedVoice.id,
        format,
        title: customTitle || undefined,
      });
      jobDispatched = true;
      const {
        outputUrl: resolvedAudioUrl,
        outputAssetId,
        outputR2Key,
        outputMetadata,
        measuredDurationSec,
      } = await pollAudioJob(job.id, 'Voice conversion failed');
      if (!resolvedAudioUrl) {
        throw new Error('No audio file returned. Please try again.');
      }

      const newRender: StudioRender = {
        id: job.id,
        title: resolvedTitle,
        voiceName: selectedVoice.name,
        mode: 'Convert',
        durationSec: measuredDurationSec ?? 0,
        measuredDurationSec,
        durationPending: measuredDurationSec === null,
        format,
        createdAt: 'Just now',
        audioUrl: resolvedAudioUrl,
        r2Key: outputR2Key,
        outputR2Key,
        assetId: outputAssetId,
        outputMetadata,
        bars: Array.from({ length: 24 }, (_, idx) =>
          Math.round(32 + ((idx * 29 + 19) % 60))
        ),
      };
      setRenders((prev) => [newRender, ...prev]);
      setActiveRenderId(newRender.id);
      setDockVisible(true);
      setIsPlaying(true);
      setConvertTitle('');
      toast.success('Voice converted', {
        description: `Transferred to ${selectedVoice.name} (${format}).`,
      });
    } catch (err) {
      if (!jobDispatched) {
        refundLocalOptimistic(TOKEN_COSTS.voiceConvert, 'Reverted failed Voice Convert request');
      }
      const message = err instanceof Error ? err.message : 'Unable to convert voice';
      toast.error('Voice conversion failed', { description: message });
    } finally {
      setGenerating(false);
    }
  };

  const handleUpgrade = () => {
    setTokenShortfall(null);
    setTokensModalOpen(true);
  };

  const engineLabels: Record<EngineTab, string> = {
    voice: 'Voice',
    visual: 'Visual',
    create: 'Create',
  };

  return (
    <div className="relative h-[100dvh] w-full bg-white text-ink font-display flex flex-col overflow-hidden">
      <PrismScatterLayer count={12} seed={193} />

      {/* Top Minimal Studio Bar (Zero Sidebars, Zero Cutoff down to 320px) */}
      <header className="relative z-20 h-14 sm:h-16 shrink-0 max-w-5xl w-full mx-auto px-3.5 sm:px-6 md:px-8 flex items-center justify-between gap-2 sm:gap-4">
        <Link
          to="/"
          aria-label="WONDER Home"
          className="inline-flex items-center shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-full py-1"
        >
          <BrandLogo size="sm" hideWordmarkOnMobile />
        </Link>

        {/* Desktop Centered Floating Engine Switcher */}
        <nav
          aria-label="Studio engines"
          className="hidden md:inline-flex items-center gap-1 p-1 rounded-full bg-white/90 backdrop-blur-md border border-black/[0.08] shadow-pill"
        >
          {(
            [
              { id: 'voice', label: 'Voice' },
              { id: 'visual', label: 'Visual' },
              { id: 'create', label: 'Create' },
            ] as const
          ).map((item) => {
            const active = engine === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setEngine(item.id);
                  setOpenSheet('none');
                }}
                className={`relative inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[13.5px] font-medium transition-colors ${
                  active
                    ? 'text-white'
                    : 'text-ink-secondary hover:text-ink hover:bg-black/[0.04]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="studio-engine-pill"
                    transition={{ duration: reduce ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-full bg-ink"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Controls (Mobile Engine Pill + Library + Plan + Settings) */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
          {/* Mobile Engine Selector Pill */}
          <div className="relative md:hidden shrink-0">
            <button
              type="button"
              onClick={() => setMobileEngineOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-line-strong text-xs font-semibold text-ink bg-white whitespace-nowrap"
            >
              <span>{engineLabels[engine]}</span>
              <CaretDown weight="bold" className="w-3 h-3 text-ink-muted shrink-0" />
            </button>

            <AnimatePresence>
              {mobileEngineOpen && (
                <motion.div
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute right-0 top-full mt-2 w-40 p-1.5 rounded-2xl bg-white border border-black/[0.08] shadow-studio-lg z-40"
                >
                  {(['voice', 'visual', 'create'] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        setEngine(item);
                        setMobileEngineOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between ${
                        engine === item
                          ? 'bg-ink text-white'
                          : 'text-ink-secondary hover:bg-canvas-recessed hover:text-ink'
                      }`}
                    >
                      <span>{engineLabels[item]} Studio</span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <button
            type="button"
            onClick={() => setAssistantOpen((prev) => !prev)}
            aria-label="Ask WONDER anything"
            className="sm:hidden inline-flex items-center justify-center w-8 h-8 rounded-full border border-line-strong text-ink bg-white shrink-0"
          >
            <Sparkle weight="fill" className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-wonder-target="library-btn"
            onClick={() => {
              setLibraryDefaultTab(
                savingVisuals.length > 0
                  ? 'creations'
                  : savingVoices.length > 0
                    ? 'voices'
                    : undefined
              );
              setLibraryOpen(true);
            }}
            aria-label="Open Library"
            className={`inline-flex items-center justify-center gap-1.5 rounded-full border border-line-strong hover:border-ink text-xs sm:text-[13px] font-medium text-ink bg-white transition-colors shrink-0 ${
              savingVoices.length > 0 || savingVisuals.length > 0
                ? 'px-2.5 sm:px-3.5 py-1.5'
                : 'w-8 h-8 sm:w-auto sm:h-auto sm:px-3.5 sm:py-1.5'
            }`}
          >
            {savingVoices.length > 0 || savingVisuals.length > 0 ? (
              <>
                <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin text-ink shrink-0" />
                <span className="text-[11px] sm:text-[13px] tabular-nums">
                  {savingVisuals.length > 0 ? (
                    <>
                      <span>Saving</span>
                      <span className="hidden sm:inline font-mono text-[11.5px] text-ink-secondary ml-1">
                        · {formatEtaShort(computeVisualEtaSec(savingVisuals[0], headerClockMs))}
                      </span>
                    </>
                  ) : (
                    'Saving…'
                  )}
                </span>
              </>
            ) : (
              <>
                <Stack weight="bold" className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Library</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleUpgrade}
            aria-label={`${tokenBalance} tokens, manage plan`}
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full bg-canvas-recessed hover:bg-line text-[11px] sm:text-xs font-semibold text-ink whitespace-nowrap transition-colors shrink-0"
          >
            <Coins weight="bold" className="w-3.5 h-3.5 shrink-0" />
            {balanceLoaded ? (
              <span className="font-mono tabular-nums">{tokenBalance.toLocaleString()}</span>
            ) : (
              <span
                className="inline-block h-3.5 w-10 rounded-full bg-line-strong/70 animate-pulse"
                aria-label="Loading token balance"
              />
            )}
            <span className="hidden lg:inline text-ink-secondary font-medium">tokens · + Top up</span>
          </button>

          <Link
            to="/settings"
            data-wonder-target="settings-btn"
            aria-label="Workspace settings"
            title="Settings"
            className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full border border-line-strong hover:border-ink text-ink bg-white transition-colors shrink-0"
          >
            <GearSix weight="bold" className="w-4 h-4" />
          </Link>
        </div>
      </header>

      {/* Wide Open Center Creation Stage (Zero overflow clipping on compact viewports) */}
      <main
        className={`relative z-10 flex-1 min-h-0 w-full mx-auto px-4 sm:px-8 pt-2 sm:pt-3 pb-3 sm:pb-4 flex flex-col overflow-y-auto no-scrollbar ${
          engine === 'create' ? 'max-w-4xl' : 'max-w-3xl'
        }`}
      >
        {engine === 'voice' && (
          <>
            {/* Clean Mode Tabs */}
            <div className="flex items-center justify-between gap-4 pb-4 sm:pb-5 border-b border-line shrink-0">
              <div
                role="tablist"
                aria-label="Voice Studio modes"
                className="inline-flex items-center gap-1"
              >
                {(
                  [
                    { id: 'tts', label: 'Text-to-Speech', short: 'TTS' },
                    { id: 'clone', label: 'Voice Cloning', short: 'Clone' },
                    { id: 'convert', label: 'Voice Conversion', short: 'Convert' },
                  ] as const
                ).map((tab) => {
                  const active = voiceMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-wonder-target={`tab-${tab.id}`}
                      onClick={() => {
                        setVoiceMode(tab.id);
                        setOpenSheet('none');
                      }}
                      className={`relative px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'text-white'
                          : 'text-ink-secondary hover:text-ink hover:bg-canvas-recessed'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="voice-mode-pill"
                          transition={{ duration: reduce ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
                          className="absolute inset-0 rounded-full bg-ink"
                        />
                      )}
                      <span className="relative z-10 sm:hidden">{tab.short}</span>
                      <span className="relative z-10 hidden sm:inline">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {voiceMode === 'tts' && (
                <div className="hidden sm:flex items-center gap-2.5 text-xs font-mono text-ink-muted">
                  <span>Try script:</span>
                  {SAMPLE_SCRIPTS.map((sample) => (
                    <button
                      key={sample.label}
                      type="button"
                      onClick={() => setScript(sample.text)}
                      className={`transition-colors ${
                        script === sample.text ? 'text-ink font-semibold' : 'hover:text-ink'
                      }`}
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* MODE 1: TEXT-TO-SPEECH */}
            {voiceMode === 'tts' && (
              <div className="flex-1 min-h-0 flex flex-col justify-between pt-5">
                <input
                  type="text"
                  value={ttsTitle}
                  onChange={(e) => setTtsTitle(e.target.value)}
                  maxLength={120}
                  placeholder="Name this audio (optional)..."
                  aria-label="Audio name"
                  className="w-full pb-2.5 mb-3 bg-transparent border-b border-line focus:border-ink text-xs sm:text-sm font-mono font-semibold text-ink placeholder:text-ink-muted/60 focus:outline-none transition-colors shrink-0"
                />
                <textarea
                  data-wonder-target="script-canvas"
                  value={script}
                  onChange={(e) => setScript(e.target.value.slice(0, MAX_TTS_CHARS))}
                  maxLength={MAX_TTS_CHARS}
                  placeholder="Write or paste your script directly on the canvas..."
                  aria-label="Script text"
                  className="flex-1 min-h-[180px] w-full resize-none bg-transparent text-ink text-base sm:text-2xl leading-relaxed tracking-[-0.015em] placeholder:text-ink-muted/50 focus:outline-none"
                />

                {/* Inline Studio Control Bar (Desktop popovers / Mobile bottom sheets) */}
                <div className="relative pt-4 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Voice Picker Pill */}
                    <button
                      type="button"
                      data-wonder-target="voice-picker"
                      onClick={() =>
                        setOpenSheet((prev) => (prev === 'voice' ? 'none' : 'voice'))
                      }
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs sm:text-sm font-medium transition-colors ${
                        openSheet === 'voice'
                          ? 'border-ink bg-canvas-recessed text-ink'
                          : 'border-line-strong hover:border-ink bg-white text-ink'
                      }`}
                    >
                      <span className="font-semibold">{selectedVoice.name}</span>
                      <span className="text-ink-muted hidden sm:inline">
                        · {selectedVoice.accent}
                      </span>
                      <CaretDown weight="bold" className="w-3 h-3 text-ink-muted" />
                    </button>

                    {/* Settings Pill */}
                    <button
                      type="button"
                      data-wonder-target="delivery-controls"
                      onClick={() =>
                        setOpenSheet((prev) => (prev === 'settings' ? 'none' : 'settings'))
                      }
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs sm:text-sm font-medium transition-colors ${
                        openSheet === 'settings'
                          ? 'border-ink bg-canvas-recessed text-ink'
                          : 'border-line-strong hover:border-ink bg-white text-ink'
                      }`}
                    >
                      <SlidersHorizontal weight="bold" className="w-3.5 h-3.5" />
                      <span>Controls</span>
                    </button>

                    <span
                      className={`inline-block font-mono text-[11px] pl-1 sm:pl-2 tabular-nums ${
                        remainingTtsChars <= 200 ? 'text-ink font-semibold' : 'text-ink-muted'
                      }`}
                    >
                      {remainingTtsChars.toLocaleString()} left
                    </span>
                  </div>

                  <button
                    type="button"
                    data-wonder-target="generate-btn"
                    disabled={generating}
                    onClick={handleGenerateTts}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors tactile-press"
                  >
                    <Sparkle weight="fill" className="w-4 h-4" />
                    <span>
                      {generating ? 'Rendering...' : `Generate · ${ttsTokenCost} tokens`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* MODE 2: VOICE CLONING */}
            {voiceMode === 'clone' && (
              <div className="flex-1 flex flex-col py-4 max-w-lg mx-auto w-full">
                <div className="my-auto w-full space-y-5">
                <div>
                  <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted mb-1.5">
                    <ShieldCheck weight="fill" className="w-3.5 h-3.5 text-ink" />
                    <span>{cloneConsentChecked ? 'Consent Confirmed' : 'Speaker Consent Required'}</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-ink mb-1">
                    Clone a voice profile.
                  </h2>
                  <p className="text-sm text-ink-secondary">
                    Record a clear sample (10–30s recommended, up to 60s) or upload clean studio audio.
                  </p>
                  <p className="text-xs font-mono text-ink-muted mt-1.5">
                    Best likeness: 15–25s of natural speech in a quiet room, close to the mic, no background music.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="clone-name" className="block text-xs font-medium text-ink">
                    Voice name
                  </label>
                  <input
                    id="clone-name"
                    type="text"
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    placeholder="e.g., My Podcast Voice"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink"
                  />
                </div>

                <div className="p-3.5 rounded-2xl border border-line bg-canvas-recessed/50 space-y-1">
                  <div className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-muted">
                    Suggested 15s Calibration Script (Read Aloud Naturally)
                  </div>
                  <p className="text-xs sm:text-[13px] text-ink leading-relaxed">
                    “Good morning from Lagos! Today I’m setting up my studio voice on WONDER — speaking clearly with my natural rhythm, warmth, and everyday expression from start to finish.”
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (cloneRecording) {
                        void stopMicRecording();
                      } else {
                        void startMicRecording();
                      }
                    }}
                    className={`flex-1 py-2.5 px-4 rounded-full text-sm font-semibold transition-colors tactile-press flex items-center justify-center gap-2 ${
                      cloneRecording
                        ? 'bg-ink text-white'
                        : 'bg-white hover:bg-canvas-recessed text-ink border border-line-strong'
                    }`}
                  >
                    {cloneRecording ? (
                      <>
                        <Stop weight="fill" className="w-4 h-4" />
                        <span className="font-mono tabular-nums">
                          {Math.floor(cloneSeconds / 60)}:{String(cloneSeconds % 60).padStart(2, '0')} / 1:00
                        </span>
                      </>
                    ) : (
                      <>
                        <Microphone weight="bold" className="w-4 h-4" />
                        <span>{cloneReady ? 'Re-record sample' : 'Record voice sample'}</span>
                      </>
                    )}
                  </button>

                  <input
                    ref={cloneInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        if (cloneRecording) void stopMicRecording();
                        setCloneReady(false);
                        setCloneFile(f.name);
                        setCloneFileObj(f);
                      }
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => cloneInputRef.current?.click()}
                    className="py-2.5 px-4 rounded-full bg-white hover:bg-canvas-recessed text-ink border border-line-strong text-sm font-medium transition-colors tactile-press flex items-center justify-center gap-2"
                  >
                    <UploadSimple weight="bold" className="w-4 h-4" />
                    <span>Upload audio</span>
                  </button>
                </div>

                {(cloneReady || cloneFile) && (
                  <div className="py-3 border-y border-line space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 font-medium text-ink truncate">
                        <Check weight="bold" className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {cloneFile ? `Ready: ${cloneFile}` : `Captured ${cloneSeconds}s sample`}
                        </span>
                      </span>
                      <span className="font-mono text-ink-muted shrink-0">READY</span>
                    </div>
                    {clonePreviewUrl && (
                      <audio
                        controls
                        src={clonePreviewUrl}
                        className="w-full h-9"
                      />
                    )}
                  </div>
                )}

                <label
                  htmlFor="clone-speaker-consent"
                  className="flex items-start gap-3 py-3 border-y border-line cursor-pointer select-none"
                >
                  <input
                    id="clone-speaker-consent"
                    type="checkbox"
                    checked={cloneConsentChecked}
                    onChange={(e) => setCloneConsentChecked(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0A0A0B] rounded cursor-pointer shrink-0"
                  />
                  <span className="text-xs sm:text-sm text-ink leading-relaxed">
                    I confirm I am the speaker or have explicit permission to clone this voice.
                  </span>
                </label>

                <div>
                  <button
                    type="button"
                    disabled={!cloneConsentChecked}
                    onClick={handleSaveClone}
                    className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors tactile-press"
                  >
                    {`Save Voice Profile · ${TOKEN_COSTS.voiceClone} tokens`}
                  </button>
                </div>
                </div>
              </div>
            )}

            {/* MODE 3: VOICE CONVERSION */}
            {voiceMode === 'convert' && (
              <div className="flex-1 flex flex-col py-4 max-w-lg mx-auto w-full">
                <div className="my-auto w-full space-y-5">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-ink mb-1">
                    Convert a vocal take.
                  </h2>
                  <p className="text-sm text-ink-secondary">
                    Upload a recording and transfer it into your chosen voice while keeping exact timing and emotion.
                  </p>
                </div>

                <input
                  type="text"
                  value={convertTitle}
                  onChange={(e) => setConvertTitle(e.target.value)}
                  maxLength={120}
                  placeholder="Name this converted audio (optional)..."
                  aria-label="Converted audio name"
                  className="w-full pb-2.5 bg-transparent border-b border-line focus:border-ink text-xs sm:text-sm font-mono font-semibold text-ink placeholder:text-ink-muted/60 focus:outline-none transition-colors"
                />

                <input
                  ref={convertInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setConvertFile(f.name);
                      setConvertFileObj(f);
                    }
                  }}
                />

                <button
                  type="button"
                  onClick={() => convertInputRef.current?.click()}
                  className="w-full py-9 px-6 rounded-2xl border border-dashed border-line-strong hover:border-ink bg-white transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
                >
                  <UploadSimple weight="bold" className="w-5 h-5 text-ink" />
                  <span className="text-sm font-semibold text-ink">
                    {convertFile ? convertFile : 'Drop or choose a vocal recording'}
                  </span>
                  <span className="font-mono text-[11px] text-ink-muted">
                    WAV, MP3, or M4A · Clips over 90s are trimmed to 90s
                  </span>
                </button>

                {convertPreviewUrl && (
                  <div className="py-2.5 border-y border-line space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-ink truncate">Preview: {convertFile}</span>
                      <span className="font-mono text-ink-muted shrink-0">READY</span>
                    </div>
                    <audio controls src={convertPreviewUrl} className="w-full h-9" />
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenSheet((prev) => (prev === 'voice' ? 'none' : 'voice'))
                    }
                    className="inline-flex items-center justify-center sm:justify-start gap-2 px-3.5 py-2 rounded-full border border-line-strong hover:border-ink text-xs sm:text-sm font-medium text-ink bg-white"
                  >
                    <span className="text-ink-muted">Target:</span>
                    <span className="font-semibold">{selectedVoice.name}</span>
                    <CaretDown weight="bold" className="w-3 h-3 text-ink-muted" />
                  </button>

                  <button
                    type="button"
                    disabled={generating}
                    onClick={handleConvertVoice}
                    className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors tactile-press"
                  >
                    {generating
                      ? 'Converting...'
                      : `Convert Voice · ${TOKEN_COSTS.voiceConvert} tokens`}
                  </button>
                </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* VISUAL STUDIO (LIVE UI — kept mounted across engine switches) */}
        {visitedEngines.visual && (
          <div className={engine === 'visual' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
            <VisualStudioWorkspace
              onVisualRendered={(render) =>
                setVisualRenders((prev) => [render, ...prev])
              }
              onStartBackgroundVisual={startBackgroundVisualRender}
              onOpenInCreate={(handoff?: OpenInCreateHandoff) => {
                if (handoff?.assetId) {
                  setPendingCreateHandoff(handoff);
                }
                setEngine('create');
              }}
              onSpendTokens={consumeTokens}
            />
          </div>
        )}

        {/* CREATE STUDIO (LIVE TIMELINE UI — kept mounted across engine switches) */}
        {visitedEngines.create && (
          <div className={engine === 'create' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
            <CreateStudioWorkspace
              voiceRenders={renders}
              visualRenders={visualRenders}
              onSpendTokens={consumeTokens}
              onRefundTokens={refundLocalOptimistic}
              pendingHandoff={pendingCreateHandoff}
              onHandoffConsumed={handleHandoffConsumed}
            />
          </div>
        )}
      </main>

      {/* Responsive Popover / Mobile Bottom Sheet for Voice & Delivery Controls */}
      <StudioModalSheet
        open={openSheet !== 'none'}
        onClose={() => setOpenSheet('none')}
        ariaLabel={openSheet === 'voice' ? 'Select voice' : 'Delivery controls'}
        maxWidthClass="sm:max-w-sm"
        zIndexClass="z-40"
      >
        <div className="space-y-5 flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-ink">
                {openSheet === 'voice' ? 'Select Voice' : 'Delivery Controls'}
              </h3>
              <button
                type="button"
                onClick={() => setOpenSheet('none')}
                aria-label="Close"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
              >
                <X weight="bold" className="w-4 h-4" />
              </button>
            </div>

            {openSheet === 'voice' ? (
              <div className="space-y-4 max-h-[65vh] overflow-y-auto no-scrollbar">
                {(voices.some((v) => v.isCustom) || savingVoices.length > 0) && (
                  <div className="space-y-2">
                    <span className="block font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                      My Cloned Voices
                    </span>
                    {savingVoices.map((saving) => (
                      <div
                        key={saving.tempId}
                        className="w-full px-3.5 py-2.5 rounded-2xl border border-line bg-canvas-recessed/70 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-ink truncate">
                            {saving.name}
                          </div>
                          <div className="text-xs text-ink-secondary mt-0.5 truncate">
                            {saving.accent} · Analyzing in Library…
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-ink shrink-0">
                          <CircleNotch weight="bold" className="w-3 h-3 animate-spin" />
                          <span>Saving…</span>
                        </span>
                      </div>
                    ))}
                    {voices
                      .filter((v) => v.isCustom)
                      .map((voice) => {
                        const active = voice.id === selectedVoice.id;
                        return (
                          <div
                            key={voice.id}
                            className={`w-full px-3.5 py-2.5 rounded-2xl border transition-colors flex items-center justify-between gap-2 ${
                              active
                                ? 'bg-ink text-white border-ink'
                                : 'bg-white text-ink border-line hover:border-ink'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedVoiceId(voice.id);
                                setOpenSheet('none');
                              }}
                              className="flex-1 min-w-0 text-left"
                            >
                              <div className="text-sm font-semibold truncate">{voice.name}</div>
                              <div
                                className={`text-xs mt-0.5 truncate ${
                                  active ? 'text-white/75' : 'text-ink-secondary'
                                }`}
                              >
                                {voice.accent} · {voice.style}
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              {active && <Check weight="bold" className="w-4 h-4" />}
                              <button
                                type="button"
                                onClick={() => handleDeleteVoice(voice)}
                                aria-label={`Delete ${voice.name}`}
                                className={`p-1.5 rounded-full transition-colors ${
                                  active
                                    ? 'text-white/70 hover:text-white hover:bg-white/10'
                                    : 'text-ink-muted hover:text-ink hover:bg-canvas-recessed'
                                }`}
                              >
                                <Trash weight="bold" className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                      Built-in Presets
                    </span>
                    {hiddenPresetIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleRestorePresets}
                        className="text-[11px] font-semibold text-ink hover:underline"
                      >
                        Restore presets
                      </button>
                    )}
                  </div>
                  {voices
                    .filter((v) => !v.isCustom)
                    .map((voice) => {
                      const active = voice.id === selectedVoice.id;
                      return (
                        <div
                          key={voice.id}
                          className={`w-full px-3.5 py-2.5 rounded-2xl border transition-colors flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line hover:border-ink'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedVoiceId(voice.id);
                              setOpenSheet('none');
                            }}
                            className="flex-1 min-w-0 text-left"
                          >
                            <div className="text-sm font-semibold truncate">{voice.name}</div>
                            <div
                              className={`text-xs mt-0.5 truncate ${
                                active ? 'text-white/75' : 'text-ink-secondary'
                              }`}
                            >
                              {voice.accent} · {voice.style}
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            {active && <Check weight="bold" className="w-4 h-4" />}
                            <button
                              type="button"
                              onClick={() => handleDeleteVoice(voice)}
                              aria-label={`Hide ${voice.name}`}
                              title="Hide preset"
                              className={`p-1.5 rounded-full transition-colors ${
                                active
                                  ? 'text-white/70 hover:text-white hover:bg-white/10'
                                  : 'text-ink-muted hover:text-ink hover:bg-canvas-recessed'
                              }`}
                            >
                              <Trash weight="bold" className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  {voices.filter((v) => !v.isCustom).length === 0 && (
                    <p className="text-xs text-ink-secondary py-2">
                      All built-in presets are hidden.
                    </p>
                  )}
                </div>

                {voices.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceMode('clone');
                      setOpenSheet('none');
                    }}
                    className="w-full py-2.5 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors"
                  >
                    + Clone a voice
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4 max-h-[72vh] overflow-y-auto no-scrollbar">
                {/* 1-Click Smart Recording Presets + WONDER AI Auto-Tuner */}
                <div className="space-y-2 pb-3 border-b border-line">
                  <span className="block font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                    What are you recording? (Auto-Tune)
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {VOICE_CONTROL_PRESETS.map((preset) => {
                      const isCurrent =
                        speed === preset.speed &&
                        stability === preset.stability &&
                        expressiveness === preset.expressiveness;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyVoiceControlPreset(preset)}
                          className={`p-2.5 rounded-xl border text-left transition-colors ${
                            isCurrent
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line hover:border-ink'
                          }`}
                        >
                          <div className="text-xs font-semibold truncate">{preset.label}</div>
                          <div
                            className={`text-[10.5px] mt-0.5 truncate ${
                              isCurrent ? 'text-white/75' : 'text-ink-muted'
                            }`}
                          >
                            {preset.tagline}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!controlPrompt.trim()) return;
                      applyVoiceControlPreset(inferVoiceControlsFromPrompt(controlPrompt));
                      setControlPrompt('');
                    }}
                    className="flex items-center gap-1.5 pt-1"
                  >
                    <input
                      type="text"
                      value={controlPrompt}
                      onChange={(e) => setControlPrompt(e.target.value)}
                      placeholder="Or tell WONDER AI (e.g. 'fast TikTok ad', 'like me')"
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-full border border-line-strong text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors shrink-0"
                    >
                      Tune
                    </button>
                  </form>

                  {controlAdvice && (
                    <p className="text-[11px] text-ink-secondary leading-relaxed pt-0.5">
                      <span className="font-semibold text-ink">WONDER AI:</span> {controlAdvice}
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sheet-speed" className="font-medium text-ink">
                      Speed (Speaking Pace)
                    </label>
                    <span className="font-mono text-ink-secondary tabular-nums">
                      {speed.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    id="sheet-speed"
                    type="range"
                    min={0.8}
                    max={1.25}
                    step={0.02}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                  />
                  <p className="text-[11px] text-ink-muted">
                    1.00x keeps your natural rhythm; lower is calmer, higher is punchier.
                  </p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sheet-stability" className="font-medium text-ink">
                      Stability (Voice Likeness Lock)
                    </label>
                    <span className="font-mono text-ink-secondary tabular-nums">
                      {stability}%
                    </span>
                  </div>
                  <input
                    id="sheet-stability"
                    type="range"
                    min={10}
                    max={100}
                    step={2}
                    value={stability}
                    onChange={(e) => setStability(Number(e.target.value))}
                    className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                  />
                  <p className="text-[11px] text-ink-muted">
                    85–95% locks closest to your real voice &amp; accent; lower adds looser variation.
                  </p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sheet-expressiveness" className="font-medium text-ink">
                      Expressiveness (Emotion)
                    </label>
                    <span className="font-mono text-ink-secondary tabular-nums">
                      {expressiveness}%
                    </span>
                  </div>
                  <input
                    id="sheet-expressiveness"
                    type="range"
                    min={10}
                    max={100}
                    step={2}
                    value={expressiveness}
                    onChange={(e) => setExpressiveness(Number(e.target.value))}
                    className="w-full accent-[#0A0A0B] cursor-pointer h-1 bg-line rounded-full"
                  />
                  <p className="text-[11px] text-ink-muted">
                    40–60% sounds natural &amp; grounded; 80%+ adds dramatic pitch energy for ads/skits.
                  </p>
                </div>

                <div className="space-y-2 pt-3 border-t border-line">
                  <span className="block font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-muted">
                    Export Format
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['WAV 48kHz', 'MP3 320k'] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setFormat(item)}
                        className={`py-2 px-3 rounded-full text-xs font-mono font-medium border transition-colors ${
                          format === item
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
        </div>
      </StudioModalSheet>

      {/* Slide-Over Library Drawer */}
      <StudioLibraryDrawer
        open={libraryOpen}
        onClose={() => {
          setLibraryOpen(false);
          setLibraryDefaultTab(undefined);
        }}
        voices={voices.filter((v) => v.isCustom)}
        savingVoices={savingVoices}
        savingVisuals={savingVisuals}
        defaultTab={libraryDefaultTab}
        selectedVoiceId={selectedVoiceId}
        onSelectVoice={setSelectedVoiceId}
        onDeleteVoice={handleDeleteVoice}
        onStartNewClone={() => {
          setEngine('voice');
          setVoiceMode('clone');
        }}
        renders={renders}
        activeRenderId={activeRenderId}
        onPlayRender={(id) => {
          setActiveRenderId(id);
          setDockVisible(true);
          setIsPlaying(true);
          setLibraryOpen(false);
        }}
        onRenameRender={(id, title) => {
          setRenders((prev) =>
            prev.map((r) => (r.id === id ? { ...r, title } : r))
          );
        }}
        onDeleteRender={(id) => {
          setRenders((prev) => prev.filter((r) => r.id !== id));
          if (activeRenderId === id) {
            setIsPlaying(false);
            setDockVisible(false);
            setActiveRenderId(null);
          }
          toast.success('Session render removed');
        }}
        onPlayCreationAudio={({ id, title, outputUrl }) => {
          const existing = renders.find((r) => r.id === id);
          if (existing) {
            if (existing.title !== title) {
              setRenders((prev) =>
                prev.map((r) => (r.id === id ? { ...r, title } : r))
              );
            }
          } else {
            setRenders((prev) => [
              {
                id,
                title,
                voiceName: 'Studio Master',
                mode: 'TTS',
                durationSec: 0,
                measuredDurationSec: null,
                durationPending: true,
                format: 'WAV 48kHz',
                createdAt: 'Saved',
                audioUrl: outputUrl,
                bars: Array.from({ length: 24 }, (_, idx) =>
                  Math.round(30 + ((idx * 31 + 17) % 62))
                ),
              },
              ...prev,
            ]);
          }
          setEngine('voice');
          setActiveRenderId(id);
          setDockVisible(true);
          setIsPlaying(true);
          setLibraryOpen(false);
        }}
        roleLabel={profile.role ?? 'Creator'}
        planTier={planTier}
        tokenBalance={tokenBalance}
        balanceLoading={!balanceLoaded}
        onUpgradeClick={handleUpgrade}
      />

      {/* Tokens, Top-Up Packs & Monthly Plans Modal */}
      <TokensModal
        open={tokensModalOpen}
        onClose={() => {
          setTokensModalOpen(false);
          setTokenShortfall(null);
        }}
        balance={tokenBalance}
        balanceLoading={!balanceLoaded}
        tier={planTier}
        transactions={tokenTransactions}
        shortfall={tokenShortfall}
        onBuyPack={handleBuyPack}
        onUpgradePlan={handleUpgradePlan}
      />

      {/* Spatial Real-Time WONDER AI Guide */}
      <StudioAssistant
        currentStudio={engine}
        promptOpen={assistantOpen}
        onPromptOpenChange={setAssistantOpen}
        onApplyVoiceControls={applyVoiceControlPreset}
        onSelectVoiceTab={(mode) => {
          setEngine('voice');
          setVoiceMode(mode);
          setOpenSheet('none');
        }}
        onSelectVisual={() => {
          setEngine('visual');
          setOpenSheet('none');
        }}
        onSelectCreate={() => {
          setEngine('create');
          setOpenSheet('none');
        }}
      />

      {/* Bottom Transport Dock (Voice Studio only, shown when playing a real render) */}
      <AnimatePresence>
        {engine === 'voice' && dockVisible && activeRender && (
          <StudioTransportDock
            key={activeRender.id}
            render={activeRender}
            isPlaying={isPlaying}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onClose={() => {
              setIsPlaying(false);
              setDockVisible(false);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
};
