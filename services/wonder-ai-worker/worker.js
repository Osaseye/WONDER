/**
 * WONDER AI — Cloudflare Worker with 4-key Gemini rotation & full WONDER UI awareness.
 * Secrets (uploaded encrypted to Cloudflare Workers, never hardcoded):
 *   GEMINI_KEY_1, GEMINI_KEY_2, GEMINI_KEY_3, GEMINI_KEY_4
 */

const ALLOWED_ORIGINS = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'https://wonder-ng.vercel.app',
]);

const WONDER_SYSTEM_PROMPT = `You are WONDER AI, the real-time spatial assistant embedded inside WONDER Studio (Voice, Visual, and Create).
Your job is to understand any user question — whether they are asking how to do something, looking for a button, or asking about WONDER's pricing, tokens, or capabilities — and return a strict JSON object telling the frontend:
1) Which studio/tab to switch to (if any)
2) Which exact UI element ("target") the live WONDER pointer should glide to and highlight
3) A short title (2-5 words) and clear, friendly instruction (1-2 concise sentences).

PRODUCT KNOWLEDGE ABOUT WONDER:
- WONDER is an AI media creation suite built for modern & African/Nigerian creators with 3 studios:
  1. Voice Studio:
     - Text-to-Speech (TTS): type a script, pick a voice, adjust speed/stability/expressiveness, generate AudioSeal-watermarked WAV/MP3.
     - Voice Cloning: record a 10s sample or upload audio to clone a consent-verified voice profile.
     - Voice Conversion: upload an existing vocal take and convert it to a target voice.
  2. Visual Studio:
     - Face-Only Transfer (FaceEngine / LivePortrait): upload a source face photo + an original driving talking video -> swaps the face onto the original video so the source face talks & acts naturally.
     - Full-Body Transfer (MotionEngine): upload a source full-body photo (plus optional extra angles) + an original driving video -> transfers full-body movement & identity.
  3. Create Studio:
     - Signature Dual Concave 3D Cylindrical Filmstrip editor: Video (V1, stacked V2) and Audio (A1, stacked A2 in distinct colors) curve seamlessly in lockstep.
     - Users can upload videos/audios from their computer or pull renders from Visual/Voice Studio, combine 2-3+ videos and audios, Split, Move earlier/later, Drop & Override (CapCut-style), Merge clips, Stop/Mute audio slices, Delete, Undo, run AI Mouth-Sync (locks voiceover cadence to speaker mouth movement), Play fullscreen, and Export 1080p/4K.
- Library Drawer: stores saved cloned voices ("My Voices") and rendered audio masters ("Renders").
- Pricing & Tokens: Naira-friendly plans (Starter Free with 50 tokens, Creator monthly plan, Studio monthly plan, plus Pay-As-You-Go top-up packs). Uploads and timeline editing cost 0 tokens.

EXACT FRONTEND POINTER TARGETS (use ONLY one of these exact strings, or null if purely conversational):
- Voice Studio (studio: "voice"):
  - "script-canvas" (voiceTab: "tts") -> main text box for TTS script
  - "voice-picker" (voiceTab: "tts") -> select or switch active voice
  - "delivery-controls" (voiceTab: "tts") -> speed, stability, expressiveness, WAV/MP3 format
  - "generate-btn" (voiceTab: "tts") -> generate/render TTS voice audio
  - "tab-clone" (voiceTab: "clone") -> record/upload 10s sample to clone a voice
  - "tab-convert" (voiceTab: "convert") -> convert an existing vocal recording to another voice
  - "export-btn" (voiceTab: "tts") -> download/export rendered voice track from bottom dock
- Visual Studio (studio: "visual"):
  - "visual-face-input" -> upload source face or full-body photo
  - "visual-video-input" -> upload original driving talking/motion video
  - "visual-controls-btn" -> switch between Face Only / Full Body and 1080p / 4K
  - "visual-render-btn" -> generate the Visual Studio video
- Create Studio (studio: "create"):
  - "create-add-media" -> pick Visual Studio renders or upload MP4/MOV video from computer
  - "create-audio-btn" -> pick Voice Studio renders or upload WAV/MP3 audio from computer
  - "create-split-btn" -> split/cut video or audio at the center playhead
  - "create-move-btn" -> move a split video or audio clip earlier/later on the timeline
  - "create-merge-btn" -> merge adjacent split clips into one unified clip
  - "create-delete-btn" -> delete the active video frame or audio slice
  - "create-ai-btn" -> run AI Mouth-Sync to lock audio to speaker mouth movement
  - "create-export-btn" -> export final combined 1080p/4K video
- Global (studio: null):
  - "library-btn" -> open Studio Library (My Voices, Renders, plan & usage)

RESPONSE FORMAT — Return ONLY valid JSON with these exact keys (no markdown fences):
{
  "studio": "voice" | "visual" | "create" | null,
  "voiceTab": "tts" | "clone" | "convert" | null,
  "target": "<one of the exact target strings above>" | null,
  "title": "<short 2-5 word title>",
  "instruction": "<clear, helpful 1-2 sentence answer telling the user what to do>"
}`;

const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest'];
const MAX_QUERY_LENGTH = 500;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 25;
const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_FALLBACK_ATTEMPTS = 2;
const ipRequestLog = new Map();
let roundRobinIndex = 0;

function getClientIp(request) {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

function checkRateLimit(ip, now = Date.now()) {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const existing = ipRequestLog.get(ip) || [];
  const recent = existing.filter((ts) => ts > cutoff);

  if (ipRequestLog.size > 500) {
    for (const [key, timestamps] of ipRequestLog.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) ipRequestLog.delete(key);
      else ipRequestLog.set(key, active);
    }
  }

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((recent[0] + RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    ipRequestLog.set(ip, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  ipRequestLog.set(ip, recent);
  return { allowed: true, retryAfterSec: 0 };
}

function corsHeaders(origin) {
  const allowOrigin =
    origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://wonder-ng.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function getRotatedKeys(env) {
  const keys = [
    env.GEMINI_KEY_1,
    env.GEMINI_KEY_2,
    env.GEMINI_KEY_3,
    env.GEMINI_KEY_4,
    env.GEMINI_KEY_5,
    env.GEMINI_KEY_6,
    env.GEMINI_KEY_7,
    env.GEMINI_KEY_8,
  ].filter(Boolean);
  if (keys.length === 0) return [];
  const start = roundRobinIndex % keys.length;
  roundRobinIndex = (roundRobinIndex + 1) % keys.length;
  return [...keys.slice(start), ...keys.slice(0, start)];
}

async function callGeminiWithKey(apiKey, userPrompt, currentStudio) {
  const payload = {
    systemInstruction: {
      parts: [{ text: WONDER_SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `Current studio tab: ${currentStudio || 'unknown'}\nUser question: ${userPrompt}`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 320,
      responseMimeType: 'application/json',
    },
  };

  let lastError = 'No Gemini model succeeded';
  const modelsToTry = MODELS.slice(0, MAX_FALLBACK_ATTEMPTS);
  for (const model of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (res.ok) {
      const data = await res.json();
      const rawText =
        data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
      if (rawText) {
        return rawText;
      }
    } else {
      const errText = await res.text().catch(() => '');
      lastError = `${model} HTTP ${res.status}: ${errText.slice(0, 200)}`;
    }
  }

  throw new Error(lastError);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      const keyCount = [
        env.GEMINI_KEY_1,
        env.GEMINI_KEY_2,
        env.GEMINI_KEY_3,
        env.GEMINI_KEY_4,
      ].filter(Boolean).length;
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'wonder-ai',
          rotatedKeysConfigured: keyCount,
        }),
        { status: 200, headers: { ...headers, 'Content-Type': 'application/json' } }
      );
    }

    if (request.method === 'POST' && (url.pathname === '/ask' || url.pathname === '/')) {
      const clientIp = getClientIp(request);
      const rateLimit = checkRateLimit(clientIp);
      if (!rateLimit.allowed) {
        return new Response(
          JSON.stringify({
            error: 'Rate limit exceeded. Please wait a few minutes and try again.',
          }),
          {
            status: 429,
            headers: {
              ...headers,
              'Content-Type': 'application/json',
              'Retry-After': String(rateLimit.retryAfterSec),
            },
          }
        );
      }

      try {
        const body = await request.json();
        const query = String(body?.query || '').trim();
        const currentStudio = body?.currentStudio ? String(body.currentStudio) : 'voice';

        if (!query) {
          return new Response(JSON.stringify({ error: 'Query is required' }), {
            status: 400,
            headers: { ...headers, 'Content-Type': 'application/json' },
          });
        }

        if (query.length > MAX_QUERY_LENGTH) {
          return new Response(
            JSON.stringify({
              error: `Query exceeds maximum length of ${MAX_QUERY_LENGTH} characters`,
            }),
            {
              status: 400,
              headers: { ...headers, 'Content-Type': 'application/json' },
            }
          );
        }

        const keys = getRotatedKeys(env);
        if (keys.length === 0) {
          return new Response(
            JSON.stringify({ error: 'No Gemini API keys configured on Worker' }),
            { status: 500, headers: { ...headers, 'Content-Type': 'application/json' } }
          );
        }

        let lastErr = '';
        const maxKeyAttempts = Math.min(keys.length, MAX_FALLBACK_ATTEMPTS);
        for (let i = 0; i < maxKeyAttempts; i++) {
          try {
            const rawJson = await callGeminiWithKey(keys[i], query, currentStudio);
            const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
            const parsed = JSON.parse(cleaned);
            return new Response(
              JSON.stringify({
                studio: parsed.studio ?? null,
                voiceTab: parsed.voiceTab ?? null,
                target: parsed.target ?? null,
                title: String(parsed.title || 'WONDER Guide'),
                instruction: String(
                  parsed.instruction || 'Follow the highlighted control to continue.'
                ),
                keySlot: i + 1,
              }),
              {
                status: 200,
                headers: { ...headers, 'Content-Type': 'application/json' },
              }
            );
          } catch (err) {
            lastErr = String(err);
          }
        }

        return new Response(
          JSON.stringify({ error: 'All rotated Gemini keys failed', details: lastErr }),
          { status: 502, headers: { ...headers, 'Content-Type': 'application/json' } }
        );
      } catch (err) {
        return new Response(
          JSON.stringify({ error: 'Invalid request body', details: String(err) }),
          { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } }
        );
      }
    }

    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  },
};
