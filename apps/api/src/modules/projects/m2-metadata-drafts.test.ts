import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { register } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';

// Completely offline: mock Supabase REST/Auth/RPC, Modal dispatch, and local SigV4 R2 presigning.
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://mock-supabase.wonder.local';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
process.env.INFERENCE_PROVIDER = 'modal';
process.env.MODAL_ENDPOINT_URL = 'https://mock-modal.wonder.local';
process.env.R2_ACCOUNT_ID = '00000000000000000000000000000000';
process.env.R2_BUCKET = 'wonder-media-test';
process.env.R2_ACCESS_KEY_ID = 'mock-r2-access-key';
process.env.R2_SECRET_ACCESS_KEY = 'mock-r2-secret-key';
process.env.R2_PUBLIC_BASE_URL = 'https://media.wonder.local';
process.env.WORKER_WEBHOOK_SECRET = 'mock-m2-webhook-secret';
process.env.API_PUBLIC_URL = 'https://mock-api.wonder.local';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const USER_EMAIL = 'creator@wonder.ng';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const PROJECT_ID = '33333333-3333-4333-8333-333333333333';
const JOB_ID = '44444444-4444-4444-8444-444444444444';

const ASSET_V1_A = 'aaaaaaaa-aaaa-4aaa-8aaa-100000000001';
const ASSET_V1_B = 'aaaaaaaa-aaaa-4aaa-8aaa-100000000002';
const ASSET_V2_PIP = 'aaaaaaaa-aaaa-4aaa-8aaa-100000000003';
const ASSET_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-100000000004';
const ASSET_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-100000000005';
const ASSET_OTHER = 'aaaaaaaa-aaaa-4aaa-8aaa-100000000099';

const AUTH_HEADERS = {
  authorization: 'Bearer mock-valid-m2-jwt',
};

const WEBHOOK_HEADERS = {
  'x-wonder-webhook-secret': 'mock-m2-webhook-secret',
};

interface MockAsset {
  id: string;
  user_id: string;
  project_id?: string | null;
  name: string;
  kind: string;
  mime_type: string;
  r2_key: string;
  size_bytes: number;
  duration_seconds: number | null;
  origin_studio: string;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

interface MockJob {
  id: string;
  user_id: string;
  project_id: string | null;
  type: string;
  status: string;
  token_cost: number;
  progress_percent: number;
  step_message?: string | null;
  output_url?: string | null;
  output_asset_id?: string | null;
  result_payload?: Record<string, unknown> | null;
  input_payload?: Record<string, unknown> | null;
  updated_at?: string;
  created_at?: string;
  [key: string]: unknown;
}

let dbAssets: MockAsset[] = [];
let dbJobs: MockJob[] = [];
let tokenDeductions: Array<Record<string, unknown>> = [];
let tokenRefunds: Array<Record<string, unknown>> = [];
let modalDispatches: Array<{ url: string; body: Record<string, unknown> }> = [];
let projectPatches: Array<Record<string, unknown>> = [];

function seedDatabase() {
  dbAssets = [
    {
      id: ASSET_V1_A,
      user_id: USER_ID,
      name: 'Red Shot',
      kind: 'video',
      mime_type: 'video/mp4',
      r2_key: `users/${USER_ID}/create/red.mp4`,
      size_bytes: 102400,
      duration_seconds: 2.0,
      origin_studio: 'create',
      metadata: { width: 1920, height: 1080, fps: 30, hasAudio: true, hasVideo: true },
    },
    {
      id: ASSET_V1_B,
      user_id: USER_ID,
      name: 'Blue Shot',
      kind: 'video',
      mime_type: 'video/mp4',
      r2_key: `users/${USER_ID}/create/blue.mp4`,
      size_bytes: 102400,
      duration_seconds: 2.0,
      origin_studio: 'create',
    },
    {
      id: ASSET_V2_PIP,
      user_id: USER_ID,
      name: 'PiP Overlay',
      kind: 'video',
      mime_type: 'video/mp4',
      r2_key: `users/${USER_ID}/create/pip.mp4`,
      size_bytes: 51200,
      duration_seconds: 1.5,
      origin_studio: 'create',
    },
    {
      id: ASSET_A1,
      user_id: USER_ID,
      name: 'Dialogue Take',
      kind: 'audio',
      mime_type: 'audio/wav',
      r2_key: `users/${USER_ID}/voice/dialogue.wav`,
      size_bytes: 64000,
      duration_seconds: 3.0,
      origin_studio: 'voice',
    },
    {
      id: ASSET_A2,
      user_id: USER_ID,
      name: 'Music Bed',
      kind: 'audio',
      mime_type: 'audio/wav',
      r2_key: `users/${USER_ID}/voice/music.wav`,
      size_bytes: 64000,
      duration_seconds: 3.5,
      origin_studio: 'voice',
    },
    {
      id: ASSET_OTHER,
      user_id: OTHER_USER_ID,
      name: 'Other User Secret',
      kind: 'video',
      mime_type: 'video/mp4',
      r2_key: `users/${OTHER_USER_ID}/create/secret.mp4`,
      size_bytes: 10240,
      duration_seconds: 2.0,
      origin_studio: 'create',
    },
  ];
  dbJobs = [
    {
      id: JOB_ID,
      user_id: USER_ID,
      project_id: PROJECT_ID,
      type: 'voice_tts',
      status: 'processing',
      token_cost: 2,
      progress_percent: 50,
      input_payload: { title: 'Test TTS', voiceId: 'tunde-ng', script: 'Hello M2' },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];
  tokenDeductions = [];
  tokenRefunds = [];
  modalDispatches = [];
  projectPatches = [];
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function applyPostgrestFilters<T extends Record<string, unknown>>(rows: T[], url: URL): T[] {
  let out = [...rows];
  for (const [key, raw] of url.searchParams.entries()) {
    if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset') continue;
    if (raw.startsWith('eq.')) {
      const val = raw.slice(3);
      out = out.filter((r) => String(r[key] ?? '') === val);
    } else if (raw.startsWith('in.(') && raw.endsWith(')')) {
      const vals = raw
        .slice(4, -1)
        .split(',')
        .map((s) => s.replace(/^"|"$/g, ''));
      out = out.filter((r) => vals.includes(String(r[key] ?? '')));
    }
  }
  return out;
}

function installMockFetch(): () => void {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const rawBody =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request && method !== 'GET'
          ? await input.clone().text()
          : undefined;
    const bodyObj = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    const acceptHeader =
      (init?.headers instanceof Headers
        ? init.headers.get('accept')
        : (init?.headers as Record<string, string> | undefined)?.Accept ??
          (init?.headers as Record<string, string> | undefined)?.accept) ?? '';
    const wantsSingle = acceptHeader.includes('vnd.pgrst.object+json');

    // Mock Supabase Auth
    if (url.origin === 'https://mock-supabase.wonder.local' && url.pathname === '/auth/v1/user') {
      const auth =
        (init?.headers instanceof Headers
          ? init.headers.get('authorization')
          : (init?.headers as Record<string, string> | undefined)?.Authorization ??
            (init?.headers as Record<string, string> | undefined)?.authorization) ?? '';
      if (auth === AUTH_HEADERS.authorization) {
        return jsonResponse({
          id: USER_ID,
          aud: 'authenticated',
          role: 'authenticated',
          email: USER_EMAIL,
        });
      }
      return jsonResponse({ message: 'Invalid JWT' }, 401);
    }

    // Mock Supabase PostgREST
    if (url.origin === 'https://mock-supabase.wonder.local' && url.pathname.startsWith('/rest/v1/')) {
      const resource = url.pathname.slice('/rest/v1/'.length);

      if (resource === 'profiles') {
        const profile = { id: USER_ID, tier: 'studio', role: 'user' };
        return jsonResponse(wantsSingle ? profile : [profile]);
      }

      if (resource === 'projects') {
        if (method === 'PATCH') {
          projectPatches.push(bodyObj);
          return jsonResponse(
            wantsSingle ? { id: PROJECT_ID, ...bodyObj } : [{ id: PROJECT_ID, ...bodyObj }]
          );
        }
        const project = { id: PROJECT_ID, user_id: USER_ID, timeline: { draftVersion: 2 } };
        return jsonResponse(wantsSingle ? project : [project]);
      }

      if (resource === 'assets') {
        if (method === 'POST') {
          const newAsset: MockAsset = {
            id: typeof bodyObj.id === 'string' ? bodyObj.id : crypto.randomUUID(),
            user_id: String(bodyObj.user_id ?? USER_ID),
            project_id: (bodyObj.project_id as string | null) ?? null,
            name: String(bodyObj.name ?? 'Generated Output'),
            kind: String(bodyObj.kind ?? 'audio'),
            mime_type: String(bodyObj.mime_type ?? 'audio/wav'),
            r2_key: String(bodyObj.r2_key ?? ''),
            size_bytes: Number(bodyObj.size_bytes ?? 0),
            duration_seconds:
              typeof bodyObj.duration_seconds === 'number' ? bodyObj.duration_seconds : null,
            origin_studio: String(bodyObj.origin_studio ?? 'voice'),
            ...bodyObj,
          };
          dbAssets.push(newAsset);
          return jsonResponse(wantsSingle ? newAsset : [newAsset], 201);
        }
        if (method === 'PATCH') {
          const matched = applyPostgrestFilters(dbAssets, url);
          for (const row of matched) {
            Object.assign(row, bodyObj);
          }
          return jsonResponse(wantsSingle ? matched[0] ?? null : matched);
        }
        const matched = applyPostgrestFilters(dbAssets, url);
        if (wantsSingle) {
          return matched[0]
            ? jsonResponse(matched[0])
            : jsonResponse({ message: 'Not found', code: 'PGRST116' }, 406);
        }
        return jsonResponse(matched);
      }

      if (resource === 'jobs') {
        if (method === 'POST') {
          const job: MockJob = {
            id: String(bodyObj.id ?? crypto.randomUUID()),
            user_id: String(bodyObj.user_id ?? USER_ID),
            project_id: (bodyObj.project_id as string | null) ?? null,
            type: String(bodyObj.type ?? 'create_export'),
            status: String(bodyObj.status ?? 'queued'),
            token_cost: Number(bodyObj.token_cost ?? 0),
            progress_percent: Number(bodyObj.progress_percent ?? 0),
            ...bodyObj,
          };
          dbJobs.push(job);
          return jsonResponse(wantsSingle ? job : [job], 201);
        }
        if (method === 'PATCH') {
          const matched = applyPostgrestFilters(dbJobs, url);
          for (const row of matched) {
            Object.assign(row, bodyObj);
          }
          if (wantsSingle) {
            return matched[0]
              ? jsonResponse(matched[0])
              : jsonResponse({ message: 'No rows', code: 'PGRST116' }, 406);
          }
          return jsonResponse(matched);
        }
        if (method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: { 'content-type': 'application/json', 'content-range': '0-0/0' },
          });
        }
        const matched = applyPostgrestFilters(dbJobs, url);
        if (wantsSingle) {
          return matched[0]
            ? jsonResponse(matched[0])
            : jsonResponse({ message: 'Not found', code: 'PGRST116' }, 406);
        }
        return jsonResponse(matched, 200, {
          'content-range': `0-${Math.max(0, matched.length - 1)}/${matched.length}`,
        });
      }

      if (resource === 'rpc/deduct_user_tokens') {
        tokenDeductions.push(bodyObj);
        return jsonResponse([{ ok: true, new_balance: 950 }]);
      }
      if (resource === 'rpc/refund_user_tokens') {
        tokenRefunds.push(bodyObj);
        return jsonResponse([{ ok: true, new_balance: 1000 }]);
      }

      throw new Error(`Unexpected mocked Supabase REST path: ${method} ${url.pathname}`);
    }

    // Mock Modal dispatch
    if (url.origin === 'https://mock-modal.wonder.local') {
      modalDispatches.push({ url: url.toString(), body: bodyObj });
      return jsonResponse({ runId: `mock-m2-run-${modalDispatches.length}` });
    }

    throw new Error(`Unexpected outbound request in offline M2 test: ${method} ${rawUrl}`);
  };

  return () => {
    globalThis.fetch = originalFetch;
  };
}

const { buildApp } = await import('../../app.js');

// Resolve Vite `@/` alias when importing pure web modules under `npx tsx --test` (no extra CLI flags).
const webSrcDir = path.resolve(process.cwd(), 'apps/web/src');
const aliasLoaderCode = `
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const webSrc = ${JSON.stringify(webSrcDir)};
const apiStubUrl = 'data:text/javascript,export const wonderApi = {};';
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@/services/api') {
    return { url: apiStubUrl, shortCircuit: true };
  }
  if (specifier.startsWith('@/')) {
    const base = path.resolve(webSrc, specifier.slice(2));
    const target = base.endsWith('.ts') || base.endsWith('.js') ? base : base + '.ts';
    return nextResolve(pathToFileURL(target).href, context);
  }
  return nextResolve(specifier, context);
}
`;
register(`data:text/javascript;base64,${Buffer.from(aliasLoaderCode).toString('base64')}`);

// Minimal in-memory window.localStorage shim for pure draft helpers under Node.
const globalWithWindow = globalThis as unknown as Record<string, unknown>;
if (globalWithWindow.window === undefined) {
  const store = new Map<string, string>();
  globalWithWindow.window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    },
  };
}

async function importWebModule(relativeFromRepoRoot: string): Promise<Record<string, unknown>> {
  const fullPath = path.resolve(process.cwd(), relativeFromRepoRoot);
  return (await import(pathToFileURL(fullPath).href)) as Record<string, unknown>;
}

const timelineTypes = await importWebModule('apps/web/src/lib/createTimelineTypes.ts');
const draftsMod = await importWebModule('apps/web/src/lib/createDrafts.ts');

describe('Milestone 2 metadata, serializer, drafts, idempotency & handoff suite', () => {
  let app: FastifyInstance;
  let restoreFetch: () => void;

  before(async () => {
    restoreFetch = installMockFetch();
    app = await buildApp();
    await app.ready();
  });

  beforeEach(() => {
    seedDatabase();
  });

  after(async () => {
    await app.close();
    restoreFetch();
  });

  it('M2-SER: serializeDraftToExportRequest preserves every supported field, strips editor-only fields, and survives API export dispatch', async () => {
    const serialize = timelineTypes.serializeDraftToExportRequest as
      | ((input: Record<string, unknown>) => Record<string, unknown>)
      | undefined;
    assert.equal(
      typeof serialize,
      'function',
      'Expected serializeDraftToExportRequest to be exported from apps/web/src/lib/createTimelineTypes.ts'
    );

    const serialized = serialize!({
      schemaVersion: 2,
      projectFps: 30,
      aspectRatio: '16:9',
      resolution: '1080p',
      v2LayoutMode: 'pip',
      pipPlacement: { corner: 'bottom-right', scalePct: 28 },
      canvasFitMode: 'blur',
      captionStyle: 'outline',
      captionPosY: 78,
      captionPosition: 78,
      burnCaptions: true,
      captions: [{ id: 'cap-1', startSec: 0.2, endSec: 1.8, text: 'Hello WONDER' }],
      v1MasterVolume: 0.25,
      v1Volume: 0.99, // legacy field MUST NOT be emitted by serializer
      v1Muted: false,
      shotDialogue: [
        {
          videoClipId: 'v1-a',
          selectedAudioClipId: 'a1-1',
          relativeOffsetSec: 0.5,
          sourceRange: { inSec: 0, outSec: 2 },
          originalSoundPolicy: 'mute',
        },
      ],
      v1Segments: [
        {
          segmentId: 'v1-a',
          title: 'Red Shot',
          assetId: ASSET_V1_A,
          assetRevision: 'rev-1',
          r2Key: `users/${USER_ID}/create/red.mp4`,
          sourceUrl: 'blob:http://localhost:5173/ephemeral-red',
          sourceDurationSec: 2,
          trimIn: 0,
          trimOut: 2,
          timelineStartSec: 0,
          playbackRate: 1.25,
          transitionIn: 'dissolve',
          transitionDurationSec: 0.4,
          layoutMode: 'cutaway',
          panY: 42,
          zoom: 1.15,
          colorLook: 'warm',
          fadeInSec: 0.1,
          fadeOutSec: 0.2,
          linkedAudioSegId: 'a1-1',
          linkGroupId: 'grp-1',
          embedAudioMuted: true,
          volume: 0.6,
          muted: false,
          isFreezeFrame: false,
          thumbnails: ['data:image/jpeg;base64,abc'],
        },
        {
          segmentId: 'v1-b',
          title: 'Blue Shot',
          assetId: ASSET_V1_B,
          assetRevision: 'rev-2',
          r2Key: `users/${USER_ID}/create/blue.mp4`,
          sourceDurationSec: 2,
          trimIn: 0,
          trimOut: 2,
          timelineStartSec: 1.6,
          playbackRate: 1,
          transitionIn: 'cut',
          transitionDurationSec: 0,
          thumbnails: ['blob:http://localhost:5173/thumb'],
        },
      ],
      v2Segments: [
        {
          segmentId: 'v2-pip',
          title: 'PiP Overlay',
          assetId: ASSET_V2_PIP,
          assetRevision: 'rev-pip',
          r2Key: `users/${USER_ID}/create/pip.mp4`,
          sourceDurationSec: 1.5,
          trimIn: 0,
          trimOut: 1.5,
          timelineStartSec: 0.2,
          layoutMode: 'pip',
          panY: 50,
          zoom: 1.0,
        },
      ],
      a1Segments: [
        {
          segmentId: 'a1-1',
          title: 'Dialogue Take',
          assetId: ASSET_A1,
          assetRevision: 'rev-a1',
          r2Key: `users/${USER_ID}/voice/dialogue.wav`,
          sourceUrl: 'blob:http://localhost:5173/ephemeral-a1',
          sourceDurationSec: 3,
          trimIn: 0,
          trimOut: 3,
          timelineStartSec: 0,
          volume: 0.85,
          muted: false,
          duckUnderA1: false,
          linkGroupId: 'grp-1',
          audioRole: 'dialogue',
          fadeInSec: 0.05,
          fadeOutSec: 0.1,
          waveformPeaks: [0.2, 0.7, 0.4],
        },
      ],
      a2Segments: [
        {
          segmentId: 'a2-1',
          title: 'Music Bed',
          assetId: ASSET_A2,
          assetRevision: 'rev-a2',
          r2Key: `users/${USER_ID}/voice/music.wav`,
          sourceDurationSec: 3.5,
          trimIn: 0,
          trimOut: 3,
          timelineStartSec: 0,
          volume: 0.35,
          muted: false,
          duckUnderA1: true,
          audioRole: 'background',
          waveformPeaks: [0.1, 0.3],
        },
      ],
    });

    // Serializer must omit legacy v1Volume and editor-only fields
    assert.equal('v1Volume' in serialized, false, 'Serializer must never emit legacy v1Volume');
    assert.equal(serialized.schemaVersion, 2);
    assert.equal(serialized.projectFps, 30);
    assert.equal(serialized.v1MasterVolume, 0.25);
    assert.equal(serialized.muteV1Audio, false);

    const serV1 = (serialized.v1Segments as Array<Record<string, unknown>>)[0];
    assert.equal('thumbnails' in serV1, false, 'Serializer must omit thumbnails');
    assert.equal('waveformPeaks' in serV1, false, 'Serializer must omit waveformPeaks');
    assert.ok(
      !String(serV1.sourceUrl ?? '').startsWith('blob:'),
      'Serializer must omit ephemeral blob: URLs'
    );

    const serA1 = (serialized.a1Segments as Array<Record<string, unknown>>)[0];
    assert.equal('waveformPeaks' in serA1, false, 'Serializer must omit audio waveformPeaks');
    assert.ok(
      !String(serA1.sourceUrl ?? '').startsWith('blob:'),
      'Serializer must omit ephemeral audio blob: URLs'
    );

    // Feed serialized fixture directly into authenticated API export route
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: serialized,
    });
    assert.equal(res.statusCode, 202, res.body);
    assert.equal(modalDispatches.length, 1);

    const dispatched = modalDispatches[0].body.payload as Record<string, unknown>;
    assert.equal(dispatched.schemaVersion, 2);
    assert.equal(dispatched.projectFps, 30);
    assert.equal(dispatched.v1MasterVolume, 0.25);
    assert.equal(dispatched.muteV1Audio, false);
    assert.equal(dispatched.captionStyle, 'outline');
    assert.equal(dispatched.captionPosY, 78);
    assert.equal(dispatched.captionPosition, 78);
    assert.equal('v1Volume' in dispatched, false);

    const dv1 = (dispatched.v1Segments as Array<Record<string, unknown>>)[0];
    for (const [field, expected] of [
      ['assetId', ASSET_V1_A],
      ['assetRevision', 'rev-1'],
      ['playbackRate', 1.25],
      ['transitionIn', 'dissolve'],
      ['transitionDurationSec', 0.4],
      ['layoutMode', 'cutaway'],
      ['panY', 42],
      ['zoom', 1.15],
      ['colorLook', 'warm'],
      ['fadeInSec', 0.1],
      ['fadeOutSec', 0.2],
      ['linkedAudioSegId', 'a1-1'],
      ['linkGroupId', 'grp-1'],
      ['embedAudioMuted', true],
      ['volume', 0.6],
      ['muted', false],
    ] as const) {
      assert.deepEqual(dv1[field], expected, `Dispatched v1Segments[0].${field} was dropped or altered`);
    }
    assert.ok(
      Array.isArray(dispatched.shotDialogue) && dispatched.shotDialogue.length === 1,
      'top-level shotDialogue must survive API dispatch'
    );
    assert.equal('thumbnails' in dv1, false);
    assert.equal('waveformPeaks' in dv1, false);

    const da1 = (dispatched.a1Segments as Array<Record<string, unknown>>)[0];
    assert.equal(da1.audioRole, 'dialogue');
    assert.equal(da1.linkGroupId, 'grp-1');
    assert.equal(da1.fadeInSec, 0.05);
    assert.equal(da1.fadeOutSec, 0.1);
    assert.equal(da1.volume, 0.85);
    assert.equal('waveformPeaks' in da1, false);

    const da2 = (dispatched.a2Segments as Array<Record<string, unknown>>)[0];
    assert.equal(da2.audioRole, 'background');
    assert.equal(da2.duckUnderA1, true);
    assert.equal(da2.volume, 0.35);
    assert.equal('waveformPeaks' in da2, false);
  });

  it('M2-DRAFT: normalizeDraftForLoad reads legacy v1 drafts non-destructively and round-trips v2 drafts identically', () => {
    const normalize = draftsMod.normalizeDraftForLoad as
      | ((raw: Record<string, unknown>) => Record<string, unknown> | null)
      | undefined;
    assert.equal(
      typeof normalize,
      'function',
      'Expected normalizeDraftForLoad to be exported from apps/web/src/lib/createDrafts.ts'
    );

    const legacyV1Raw = {
      id: 'draft-legacy-1',
      title: 'Legacy Project',
      updatedAt: '2026-11-01T00:00:00.000Z',
      aspect: '16:9',
      resolution: '1080p',
      v1MasterVolume: 0,
      v1Muted: false,
      a1MasterVolume: 0.75,
      a2MasterVolume: 0.4,
      autoDuckA2: true,
      mouthSynced: true, // legacy global boolean MUST NOT infer per-shot sync
      v1Segments: [
        {
          segmentId: 'seg-1',
          title: 'Old Clip',
          assetId: ASSET_V1_A,
          trimIn: 0,
          trimOut: 2,
          timelineStartSec: 0,
        },
      ],
      a1Segments: [],
      a2Segments: [
        {
          segmentId: 'amb-a2',
          title: 'Ambiguous Audio',
          assetId: ASSET_A2,
          trimIn: 0,
          trimOut: 2,
          timelineStartSec: 0,
        },
      ],
      captions: [],
    };
    const snapshotBefore = JSON.stringify(legacyV1Raw);
    const loadedV1 = normalize!(legacyV1Raw);
    assert.ok(loadedV1, 'Expected legacy v1 draft to load');
    assert.equal(JSON.stringify(legacyV1Raw), snapshotBefore, 'Legacy v1 input must not be mutated');
    assert.equal(loadedV1!.v1MasterVolume, 0, 'Mix setting v1MasterVolume=0 must be preserved');
    assert.equal(loadedV1!.a1MasterVolume, 0.75);
    assert.equal(loadedV1!.a2MasterVolume, 0.4);
    assert.equal(loadedV1!.autoDuckA2, true);
    const loadedV1Seg = (loadedV1!.v1Segments as Array<Record<string, unknown>>)[0];
    assert.equal(
      loadedV1Seg.shotDialogue,
      undefined,
      'Must NOT infer per-shot dialogue/sync from legacy global mouthSynced boolean'
    );
    const loadedA2Seg = (loadedV1!.a2Segments as Array<Record<string, unknown>>)[0];
    assert.equal(
      loadedA2Seg.audioRole,
      undefined,
      'Must NOT infer a specific speaker/audioRole from an ambiguous lane'
    );

    const v2Draft = {
      ...legacyV1Raw,
      id: 'draft-v2-1',
      draftVersion: 2,
      projectFps: 30,
      v1MasterVolume: 0.35,
      a2Segments: [
        {
          segmentId: 'explicit-a2',
          title: 'Replacement Voice',
          assetId: ASSET_A1,
          trimIn: 0,
          trimOut: 2,
          timelineStartSec: 0,
          audioRole: 'dialogue',
        },
      ],
    };
    const loadedV2 = normalize!(v2Draft);
    assert.ok(loadedV2);
    assert.equal(loadedV2!.draftVersion, 2);
    assert.equal(loadedV2!.projectFps, 30);
    assert.equal(loadedV2!.v1MasterVolume, 0.35);
    assert.equal(
      (loadedV2!.a2Segments as Array<Record<string, unknown>>)[0].audioRole,
      'dialogue'
    );
  });

  it('M2-WEBHOOK: Duplicate completion webhooks idempotently register ONE asset and reuse the same outputAssetId', async () => {
    const outputR2Key = `users/${USER_ID}/voice/generated-${JOB_ID}.wav`;
    const webhookBody = {
      status: 'completed',
      progressPercent: 100,
      stepMessage: 'Done',
      outputUrl: `https://media.wonder.local/${outputR2Key}`,
      outputR2Key,
      outputMetadata: {
        durationSec: 3.12,
        sampleRate: 48000,
        hasAudio: true,
        hasVideo: false,
        codec: 'pcm_s16le',
        actualSpeaker: 'tunde-ng',
        actualMode: 'tts',
        provider: 'modal',
      },
    };

    const assetsBefore = dbAssets.length;
    const first = await app.inject({
      method: 'POST',
      url: `/api/v1/jobs/${JOB_ID}/webhook`,
      headers: WEBHOOK_HEADERS,
      payload: webhookBody,
    });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(dbAssets.length, assetsBefore + 1, 'First completion webhook must register exactly 1 asset');

    const createdAssetId = dbJobs[0].output_asset_id;
    assert.ok(createdAssetId, 'Job must record output_asset_id after completion webhook');

    // Repeat identical webhook (duplicate delivery)
    const second = await app.inject({
      method: 'POST',
      url: `/api/v1/jobs/${JOB_ID}/webhook`,
      headers: WEBHOOK_HEADERS,
      payload: {
        ...webhookBody,
        outputMetadata: {
          ...webhookBody.outputMetadata,
          durationSec: 99.9, // stale/modified duplicate MUST NOT overwrite finalized output
        },
      },
    });
    assert.equal(second.statusCode, 200, second.body);
    assert.equal(
      dbAssets.length,
      assetsBefore + 1,
      'Duplicate completion webhook must NOT create a second asset row'
    );
    assert.equal(
      dbJobs[0].output_asset_id,
      createdAssetId,
      'Duplicate completion webhook must preserve the original outputAssetId'
    );
    assert.equal(tokenRefunds.length, 0);

    // Polling GET /api/v1/jobs/:id exposes outputAssetId, outputR2Key, outputMetadata
    const poll = await app.inject({
      method: 'GET',
      url: `/api/v1/jobs/${JOB_ID}`,
      headers: AUTH_HEADERS,
    });
    assert.equal(poll.statusCode, 200, poll.body);
    const pollJson = poll.json() as { job: Record<string, unknown> };
    assert.equal(pollJson.job.outputAssetId, createdAssetId);
    assert.equal(pollJson.job.outputR2Key, outputR2Key);
    const meta = pollJson.job.outputMetadata as Record<string, unknown>;
    assert.equal(meta?.durationSec, 3.12);
    assert.equal(meta?.actualSpeaker, 'tunde-ng');
  });

  it('M2-PLAYBACK: GET /api/v1/assets/:id/playback-url mints fresh presigned URL for owned asset and rejects unowned/missing', async () => {
    const ownedRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${ASSET_V1_A}/playback-url`,
      headers: AUTH_HEADERS,
    });
    assert.equal(ownedRes.statusCode, 200, ownedRes.body);
    const ownedJson = ownedRes.json() as Record<string, unknown>;
    assert.equal(ownedJson.assetId, ASSET_V1_A);
    assert.equal(ownedJson.r2Key, `users/${USER_ID}/create/red.mp4`);
    assert.match(String(ownedJson.playbackUrl ?? ''), /^https:\/\/.*X-Amz-Signature=/);
    assert.match(String(ownedJson.downloadUrl ?? ''), /^https:\/\/.*X-Amz-Signature=/);

    const otherRes = await app.inject({
      method: 'GET',
      url: `/api/v1/assets/${ASSET_OTHER}/playback-url`,
      headers: AUTH_HEADERS,
    });
    assert.ok(
      otherRes.statusCode === 403 || otherRes.statusCode === 404,
      `Expected 403/404 for unowned asset playback-url, got ${otherRes.statusCode}: ${otherRes.body}`
    );

    const missingRes = await app.inject({
      method: 'GET',
      url: '/api/v1/assets/aaaaaaaa-aaaa-4aaa-8aaa-999999999999/playback-url',
      headers: AUTH_HEADERS,
    });
    assert.equal(missingRes.statusCode, 404);
  });

  it('M2-HANDOFF: One-shot Open in Create handoff consumes exact assetId exactly once', () => {
    const consumeHelper = timelineTypes.consumeHandoffOnce as
      | ((
          handoff: { handoffId: string; assetId: string; kind: string; title: string },
          consumedIds: ReadonlyArray<string>
        ) => { consumed: boolean; nextConsumedIds: string[]; handoff: Record<string, unknown> | null })
      | undefined;

    assert.equal(
      typeof consumeHelper,
      'function',
      'Expected consumeHandoffOnce to be exported from apps/web/src/lib/createTimelineTypes.ts'
    );
    const handoff = {
      handoffId: 'hoff-001',
      assetId: ASSET_A1,
      kind: 'audio',
      title: 'Selected Take',
    };
    const first = consumeHelper!(handoff, []);
    assert.equal(first.consumed, true);
    assert.equal(first.handoff?.assetId, ASSET_A1);
    const second = consumeHelper!(handoff, first.nextConsumedIds);
    assert.equal(second.consumed, false);
    assert.equal(second.handoff, null);
  });
});
