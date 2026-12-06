import type { JobType, PlanTier } from '../../types.js';

export interface BillingPlan {
  id: PlanTier;
  name: string;
  priceNgn: number;
  priceLabel: string;
  period: string;
  monthlyTokens: number;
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

export const WONDER_PLANS: BillingPlan[] = [
  {
    id: 'starter',
    name: 'Starter',
    priceNgn: 0,
    priceLabel: '₦0',
    period: '/month',
    monthlyTokens: 50,
    storageLabel: '500 MB R2 storage',
    maxResolution: '1080p',
    summary: 'Explore Voice, Visual, and Create Studio with 50 free welcome tokens.',
    features: [
      '50 free welcome tokens on signup',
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
    monthlyTokens: 800,
    storageLabel: '15 GB R2 storage',
    maxResolution: '1080p',
    highlighted: true,
    badge: 'Most popular',
    summary: 'For Nigerian creators, podcasters, YouTubers, and skit makers.',
    features: [
      '800 tokens every month (rollover up to 200)',
      '15 GB Cloudflare R2 media storage',
      'Up to 5 consent-verified voice clones',
      'Face & Full-Body Visual Studio + AI Mouth-Sync',
    ],
  },
  {
    id: 'studio',
    name: 'Studio',
    priceNgn: 65000,
    priceLabel: '₦65,000',
    period: '/month',
    monthlyTokens: 3500,
    storageLabel: '100 GB R2 storage',
    maxResolution: '4K',
    summary: 'For production teams, agencies, and commercial media houses.',
    features: [
      '3,500 tokens every month (rollover up to 1,000)',
      '100 GB Cloudflare R2 media storage',
      '4K Ultra HD exports & unlimited voice clones',
      'Priority GPU inference queue & commercial rights',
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
  voice_stt_per_min: 2,
  voice_convert_per_30s: 5,
  voice_clone_one_time: 15,
  visual_face_1080p_per_10s: 20,
  visual_face_4k_per_10s: 35,
  visual_body_1080p_per_10s: 40,
  visual_body_4k_per_10s: 65,
  create_mouth_sync_per_15s: 15,
  create_export_1080p: 5,
  create_export_4k: 15,
} as const;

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
        reason: `Voice TTS (${script.length || 1} chars)`,
      };
    }
    case 'voice_clone':
      return {
        tokens: WONDER_TOKEN_RATES.voice_clone_one_time,
        reason: 'Voice Profile Clone',
      };
    case 'voice_convert':
      return {
        tokens: WONDER_TOKEN_RATES.voice_convert_per_30s,
        reason: 'Voice Conversion',
      };
    case 'visual_face':
      return {
        tokens: is4k
          ? WONDER_TOKEN_RATES.visual_face_4k_per_10s
          : WONDER_TOKEN_RATES.visual_face_1080p_per_10s,
        reason: `Visual Face Transfer (${resolution})`,
      };
    case 'visual_body':
      return {
        tokens: is4k
          ? WONDER_TOKEN_RATES.visual_body_4k_per_10s
          : WONDER_TOKEN_RATES.visual_body_1080p_per_10s,
        reason: `Visual Full-Body Transfer (${resolution})`,
      };
    case 'mouth_sync':
    case 'create_mouth_sync':
      return {
        tokens: WONDER_TOKEN_RATES.create_mouth_sync_per_15s,
        reason: 'Create Studio AI Mouth-Sync',
      };
    case 'create_export':
      return {
        tokens: is4k
          ? WONDER_TOKEN_RATES.create_export_4k
          : WONDER_TOKEN_RATES.create_export_1080p,
        reason: `Create Studio Export (${resolution})`,
      };
    default:
      return { tokens: 0, reason: 'Studio Job' };
  }
}
