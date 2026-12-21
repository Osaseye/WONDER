import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Microphone,
  Stop,
  UploadSimple,
  ShieldCheck,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { BrandLogo } from '@/components/common/BrandLogo';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import { wonderApi } from '@/services/api';
import { TOKEN_COSTS } from '@/data/billingConfig';
import { getScopedStorageKey } from '@/lib/accountStorage';
import { startStudioWavRecording, type WavRecorderSession } from '@/lib/wavRecorder';

const ROLES = [
  'Solo Creator',
  'Podcaster',
  'Voiceover Artist',
  'Video Editor / Filmmaker',
  'Agency / Studio',
] as const;

const GOALS = [
  'Text-to-Speech',
  'Voice Cloning',
  'Voice Conversion',
  'Visual Studio',
  'Create & Video Editing',
] as const;

const LANGUAGES = [
  'Nigerian English',
  'British',
  'American',
  'Pidgin',
  'Yoruba',
  'Igbo',
  'Hausa',
  'French',
] as const;

const TONES = [
  { id: 'conversational', label: 'Conversational', hint: 'Natural everyday cadence' },
  { id: 'narration', label: 'Narration & Documentary', hint: 'Measured, clear storytelling' },
  { id: 'broadcast', label: 'Broadcast', hint: 'Crisp, studio-forward delivery' },
] as const;

const TOTAL_STEPS = 4;
const MAX_CLONE_RECORD_SECONDS = 60;
const WELCOME_TOKENS = 50;

type StudioEngine = 'voice' | 'visual' | 'create';

function resolveInitialStudio(selectedGoals: string[]): StudioEngine {
  const normalized = selectedGoals.map((g) => g.toLowerCase());
  if (normalized.some((g) => g.includes('visual'))) return 'visual';
  if (normalized.some((g) => g.includes('create') || g.includes('edit'))) return 'create';
  return 'voice';
}

export const OnboardingPage: React.FC = () => {
  const navigate = useNavigate();
  const reduce = useReducedMotion();

  const [step, setStep] = useState(1);

  // Step 1
  const [role, setRole] = useState<string>('Solo Creator');
  const [goals, setGoals] = useState<string[]>(['Text-to-Speech']);

  // Step 2
  const [languages, setLanguages] = useState<string[]>(['Nigerian English']);
  const [tone, setTone] = useState<string>('conversational');

  // Step 3
  const [consentClones, setConsentClones] = useState(false);
  const [consentWatermark, setConsentWatermark] = useState(false);

  // Step 4 (optional voice sample)
  const [voiceName, setVoiceName] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedClip, setRecordedClip] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [sampleFileObj, setSampleFileObj] = useState<File | null>(null);
  const [sampleConsentChecked, setSampleConsentChecked] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wavRecorderRef = useRef<WavRecorderSession | null>(null);

  const samplePreviewUrl = useMemo(
    () => (sampleFileObj ? URL.createObjectURL(sampleFileObj) : null),
    [sampleFileObj]
  );

  useEffect(() => {
    if (!samplePreviewUrl) return;
    return () => URL.revokeObjectURL(samplePreviewUrl);
  }, [samplePreviewUrl]);

  useEffect(() => {
    return () => {
      wavRecorderRef.current?.cancel();
    };
  }, []);

  const stopMicRecording = useCallback(async (): Promise<File | null> => {
    setRecording(false);
    const session = wavRecorderRef.current;
    wavRecorderRef.current = null;
    if (!session) return null;
    try {
      const recordedFile = await session.stop();
      setSampleFileObj(recordedFile);
      setUploadedFileName(recordedFile.name);
      setRecordedClip(true);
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
      setUploadedFileName(null);
      setSampleFileObj(null);
      setRecordedClip(false);
      setSampleConsentChecked(false);
      setRecordSeconds(0);
      setRecording(true);
    } catch {
      toast('Microphone permission denied', {
        description: 'Allow mic access or upload an audio clip instead.',
      });
    }
  };

  useEffect(() => {
    if (!recording) return;
    let elapsed = 0;
    const id = window.setInterval(() => {
      elapsed += 1;
      setRecordSeconds(elapsed);
      if (elapsed >= MAX_CLONE_RECORD_SECONDS) {
        window.clearInterval(id);
        void stopMicRecording();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [recording, stopMicRecording]);

  const toggleMulti = (
    value: string,
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    if (list.includes(value)) {
      if (list.length > 1) setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  };

  const hasSampleReady = Boolean(sampleFileObj);
  const remainingWelcomeTokens = Math.max(0, WELCOME_TOKENS - TOKEN_COSTS.voiceClone);

  const canProceed =
    (step === 1 && Boolean(role) && goals.length > 0) ||
    (step === 2 && languages.length > 0 && Boolean(tone)) ||
    (step === 3 && consentClones && consentWatermark) ||
    (step === 4 && (!hasSampleReady || sampleConsentChecked));

  const finishOnboarding = async (skippedSample = false) => {
    if (finishing) return;

    if (!skippedSample && sampleFileObj && !sampleConsentChecked) {
      toast('Speaker consent required', {
        description: 'Confirm you are the speaker or have explicit permission before cloning.',
      });
      return;
    }

    setFinishing(true);

    let fileToClone: File | null = null;
    if (skippedSample) {
      if (wavRecorderRef.current) {
        wavRecorderRef.current.cancel();
        wavRecorderRef.current = null;
        setRecording(false);
      }
    } else {
      fileToClone = sampleFileObj;
      if (recording || wavRecorderRef.current) {
        const flushed = await stopMicRecording();
        if (flushed) {
          fileToClone = flushed;
        }
      }
    }

    const initialStudio = resolveInitialStudio(goals);
    const studioLabel =
      initialStudio === 'visual'
        ? 'Visual Studio'
        : initialStudio === 'create'
          ? 'Create Studio'
          : 'Voice Studio';

    const profile = {
      role,
      goals,
      languages,
      tone,
      consentAcceptedAt:
        !skippedSample && Boolean(fileToClone) && sampleConsentChecked
          ? new Date().toISOString()
          : null,
      hasVoiceSample: !skippedSample && Boolean(fileToClone) && sampleConsentChecked,
      uploadedFileName: skippedSample ? null : (fileToClone?.name ?? uploadedFileName),
    };

    try {
      window.localStorage.setItem(
        getScopedStorageKey('wonder_onboarding_profile_v2'),
        JSON.stringify(profile)
      );
    } catch {
      // Ignore storage quota errors
    }

    // Persist to Supabase Postgres via apps/api when signed in
    wonderApi
      .saveOnboarding({
        role,
        languages,
        goals,
      })
      .catch(() => {
        // Non-blocking fallback when browsing without an active session
      });

    if (!skippedSample && fileToClone && sampleConsentChecked) {
      toast.success('Workspace ready', {
        description: `Opening ${studioLabel} — saving your voice profile (${TOKEN_COSTS.voiceClone} tokens).`,
      });
      navigate('/studio', {
        state: {
          initialStudio,
          pendingVoiceClone: {
            name: voiceName.trim() || 'My Voice',
            accent: languages[0] ?? 'Nigerian English',
            file: fileToClone,
            consentConfirmed: true,
          },
        },
      });
      return;
    }

    toast.success('Workspace ready', {
      description: `Opening ${studioLabel} with your configured defaults.`,
    });
    navigate('/studio', {
      state: {
        initialStudio,
      },
    });
  };

  const handleNext = () => {
    if (!canProceed || finishing) return;
    if (step < TOTAL_STEPS) {
      setStep((s) => s + 1);
    } else {
      void finishOnboarding(false);
    }
  };

  const handleBack = () => {
    if (step > 1) setStep((s) => s - 1);
  };

  return (
    <div className="relative h-[100dvh] bg-white text-ink font-display flex flex-col overflow-hidden">
      <PrismScatterLayer count={14} seed={151} />

      {/* Compact Top Bar with Progress Hairline */}
      <header className="relative z-10 w-full max-w-5xl mx-auto px-5 sm:px-8 h-14 sm:h-16 shrink-0 flex items-center justify-between gap-4">
        <Link
          to="/"
          aria-label="WONDER Home"
          className="inline-flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-full py-1"
        >
          <BrandLogo size="sm" />
        </Link>

        {/* 4-segment hairline step indicator */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="flex items-center gap-1 sm:gap-1.5" aria-label={`Step ${step} of ${TOTAL_STEPS}`}>
            {[1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className={`h-[2px] w-5 sm:w-10 rounded-full transition-colors duration-300 ${
                  idx <= step ? 'bg-ink' : 'bg-line'
                }`}
              />
            ))}
          </div>
          <span className="font-mono text-[11px] sm:text-xs text-ink-muted tabular-nums">
            0{step}/0{TOTAL_STEPS}
          </span>
        </div>
      </header>

      {/* Single-Viewport Centered Step Stage (scrolls smoothly on short phones without clipping) */}
      <main className="relative z-10 flex-1 min-h-0 flex items-start sm:items-center justify-center px-5 sm:px-6 py-5 sm:py-2 overflow-y-auto no-scrollbar">
        <div className="w-full max-w-[540px] py-2">
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.div
                key="step-1"
                initial={reduce ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -10 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-6"
              >
                <div>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.035em] text-ink leading-tight mb-1.5">
                    Tell us how you create.
                  </h1>
                  <p className="text-sm text-ink-secondary">
                    We will tune your studio presets around your workflow.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <label className="block text-xs font-mono uppercase tracking-[0.14em] text-ink-muted">
                    What best describes you?
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ROLES.map((item) => {
                      const active = role === item;
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setRole(item)}
                          className={`px-4 py-2 rounded-full text-sm font-medium border transition-colors tactile-press ${
                            active
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line-strong hover:border-ink'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="block text-xs font-mono uppercase tracking-[0.14em] text-ink-muted">
                    What do you want to do first?
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {GOALS.map((item) => {
                      const active = goals.includes(item);
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => toggleMulti(item, goals, setGoals)}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition-colors tactile-press ${
                            active
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line-strong hover:border-ink'
                          }`}
                        >
                          {active && <Check weight="bold" className="w-3.5 h-3.5" />}
                          <span>{item}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="step-2"
                initial={reduce ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -10 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-6"
              >
                <div>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.035em] text-ink leading-tight mb-1.5">
                    Set your language &amp; tone.
                  </h1>
                  <p className="text-sm text-ink-secondary">
                    Voice Studio will surface starter voices that match your audience.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <label className="block text-xs font-mono uppercase tracking-[0.14em] text-ink-muted">
                    Languages &amp; accents
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {LANGUAGES.map((lang) => {
                      const active = languages.includes(lang);
                      return (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => toggleMulti(lang, languages, setLanguages)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-sm font-medium border transition-colors tactile-press ${
                            active
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line-strong hover:border-ink'
                          }`}
                        >
                          {active && <Check weight="bold" className="w-3.5 h-3.5" />}
                          <span>{lang}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="block text-xs font-mono uppercase tracking-[0.14em] text-ink-muted">
                    Default vocal style
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {TONES.map((item) => {
                      const active = tone === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setTone(item.id)}
                          className={`text-left p-3.5 rounded-2xl border transition-colors ${
                            active
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line-strong hover:border-ink'
                          }`}
                        >
                          <div className="text-sm font-semibold">{item.label}</div>
                          <div
                            className={`text-xs mt-0.5 ${
                              active ? 'text-white/75' : 'text-ink-secondary'
                            }`}
                          >
                            {item.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div
                key="step-3"
                initial={reduce ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -10 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-6"
              >
                <div>
                  <div className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-[0.14em] text-ink-muted mb-2">
                    <ShieldCheck weight="bold" className="w-3.5 h-3.5 text-ink" />
                    <span>Responsible AI Pledge</span>
                  </div>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.035em] text-ink leading-tight mb-1.5">
                    Consent &amp; provenance first.
                  </h1>
                  <p className="text-sm text-ink-secondary">
                    Confirm these two studio standards to unlock Voice Cloning immediately.
                  </p>
                </div>

                <div className="divide-y divide-line border-y border-line">
                  <label className="py-4 flex items-start gap-3.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={consentClones}
                      onChange={(e) => setConsentClones(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#0A0A0B] rounded cursor-pointer"
                    />
                    <div>
                      <div className="text-sm font-semibold text-ink">
                        Explicit speaker consent
                      </div>
                      <p className="text-xs sm:text-sm text-ink-secondary leading-relaxed mt-0.5">
                        I will only clone or convert voices that belong to me or for which I have documented permission.
                      </p>
                    </div>
                  </label>

                  <label className="py-4 flex items-start gap-3.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={consentWatermark}
                      onChange={(e) => setConsentWatermark(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#0A0A0B] rounded cursor-pointer"
                    />
                    <div>
                      <div className="text-sm font-semibold text-ink">
                        AudioSeal provenance watermarking
                      </div>
                      <p className="text-xs sm:text-sm text-ink-secondary leading-relaxed mt-0.5">
                        I understand that an imperceptible AudioSeal watermark is embedded into generated audio outputs.
                      </p>
                    </div>
                  </label>
                </div>
              </motion.div>
            )}

            {step === 4 && (
              <motion.div
                key="step-4"
                initial={reduce ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -10 }}
                transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-5"
              >
                <div>
                  <div className="font-mono text-xs uppercase tracking-[0.14em] text-ink-muted mb-2">
                    Optional · 10–30 Seconds · {TOKEN_COSTS.voiceClone} Tokens ({WELCOME_TOKENS} Welcome Tokens Included)
                  </div>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.035em] text-ink leading-tight mb-1.5">
                    Create your personal voice profile.
                  </h1>
                  <p className="text-sm text-ink-secondary">
                    Record a clear sample (10–30s recommended, up to 60s) or upload clean studio audio. Cloning uses {TOKEN_COSTS.voiceClone} of your {WELCOME_TOKENS} welcome tokens, or you can continue without cloning for free.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="onboarding-voice-name"
                    className="block text-xs font-medium text-ink"
                  >
                    Voice profile name
                  </label>
                  <input
                    id="onboarding-voice-name"
                    type="text"
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    placeholder="e.g., My Studio Voice"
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
                      if (recording) {
                        void stopMicRecording();
                      } else {
                        void startMicRecording();
                      }
                    }}
                    className={`flex-1 py-3 px-5 rounded-full text-sm font-semibold transition-colors tactile-press flex items-center justify-center gap-2 ${
                      recording
                        ? 'bg-ink text-white'
                        : 'bg-white hover:bg-canvas-recessed text-ink border border-line-strong'
                    }`}
                  >
                    {recording ? (
                      <>
                        <Stop weight="fill" className="w-4 h-4" />
                        <span className="font-mono tabular-nums">
                          {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')} / 1:00
                        </span>
                      </>
                    ) : (
                      <>
                        <Microphone weight="bold" className="w-4 h-4" />
                        <span>{recordedClip ? 'Re-record sample' : 'Record voice sample'}</span>
                      </>
                    )}
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        if (wavRecorderRef.current) {
                          wavRecorderRef.current.cancel();
                          wavRecorderRef.current = null;
                          setRecording(false);
                        }
                        setRecordedClip(false);
                        setUploadedFileName(file.name);
                        setSampleFileObj(file);
                        setSampleConsentChecked(false);
                      }
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="py-3 px-5 rounded-full bg-white hover:bg-canvas-recessed text-ink border border-line-strong text-sm font-medium transition-colors tactile-press flex items-center justify-center gap-2"
                  >
                    <UploadSimple weight="bold" className="w-4 h-4" />
                    <span>Upload audio</span>
                  </button>
                </div>

                {(recordedClip || uploadedFileName) && (
                  <div className="py-3 border-y border-line space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-2 font-medium text-ink truncate">
                        <Check weight="bold" className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {uploadedFileName
                            ? `Ready: ${uploadedFileName}`
                            : `Captured ${recordSeconds}s reference sample`}
                        </span>
                      </span>
                      <span className="font-mono text-ink-muted shrink-0">READY</span>
                    </div>
                    {samplePreviewUrl && (
                      <audio controls src={samplePreviewUrl} className="w-full h-9" />
                    )}
                    <div className="pt-2.5 border-t border-line flex items-center justify-between gap-3">
                      <span className="text-ink-secondary">
                        Cloning uses{' '}
                        <span className="font-mono font-semibold text-ink">
                          {TOKEN_COSTS.voiceClone} tokens
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        {remainingWelcomeTokens} of {WELCOME_TOKENS} welcome tokens left
                      </span>
                    </div>
                    <label
                      htmlFor="onboarding-sample-consent"
                      className="pt-2.5 border-t border-line flex items-start gap-3 cursor-pointer select-none"
                    >
                      <input
                        id="onboarding-sample-consent"
                        type="checkbox"
                        checked={sampleConsentChecked}
                        onChange={(e) => setSampleConsentChecked(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#0A0A0B] rounded cursor-pointer shrink-0"
                      />
                      <span className="text-xs text-ink leading-relaxed">
                        I confirm I am the speaker or have explicit permission to clone this voice.
                      </span>
                    </label>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Bottom Action Bar */}
      <footer className="relative z-10 w-full max-w-5xl mx-auto px-6 sm:px-8 h-20 shrink-0 border-t border-line flex items-center justify-between gap-4">
        <div>
          {step > 1 ? (
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
            >
              <ArrowLeft weight="bold" className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => finishOnboarding(true)}
              className="text-sm font-medium text-ink-muted hover:text-ink transition-colors"
            >
              Skip setup
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          {step === TOTAL_STEPS && hasSampleReady ? (
            <>
              <button
                type="button"
                disabled={finishing}
                onClick={() => finishOnboarding(true)}
                className="text-xs sm:text-sm font-medium text-ink-secondary hover:text-ink transition-colors disabled:opacity-40"
              >
                Continue without cloning
              </button>

              <button
                type="button"
                disabled={!sampleConsentChecked || finishing}
                onClick={() => finishOnboarding(false)}
                className="group inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
              >
                <span>{`Save voice · ${TOKEN_COSTS.voiceClone} tokens`}</span>
                <ArrowRight
                  weight="bold"
                  className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
                />
              </button>
            </>
          ) : step === TOTAL_STEPS ? (
            <button
              type="button"
              disabled={finishing}
              onClick={() => finishOnboarding(true)}
              className="group inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-40 text-white text-sm font-semibold transition-colors tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
            >
              <span>Continue without cloning</span>
              <ArrowRight
                weight="bold"
                className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </button>
          ) : (
            <button
              type="button"
              disabled={!canProceed || finishing}
              onClick={handleNext}
              className="group inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-40 text-white text-sm font-semibold transition-colors tactile-press focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
            >
              <span>Continue</span>
              <ArrowRight
                weight="bold"
                className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
};
