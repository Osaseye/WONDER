# WONDER Milestone 0 Baseline & Regression Fixtures Report

## Baseline Environment (recorded before M1 edits completed)
- **Git HEAD**: `134872987270542732fc7ae9f7b3e680332c8e67` (short: `1348729`)
- **Initial untracked files**: `WONDER-AUDIT.html`, `WONDER-AUDIT.md`, `WONDER-Gemini-Handoff.zip`, `WONDER-IMPLEMENTATION-PLAN.md`, `brag-output/`, `media-audit/`
- **Node**: `v24.18.1` (CI pins Node `22` in `.github/workflows/ci.yml`)
- **Python**: `3.14.6` (CI pins Python `3.11` in `.github/workflows/ci.yml`)
- **FFmpeg / ffprobe**: `9.1-full_build-www.gyan.dev`
- **`media-audit/observations.txt`**: kept untouched as the original baseline.

## CI Commands (`.github/workflows/ci.yml`)
- `npm ci`
- `npm run build`
- `npm run lint --workspace=apps/web`
- `npx tsx --test apps/api/src/modules/projects/export-contract.test.ts` (with `NODE_ENV=test`)
- `node --check services/wonder-ai-worker/worker.js`
- `python3 -m py_compile services/inference/voice_worker.py services/inference/visual_worker.py services/inference/create_worker.py`

## Baseline Probe Findings (`python media-audit/probe.py` at `1348729`)
Reproduced identically against `media-audit/observations.txt` (exit 0, no file overwritten):
- **Straight cut**: video `4.000s` (1920×1080, `30/1`), audio `4.033s`, blue at 3s.
- **Merge**: video `2.000s`, `no frame` at 3s (blue clip lost).
- **Dissolve**: video `3.500s`, blue at 3s.
- **Long narration**: video `2.000s`, audio `2.000s` (5s narration truncated).
- **Freeze**: video `4.000s`, blue at 3s (2s freeze disappeared).
- **Original audio (C06 baseline bug)**: `{}` = `-24.09 dBFS RMS`, `{'v1MasterVolume': 0.25}` = `-24.09 dBFS RMS` (ignored!), `{'v1Volume': 0.25}` = `-36.13 dBFS RMS`.
- **Lip-sync error handling**: forced failure raises `RuntimeError`; missing inputs raise `ValueError`.
- **Voice conditioning & args**: 24kHz mono 5.0s; preset args identical for stability 10 vs 90; clone `(cfg_strength, speed, sway)` = `(1.71, 1.0, -0.94)` vs `(2.59, 1.0, -0.94)`.
- **Visual (X01 baseline bug)**: native `-vsync cfr` failed in FFmpeg 9.1 (harness retried `-fps_mode cfr`); both `face 1080p` and `body 4K` read only `['driver.mp4', 'front.jpg']`, output `960×540` 16fps, and emitted identical commands.

## New Offline Regression Suites Created
1. **`apps/api/src/modules/projects/m0-regression.test.ts`**
   - Uses `node:test` + `node:assert/strict` with `npx tsx --test`.
   - Intercepts `globalThis.fetch` to mock Supabase Auth, PostgREST (`profiles`, `assets`, `voices`, `projects`, `jobs`), token RPCs (`deduct_user_tokens`, `refund_user_tokens`), and Modal GPU dispatch URLs; throws on any unexpected outbound request.
   - Covers C01, C02 (ownership check), C03 (thumbnail-only freeze blocked before charge/dispatch), C05 (5s narration over 2s picture blocked with both end times reported), C06 (`v1MasterVolume` preserved including `0` and mute; legacy `v1Volume` fallback only when `v1MasterVolume` is absent), V02 (TTS and convert reject unready/missing-ref/other-user/unknown custom profiles before charging; stock preset & owned ready clone pass), and X01 (4K and unverified 1080p Visual generate requests rejected before charging).
   - **Latest run**: `npx tsx --test apps/api/src/modules/projects/m0-regression.test.ts` -> **8/8 passed, 0 failed** (exit 0).
2. **`tests/media_regression_test.py`**
   - Generates deterministic local FFmpeg fixtures in a temp directory: `red.mp4` (2s, 30fps, 440Hz), `blue.mp4` (2s, 30fps, 440Hz), `silent.mp4` (2s, 30fps, green, no audio), `tone_880.wav` (5s, 48kHz, 880Hz), `driver.mp4` (20s, 30fps, 440Hz), 3 distinguishable reference JPEGs (`ref_front.jpg`, `ref_left.jpg`, `ref_right.jpg`), and deterministic `CAPTION_WORDS`.
   - Loads real worker functions via AST (no Modal/GPU/R2/network calls), including `KNOWN_STOCK_PRESET_IDS` and `*Error` classes.
   - **Latest run**: `python tests/media_regression_test.py` -> **5/5 passed, 0 failed** (exit 0):
     - `C01`: `duration=4.000s, 1s=(255, 0, 1), 3s=(0, 1, 255)`
     - `C06`: `base=-24.09 dBFS, master25=-36.13 dBFS (-12.04 dB), legacy25=-36.13 dBFS, zero=-200.0 dBFS, mute=-200.0 dBFS`
     - `SYNC-ERRORS`: missing inputs -> `ValueError`, forced failure -> `RuntimeError`
     - `V02-WORKER`: `conditioned=24kHz, preset_fallbacks=0, raised=VoiceValidationError, failed_webhook=True`
     - `X01-WORKER`: empty-mask guard preserved, shared-dir `glob("animate-14B*.mp4")` fallback removed

## Pending Live Checks (out of scope for offline M0/M1)
- Real Modal GPU runs for Wan 2.2-Animate-14B (verify FFmpeg `-vsync cfr` vs `-fps_mode cfr` in deployed image), F5-TTS/Seed-VC audio quality, and LatentSync lip-sync.
- Live Supabase/R2 end-to-end persistence and settlement verification.
