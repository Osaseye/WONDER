export type PlanTier = 'starter' | 'creator' | 'studio';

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

export interface TokenTransaction {
  id: string;
  amount: number;
  type: 'deduction' | 'refund' | 'subscription_grant' | 'topup';
  reason: string;
  createdAt: string;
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

export const TOKEN_COSTS = {
  ttsPer500Chars: 2,
  voiceClone: 15,
  voiceConvert: 5,
  visualFace1080p: 20,
  visualFace4k: 35,
  visualBody1080p: 40,
  visualBody4k: 65,
  createMouthSync: 15,
  createExport1080p: 5,
  createExport4k: 15,
} as const;

export function getTtsTokenCost(script: string): number {
  return Math.max(1, Math.ceil(script.trim().length / 500)) * TOKEN_COSTS.ttsPer500Chars;
}

export function getVisualTokenCost(scope: 'face' | 'body', resolution: '1080p' | '4K'): number {
  if (scope === 'body') {
    return resolution === '4K' ? TOKEN_COSTS.visualBody4k : TOKEN_COSTS.visualBody1080p;
  }
  return resolution === '4K' ? TOKEN_COSTS.visualFace4k : TOKEN_COSTS.visualFace1080p;
}

export function getExportTokenCost(resolution: '1080p' | '4K'): number {
  return resolution === '4K' ? TOKEN_COSTS.createExport4k : TOKEN_COSTS.createExport1080p;
}
