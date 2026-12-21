import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowUpRight,
  ArrowsClockwise,
  Check,
  CircleNotch,
  Coins,
  Eye,
  EyeSlash,
  HardDrives,
  LockKey,
  ShieldCheck,
  SignOut,
  SlidersHorizontal,
  Trash,
  User,
  WarningCircle,
  Waveform,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { BrandLogo } from '@/components/common/BrandLogo';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import {
  WONDER_PLANS,
  WONDER_TOPUP_PACKS,
  type PlanTier,
  type TokenTransaction,
} from '@/data/billingConfig';
import {
  STARTER_VOICES,
  loadOnboardingProfile,
  type StudioVoice,
} from '@/data/studioVoices';
import {
  HIDDEN_PRESETS_STORAGE_KEY,
  loadStudioPreferences,
  saveStudioPreferences,
  type StudioPreferences,
} from '@/lib/studioSettings';
import { getSupabaseClient } from '@/lib/supabase';
import {
  clearActiveAccountCaches,
  getScopedStorageKey,
  setActiveAccountScope,
} from '@/lib/accountStorage';
import { VOICE_CONTROL_PRESETS } from '@/lib/voiceControlAdvisor';
import { wonderApi, type UploadedMediaAsset } from '@/services/api';

type SettingsSection = 'profile' | 'studio' | 'billing' | 'security';

const ROLES = [
  'Solo Creator',
  'Podcaster',
  'Voiceover Artist',
  'Video Editor / Filmmaker',
  'Agency / Studio',
] as const;

const LANGUAGES = [
  'Nigerian English',
  'American',
  'British',
  'South African',
  'Australian',
  'Pidgin',
  'Yoruba',
  'Igbo',
  'Hausa',
  'French',
] as const;

interface StorageUsageState {
  usedBytes: number;
  quotaBytes: number;
  tier: string;
  isAdmin: boolean;
  assetCount: number;
}

function formatStorageMb(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  if (mb >= 100) return `${Math.round(mb).toLocaleString()} MB`;
  return `${mb.toFixed(1)} MB`;
}

function loadHiddenPresetCount(): number {
  try {
    const raw = window.localStorage.getItem(HIDDEN_PRESETS_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export const SettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [section, setSection] = useState<SettingsSection>('profile');

  // Profile state
  const localOnboarding = loadOnboardingProfile();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(localOnboarding.role ?? 'Solo Creator');
  const [languages, setLanguages] = useState<string[]>(
    localOnboarding.languages && localOnboarding.languages.length > 0
      ? localOnboarding.languages
      : ['Nigerian English']
  );
  const [savingProfile, setSavingProfile] = useState(false);

  // Studio preferences & voice management
  const [prefs, setPrefs] = useState<StudioPreferences>(() => loadStudioPreferences());
  const [hiddenPresetsCount, setHiddenPresetsCount] = useState<number>(() =>
    loadHiddenPresetCount()
  );
  const [customVoices, setCustomVoices] = useState<StudioVoice[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(true);
  const [deletingVoiceId, setDeletingVoiceId] = useState<string | null>(null);

  // Billing state
  const [planTier, setPlanTier] = useState<PlanTier>('starter');
  const [tokenBalance, setTokenBalance] = useState<number>(50);
  const [balanceLoaded, setBalanceLoaded] = useState<boolean>(false);
  const [transactions, setTransactions] = useState<TokenTransaction[]>([]);
  const [busyBillingId, setBusyBillingId] = useState<string | null>(null);

  // Storage & Media state
  const [storageUsage, setStorageUsage] = useState<StorageUsageState | null>(null);
  const [uploadedAssets, setUploadedAssets] = useState<UploadedMediaAsset[]>([]);
  const [loadingStorage, setLoadingStorage] = useState<boolean>(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);
  const [showAllAssets, setShowAllAssets] = useState<boolean>(false);

  // Security state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);

  useEffect(() => {
    const sb = getSupabaseClient();
    if (sb) {
      sb.auth
        .getUser()
        .then(({ data }) => {
          setActiveAccountScope(data.user?.id ?? null);
          if (data.user?.email) setEmail(data.user.email);
          const metaName = data.user?.user_metadata?.full_name as string | undefined;
          if (metaName) setDisplayName((prev) => prev || metaName);
        })
        .catch(() => {})
        .finally(() => {
          setBalanceLoaded(true);
        });
    }

    wonderApi
      .getMe()
      .then(({ profile }) => {
        if (typeof profile.email === 'string' && profile.email) {
          setEmail(profile.email);
        }
        const dbName =
          (profile.display_name as string | undefined) ??
          (profile.displayName as string | undefined);
        if (dbName) setDisplayName(dbName);
        if (typeof profile.role === 'string' && profile.role) {
          setRole(profile.role);
        }
        if (Array.isArray(profile.languages) && profile.languages.length > 0) {
          setLanguages(profile.languages.filter((x): x is string => typeof x === 'string'));
        }
      })
      .catch(() => {
        setTokenBalance(50);
      })
      .finally(() => {
        setBalanceLoaded(true);
      });

    wonderApi
      .getBillingBalance()
      .then((res) => {
        setPlanTier(res.tier);
        setTokenBalance(res.creditsRemaining);
        setTransactions(
          res.transactions.map((t) => ({
            id: t.id,
            amount: t.amount,
            type: t.type,
            reason: t.reason,
            createdAt: new Date(t.created_at).toLocaleDateString(),
          }))
        );
      })
      .catch(() => {
        setTokenBalance(50);
      })
      .finally(() => {
        setBalanceLoaded(true);
      });

    wonderApi
      .listVoiceProfiles()
      .then((res) => {
        const seen = new Set<string>();
        const list: StudioVoice[] = [];
        for (const v of res.voices ?? []) {
          if (!v.is_custom) continue;
          const k = v.name.trim().toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          list.push({
            id: v.id,
            name: v.name,
            accent: v.accent,
            style: v.style,
            isCustom: true,
          });
        }
        setCustomVoices(list);
      })
      .catch(() => {})
      .finally(() => setLoadingVoices(false));
  }, []);

  const fetchStorageData = useCallback(async () => {
    setLoadingStorage(true);
    setStorageError(null);
    try {
      const [usageRes, assetsRes] = await Promise.all([
        wonderApi.getStorageUsage(),
        wonderApi.listAssets().catch(() => ({ assets: [] as UploadedMediaAsset[] })),
      ]);
      setStorageUsage(usageRes);
      setUploadedAssets(assetsRes.assets ?? []);
    } catch (err) {
      setStorageError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load storage usage right now.'
      );
    } finally {
      setLoadingStorage(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      wonderApi.getStorageUsage(),
      wonderApi.listAssets().catch(() => ({ assets: [] as UploadedMediaAsset[] })),
    ])
      .then(([usageRes, assetsRes]) => {
        if (!active) return;
        setStorageUsage(usageRes);
        setUploadedAssets(assetsRes.assets ?? []);
        setStorageError(null);
      })
      .catch((err) => {
        if (!active) return;
        setStorageError(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load storage usage right now.'
        );
      })
      .finally(() => {
        if (active) setLoadingStorage(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDeleteAsset = async (asset: UploadedMediaAsset) => {
    if (deletingAssetId) return;
    setDeletingAssetId(asset.id);
    try {
      await wonderApi.deleteAsset(asset.id);
      setUploadedAssets((prev) => prev.filter((item) => item.id !== asset.id));
      toast.success(`Deleted "${asset.name}"`);
      // Refresh storage usage so quota bar reconciles
      wonderApi
        .getStorageUsage()
        .then((usageRes) => setStorageUsage(usageRes))
        .catch(() => {});
    } catch (err) {
      toast.error('Unable to delete asset', {
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setDeletingAssetId(null);
    }
  };

  const toggleLanguage = (lang: string) => {
    setLanguages((prev) => {
      if (prev.includes(lang)) {
        return prev.length > 1 ? prev.filter((item) => item !== lang) : prev;
      }
      return [...prev, lang];
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    const updatedOnboarding = {
      ...localOnboarding,
      role,
      languages,
    };
    try {
      window.localStorage.setItem(
        'wonder_onboarding_profile',
        JSON.stringify(updatedOnboarding)
      );
    } catch {
      // Ignore storage errors
    }

    try {
      await wonderApi.updateProfile({
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        role,
        languages,
      });
      toast.success('Profile settings saved', {
        description: 'Your creator identity and language defaults are synced.',
      });
    } catch {
      toast.success('Preferences saved locally', {
        description: 'Sign in anytime to sync across devices.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const updatePreference = <K extends keyof StudioPreferences>(
    key: K,
    value: StudioPreferences[K]
  ) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    saveStudioPreferences(next);
    toast.success('Studio default updated');
  };

  const handleRestoreDefaultVoices = () => {
    try {
      window.localStorage.removeItem(getScopedStorageKey(HIDDEN_PRESETS_STORAGE_KEY));
    } catch {
      // Ignore storage errors
    }
    setHiddenPresetsCount(0);
    toast.success('All 5 global default voices restored');
  };

  const handleDeleteCustomVoice = async (voice: StudioVoice) => {
    if (deletingVoiceId) return;
    setDeletingVoiceId(voice.id);
    try {
      await wonderApi.deleteVoiceProfile(voice.id);
      setCustomVoices((prev) => prev.filter((v) => v.id !== voice.id));
      toast.success(`Deleted "${voice.name}"`);
    } catch (err) {
      toast.error('Unable to delete voice profile', {
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setDeletingVoiceId(null);
    }
  };

  const handleBuyPack = async (packId: string) => {
    const pack = WONDER_TOPUP_PACKS.find((p) => p.id === packId);
    if (!pack) return;
    setBusyBillingId(packId);
    try {
      const checkout = await wonderApi.initializePaystackCheckout({
        packId,
        callbackUrl: `${window.location.origin}/settings?section=billing`,
      });
      window.location.assign(checkout.authorizationUrl);
    } catch (err) {
      toast.error('Checkout unavailable', {
        description:
          err instanceof Error
            ? err.message
            : 'Unable to start Paystack checkout. No charge was made.',
      });
    } finally {
      setBusyBillingId(null);
    }
  };

  const handleUpgradePlan = async (target: PlanTier) => {
    const plan = WONDER_PLANS.find((p) => p.id === target);
    if (!plan) return;
    if (plan.priceNgn <= 0) {
      toast('You are on the Starter plan.');
      return;
    }
    setBusyBillingId(target);
    try {
      const checkout = await wonderApi.initializePaystackCheckout({
        planId: target,
        callbackUrl: `${window.location.origin}/settings?section=billing`,
      });
      window.location.assign(checkout.authorizationUrl);
    } catch (err) {
      toast.error('Plan upgrade unavailable', {
        description:
          err instanceof Error
            ? err.message
            : 'Unable to start Paystack checkout. Your plan and balance were not changed.',
      });
    } finally {
      setBusyBillingId(null);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast.error('Password too short', {
        description: 'Enter at least 6 characters.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match', {
        description: 'Make sure both password fields match.',
      });
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      toast.error('Authentication client unavailable');
      return;
    }

    setUpdatingPassword(true);
    try {
      const { error } = await sb.auth.updateUser({ password: newPassword });
      if (error) {
        toast.error('Password update failed', { description: error.message });
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated');
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleSignOut = async () => {
    try {
      const sb = getSupabaseClient();
      if (sb) {
        const { error } = await sb.auth.signOut();
        if (error) {
          toast.error('Sign out failed', { description: error.message });
          return;
        }
      }
    } catch (err) {
      toast.error('Sign out failed', {
        description: err instanceof Error ? err.message : 'Please try again.',
      });
      return;
    }
    clearActiveAccountCaches();
    toast('Signed out of WONDER');
    navigate('/signin');
  };

  const currentPlan = WONDER_PLANS.find((p) => p.id === planTier) ?? WONDER_PLANS[0];
  const tokenMeterPct = Math.min(
    100,
    Math.round((tokenBalance / Math.max(1, currentPlan.monthlyTokens)) * 100)
  );

  const navItems: Array<{
    id: SettingsSection;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'profile', label: 'Profile', icon: <User weight="bold" className="w-3.5 h-3.5" /> },
    {
      id: 'studio',
      label: 'Studio & Voices',
      icon: <SlidersHorizontal weight="bold" className="w-3.5 h-3.5" />,
    },
    { id: 'billing', label: 'Plan & Tokens', icon: <Coins weight="bold" className="w-3.5 h-3.5" /> },
    { id: 'security', label: 'Security', icon: <LockKey weight="bold" className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="relative min-h-[100dvh] w-full bg-white text-ink font-display flex flex-col">
      <PrismScatterLayer count={10} seed={229} />

      {/* Minimal Top Bar */}
      <header className="relative z-20 h-14 sm:h-16 shrink-0 max-w-5xl w-full mx-auto px-4 sm:px-8 flex items-center justify-between gap-2 sm:gap-4 border-b border-line">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to="/studio"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line-strong hover:border-ink bg-white text-xs font-semibold text-ink whitespace-nowrap transition-colors"
          >
            <ArrowLeft weight="bold" className="w-3.5 h-3.5 shrink-0" />
            <span>Studio</span>
          </Link>
          <span className="hidden sm:inline-block h-4 w-[1px] bg-line" />
          <Link to="/" aria-label="WONDER Home" className="hidden sm:inline-flex items-center">
            <BrandLogo size="sm" />
          </Link>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-canvas-recessed text-xs font-mono font-semibold text-ink tabular-nums whitespace-nowrap">
            <Coins weight="bold" className="w-3.5 h-3.5 shrink-0" />
            {balanceLoaded ? (
              <span>{tokenBalance.toLocaleString()}</span>
            ) : (
              <span
                className="inline-block h-3.5 w-10 rounded-full bg-line-strong/70 animate-pulse"
                aria-label="Loading token balance"
              />
            )}
            <span className="hidden sm:inline">tokens</span>
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line hover:border-ink text-xs font-medium text-ink-secondary hover:text-ink bg-white transition-colors"
          >
            <SignOut weight="bold" className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-8">
        <div className="space-y-1.5">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.035em] text-ink">
            Workspace settings.
          </h1>
          <p className="text-sm text-ink-secondary">
            Manage your creator profile, default studio presets, cloned voices, token balance, and account security.
          </p>
        </div>

        {/* Animated Section Switcher */}
        <div
          role="tablist"
          aria-label="Settings sections"
          className="inline-flex items-center gap-1 p-1 rounded-full bg-canvas-recessed border border-line max-w-full overflow-x-auto no-scrollbar"
        >
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(item.id)}
                className={`relative inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                  active ? 'text-white' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="settings-tab-pill"
                    transition={{ duration: reduce ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-full bg-ink"
                  />
                )}
                <span className="relative z-10">{item.icon}</span>
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {/* SECTION 1: PROFILE & IDENTITY */}
          {section === 'profile' && (
            <motion.form
              key="settings-profile"
              onSubmit={handleSaveProfile}
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-7 max-w-2xl"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="settings-name" className="block text-xs font-medium text-ink">
                    Display name
                  </label>
                  <input
                    id="settings-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your creator or studio name"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="settings-email" className="block text-xs font-medium text-ink">
                    Account email
                  </label>
                  <input
                    id="settings-email"
                    type="email"
                    value={email || 'Not signed in (local workspace)'}
                    readOnly
                    className="w-full px-3.5 py-2.5 rounded-xl bg-canvas-recessed border border-line text-sm text-ink-secondary focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-line">
                <label className="block text-xs font-medium text-ink">Creator role</label>
                <div className="flex flex-wrap gap-2">
                  {ROLES.map((item) => {
                    const active = role === item;
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setRole(item)}
                        className={`px-3.5 py-2 rounded-full text-xs sm:text-sm font-medium border transition-colors tactile-press ${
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

              <div className="space-y-2.5 pt-2 border-t border-line">
                <div>
                  <label className="block text-xs font-medium text-ink">
                    Preferred accents &amp; languages
                  </label>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    Determines your default clone accent and how built-in voices are prioritized in Voice Studio.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {LANGUAGES.map((lang) => {
                    const active = languages.includes(lang);
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => toggleLanguage(lang)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs sm:text-sm font-medium border transition-colors tactile-press ${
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

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors tactile-press"
                >
                  {savingProfile ? 'Saving changes…' : 'Save Profile Settings'}
                </button>
              </div>
            </motion.form>
          )}

          {/* SECTION 2: STUDIO DEFAULTS & VOICES */}
          {section === 'studio' && (
            <motion.div
              key="settings-studio"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-8 max-w-2xl"
            >
              {/* Default Formats */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-ink">
                    Default audio master format
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['WAV 48kHz', 'MP3 320k'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => updatePreference('defaultAudioFormat', fmt)}
                        className={`py-2.5 px-3 rounded-full text-xs font-mono font-semibold border transition-colors ${
                          prefs.defaultAudioFormat === fmt
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-ink">
                    Default video export quality
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(['1080p', '4K'] as const).map((res) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() => updatePreference('defaultVideoResolution', res)}
                        className={`py-2.5 px-3 rounded-full text-xs font-mono font-semibold border transition-colors ${
                          prefs.defaultVideoResolution === res
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink-secondary border-line-strong hover:text-ink'
                        }`}
                      >
                        {res}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Default Voice Delivery Preset */}
              <div className="space-y-2.5 pt-4 border-t border-line">
                <div>
                  <span className="block text-xs font-medium text-ink">
                    Default voice delivery tuning
                  </span>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    Sets your starting Speed, Stability, and Expressiveness whenever you open Voice Studio.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {VOICE_CONTROL_PRESETS.map((preset) => {
                    const active = prefs.defaultControlPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          updatePreference(
                            'defaultControlPresetId',
                            preset.id as StudioPreferences['defaultControlPresetId']
                          )
                        }
                        className={`p-3.5 rounded-2xl border text-left transition-colors ${
                          active
                            ? 'bg-ink text-white border-ink'
                            : 'bg-white text-ink border-line hover:border-ink'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold">{preset.label}</span>
                          {active && <Check weight="bold" className="w-3.5 h-3.5 shrink-0" />}
                        </div>
                        <div
                          className={`text-xs mt-0.5 ${
                            active ? 'text-white/75' : 'text-ink-secondary'
                          }`}
                        >
                          {preset.tagline} · {preset.speed.toFixed(2)}x · {preset.stability}% stability
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Global Default Voices */}
              <div className="space-y-3 pt-4 border-t border-line">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-ink">
                      5 Global Default Voices
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      {hiddenPresetsCount === 0
                        ? 'All 5 international presets are visible in Select Voice.'
                        : `${hiddenPresetsCount} of 5 default presets currently hidden.`}
                    </p>
                  </div>
                  {hiddenPresetsCount > 0 && (
                    <button
                      type="button"
                      onClick={handleRestoreDefaultVoices}
                      className="px-4 py-2 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors shrink-0"
                    >
                      Restore all 5
                    </button>
                  )}
                </div>

                <div className="divide-y divide-line border-y border-line">
                  {STARTER_VOICES.map((v) => (
                    <div key={v.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5">
                        <Waveform weight="bold" className="w-3.5 h-3.5 text-ink-muted" />
                        <span className="font-semibold text-ink">{v.name}</span>
                        <span className="text-ink-secondary">· {v.accent}</span>
                      </div>
                      <span className="font-mono text-ink-muted">{v.style}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Custom Cloned Voices Management */}
              <div className="space-y-3 pt-4 border-t border-line">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-ink">
                      My Cloned Voice Profiles ({customVoices.length})
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      Manage consent-verified voices stored in your workspace.
                    </p>
                  </div>
                  <Link
                    to="/studio"
                    className="text-xs font-semibold text-ink hover:underline"
                  >
                    Open Voice Studio →
                  </Link>
                </div>

                {loadingVoices ? (
                  <div className="py-6 text-xs text-ink-muted font-mono">
                    Loading cloned voices…
                  </div>
                ) : customVoices.length === 0 ? (
                  <div className="py-6 border-y border-line text-xs text-ink-secondary">
                    No custom cloned voices saved yet.
                  </div>
                ) : (
                  <div className="divide-y divide-line border-y border-line">
                    {customVoices.map((voice) => {
                      const isDeleting = deletingVoiceId === voice.id;
                      return (
                        <div
                          key={voice.id}
                          className={`py-3.5 flex items-center justify-between gap-3 transition-opacity ${
                            isDeleting ? 'opacity-60' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-ink truncate">
                              {voice.name}
                            </div>
                            <div className="text-xs text-ink-secondary truncate">
                              {voice.accent} · {voice.style}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={deletingVoiceId !== null}
                            onClick={() => void handleDeleteCustomVoice(voice)}
                            aria-label={isDeleting ? `Deleting ${voice.name}` : `Delete ${voice.name}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line hover:border-ink disabled:opacity-60 text-xs font-medium text-ink-secondary hover:text-ink transition-colors shrink-0"
                          >
                            {isDeleting ? (
                              <>
                                <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin text-ink" />
                                <span className="text-ink">Deleting…</span>
                              </>
                            ) : (
                              <>
                                <Trash weight="bold" className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* SECTION 3: PLAN & TOKENS */}
          {section === 'billing' && (
            <motion.div
              key="settings-billing"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-8 max-w-3xl"
            >
              <div className="p-5 rounded-2xl border border-line space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                      Current Plan
                    </span>
                    <div className="text-xl font-bold text-ink mt-0.5">
                      {currentPlan.name} · {currentPlan.priceLabel}
                      {currentPlan.priceNgn > 0 ? '/mo' : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-[11px] text-ink-muted">Available</span>
                    <div className="text-xl font-bold font-mono tabular-nums text-ink flex items-center justify-end">
                      {balanceLoaded ? (
                        <span>{tokenBalance.toLocaleString()} tokens</span>
                      ) : (
                        <span
                          className="inline-block h-5 w-24 rounded-full bg-line-strong/70 animate-pulse mt-1"
                          aria-label="Loading token balance"
                        />
                      )}
                    </div>
                  </div>
                </div>
                <div className="h-1.5 w-full bg-line rounded-full overflow-hidden">
                  <div
                    className="h-full bg-ink transition-all duration-300"
                    style={{ width: `${balanceLoaded ? tokenMeterPct : 0}%` }}
                  />
                </div>
              </div>

              {/* Storage & Media Card */}
              <div className="p-5 rounded-2xl border border-line space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                      <HardDrives weight="bold" className="w-3.5 h-3.5 text-ink" />
                      <span>Storage &amp; Media</span>
                    </span>
                    <div className="text-base font-bold text-ink mt-0.5 tabular-nums">
                      {loadingStorage && !storageUsage ? (
                        <span
                          className="inline-block h-4 w-36 rounded-full bg-line-strong/70 animate-pulse"
                          aria-label="Loading storage usage"
                        />
                      ) : storageUsage ? (
                        <>
                          {formatStorageMb(storageUsage.usedBytes)} /{' '}
                          {storageUsage.isAdmin || storageUsage.quotaBytes <= 0
                            ? 'Unlimited'
                            : formatStorageMb(storageUsage.quotaBytes)}
                        </>
                      ) : (
                        'Storage unavailable'
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void fetchStorageData()}
                    disabled={loadingStorage}
                    aria-label="Refresh storage usage"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-line hover:border-ink text-xs font-medium text-ink-secondary hover:text-ink disabled:opacity-50 transition-colors shrink-0"
                  >
                    <ArrowsClockwise
                      weight="bold"
                      className={`w-3.5 h-3.5 ${loadingStorage ? 'animate-spin' : ''}`}
                    />
                    <span>Refresh</span>
                  </button>
                </div>

                {storageError ? (
                  <div
                    role="alert"
                    className="p-3 rounded-xl border border-line-strong bg-canvas-recessed flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2 text-xs text-ink-secondary min-w-0">
                      <WarningCircle weight="fill" className="w-4 h-4 text-ink shrink-0" />
                      <span className="truncate">{storageError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchStorageData()}
                      className="px-3 py-1 rounded-full bg-ink hover:bg-accent-hover text-white text-[11px] font-semibold transition-colors shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      <div className="h-1.5 w-full bg-line rounded-full overflow-hidden">
                        <div
                          className="h-full bg-ink transition-all duration-300"
                          style={{
                            width: `${
                              storageUsage && storageUsage.quotaBytes > 0
                                ? Math.min(
                                    100,
                                    Math.round(
                                      (storageUsage.usedBytes / storageUsage.quotaBytes) * 100
                                    )
                                  )
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                      {storageUsage && (
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink-muted tabular-nums">
                          <span>
                            {storageUsage.assetCount}{' '}
                            {storageUsage.assetCount === 1 ? 'uploaded asset' : 'uploaded assets'}
                          </span>
                          <span className="uppercase tracking-[0.08em]">
                            {storageUsage.tier} tier quota
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Uploaded Assets List */}
                    <div className="pt-2 border-t border-line space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">
                          Uploaded Media Assets ({uploadedAssets.length})
                        </span>
                        {uploadedAssets.length > 6 && (
                          <button
                            type="button"
                            onClick={() => setShowAllAssets((prev) => !prev)}
                            className="text-xs font-semibold text-ink hover:underline"
                          >
                            {showAllAssets
                              ? 'Show fewer'
                              : `Show all (${uploadedAssets.length})`}
                          </button>
                        )}
                      </div>

                      {loadingStorage && uploadedAssets.length === 0 ? (
                        <div className="py-3 text-xs text-ink-muted font-mono">
                          Loading uploaded assets…
                        </div>
                      ) : uploadedAssets.length === 0 ? (
                        <div className="py-3 text-xs text-ink-secondary">
                          No uploaded media assets stored in your workspace yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-line border-y border-line">
                          {(showAllAssets ? uploadedAssets : uploadedAssets.slice(0, 6)).map(
                            (asset) => {
                              const isDeleting = deletingAssetId === asset.id;
                              return (
                                <div
                                  key={asset.id}
                                  className={`py-2.5 flex items-center justify-between gap-3 transition-opacity ${
                                    isDeleting ? 'opacity-60' : ''
                                  }`}
                                >
                                  <div className="min-w-0 flex items-center gap-2">
                                    <span className="font-mono text-[10px] uppercase tracking-[0.08em] px-2 py-0.5 rounded-full bg-canvas-recessed border border-line text-ink-secondary shrink-0">
                                      {asset.kind}
                                    </span>
                                    <span className="text-xs font-medium text-ink truncate">
                                      {asset.name}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={deletingAssetId !== null}
                                    onClick={() => void handleDeleteAsset(asset)}
                                    aria-label={
                                      isDeleting
                                        ? `Deleting ${asset.name}`
                                        : `Delete ${asset.name}`
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-line hover:border-ink disabled:opacity-50 text-[11px] font-medium text-ink-secondary hover:text-ink transition-colors shrink-0"
                                  >
                                    {isDeleting ? (
                                      <CircleNotch
                                        weight="bold"
                                        className="w-3 h-3 animate-spin text-ink"
                                      />
                                    ) : (
                                      <Trash weight="bold" className="w-3 h-3" />
                                    )}
                                    <span>{isDeleting ? 'Deleting…' : 'Delete'}</span>
                                  </button>
                                </div>
                              );
                            }
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-3">
                <h2 className="text-sm font-bold text-ink">Monthly Studio Plans</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {WONDER_PLANS.map((plan) => {
                    const isCurrent = plan.id === planTier;
                    return (
                      <div
                        key={plan.id}
                        className={`p-4 rounded-2xl border flex flex-col justify-between gap-4 ${
                          isCurrent ? 'border-ink bg-canvas-recessed/50' : 'border-line'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-ink">{plan.name}</span>
                            <span className="font-mono text-xs font-semibold text-ink">
                              {plan.priceLabel}
                            </span>
                          </div>
                          <p className="text-xs text-ink-secondary">
                            {plan.monthlyTokens.toLocaleString()}{' '}
                            {plan.id === 'starter' ? 'welcome tokens' : 'tokens/mo'} ·{' '}
                            {plan.maxResolution}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isCurrent || busyBillingId !== null}
                          onClick={() => handleUpgradePlan(plan.id)}
                          className={`w-full py-2 px-3 rounded-full text-xs font-semibold transition-colors ${
                            isCurrent
                              ? 'bg-white text-ink-muted border border-line'
                              : 'bg-ink hover:bg-accent-hover text-white tactile-press'
                          }`}
                        >
                          {isCurrent
                            ? 'Active Plan'
                            : busyBillingId === plan.id
                              ? 'Updating…'
                              : `Choose ${plan.name}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-line">
                <h2 className="text-sm font-bold text-ink">Instant Top-Up Packs</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {WONDER_TOPUP_PACKS.map((pack) => (
                    <div
                      key={pack.id}
                      className="p-4 rounded-2xl border border-line hover:border-ink flex flex-col justify-between gap-3 transition-colors"
                    >
                      <div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-ink">{pack.name}</span>
                          <span className="font-mono font-semibold text-ink">{pack.priceLabel}</span>
                        </div>
                        <div className="text-base font-bold font-mono text-ink mt-1">
                          +{pack.tokens.toLocaleString()} tokens
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyBillingId !== null}
                        onClick={() => handleBuyPack(pack.id)}
                        className="w-full py-2 px-3 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors tactile-press"
                      >
                        <span>
                          {busyBillingId === pack.id ? 'Adding…' : `Top up · ${pack.priceLabel}`}
                        </span>
                        <ArrowUpRight weight="bold" className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {transactions.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-line">
                  <h2 className="text-sm font-bold text-ink">Recent Token Activity</h2>
                  <div className="divide-y divide-line border-y border-line">
                    {transactions.slice(0, 8).map((tx) => (
                      <div
                        key={tx.id}
                        className="py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-ink">{tx.reason}</div>
                          <div className="font-mono text-[10.5px] text-ink-muted">
                            {tx.type.replace('_', ' ')} · {tx.createdAt}
                          </div>
                        </div>
                        <span className="font-mono font-bold tabular-nums text-ink">
                          {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {/* SECTION 4: SECURITY & ACCOUNT */}
          {section === 'security' && (
            <motion.div
              key="settings-security"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-8 max-w-lg"
            >
              <form onSubmit={handleUpdatePassword} className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-ink">Change password</h2>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    Update the password used to sign in to your WONDER account.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="new-password" className="block text-xs font-medium text-ink">
                    New password
                  </label>
                  <div className="relative">
                    <input
                      id="new-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-ink-muted hover:text-ink"
                    >
                      {showPassword ? (
                        <EyeSlash weight="bold" className="w-4 h-4" />
                      ) : (
                        <Eye weight="bold" className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="confirm-password" className="block text-xs font-medium text-ink">
                    Confirm new password
                  </label>
                  <input
                    id="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink"
                  />
                </div>

                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="px-6 py-2.5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-sm font-semibold transition-colors tactile-press"
                >
                  {updatingPassword ? 'Updating password…' : 'Update Password'}
                </button>
              </form>

              <div className="pt-6 border-t border-line space-y-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <ShieldCheck weight="fill" className="w-4 h-4 text-ink" />
                  <span>AudioSeal Provenance &amp; Voice Consent Active</span>
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  Every synthesized and converted vocal master carries an imperceptible AudioSeal provenance signature, and custom clones remain private to your workspace.
                </p>
              </div>

              <div className="pt-6 border-t border-line flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-ink">Session</div>
                  <p className="text-xs text-ink-secondary">
                    Sign out of WONDER on this browser.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-line-strong hover:border-ink text-xs font-semibold text-ink transition-colors"
                >
                  <SignOut weight="bold" className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
};
