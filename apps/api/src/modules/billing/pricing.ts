import type { JobType, PlanTier } from '../../types.js';

export interface BillingPlan {
  id: PlanTier;
  name: string;
  priceNgn: number;
  priceLabel: string;
  period: string;
  tokenGrantType: 'welcome' | 'monthly';
  welcomeTokens: number;
  monthlyTokens: number;
  voiceCloneLimit: number | null;
  storageLabel: string;
  maxResolution: '1080p' | '4K';
  highlighted?: boolean;
  badge?: string;
  summary: string;
  features: string[];
}

export interface TopUpPack {
  id: string;
  name: string;
  priceNgn: number;
  priceLabel: string;
  tokens: number;
  tagline: string;
}

export const PLAN_VOICE_CLONE_LIMIT: Record<PlanTier, number> = {
  starter: 1,
  creator: 5,
  studio: Number.POSITIVE_INFINITY,
};

export function getPlanVoiceCloneLimit(tier?: string | null): number {
  if (tier === 'creator') return PLAN_VOICE_CLONE_LIMIT.creator;
  if (tier === 'studio') return PLAN_VOICE_CLONE_LIMIT.studio;
  return PLAN_VOICE_CLONE_LIMIT.starter;
}

export const WONDER_PLANS: BillingPlan[] = [
  {
    id: 'starter',
    name: 'Starter',
    priceNgn: 0,
    priceLabel: '₦0',
    period: 'one-time',
    tokenGrantType: 'welcome',
    welcomeTokens: 50,
    monthlyTokens: 0,
    voiceCloneLimit: 1,
    storageLabel: '500 MB R2 storage',
    maxResolution: '1080p',
    summary: 'Explore Voice, Visual, and Create Studio with 50 one-time free welcome tokens.',
    features: [
      '50 one-time free welcome tokens on signup (no monthly renewal)',
      '500 MB Cloudflare R2 media storage',
      '1080p HD exports & 1 custom voice clone',
      'AudioSeal provenance watermarking',
    ],
  },
  {
    id: 'creator',
    name: 'Creator',
    priceNgn: 18000,
    priceLabel: '₦18,000',
    period: '/month',
    tokenGrantType: 'monthly',
    welcomeTokens: 0,
    monthlyTokens: 800,
    voiceCloneLimit: 5,
    storageLabel: '15 GB R2 storage',
    maxResolution: '1080p',
    highlighted: true,
    badge: 'Most popular',
    summary: 'For Nigerian creators, podcasters, YouTubers, and skit makers.',
    features: [
      '800 monthly tokens per billing cycle',
      '15 GB Cloudflare R2 media storage',
      'Up to 5 consent-verified voice clones',
      '1080p HD exports · Face & Full-Body Visual Studio + AI Mouth-Sync',
    ],
  },
  {
    id: 'studio',
    name: 'Studio',
    priceNgn: 65000,
    priceLabel: '₦65,000',
    period: '/month',
    tokenGrantType: 'monthly',
    welcomeTokens: 0,
    monthlyTokens: 3500,
    voiceCloneLimit: null,
    storageLabel: '100 GB R2 storage',
    maxResolution: '4K',
    summary: 'For production teams, agencies, and commercial media houses.',
    features: [
      '3,500 monthly tokens per billing cycle',
      '100 GB Cloudflare R2 media storage',
      '4K Ultra HD exports & unlimited voice clones',
      'Up to 4 concurrent GPU studio jobs',
    ],
  },
];

export const WONDER_TOPUP_PACKS: TopUpPack[] = [
  {
    id: 'spark',
    name: 'Spark Pack',
    priceNgn: 3500,
    priceLabel: '₦3,500',
    tokens: 120,
    tagline: 'Quick single-video or voiceover boost',
  },
  {
    id: 'boost',
    name: 'Boost Pack',
    priceNgn: 10000,
    priceLabel: '₦10,000',
    tokens: 400,
    tagline: 'Weekly creator production bundle',
  },
  {
    id: 'pro',
    name: 'Pro Pack',
    priceNgn: 24000,
    priceLabel: '₦24,000',
    tokens: 1100,
    tagline: 'Multi-video campaign capacity',
  },
  {
    id: 'agency',
    name: 'Agency Pack',
    priceNgn: 55000,
    priceLabel: '₦55,000',
    tokens: 2800,
    tagline: 'High-volume studio & agency reserve',
  },
];

export const WONDER_TOKEN_RATES = {
  voice_tts_per_500_chars: 2,
  voice_stt_flat: 2,
  voice_convert_flat: 5,
  voice_clone_one_time: 15,
  visual_face_1080p_flat: 20,
  visual_face_4k_flat: 35,
  visual_body_1080p_flat: 40,
  visual_body_4k_flat: 65,
  create_mouth_sync_flat: 15,
  create_export_1080p_flat: 5,
  create_export_4k_flat: 15,
} as const;

export const WONDER_TOKEN_RATE_LABELS: Record<keyof typeof WONDER_TOKEN_RATES, string> = {
  voice_tts_per_500_chars: 'Voice TTS (2 tokens per 500-char block)',
  voice_stt_flat: 'Auto-Captions (flat 2 tokens per job)',
  voice_convert_flat: 'Voice Conversion (flat 5 tokens per job)',
  voice_clone_one_time: 'Voice Profile Clone (flat 15 tokens one-time)',
  visual_face_1080p_flat: 'Visual Face Transfer 1080p (flat 20 tokens per job)',
  visual_face_4k_flat: 'Visual Face Transfer 4K (flat 35 tokens per job)',
  visual_body_1080p_flat: 'Visual Full-Body Transfer 1080p (flat 40 tokens per job)',
  visual_body_4k_flat: 'Visual Full-Body Transfer 4K (flat 65 tokens per job)',
  create_mouth_sync_flat: 'Create Studio AI Mouth-Sync (flat 15 tokens per job)',
  create_export_1080p_flat: 'Create Studio Export 1080p (flat 5 tokens per job)',
  create_export_4k_flat: 'Create Studio Export 4K (flat 15 tokens per job)',
};

export function calculateJobTokenCost(
  type: JobType,
  payload: Record<string, unknown> = {}
): { tokens: number; reason: string } {
  const resolution = String(payload.resolution ?? '1080p');
  const is4k = resolution === '4K';

  switch (type) {
    case 'voice_tts': {
      const script = String(payload.script ?? '');
      const blocks = Math.max(1, Math.ceil(script.length / 500));
      return {
        tokens: blocks * WONDER_TOKEN_RATES.voice_tts_per_500_chars,
        reason: `Voice TTS (${blocks} × 500-char block${blocks === 1 ? '' : 's'})`,
      };
    }
    case 'voice_clone':
      return {
        tokens: WONDER_TOKEN_RATES.voice_clone_one_time,
        reason: 'Voice Profile Clone (flat one-time)',
      };
    case 'voice_convert':
      return {
        tokens: WONDER_TOKEN_RATES.voice_convert_flat,
        reason: 'Voice Conversion (flat per job)',
      };
    case 'visual_face':
      return {
        tokens: is4k
          ? WONDER_TOKEN_RATES.visual_face_4k_flat
          : WONDER_TOKEN_RATES.visual_face_1080p_flat,
        reason: `Visual Face Transfer (${resolution}, flat per job)`,
      };
    case 'visual_body':
      return {
        tokens: is4k
          ? WONDER_TOKEN_RATES.visual_body_4k_flat
          : WONDER_TOKEN_RATES.visual_body_1080p_flat,
        reason: `Visual Full-Body Transfer (${resolution}, flat per job)`,
      };
    case 'mouth_sync':
    case 'create_mouth_sync':
      return {
        tokens: WONDER_TOKEN_RATES.create_mouth_sync_flat,
        reason: 'Create Studio AI Mouth-Sync (flat per job)',
      };
    case 'create_export':
      return {
        tokens: is4k
          ? WONDER_TOKEN_RATES.create_export_4k_flat
          : WONDER_TOKEN_RATES.create_export_1080p_flat,
        reason: `Create Studio Export (${resolution}, flat per job)`,
      };
    default:
      return { tokens: 0, reason: 'Studio Job' };
  }
}
