# WONDER Inference Services (Python / PyTorch on Modal)

Serverless GPU inference workers running on **Modal** (\$30/month free Starter credits, scales to zero when idle).

## Engines
- **VoiceEngine** ([voice_worker.py](./voice_worker.py)): Kokoro-82M TTS, Voice Cloning, Voice Conversion → uploads WAV/MP3 masters directly to Cloudflare R2 (`wonder-media`) and notifies `apps/api` via signed webhook.
- **FaceEngine** *(Phase 2B)*: LivePortrait face tracking & reenactment.
- **MotionEngine** *(Phase 2B)*: Full-body pose & motion transfer.
- **Create Render Engine** *(Phase 2C)*: FFmpeg multi-lane composition + AI Mouth-Sync (`LatentSync` / `MuseTalk`).

## Deploy VoiceEngine to Modal (3 Minutes)
```bash
pip install modal
modal setup

modal secret create wonder-r2-secrets \
  R2_ACCOUNT_ID=44b002b4c60b30d7824a59b1975a0349 \
  R2_BUCKET=wonder-media \
  R2_ACCESS_KEY_ID=YOUR_R2_ACCESS_KEY_ID \
  R2_SECRET_ACCESS_KEY=YOUR_R2_SECRET_ACCESS_KEY

modal deploy services/inference/voice_worker.py
```

Copy the printed Modal web endpoint URL (`https://<workspace>--wonder-voice-engine-fastapi-app.modal.run`) into `apps/api/.env`:
```env
INFERENCE_PROVIDER=modal
MODAL_ENDPOINT_URL=https://<workspace>--wonder-voice-engine-fastapi-app.modal.run
```
