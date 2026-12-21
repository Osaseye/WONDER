# WONDER Inference Services & Production Ops Runbook

Serverless GPU and media-processing workers running on **Modal** (scale-to-zero when idle, shared persistent weight cache on Modal Volume `wonder-model-weights` at `/weights`, direct media I/O with Cloudflare R2 bucket `wonder-media`).

## Live Worker Architecture

| Worker | Modal App | Compute | Endpoints | Core Stack |
| --- | --- | --- | --- | --- |
| [voice_worker.py](./voice_worker.py) | `wonder-voice-engine` | T4 GPU + slim ASGI router | `POST /voice_clone`, `POST /voice_tts`, `POST /voice_convert` | F5-TTS flow-matching cloning, Kokoro-82M & Edge-TTS presets, Faster-Whisper transcript extraction, Seed-VC 30-step Diffusion Transformer voice conversion |
| [visual_worker.py](./visual_worker.py) | `wonder-visual-engine` | H100 GPU | `POST /visual_face`, `POST /visual_body` | Wan 2.2-Animate-14B (`Wan-AI/Wan2.2-Animate-14B`) + Relighting LoRA, FlashAttention-2, DWPose / SAM2 / ONNX-GPU preprocessing |
| [create_worker.py](./create_worker.py) | `wonder-create-engine` | CPU (`int8`) + T4 GPU + slim ASGI router | `POST /auto_captions`, `POST /create_export`, `POST /mouth_sync`, `POST /create_mouth_sync` | FFmpeg multi-lane EDL compositor (V1/V2 Cutaway & PiP, A1/A2 mixing + auto-ducking, ASS burned captions), Faster-Whisper `base.en` CPU `int8`, LatentSync-1.5 lip-sync |

All workers upload rendered masters directly to Cloudflare R2 (`users/<userId>/<studio>/...`) and notify `apps/api` via signed webhook callbacks (`x-webhook-secret`).

---

## Production Ops Runbook

### 1. Environment Validation

Before deploying or rotating secrets, verify required environment variables in both **Vercel (`apps/api`)** and **Modal**:

- **API (`apps/api`):**
  - `NODE_ENV=production`
  - `API_PUBLIC_URL`, `CORS_ORIGINS` (explicit production origins only)
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `R2_ACCOUNT_ID`, `R2_BUCKET=wonder-media`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (and optional `R2_PUBLIC_BASE_URL`)
  - `INFERENCE_PROVIDER=modal`, `MODAL_VOICE_ENDPOINT_URL`, `MODAL_VISUAL_ENDPOINT_URL`, `MODAL_CREATE_ENDPOINT_URL`, `MODAL_AUTH_TOKEN`
  - `WORKER_WEBHOOK_SECRET` (high-entropy shared secret; never leave default dev value in production)
  - `PAYSTACK_SECRET_KEY` (webhook fails closed with `503` if missing and `401` on invalid HMAC-SHA512 signature)
  - Optional observability: `SENTRY_DSN`, `ALERT_WEBHOOK_URL`
- **Modal Secret (`wonder-r2-secrets`):**
  ```bash
  modal secret create wonder-r2-secrets \
    R2_ACCOUNT_ID=44b002b4c60b30d7824a59b1975a0349 \
    R2_BUCKET=wonder-media \
    R2_ACCESS_KEY_ID=YOUR_R2_ACCESS_KEY_ID \
    R2_SECRET_ACCESS_KEY=YOUR_R2_SECRET_ACCESS_KEY \
    WORKER_WEBHOOK_SECRET=YOUR_SHARED_WEBHOOK_SECRET
  ```
- **Smoke check after deploy:**
  ```bash
  curl -fsS "$API_PUBLIC_URL/health"
  ```
  Confirm `status: "ok"`, `integrations.supabase: "connected"`, `integrations.cloudflareR2: "connected (wonder-media)"`, and `integrations.inferenceProvider: "modal"`.

### 2. Database Migrations (Supabase)

SQL migrations live in [apps/api/src/db/schema](../../apps/api/src/db/schema) and must be applied in strict numeric order via Supabase SQL Editor or CLI:

1. `001_initial.sql` — core profiles, assets, projects, voice profiles, jobs tables & RLS
2. `002_token_economy.sql` — credit balance & transaction ledger
3. `003_enable_realtime_jobs.sql` — Realtime publication for job progress
4. `004_enable_realtime_profiles.sql` — Realtime publication for profile/balance updates
5. `005_security_and_settlement.sql` — atomic `fulfill_billing_order` RPC, billing order constraints, and security hardening

Never run destructive down-migrations in production; ship forward-only idempotent SQL (`CREATE IF NOT EXISTS` / `CREATE OR REPLACE`).

### 3. Modal Deploy & Rollback

Deploy individual workers from the repository root:

```bash
pip install modal
modal setup

modal deploy services/inference/voice_worker.py
modal deploy services/inference/visual_worker.py
modal deploy services/inference/create_worker.py
```

Copy each printed Modal ASGI URL into `apps/api` env (`MODAL_VOICE_ENDPOINT_URL`, `MODAL_VISUAL_ENDPOINT_URL`, `MODAL_CREATE_ENDPOINT_URL`).

**Inspect & Rollback:**
```bash
# List active apps and recent deployments
modal app list
modal app history wonder-create-engine

# Tail live logs for an app
modal app logs wonder-visual-engine

# Roll back to the previous healthy deployment
modal app rollback wonder-create-engine

# Emergency kill switch (stops all containers for an app)
modal app stop wonder-visual-engine
```

### 4. Alerting & Observability

- **API & GPU Alerts** (`apps/api/src/services/observability.ts`):
  - 5xx errors emit structured `[WONDER_OBSERVABILITY]` JSON logs, Sentry exceptions (when `SENTRY_DSN` is set), and Discord/Slack-compatible POST alerts (when `ALERT_WEBHOOK_URL` is set).
  - GPU dispatch/worker failures emit `[WONDER_GPU_ALERT]` warnings to Sentry and `ALERT_WEBHOOK_URL`.
  - Sensitive headers (`authorization`, `cookie`, `x-webhook-secret`, `x-paystack-signature`), presigned URL query strings, and Paystack keys are automatically scrubbed before export.
- **Triage checklist on alert:**
  1. Check `requestId` in Vercel function logs.
  2. Check Modal worker logs (`modal app logs <app-name>`) for CUDA OOM, FFmpeg exit codes, or R2 timeout errors.
  3. Verify `GET /health` and Supabase/R2 status pages.

### 5. R2 Storage Cleanup & Quotas

- **User-initiated cleanup:** `DELETE /api/v1/assets/:id` removes both the Cloudflare R2 object and the `public.assets` row, immediately reclaiming quota (`GET /api/v1/assets/usage`).
- **Orphan & temporary object cleanup:**
  - Configure a Cloudflare R2 lifecycle rule on bucket `wonder-media` to abort incomplete multipart uploads after **1 day**.
  - Periodically reconcile R2 keys under `users/` against `public.assets.r2_key` before purging orphaned objects older than **7 days** (always run dry-run listing first).
  - Do **not** delete objects in Modal Volume `wonder-model-weights` (`/weights/wan22-animate`, `/weights/hf`) unless intentionally re-downloading multi-GB model checkpoints.
