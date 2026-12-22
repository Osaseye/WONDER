import { getAccessToken } from '@/lib/supabase';
import type {
  AspectMode,
  AudioSegmentSpec,
  CaptionCue,
  DerivedResultRef,
  ExportTimelineEdl,
  MediaOutputMetadata,
  ShotDialogueBinding,
  V2LayoutMode,
  VideoSegmentSpec,
} from '@/lib/createTimelineTypes';

const API_BASE =
  (
    (import.meta.env?.VITE_API_URL as string | undefined) ||
    'https://wonder-api-eight.vercel.app'
  ).replace(
    /\/$/,
    ''
  );

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    const err = new Error(errBody.error || `API request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
      issues?: unknown[];
      recoveryActions?: string[];
      pictureEndSec?: number;
      narrationEndSec?: number;
    };
    err.status = res.status;
    if (typeof errBody.code === 'string') err.code = errBody.code;
    if (Array.isArray(errBody.issues)) err.issues = errBody.issues;
    if (Array.isArray(errBody.recoveryActions)) err.recoveryActions = errBody.recoveryActions;
    if (typeof errBody.pictureEndSec === 'number') err.pictureEndSec = errBody.pictureEndSec;
    if (typeof errBody.narrationEndSec === 'number') err.narrationEndSec = errBody.narrationEndSec;
    throw err;
  }

  return (await res.json()) as T;
}

export interface UploadedMediaAsset {
  id: string;
  r2Key: string;
  publicUrl?: string | null;
  name: string;
  kind: 'audio' | 'video' | 'image';
  durationSeconds?: number | null;
  durationSec?: number | null;
  outputMetadata?: MediaOutputMetadata | null;
}

export interface AssetPlaybackUrlResponse {
  assetId: string;
  r2Key: string;
  downloadUrl: string;
  playbackUrl: string;
  expiresIn: number;
  expiresInSeconds?: number;
  name?: string;
  mimeType?: string;
  kind?: 'audio' | 'video' | 'image';
  metadata?: MediaOutputMetadata & {
    sizeBytes?: number;
    mimeType?: string;
    kind?: 'audio' | 'video' | 'image';
  };
}

export interface JobRecord {
  id: string;
  type:
    | 'voice_tts'
    | 'voice_clone'
    | 'voice_convert'
    | 'visual_face'
    | 'visual_body'
    | 'create_mouth_sync'
    | 'create_export';
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress_percent?: number;
  progressPercent?: number;
  step_message?: string | null;
  stepMessage?: string | null;
  output_url?: string | null;
  outputUrl?: string | null;
  output_asset_id?: string | null;
  outputAssetId?: string | null;
  output_r2_key?: string | null;
  outputR2Key?: string | null;
  output_metadata?: MediaOutputMetadata | null;
  outputMetadata?: MediaOutputMetadata | null;
  input_payload?: Record<string, unknown> | null;
  inputPayload?: Record<string, unknown> | null;
  error_message?: string | null;
  errorMessage?: string | null;
  token_cost?: number;
  tokenCost?: number;
  created_at?: string;
  createdAt?: string;
}

export interface VoiceProfileRecord {
  id: string;
  name: string;
  accent: string;
  style: string;
  is_custom: boolean;
  consent_verified: boolean;
  reference_asset_id?: string | null;
}

export interface MouthSyncPayload {
  videoAssetId?: string | null;
  videoR2Key?: string | null;
  videoUrl?: string | null;
  audioAssetId?: string | null;
  audioR2Key?: string | null;
  audioUrl?: string | null;
  inferenceSteps?: number;
}

export type ProjectExportPayload = Partial<ExportTimelineEdl> & {
  schemaVersion?: 1 | 2;
  projectFps?: number;
  aspectRatio?: AspectMode;
  resolution?: '1080p' | '4K';
  v2LayoutMode?: V2LayoutMode;
  captionPosition?: string | number;
  v1Segments?: Array<Omit<VideoSegmentSpec, 'thumbnails'> & { thumbnails?: string[] }>;
  v2Segments?: Array<Omit<VideoSegmentSpec, 'thumbnails'> & { thumbnails?: string[] }>;
  a1Segments?: Array<Omit<AudioSegmentSpec, 'waveformPeaks'> & { waveformPeaks?: number[] }>;
  a2Segments?: Array<Omit<AudioSegmentSpec, 'waveformPeaks'> & { waveformPeaks?: number[] }>;
  burnCaptions?: boolean;
  captions?: CaptionCue[];
  shotDialogue?: ShotDialogueBinding[];
  derivedResults?: DerivedResultRef[];
  muteV1Audio?: boolean;
  v1MasterVolume?: number;
  videoR2Keys?: string[];
  audioR2Keys?: string[];
};

export interface AutoCaptionsPayload {
  audioAssetId?: string | null;
  audioR2Key?: string | null;
  audioUrl?: string | null;
  videoAssetId?: string | null;
  videoR2Key?: string | null;
  videoUrl?: string | null;
}

type RawJobRecord = Omit<JobRecord, 'type'> & {
  type: JobRecord['type'] | 'mouth_sync';
};

function normalizeJobRecord(raw: RawJobRecord): JobRecord {
  return {
    ...raw,
    type: raw.type === 'mouth_sync' ? 'create_mouth_sync' : raw.type,
  };
}

/**
 * Direct Browser -> Cloudflare R2 upload via presigned PUT URL from apps/api.
 */
export async function uploadFileToR2(
  file: File,
  options: {
    kind: 'audio' | 'video' | 'image';
    originStudio: 'overview' | 'voice' | 'visual' | 'create';
    projectId?: string;
    durationSeconds?: number;
  }
): Promise<UploadedMediaAsset> {
  const contentType = file.type || 'application/octet-stream';

  // 1. Request presigned PUT URL from apps/api
  const signed = await apiRequest<{
    uploadUrl: string;
    r2Key: string;
    publicUrl: string | null;
  }>('/api/v1/assets/upload-url', {
    method: 'POST',
    body: JSON.stringify({
      filename: file.name,
      contentType,
      kind: options.kind,
      originStudio: options.originStudio,
      sizeBytes: file.size,
      projectId: options.projectId,
    }),
  });

  // 2. Upload file bytes directly to Cloudflare R2 (wonder-media)
  const putRes = await fetch(signed.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: file,
  });

  if (!putRes.ok) {
    throw new Error(`Media upload failed (${putRes.status})`);
  }

  // 3. Register confirmed asset in Supabase Postgres
  const confirmed = await apiRequest<{ asset: UploadedMediaAsset }>(
    '/api/v1/assets/confirm',
    {
      method: 'POST',
      body: JSON.stringify({
        r2Key: signed.r2Key,
        name: file.name,
        kind: options.kind,
        mimeType: contentType,
        sizeBytes: file.size,
        durationSeconds: options.durationSeconds,
        originStudio: options.originStudio,
        projectId: options.projectId,
        publicUrl: signed.publicUrl,
      }),
    }
  );

  return confirmed.asset;
}

export const wonderApi = {
  health: () => apiRequest<{ status: string; integrations: Record<string, string> }>('/health'),

  getMe: () => apiRequest<{ profile: Record<string, unknown> }>('/api/v1/auth/me'),

  saveOnboarding: (payload: {
    displayName?: string;
    role: string;
    languages: string[];
    goals: string[];
  }) =>
    apiRequest<{ saved: boolean; profile: Record<string, unknown> }>(
      '/api/v1/auth/onboarding',
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  updateProfile: (payload: {
    displayName?: string;
    role?: string;
    languages?: string[];
    goals?: string[];
  }) =>
    apiRequest<{ saved: boolean; profile: Record<string, unknown> }>(
      '/api/v1/auth/profile',
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  listAssets: (params?: { kind?: string; originStudio?: string }) => {
    const qs = new URLSearchParams();
    if (params?.kind) qs.set('kind', params.kind);
    if (params?.originStudio) qs.set('originStudio', params.originStudio);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ assets: UploadedMediaAsset[] }>(`/api/v1/assets${suffix}`);
  },

  listVoiceProfiles: () =>
    apiRequest<{ voices: VoiceProfileRecord[] }>('/api/v1/voice/profiles'),

  deleteVoiceProfile: (voiceId: string) =>
    apiRequest<{ deleted: boolean; id: string }>(`/api/v1/voice/profiles/${voiceId}`, {
      method: 'DELETE',
    }),

  requestVoiceTts: (payload: {
    script: string;
    voiceId: string;
    speed: number;
    stability: number;
    expressiveness: number;
    format: 'WAV 48kHz' | 'MP3 320k';
    title?: string;
  }) =>
    apiRequest<{ job: { id: string; status: string } }>('/api/v1/voice/tts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestVoiceClone: (payload: {
    name: string;
    accent: string;
    referenceAssetId: string;
    consentConfirmed: true;
  }) =>
    apiRequest<{ voice?: VoiceProfileRecord; job: { id: string; status: string } }>(
      '/api/v1/voice/clone',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  requestVoiceConvert: (payload: {
    sourceAssetId: string;
    targetVoiceId: string;
    format: 'WAV 48kHz' | 'MP3 320k';
    title?: string;
  }) =>
    apiRequest<{ job: { id: string; status: string } }>('/api/v1/voice/convert', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestVisualGenerate: (payload: {
    scope: 'face' | 'body';
    sourceAssetIds: string[];
    drivingVideoAssetId: string;
    resolution: '720p' | '1080p' | '4K';
  }) =>
    apiRequest<{ job: { id: string; status: string } }>('/api/v1/visual/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listProjects: () =>
    apiRequest<{
      projects: Array<{
        id: string;
        title: string;
        active_studio?: string;
        timeline?: Record<string, unknown> | null;
        updated_at?: string;
        created_at?: string;
      }>;
    }>('/api/v1/projects'),

  createProject: (payload: { title: string; timeline?: Record<string, unknown> }) =>
    apiRequest<{ project: { id: string; title: string; updated_at?: string } }>('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (
    projectId: string,
    payload: { title?: string; timeline?: Record<string, unknown> }
  ) =>
    apiRequest<{ project: { id: string; title: string; updated_at?: string } }>(
      `/api/v1/projects/${projectId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteProject: (projectId: string) =>
    apiRequest<{ deleted: boolean; id: string }>(`/api/v1/projects/${projectId}`, {
      method: 'DELETE',
    }),

  getStorageUsage: () =>
    apiRequest<{
      usedBytes: number;
      quotaBytes: number;
      tier: string;
      isAdmin: boolean;
      assetCount: number;
    }>('/api/v1/assets/usage'),

  deleteAsset: (assetId: string) =>
    apiRequest<{ deleted: boolean; id: string }>(`/api/v1/assets/${assetId}`, {
      method: 'DELETE',
    }),

  getAssetPlaybackUrl: (assetId: string) =>
    apiRequest<AssetPlaybackUrlResponse>(
      `/api/v1/assets/${encodeURIComponent(assetId)}/playback-url`
    ),

  requestMouthSync: (projectId: string, payload: MouthSyncPayload) =>
    apiRequest<{ job: { id: string; status: string } }>(
      `/api/v1/projects/${projectId}/mouth-sync`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  requestProjectExport: (projectId: string, payload: ProjectExportPayload) =>
    apiRequest<{ job: { id: string; status: string } }>(
      `/api/v1/projects/${projectId}/export`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  generateAutoCaptions: (payload: {
    audioAssetId?: string | null;
    audioR2Key?: string | null;
    audioUrl?: string | null;
    videoAssetId?: string | null;
    videoR2Key?: string | null;
    videoUrl?: string | null;
  }) =>
    apiRequest<{ captions: Array<{ id: string; startSec: number; endSec: number; text: string }> }>(
      '/api/v1/projects/auto-captions',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  listJobs: async () => {
    const res = await apiRequest<{
      jobs: RawJobRecord[];
    }>('/api/v1/jobs');
    return {
      ...res,
      jobs: (res.jobs ?? []).map(normalizeJobRecord),
    };
  },

  getJob: async (jobId: string) => {
    const res = await apiRequest<{
      job: RawJobRecord;
    }>(`/api/v1/jobs/${jobId}`);
    return {
      ...res,
      job: normalizeJobRecord(res.job),
    };
  },

  renameJob: async (jobId: string, title: string) => {
    const res = await apiRequest<{
      job: RawJobRecord;
    }>(`/api/v1/jobs/${jobId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    });
    return {
      ...res,
      job: normalizeJobRecord(res.job),
    };
  },

  deleteJob: (jobId: string) =>
    apiRequest<{ deleted: boolean; id: string }>(`/api/v1/jobs/${jobId}`, {
      method: 'DELETE',
    }),

  refreshJobMediaUrl: (jobId: string) =>
    apiRequest<{ url: string; refreshed: boolean; expiresInSeconds?: number }>(
      `/api/v1/jobs/${jobId}/media-url`
    ),

  getBillingBalance: () =>
    apiRequest<{
      tier: 'starter' | 'creator' | 'studio';
      creditsRemaining: number;
      checkoutEnabled?: boolean;
      transactions: Array<{
        id: string;
        amount: number;
        type: 'deduction' | 'refund' | 'subscription_grant' | 'topup';
        reason: string;
        created_at: string;
      }>;
    }>('/api/v1/billing/balance'),

  initializePaystackCheckout: (payload: {
    packId?: string;
    planId?: 'starter' | 'creator' | 'studio';
    callbackUrl?: string;
  }) =>
    apiRequest<{
      reference: string;
      authorizationUrl: string;
      accessCode: string | null;
      amountNgn: number;
      tokens: number;
    }>('/api/v1/billing/paystack/initialize', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyPaystackCheckout: (reference: string) =>
    apiRequest<{
      credited: boolean;
      alreadyPaid: boolean;
      tokensAdded: number;
      newBalance: number;
      tier?: 'starter' | 'creator' | 'studio' | null;
    }>(`/api/v1/billing/paystack/verify/${encodeURIComponent(reference)}`),
};
