"""
WONDER VoiceEngine — Serverless GPU Worker on Modal (T4 + Kokoro-82M + Chatterbox TTS/VC)
Handles:
  - POST /voice_tts     (Kokoro-82M fast TTS or Chatterbox cloned voice TTS -> R2 -> Webhook)
  - POST /voice_clone   (Normalize consent-verified reference clip to mono 24kHz WAV -> R2)
  - POST /voice_convert (ChatterboxVC zero-shot voice conversion onto target voice -> R2)

Deploy:
  modal deploy services/inference/voice_worker.py
"""

import io
import os
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import modal

app = modal.App("wonder-voice-engine")

weights_vol = modal.Volume.from_name("wonder-model-weights", create_if_missing=True)
WEIGHTS_DIR = "/weights"

voice_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("espeak-ng", "ffmpeg", "libsndfile1")
    .pip_install(
        "kokoro>=0.9.4",
        "chatterbox-tts>=0.1.2",
        "torchaudio>=2.4.0",
        "soundfile>=0.12.1",
        "numpy>=1.26.0",
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "fastapi[standard]>=0.115.0",
    )
    .env({"HF_HOME": f"{WEIGHTS_DIR}/hf"})
)

# Map WONDER starter voice IDs to Kokoro voice presets
VOICE_PRESET_MAP: dict[str, str] = {
    "tunde-ng": "am_michael",
    "amara-ng": "af_heart",
    "chidi-ng": "am_fenrir",
    "zainab-ng": "af_bella",
    "kofi-gh": "bm_george",
    "sade-uk": "bf_emma",
}


def _get_r2_client():
    import boto3
    from botocore.config import Config

    account_id = os.environ["R2_ACCOUNT_ID"]
    return boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def _download_r2_key(key: str, dest: Path) -> Path:
    bucket = os.environ.get("R2_BUCKET", "wonder-media")
    s3 = _get_r2_client()
    s3.download_file(bucket, key, str(dest))
    return dest


def _normalize_reference_wav(raw_path: Path, out_wav: Path, cap_seconds: int = 25) -> Path:
    """Clean & normalize a voice clip to mono 24kHz 16-bit PCM WAV for Chatterbox."""
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(raw_path),
            "-t",
            str(cap_seconds),
            "-ac",
            "1",
            "-ar",
            "24000",
            "-c:a",
            "pcm_s16le",
            "-af",
            "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11,silenceremove=start_periods=1:start_silence=0.2:start_threshold=-40dB",
            str(out_wav),
        ],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    return out_wav


def _resolve_clean_reference_wav(
    user_id: str,
    voice_id: str,
    reference_r2_key: str,
    tmp: Path,
) -> Path:
    """Prefer normalized profile WAV from R2; otherwise download raw clip and clean it."""
    profile_wav_key = f"users/{user_id}/voice/profiles/{voice_id}.wav"
    clean_wav = tmp / "ref_clean.wav"
    raw_dest = tmp / "ref_source"
    try:
        _download_r2_key(profile_wav_key, raw_dest)
    except Exception:
        _download_r2_key(reference_r2_key, raw_dest)
    return _normalize_reference_wav(raw_dest, clean_wav)


def _upload_audio_to_r2(
    audio_bytes: bytes,
    user_id: str,
    job_id: str,
    ext: str,
    key_override: str | None = None,
) -> str:
    bucket = os.environ.get("R2_BUCKET", "wonder-media")
    key = key_override or f"users/{user_id}/voice/renders/{int(time.time())}-{job_id}.{ext}"
    content_type = "audio/mpeg" if ext == "mp3" else "audio/wav"

    s3 = _get_r2_client()
    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=audio_bytes,
        ContentType=content_type,
    )

    public_base = os.environ.get("R2_PUBLIC_BASE_URL")
    if public_base:
        return f"{public_base.rstrip('/')}/{key}"

    return s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": bucket, "Key": key},
        ExpiresIn=86400,
    )


def _encode_audio_bytes(samples, sample_rate: int, fmt: str) -> tuple[bytes, str]:
    """Encode float/PCM waveform samples into WAV or MP3 bytes."""
    import numpy as np
    import soundfile as sf

    arr = np.asarray(samples, dtype=np.float32).squeeze()
    wav_buf = io.BytesIO()
    sf.write(wav_buf, arr, sample_rate, format="WAV", subtype="PCM_16")
    wav_bytes = wav_buf.getvalue()

    if "MP3" not in fmt.upper():
        return wav_bytes, "wav"

    proc = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "wav",
            "-i",
            "pipe:0",
            "-b:a",
            "320k",
            "-f",
            "mp3",
            "pipe:1",
        ],
        input=wav_bytes,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    return proc.stdout, "mp3"


def _notify_webhook(
    webhook_url: str | None,
    webhook_secret: str | None,
    payload: dict[str, Any],
) -> None:
    if not webhook_url:
        return
    import httpx

    headers = {"Content-Type": "application/json"}
    if webhook_secret:
        headers["x-wonder-webhook-secret"] = webhook_secret

    try:
        with httpx.Client(timeout=15.0) as client:
            client.post(webhook_url, json=payload, headers=headers)
    except Exception as exc:
        print(f"[WONDER VoiceEngine] Webhook callback warning: {exc}")


@app.cls(
    image=voice_image,
    gpu="T4",
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    scaledown_window=120,
    timeout=600,
)
class VoiceEngine:
    @modal.enter()
    def load_models(self):
        from kokoro import KPipeline

        self.pipeline = KPipeline(lang_code="a")
        self._chatterbox_tts = None
        self._chatterbox_vc = None

    def _get_chatterbox_tts(self):
        if self._chatterbox_tts is None:
            import torch
            from chatterbox.tts import ChatterboxTTS

            device = "cuda" if torch.cuda.is_available() else "cpu"
            self._chatterbox_tts = ChatterboxTTS.from_pretrained(device=device)
            weights_vol.commit()
        return self._chatterbox_tts

    def _get_chatterbox_vc(self):
        if self._chatterbox_vc is None:
            import torch
            from chatterbox.vc import ChatterboxVC

            device = "cuda" if torch.cuda.is_available() else "cpu"
            self._chatterbox_vc = ChatterboxVC.from_pretrained(device=device)
            weights_vol.commit()
        return self._chatterbox_vc

    def _run_kokoro(self, script: str, voice_id: str, speed: float):
        import numpy as np

        kokoro_voice = VOICE_PRESET_MAP.get(voice_id, "af_heart")
        chunks = [audio for _, _, audio in self.pipeline(script, voice=kokoro_voice, speed=speed)]
        if not chunks:
            raise RuntimeError("No audio frames were generated for the provided script.")
        return np.concatenate(chunks), 24000, kokoro_voice

    @modal.method()
    def synthesize_tts(self, job: dict[str, Any]) -> dict[str, Any]:
        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        script = str(data.get("script", "")).strip()
        voice_id = str(data.get("voiceId", "tunde-ng"))
        speed = float(data.get("speed", 1.0))
        stability = float(data.get("stability", 75))
        expressiveness = float(data.get("expressiveness", 65))
        fmt = str(data.get("format", "WAV 48kHz"))
        reference_r2_key = data.get("referenceR2Key")

        try:
            is_cloned_voice = bool(reference_r2_key)
            if is_cloned_voice:
                cfg_weight = round(0.45 + (stability / 100.0) * 0.30, 2)
                temperature = round(0.85 - (stability / 100.0) * 0.30, 2)
                exaggeration = round(0.20 + (expressiveness / 100.0) * 0.35, 2)
                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 35,
                        "stepMessage": "Synthesizing cloned voice with Chatterbox on T4 GPU",
                    },
                )
                with tempfile.TemporaryDirectory() as tmpdir:
                    ref_wav = _resolve_clean_reference_wav(
                        user_id,
                        voice_id,
                        str(reference_r2_key),
                        Path(tmpdir),
                    )
                    model = self._get_chatterbox_tts()
                    wav_tensor = model.generate(
                        script,
                        audio_prompt_path=str(ref_wav),
                        cfg_weight=cfg_weight,
                        temperature=temperature,
                        exaggeration=exaggeration,
                    )
                    samples = wav_tensor.squeeze(0).detach().cpu().numpy()
                    sample_rate = int(getattr(model, "sr", 24000))
            else:
                kokoro_voice = VOICE_PRESET_MAP.get(voice_id, "af_heart")
                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 35,
                        "stepMessage": f"Synthesizing speech with Kokoro ({kokoro_voice})",
                    },
                )
                samples, sample_rate, _ = self._run_kokoro(script, voice_id, speed)

            final_bytes, ext = _encode_audio_bytes(samples, sample_rate, fmt)
            output_url = _upload_audio_to_r2(final_bytes, user_id, job_id, ext)

            done_msg = (
                "Cloned voice master rendered with Chatterbox on T4 GPU"
                if is_cloned_voice
                else "Voice master rendered & uploaded to Cloudflare R2"
            )
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "completed",
                    "progressPercent": 100,
                    "stepMessage": done_msg,
                    "outputUrl": output_url,
                },
            )
            return {"status": "completed", "outputUrl": output_url}

        except Exception as exc:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": "Voice synthesis failed",
                    "errorMessage": str(exc)[:480],
                },
            )
            raise

    @modal.method()
    def register_voice_clone(self, job: dict[str, Any]) -> dict[str, Any]:
        """Normalize consent-verified reference audio to mono 24kHz 16-bit WAV -> R2."""
        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        reference_key = data.get("referenceR2Key")
        profile_id = str(data.get("voiceProfileId") or job_id)

        try:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 40,
                    "stepMessage": "Normalizing reference voice sample on GPU worker",
                },
            )

            output_url: str | None = None
            if reference_key:
                with tempfile.TemporaryDirectory() as tmpdir:
                    tmp = Path(tmpdir)
                    raw_path = _download_r2_key(str(reference_key), tmp / "raw_ref")
                    norm_path = _normalize_reference_wav(raw_path, tmp / "normalized.wav")
                    key_override = f"users/{user_id}/voice/profiles/{profile_id}.wav"
                    output_url = _upload_audio_to_r2(
                        norm_path.read_bytes(),
                        user_id,
                        job_id,
                        "wav",
                        key_override=key_override,
                    )

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "completed",
                    "progressPercent": 100,
                    "stepMessage": "Consent-verified voice clone ready for TTS & Conversion",
                    **({"outputUrl": output_url} if output_url else {}),
                },
            )
            return {"status": "completed", "outputUrl": output_url}

        except Exception as exc:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": "Voice clone registration failed",
                    "errorMessage": str(exc)[:480],
                },
            )
            raise

    @modal.method()
    def convert_voice(self, job: dict[str, Any]) -> dict[str, Any]:
        """Convert source recording timbre onto target preset or cloned voice with ChatterboxVC."""
        import soundfile as sf

        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        source_key = data.get("sourceR2Key")
        target_ref_key = data.get("targetReferenceR2Key")
        target_voice_id = str(data.get("targetVoiceId", "tunde-ng"))
        fmt = str(data.get("format", "WAV 48kHz"))

        try:
            if not source_key:
                raise RuntimeError("Missing sourceR2Key for voice conversion")

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 30,
                    "stepMessage": "Downloading source vocal & loading ChatterboxVC on T4 GPU",
                },
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                src_raw = _download_r2_key(str(source_key), tmp / "src_raw")
                src_wav = _normalize_reference_wav(src_raw, tmp / "src_clean.wav", cap_seconds=60)

                if target_ref_key:
                    target_wav = _resolve_clean_reference_wav(
                        user_id,
                        target_voice_id,
                        str(target_ref_key),
                        tmp,
                    )
                else:
                    target_wav = tmp / "target_ref.wav"
                    ref_samples, ref_sr, _ = self._run_kokoro(
                        "Welcome to WONDER studio voice conversion reference.",
                        target_voice_id,
                        1.0,
                    )
                    sf.write(str(target_wav), ref_samples, ref_sr, format="WAV", subtype="PCM_16")

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 65,
                        "stepMessage": "Transferring vocal timbre with ChatterboxVC on T4 GPU",
                    },
                )

                vc = self._get_chatterbox_vc()
                converted = vc.generate(audio=str(src_wav), target_voice_path=str(target_wav))
                samples = converted.squeeze(0).detach().cpu().numpy()
                sr = int(getattr(vc, "sr", 24000))

                final_bytes, ext = _encode_audio_bytes(samples, sr, fmt)
                output_url = _upload_audio_to_r2(final_bytes, user_id, job_id, ext)

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "completed",
                    "progressPercent": 100,
                    "stepMessage": "Voice conversion complete & uploaded to Cloudflare R2",
                    "outputUrl": output_url,
                },
            )
            return {"status": "completed", "outputUrl": output_url}

        except Exception as exc:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": "Voice conversion failed",
                    "errorMessage": str(exc)[:480],
                },
            )
            raise


@app.function(image=voice_image)
@modal.asgi_app()
def fastapi_app():
    from fastapi import FastAPI, Request

    web_app = FastAPI(title="WONDER VoiceEngine")

    @web_app.post("/voice_tts")
    async def handle_tts(request: Request):
        body = await request.json()
        call = VoiceEngine().synthesize_tts.spawn(body)
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/voice_clone")
    async def handle_clone(request: Request):
        body = await request.json()
        call = VoiceEngine().register_voice_clone.spawn(body)
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/voice_convert")
    async def handle_convert(request: Request):
        body = await request.json()
        call = VoiceEngine().convert_voice.spawn(body)
        return {"accepted": True, "runId": call.object_id}

    return web_app
