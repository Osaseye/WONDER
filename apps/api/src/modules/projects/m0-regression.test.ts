import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';

// Isolate completely from live Supabase, Cloudflare R2, and Modal GPU workers.
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://mock-supabase.wonder.local';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
process.env.INFERENCE_PROVIDER = 'modal';
process.env.MODAL_ENDPOINT_URL = 'https://mock-modal.wonder.local';
process.env.R2_PUBLIC_BASE_URL = 'https://media.wonder.local';
process.env.WORKER_WEBHOOK_SECRET = 'mock-webhook-secret';
process.env.API_PUBLIC_URL = 'https://mock-api.wonder.local';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const USER_EMAIL = 'creator@wonder.ng';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const PROJECT_ID = '33333333-3333-4333-8333-333333333333';

const ASSET_RED = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const ASSET_BLUE = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const ASSET_TONE = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
const ASSET_VOICE_REF = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004';
const ASSET_SRC_IMG = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000005';
const ASSET_DRIVER_VID = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000006';
const ASSET_OTHER_USER = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000099';

const VOICE_READY_CUSTOM = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const VOICE_UNREADY_CUSTOM = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002';
const VOICE_MISSING_REF_CUSTOM = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003';
const VOICE_OTHER_USER_CUSTOM = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004';
const VOICE_UNKNOWN_CUSTOM = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000099';

const AUTH_HEADERS = {
  authorization: 'Bearer mock-valid-creator-jwt',
};

interface MockAssetRow {
  id: string;
  user_id: string;
  r2_key: string;
  type: string;
  title: string;
}

interface MockVoiceRow {
  id: string;
  user_id: string | null;
  name: string;
  accent: string;
  style: string;
  is_custom: boolean;
  consent_verified: boolean;
  reference_asset_id: string | null;
  created_at: string;
}

const MOCK_ASSETS: MockAssetRow[] = [
  {
    id: ASSET_RED,
    user_id: USER_ID,
    r2_key: `users/${USER_ID}/create/red.mp4`,
    type: 'video',
    title: 'Red 2s Clip',
  },
  {
    id: ASSET_BLUE,
    user_id: USER_ID,
    r2_key: `users/${USER_ID}/create/blue.mp4`,
    type: 'video',
    title: 'Blue 2s Clip',
  },
  {
    id: ASSET_TONE,
    user_id: USER_ID,
    r2_key: `users/${USER_ID}/voice/tone_880.wav`,
    type: 'audio',
    title: 'Replacement 880Hz 5s',
  },
  {
    id: ASSET_VOICE_REF,
    user_id: USER_ID,
    r2_key: `users/${USER_ID}/voice/custom-ref.wav`,
    type: 'audio',
    title: 'Creator Voice Ref',
  },
  {
    id: ASSET_SRC_IMG,
    user_id: USER_ID,
    r2_key: `users/${USER_ID}/visual/front.jpg`,
    type: 'image',
    title: 'Front Reference',
  },
  {
    id: ASSET_DRIVER_VID,
    user_id: USER_ID,
    r2_key: `users/${USER_ID}/visual/driver_20s.mp4`,
    type: 'video',
    title: 'Driver 20s',
  },
  {
    id: ASSET_OTHER_USER,
    user_id: OTHER_USER_ID,
    r2_key: `users/${OTHER_USER_ID}/voice/private-ref.wav`,
    type: 'audio',
    title: 'Other User Ref',
  },
];

const MOCK_VOICES: MockVoiceRow[] = [
  {
    id: VOICE_READY_CUSTOM,
    user_id: USER_ID,
    name: 'Creator Clone',
    accent: 'Nigerian English',
    style: 'Warm · Clear Studio Clone',
    is_custom: true,
    consent_verified: true,
    reference_asset_id: ASSET_VOICE_REF,
    created_at: '2026-12-01T00:00:00.000Z',
  },
  {
    id: VOICE_UNREADY_CUSTOM,
    user_id: USER_ID,
    name: 'Pending Clone',
    accent: 'Nigerian English',
    style: 'Analyzing Voice…',
    is_custom: true,
    consent_verified: true,
    reference_asset_id: ASSET_VOICE_REF,
    created_at: '2026-12-02T00:00:00.000Z',
  },
  {
    id: VOICE_MISSING_REF_CUSTOM,
    user_id: USER_ID,
    name: 'Broken Clone',
    accent: 'Nigerian English',
    style: 'Warm · Clear Studio Clone',
    is_custom: true,
    consent_verified: true,
    reference_asset_id: null,
    created_at: '2026-12-03T00:00:00.000Z',
  },
  {
    id: VOICE_OTHER_USER_CUSTOM,
    user_id: OTHER_USER_ID,
    name: 'Private Clone',
    accent: 'Nigerian English',
    style: 'Warm · Clear Studio Clone',
    is_custom: true,
    consent_verified: true,
    reference_asset_id: ASSET_OTHER_USER,
    created_at: '2026-12-04T00:00:00.000Z',
  },
];

interface RecordedState {
  insertedJobs: Array<Record<string, unknown>>;
  tokenDeductions: Array<Record<string, unknown>>;
  tokenRefunds: Array<Record<string, unknown>>;
  modalDispatches: Array<{ url: string; body: Record<string, unknown> }>;
  projectPatches: Array<Record<string, unknown>>;
}

const recorded: RecordedState = {
  insertedJobs: [],
  tokenDeductions: [],
  tokenRefunds: [],
  modalDispatches: [],
  projectPatches: [],
};

function resetRecorded() {
  recorded.insertedJobs = [];
  recorded.tokenDeductions = [];
  recorded.tokenRefunds = [];
  recorded.modalDispatches = [];
  recorded.projectPatches = [];
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

function parseEqFilter(url: URL, key: string): string | null {
  const raw = url.searchParams.get(key);
  if (!raw) return null;
  return raw.startsWith('eq.') ? raw.slice(3) : null;
}

function parseInFilter(url: URL, key: string): string[] | null {
  const raw = url.searchParams.get(key);
  if (!raw || !raw.startsWith('in.(') || !raw.endsWith(')')) return null;
  const inner = raw.slice(4, -1).trim();
  if (!inner) return [];
  return inner.split(',').map((item) => item.replace(/^"|"$/g, ''));
}

function filterRows<T extends Record<string, unknown>>(rows: T[], url: URL): T[] {
  let out = [...rows];
  for (const key of ['id', 'user_id', 'type', 'status']) {
    const eq = parseEqFilter(url, key);
    if (eq !== null) {
      out = out.filter((row) => String(row[key] ?? '') === eq);
    }
    const list = parseInFilter(url, key);
    if (list !== null) {
      out = out.filter((row) => list.includes(String(row[key] ?? '')));
    }
  }
  return out;
}

function installMockFetch(): () => void {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const rawBody =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request && method !== 'GET'
          ? await input.clone().text()
          : undefined;
    const bodyObj = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

    // 1. Mock Supabase Auth verification
    if (url.origin === 'https://mock-supabase.wonder.local' && url.pathname === '/auth/v1/user') {
      const auth =
        (init?.headers instanceof Headers
          ? init.headers.get('authorization')
          : Array.isArray(init?.headers)
            ? init.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1]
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

    // 2. Mock Supabase PostgREST endpoints
    if (url.origin === 'https://mock-supabase.wonder.local' && url.pathname.startsWith('/rest/v1/')) {
      const resource = url.pathname.slice('/rest/v1/'.length);
      const acceptHeader =
        (init?.headers instanceof Headers
          ? init.headers.get('accept')
          : (init?.headers as Record<string, string> | undefined)?.Accept ??
            (init?.headers as Record<string, string> | undefined)?.accept) ?? '';
      const wantsSingle = acceptHeader.includes('vnd.pgrst.object+json');

      if (resource === 'profiles') {
        const profile = { id: USER_ID, tier: 'studio', role: 'user' };
        return jsonResponse(wantsSingle ? profile : [profile]);
      }

      if (resource === 'assets') {
        const matched = filterRows(MOCK_ASSETS as unknown as Array<Record<string, unknown>>, url);
        if (wantsSingle) {
          return matched[0]
            ? jsonResponse(matched[0])
            : jsonResponse({ message: 'Not found', code: 'PGRST116' }, 406);
        }
        return jsonResponse(matched);
      }

      if (resource === 'voices') {
        const matched = filterRows(MOCK_VOICES as unknown as Array<Record<string, unknown>>, url);
        if (wantsSingle) {
          return matched[0]
            ? jsonResponse(matched[0])
            : jsonResponse({ message: 'Not found', code: 'PGRST116' }, 406);
        }
        return jsonResponse(matched);
      }

      if (resource === 'projects') {
        if (method === 'PATCH') {
          recorded.projectPatches.push(bodyObj);
          return jsonResponse(wantsSingle ? { id: PROJECT_ID, ...bodyObj } : [{ id: PROJECT_ID, ...bodyObj }]);
        }
        const project = {
          id: PROJECT_ID,
          user_id: USER_ID,
          timeline: {
            version: 1,
            aspectRatio: '16:9',
          },
        };
        return jsonResponse(wantsSingle ? project : [project]);
      }

      if (resource === 'jobs') {
        if (method === 'POST') {
          recorded.insertedJobs.push(bodyObj);
          return jsonResponse(wantsSingle ? bodyObj : [bodyObj], 201);
        }
        if (method === 'PATCH') {
          return jsonResponse(wantsSingle ? bodyObj : [bodyObj]);
        }
        // GET / HEAD count checks for concurrency and sliding-window rate limits
        return new Response(method === 'HEAD' ? null : '[]', {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'content-range': '0-0/0',
          },
        });
      }

      if (resource === 'rpc/deduct_user_tokens') {
        recorded.tokenDeductions.push(bodyObj);
        return jsonResponse([{ ok: true, new_balance: 950 }]);
      }

      if (resource === 'rpc/refund_user_tokens') {
        recorded.tokenRefunds.push(bodyObj);
        return jsonResponse([{ ok: true, new_balance: 1000 }]);
      }

      throw new Error(`Unexpected mocked Supabase REST path: ${method} ${url.pathname}`);
    }

    // 3. Mock Modal GPU dispatch endpoints (captures exact payload, never spends credits)
    if (url.origin === 'https://mock-modal.wonder.local') {
      recorded.modalDispatches.push({ url: url.toString(), body: bodyObj });
      return jsonResponse({ runId: `mock-run-${recorded.modalDispatches.length}` }, 200);
    }

    throw new Error(`Unexpected outbound HTTP request during offline test: ${method} ${rawUrl}`);
  };

  return () => {
    globalThis.fetch = originalFetch;
  };
}

function assertNoBillableJobCreated() {
  assert.equal(recorded.insertedJobs.length, 0, 'Expected zero rows inserted into public.jobs');
  assert.equal(recorded.tokenDeductions.length, 0, 'Expected zero deduct_user_tokens RPC calls');
  assert.equal(recorded.modalDispatches.length, 0, 'Expected zero Modal GPU dispatches');
}

const { buildApp } = await import('../../app.js');

describe('Milestone 0 & 1 API regression suite (offline mocked Supabase + Modal)', () => {
  let app: FastifyInstance;
  let restoreFetch: () => void;

  before(async () => {
    restoreFetch = installMockFetch();
    app = await buildApp();
    await app.ready();
  });

  beforeEach(() => {
    resetRecorded();
  });

  after(async () => {
    await app.close();
    restoreFetch();
  });

  it('C01: Straight cut export payload resolves owned assets and dispatches intact V1 clips', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            assetId: ASSET_RED,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
          {
            segmentId: 'seg-blue',
            title: 'Blue Clip',
            assetId: ASSET_BLUE,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 2,
          },
        ],
        v2Segments: [],
        a1Segments: [],
        a2Segments: [],
      },
    });

    assert.equal(res.statusCode, 202, res.body);
    assert.equal(recorded.insertedJobs.length, 1);
    assert.equal(recorded.modalDispatches.length, 1);

    const dispatchPayload = recorded.modalDispatches[0].body.payload as Record<string, unknown>;
    const v1 = dispatchPayload.v1Segments as Array<Record<string, unknown>>;
    assert.equal(v1.length, 2);
    assert.equal(v1[0].r2Key, `users/${USER_ID}/create/red.mp4`);
    assert.equal(v1[0].timelineStartSec, 0);
    assert.equal(v1[1].r2Key, `users/${USER_ID}/create/blue.mp4`);
    assert.equal(v1[1].timelineStartSec, 2);
  });

  it('C02: Export schema rejects unowned asset keys and preserves separate clip definitions', async () => {
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            r2Key: `users/${OTHER_USER_ID}/create/stolen.mp4`,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
        ],
      },
    });

    assert.equal(forbiddenRes.statusCode, 403);
    assertNoBillableJobCreated();
  });

  it('C03: Thumbnail-only freeze / unsupported hold is rejected before charging or dispatch', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            assetId: ASSET_RED,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
          {
            segmentId: 'seg-freeze-1',
            title: 'Red Freeze Hold',
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 2,
            isFreezeFrame: true,
            thumbnails: ['data:image/jpeg;base64,/9j/4AAQSkZJRg=='],
          },
          {
            segmentId: 'seg-blue',
            title: 'Blue Clip',
            assetId: ASSET_BLUE,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 4,
          },
        ],
      },
    });

    assert.ok(
      res.statusCode === 400 || res.statusCode === 422,
      `Expected 400 or 422 for C03 thumbnail-only freeze, got ${res.statusCode}: ${res.body}`
    );
    assert.match(
      res.body,
      /freeze|hold|unresolved|missing|segment/i,
      `Expected actionable C03 error message, got: ${res.body}`
    );
    assertNoBillableJobCreated();
  });

  it('C05: Narration longer than picture (5s audio over 2s video) is rejected with both end times reported', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            assetId: ASSET_RED,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
        ],
        a1Segments: [
          {
            segmentId: 'aud-tone',
            title: '5s Narration',
            assetId: ASSET_TONE,
            sourceDurationSec: 5,
            trimIn: 0,
            trimOut: 5,
            timelineStartSec: 0,
          },
        ],
      },
    });

    assert.ok(
      res.statusCode === 400 || res.statusCode === 422,
      `Expected 400 or 422 for C05 narration longer than picture, got ${res.statusCode}: ${res.body}`
    );
    assert.match(res.body, /\b5(\.0+)?\b/, `Expected narration end time (5s) in error: ${res.body}`);
    assert.match(res.body, /\b2(\.0+)?\b/, `Expected picture end time (2s) in error: ${res.body}`);
    assertNoBillableJobCreated();
  });

  it('C06: v1MasterVolume is preserved including 0 and mute; legacy v1Volume applies only when v1MasterVolume is absent', async () => {
    // 1. Explicit 0.25 must be preserved even if legacy v1Volume is 1
    const resQuarter = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1MasterVolume: 0.25,
        v1Volume: 1,
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            assetId: ASSET_RED,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
        ],
      },
    });
    assert.equal(resQuarter.statusCode, 202, resQuarter.body);
    const pQuarter = recorded.modalDispatches[0].body.payload as Record<string, unknown>;
    assert.equal(pQuarter.v1MasterVolume, 0.25);

    // 2. Explicit 0 must NOT be dropped as falsy or overridden by legacy v1Volume
    resetRecorded();
    const resZero = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1MasterVolume: 0,
        v1Volume: 1,
        muteV1Audio: true,
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            assetId: ASSET_RED,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
        ],
      },
    });
    assert.equal(resZero.statusCode, 202, resZero.body);
    const pZero = recorded.modalDispatches[0].body.payload as Record<string, unknown>;
    assert.equal(pZero.v1MasterVolume, 0);
    assert.equal(pZero.muteV1Audio, true);

    // 3. Legacy v1Volume fallback when v1MasterVolume is absent -> normalized to v1MasterVolume
    resetRecorded();
    const resLegacy = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${PROJECT_ID}/export`,
      headers: AUTH_HEADERS,
      payload: {
        aspectRatio: '16:9',
        resolution: '1080p',
        v1Volume: 0.25,
        v1Segments: [
          {
            segmentId: 'seg-red',
            title: 'Red Clip',
            assetId: ASSET_RED,
            sourceDurationSec: 2,
            trimIn: 0,
            trimOut: 2,
            timelineStartSec: 0,
          },
        ],
      },
    });
    assert.equal(resLegacy.statusCode, 202, resLegacy.body);
    const pLegacy = recorded.modalDispatches[0].body.payload as Record<string, unknown>;
    assert.equal(pLegacy.v1MasterVolume, 0.25);
  });

  it('V02: TTS allows known stock preset and owned ready custom voice, rejects unresolved/unowned/unready custom profiles', async () => {
    // Stock preset succeeds
    const presetRes = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/tts',
      headers: AUTH_HEADERS,
      payload: { script: 'Hello WONDER', voiceId: 'tunde-ng' },
    });
    assert.equal(presetRes.statusCode, 202, presetRes.body);
    assert.equal(recorded.modalDispatches.length, 1);

    // Owned, ready custom profile resolves referenceR2Key and succeeds
    resetRecorded();
    const readyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/tts',
      headers: AUTH_HEADERS,
      payload: { script: 'Hello clone', voiceId: VOICE_READY_CUSTOM },
    });
    assert.equal(readyRes.statusCode, 202, readyRes.body);
    const readyPayload = recorded.modalDispatches[0].body.payload as Record<string, unknown>;
    assert.equal(readyPayload.referenceR2Key, `users/${USER_ID}/voice/custom-ref.wav`);

    // Invalid custom cases must all reject with 400/422 and zero billable jobs
    for (const [label, voiceId] of [
      ['unready custom voice', VOICE_UNREADY_CUSTOM],
      ['custom voice missing reference asset', VOICE_MISSING_REF_CUSTOM],
      ['other user custom voice', VOICE_OTHER_USER_CUSTOM],
      ['nonexistent custom UUID', VOICE_UNKNOWN_CUSTOM],
      ['unknown non-preset voice ID', 'not-a-real-voice-id'],
    ] as const) {
      resetRecorded();
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/tts',
        headers: AUTH_HEADERS,
        payload: { script: 'Hello test', voiceId },
      });
      assert.ok(
        res.statusCode === 400 || res.statusCode === 422,
        `Expected 400/422 for TTS ${label}, got ${res.statusCode}: ${res.body}`
      );
      assertNoBillableJobCreated();
    }
  });

  it('V02: Voice convert rejects unresolved/unowned/unready target voice before creating a billable job', async () => {
    for (const [label, targetVoiceId] of [
      ['unready custom voice', VOICE_UNREADY_CUSTOM],
      ['custom voice missing reference asset', VOICE_MISSING_REF_CUSTOM],
      ['other user custom voice', VOICE_OTHER_USER_CUSTOM],
      ['nonexistent custom UUID', VOICE_UNKNOWN_CUSTOM],
    ] as const) {
      resetRecorded();
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/convert',
        headers: AUTH_HEADERS,
        payload: {
          sourceAssetId: ASSET_TONE,
          targetVoiceId,
        },
      });
      assert.ok(
        res.statusCode === 400 || res.statusCode === 422,
        `Expected 400/422 for convert ${label}, got ${res.statusCode}: ${res.body}`
      );
      assertNoBillableJobCreated();
    }
  });

  it('X01: Visual generate rejects unverified 4K and false 1080p claims before creating a billable job', async () => {
    for (const [label, payload] of [
      [
        'face 4K',
        {
          scope: 'face',
          sourceAssetIds: [ASSET_SRC_IMG],
          drivingVideoAssetId: ASSET_DRIVER_VID,
          resolution: '4K',
        },
      ],
      [
        'body 4K',
        {
          scope: 'body',
          sourceAssetIds: [ASSET_SRC_IMG],
          drivingVideoAssetId: ASSET_DRIVER_VID,
          resolution: '4K',
        },
      ],
      [
        'face 1080p unverified claim',
        {
          scope: 'face',
          sourceAssetIds: [ASSET_SRC_IMG],
          drivingVideoAssetId: ASSET_DRIVER_VID,
          resolution: '1080p',
        },
      ],
    ] as const) {
      resetRecorded();
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/visual/generate',
        headers: AUTH_HEADERS,
        payload,
      });
      assert.ok(
        res.statusCode === 400 || res.statusCode === 422,
        `Expected 400/422 for X01 ${label}, got ${res.statusCode}: ${res.body}`
      );
      assertNoBillableJobCreated();
    }
  });
});
