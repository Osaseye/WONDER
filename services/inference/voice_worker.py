"""
WONDER VoiceEngine v2 — Studio Acoustic Cloning, F5-TTS & Seed-VC on Modal T4 GPUs
Handles:
  - POST /voice_clone   (Studio EQ/loudnorm + smart <=11.5s speech window + pitch/SNR analysis + Whisper transcript -> R2)
  - POST /voice_tts     (F5-TTS reference-transcript flow-matching for exact accent/timbre cloning; Kokoro-82M for presets)
  - POST /voice_convert (Seed-VC 30-step Diffusion Transformer voice conversion with automatic F0 pitch-register matching)

Deploy:
  modal deploy services/inference/voice_worker.py
"""

import inspect
import io
import json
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
SEED_VC_DIR = "/opt/seed-vc"

# Lightweight router image for instant FastAPI cold starts
router_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]>=0.115.0"
)

# Dedicated TTS + Acoustic Cloning image (F5-TTS + Faster-Whisper + Edge-TTS + Librosa + Kokoro)
tts_clone_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("espeak-ng", "ffmpeg", "libsndfile1")
    .pip_install(
        "f5-tts>=1.0.0",
        "faster-whisper>=1.1.0",
        "edge-tts>=7.0.0",
        "kokoro>=0.9.4",
        "spacy>=3.8.0",
        "librosa>=0.10.2",
        "soundfile>=0.12.1",
        "numpy>=1.26.0",
        "boto3>=1.35.0",
        "httpx>=0.27.0",
    )
    .run_commands("python -m spacy download en_core_web_sm")
    .env({"HF_HOME": f"{WEIGHTS_DIR}/hf"})
)

# Dedicated Seed-VC image (isolated so Seed-VC dependencies never conflict with F5-TTS/Kokoro)
vc_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git", "libsndfile1")
    .pip_install(
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "soundfile>=0.12.1",
        "numpy>=1.26.0",
    )
    .run_commands(
        f"git clone --depth 1 https://github.com/Plachtaa/seed-vc.git {SEED_VC_DIR}",
        f"pip install -r {SEED_VC_DIR}/requirements.txt",
    )
    .env({"HF_HOME": f"{WEIGHTS_DIR}/hf"})
)

# Map WONDER 5 global default voices (+ legacy IDs) to authentic neural voices & Kokoro fallbacks
EDGE_VOICE_PRESET_MAP: dict[str, str] = {
    "tunde-ng": "en-NG-AbeoNeural",       # Nigerian · Male
    "clara-us": "en-US-AvaNeural",        # American · Female
    "oliver-uk": "en-GB-RyanNeural",      # British · Male
    "zuri-za": "en-ZA-LeahNeural",        # South African · Female
    "isla-au": "en-AU-NatashaNeural",     # Australian · Female
    # Legacy preset compatibility
    "amara-ng": "en-NG-EzinneNeural",
    "kemi-pidgin": "en-NG-EzinneNeural",
    "david-uk": "en-GB-RyanNeural",
    "chidi-ng": "en-NG-AbeoNeural",
    "zainab-ng": "en-NG-EzinneNeural",
    "kofi-gh": "en-KE-chilembaNeural",
    "sade-uk": "en-GB-SoniaNeural",
}

VOICE_PRESET_MAP: dict[str, str] = {
    "tunde-ng": "am_michael",
    "clara-us": "af_heart",
    "oliver-uk": "bm_george",
    "zuri-za": "bf_emma",
    "isla-au": "af_nicole",
    # Legacy preset compatibility
    "amara-ng": "af_heart",
    "kemi-pidgin": "af_bella",
    "chidi-ng": "am_fenrir",
    "zainab-ng": "af_bella",
    "david-uk": "bm_george",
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


def _put_r2_bytes(data: bytes, key: str, content_type: str) -> str:
    bucket = os.environ.get("R2_BUCKET", "wonder-media")
    s3 = _get_r2_client()
    s3.put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type)
    public_base = os.environ.get("R2_PUBLIC_BASE_URL")
    if public_base:
        return f"{public_base.rstrip('/')}/{key}"
    return s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": bucket, "Key": key},
        ExpiresIn=86400,
    )


def _upload_audio_to_r2(
    audio_bytes: bytes,
    user_id: str,
    job_id: str,
    ext: str,
    key_override: str | None = None,
) -> str:
    key = key_override or f"users/{user_id}/voice/renders/{int(time.time())}-{job_id}.{ext}"
    content_type = "audio/mpeg" if ext == "mp3" else "audio/wav"
    return _put_r2_bytes(audio_bytes, key, content_type)


def _condition_studio_wav(raw_path: Path, out_wav: Path, max_seconds: int = 60) -> Path:
    """Convert raw audio to clean 24kHz mono 16-bit PCM WAV with gentle studio EQ & loudness."""
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(raw_path),
            "-t",
            str(max_seconds),
            "-ac",
            "1",
            "-ar",
            "24000",
            "-c:a",
            "pcm_s16le",
            "-af",
            "highpass=f=70,lowpass=f=11500,loudnorm=I=-16:TP=-1.5:LRA=11",
            str(out_wav),
        ],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    return out_wav


def _encode_audio_bytes(samples, sample_rate: int, fmt: str) -> tuple[bytes, str]:
    """Encode float/PCM waveform samples into studio 48kHz WAV or 320kbps MP3 bytes."""
    import numpy as np
    import soundfile as sf

    arr = np.asarray(samples, dtype=np.float32).squeeze()
    peak = float(np.max(np.abs(arr))) if arr.size > 0 else 0.0
    if peak > 0.98:
        arr = arr * (0.95 / peak)

    # Apply tiny 15ms fade-in to prevent any synthesis start click
    fade_len = min(int(sample_rate * 0.015), arr.size // 4)
    if fade_len > 1:
        arr[:fade_len] *= np.linspace(0.0, 1.0, fade_len, dtype=np.float32)

    wav_buf = io.BytesIO()
    sf.write(wav_buf, arr, sample_rate, format="WAV", subtype="PCM_16")
    wav_bytes = wav_buf.getvalue()

    if "MP3" in fmt.upper():
        proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "wav",
                "-i",
                "pipe:0",
                "-ar",
                "48000",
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

    # Upsample cleanly to 48kHz WAV master
    proc = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "wav",
            "-i",
            "pipe:0",
            "-ar",
            "48000",
            "-ac",
            "1",
            "-c:a",
            "pcm_s16le",
            "-f",
            "wav",
            "pipe:1",
        ],
        input=wav_bytes,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    return proc.stdout, "wav"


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
    image=tts_clone_image,
    gpu="T4",
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    scaledown_window=180,
    timeout=600,
)
class VoiceEngine:
    @modal.enter()
    def load_models(self):
        from kokoro import KPipeline

        self.pipeline_a = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")
        self.pipeline_b = KPipeline(lang_code="b", repo_id="hexgrad/Kokoro-82M")
        self._f5_tts = None
        self._whisper = None

    def _get_f5_tts(self):
        if self._f5_tts is None:
            import torch
            from f5_tts.api import F5TTS

            device = "cuda" if torch.cuda.is_available() else "cpu"
            self._f5_tts = F5TTS(model="F5TTS_v1_Base", device=device)
            weights_vol.commit()
        return self._f5_tts

    def _get_whisper(self):
        if self._whisper is None:
            from faster_whisper import WhisperModel

            # Run CTranslate2 int8 on multi-core CPU to avoid CUDA 12/13 libcublas.so.12 dlopen conflicts
            self._whisper = WhisperModel(
                "base.en",
                device="cpu",
                compute_type="int8",
                cpu_threads=4,
            )
            weights_vol.commit()
        return self._whisper

    def _run_preset_tts(
        self,
        script: str,
        voice_id: str,
        speed: float,
        expressiveness: float = 50.0,
    ):
        import asyncio
        import numpy as np
        import soundfile as sf

        edge_voice = EDGE_VOICE_PRESET_MAP.get(voice_id)
        if edge_voice:
            try:
                import edge_tts

                rate_pct = int(round((speed - 1.0) * 100))
                rate_str = f"{rate_pct:+d}%"
                pitch_hz = int(round((expressiveness - 50.0) * 0.08))
                pitch_str = f"{pitch_hz:+d}Hz"

                with tempfile.TemporaryDirectory() as etmp:
                    etmp_path = Path(etmp)
                    mp3_path = etmp_path / "edge_out.mp3"
                    wav_path = etmp_path / "edge_out.wav"

                    async def _save_edge():
                        comm = edge_tts.Communicate(
                            text=script,
                            voice=edge_voice,
                            rate=rate_str,
                            pitch=pitch_str,
                        )
                        await comm.save(str(mp3_path))

                    asyncio.run(_save_edge())
                    if mp3_path.exists() and mp3_path.stat().st_size > 256:
                        subprocess.run(
                            [
                                "ffmpeg",
                                "-y",
                                "-i",
                                str(mp3_path),
                                "-ac",
                                "1",
                                "-ar",
                                "24000",
                                "-c:a",
                                "pcm_s16le",
                                str(wav_path),
                            ],
                            check=True,
                            stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE,
                        )
                        samples, sr = sf.read(str(wav_path), dtype="float32")
                        if samples.size > 240:
                            return samples, int(sr), edge_voice
            except Exception as exc:
                print(f"[WONDER VoiceEngine] Edge-TTS fallback to Kokoro ({voice_id}): {exc}")

        kokoro_voice = VOICE_PRESET_MAP.get(voice_id, "af_heart")
        pipe = self.pipeline_b if kokoro_voice.startswith("b") else self.pipeline_a
        chunks = [audio for _, _, audio in pipe(script, voice=kokoro_voice, speed=speed)]
        if not chunks:
            raise RuntimeError("No audio frames were generated for the provided script.")
        return np.concatenate(chunks), 24000, kokoro_voice

    def _analyze_and_build_profile(
        self,
        raw_path: Path,
        tmp: Path,
        user_id: str,
        profile_id: str,
    ) -> tuple[Path, dict[str, Any], str]:
        """
        1. Condition audio (70Hz-11.5kHz studio filter + -16 LUFS loudnorm).
        2. Select highest-clarity <=11.2s natural speech window for F5-TTS (snapped to pauses)
           plus <=24s speech window for Seed-VC.
        3. Measure fundamental pitch (Hz) & SNR clarity score via librosa.
        4. Transcribe exact verbatim ref_text via Faster-Whisper.
        5. Persist .wav, _vc.wav, and .json sidecar to Cloudflare R2.
        """
        import librosa
        import numpy as np
        import soundfile as sf

        full_wav = _condition_studio_wav(raw_path, tmp / "conditioned_full.wav", max_seconds=60)
        y, sr = sf.read(str(full_wav), dtype="float32")
        if y.ndim > 1:
            y = np.mean(y, axis=1)

        if y.size < int(sr * 1.5):
            raise RuntimeError(
                "Voice sample is too short (<1.5s). Please record at least 10-20 seconds of clear speech."
            )

        intervals = librosa.effects.split(y, top_db=30)
        if len(intervals) > 0:
            trim_start = max(0, int(intervals[0][0]) - int(0.12 * sr))
            trim_end = min(len(y), int(intervals[-1][1]) + int(0.18 * sr))
            y_trimmed = y[trim_start:trim_end]
        else:
            y_trimmed = y

        # Save <=24s rich reference for Seed-VC voice conversion
        vc_max = int(24.0 * sr)
        y_vc = y_trimmed[:vc_max] if len(y_trimmed) > vc_max else y_trimmed
        vc_wav_path = tmp / "profile_vc.wav"
        sf.write(str(vc_wav_path), y_vc, sr, format="WAV", subtype="PCM_16")

        # Select optimal <=11.2s continuous speech window for F5-TTS (snap to pause boundary)
        f5_target_samples = int(11.2 * sr)
        if len(y_trimmed) <= f5_target_samples:
            y_f5 = y_trimmed
        else:
            sub_intervals = librosa.effects.split(y_trimmed, top_db=28)
            best_score = -1.0
            best_slice = y_trimmed[:f5_target_samples]

            # Evaluate candidate windows starting at speech interval boundaries
            starts = [int(iv[0]) for iv in sub_intervals if int(iv[0]) + int(5.0 * sr) < len(y_trimmed)]
            if not starts:
                starts = [0]

            for s_idx in starts[:12]:
                max_end = min(len(y_trimmed), s_idx + f5_target_samples)
                # Snap end to the last interval end <= max_end so we never cut mid-word
                valid_ends = [int(iv[1]) for iv in sub_intervals if s_idx + int(4.5 * sr) <= int(iv[1]) <= max_end]
                e_idx = valid_ends[-1] if valid_ends else max_end
                e_idx = min(len(y_trimmed), e_idx + int(0.12 * sr))
                candidate = y_trimmed[s_idx:e_idx]
                rms = float(np.sqrt(np.mean(candidate**2)) + 1e-8)
                dur_bonus = min(1.0, (len(candidate) / sr) / 9.5)
                score = rms * dur_bonus
                if score > best_score:
                    best_score = score
                    best_slice = candidate

            y_f5 = best_slice

        # Add 120ms gentle trailing silence so F5-TTS cleanly separates prompt from generation
        pad = np.zeros(int(0.12 * sr), dtype=np.float32)
        y_f5_padded = np.concatenate([y_f5, pad])
        f5_wav_path = tmp / "profile_f5.wav"
        sf.write(str(f5_wav_path), y_f5_padded, sr, format="WAV", subtype="PCM_16")

        # Acoustic pitch (F0) & clarity analysis
        try:
            f0 = librosa.yin(y_f5, fmin=65, fmax=380, sr=sr)
            frame_rms = librosa.feature.rms(y=y_f5)[0]
            min_len = min(len(f0), len(frame_rms))
            rms_thresh = float(np.percentile(frame_rms[:min_len], 40))
            voiced = f0[:min_len][(frame_rms[:min_len] >= rms_thresh) & (f0[:min_len] > 68) & (f0[:min_len] < 360)]
            median_hz = int(round(float(np.median(voiced)))) if voiced.size > 4 else 145
        except Exception:
            median_hz = 145

        if median_hz < 135:
            register_label = "Deep Baritone"
        elif median_hz < 175:
            register_label = "Warm Tenor"
        elif median_hz < 220:
            register_label = "Rich Alto"
        else:
            register_label = "Bright Soprano"

        frame_energies = librosa.feature.rms(y=y_f5)[0]
        if frame_energies.size > 4:
            signal_p90 = float(np.percentile(frame_energies, 90)) + 1e-7
            noise_p10 = float(np.percentile(frame_energies, 10)) + 1e-7
            snr_db = 20.0 * float(np.log10(signal_p90 / noise_p10))
            clarity_score = int(max(76, min(99, round(68 + snr_db * 0.9))))
        else:
            clarity_score = 90

        # Verbatim Whisper transcription of exact F5 reference clip
        whisper = self._get_whisper()
        segments, _ = whisper.transcribe(str(f5_wav_path), beam_size=5, language="en")
        ref_text = " ".join(seg.text.strip() for seg in segments).strip()
        if not ref_text:
            ref_text = "Good morning from Lagos, welcome to my studio voice on WONDER."
        elif ref_text[-1] not in ".!?":
            ref_text += "."

        meta = {
            "version": 2,
            "refText": ref_text,
            "medianPitchHz": median_hz,
            "registerLabel": register_label,
            "clarityScore": clarity_score,
            "durationSec": round(len(y_f5) / sr, 1),
        }

        base_prefix = f"users/{user_id}/voice/profiles/{profile_id}"
        output_url = _put_r2_bytes(f5_wav_path.read_bytes(), f"{base_prefix}.wav", "audio/wav")
        _put_r2_bytes(vc_wav_path.read_bytes(), f"{base_prefix}_vc.wav", "audio/wav")
        _put_r2_bytes(
            json.dumps(meta).encode("utf-8"),
            f"{base_prefix}.json",
            "application/json",
        )

        return f5_wav_path, meta, output_url

    def _load_or_upgrade_f5_profile(
        self,
        user_id: str,
        voice_id: str,
        reference_r2_key: str,
        tmp: Path,
    ) -> tuple[Path, str]:
        base_prefix = f"users/{user_id}/voice/profiles/{voice_id}"
        f5_wav = tmp / "cached_f5.wav"
        meta_file = tmp / "cached_meta.json"

        try:
            _download_r2_key(f"{base_prefix}.json", meta_file)
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            if meta.get("version") == 2 and meta.get("refText"):
                _download_r2_key(f"{base_prefix}.wav", f5_wav)
                return f5_wav, str(meta["refText"])
        except Exception:
            pass

        # Automatically upgrade v1 / unanalyzed voice clone to v2 profile
        raw_path = _download_r2_key(reference_r2_key, tmp / "raw_upgrade_ref")
        upgraded_wav, meta, _ = self._analyze_and_build_profile(raw_path, tmp, user_id, voice_id)
        return upgraded_wav, str(meta.get("refText", ""))

    @modal.method()
    def ensure_preset_reference_r2(self, voice_id: str) -> str:
        """Ensure a clean 6s preset reference WAV exists in R2 for Seed-VC preset conversions."""
        import soundfile as sf

        r2_key = f"presets/voices/{voice_id}.wav"
        s3 = _get_r2_client()
        bucket = os.environ.get("R2_BUCKET", "wonder-media")
        try:
            s3.head_object(Bucket=bucket, Key=r2_key)
            return r2_key
        except Exception:
            pass

        samples, sr, _ = self._run_preset_tts(
            "Good morning from WONDER studio. Clear, natural reference speech for voice conversion.",
            voice_id,
            1.0,
        )
        buf = io.BytesIO()
        sf.write(buf, samples, sr, format="WAV", subtype="PCM_16")
        _put_r2_bytes(buf.getvalue(), r2_key, "audio/wav")
        return r2_key

    @modal.method()
    def register_voice_clone(self, job: dict[str, Any]) -> dict[str, Any]:
        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        reference_key = data.get("referenceR2Key")
        profile_id = str(data.get("voiceProfileId") or job_id)

        try:
            if not reference_key:
                raise RuntimeError("Missing referenceR2Key for voice cloning")

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 35,
                    "stepMessage": "Analyzing vocal pitch, clarity & transcribing reference on T4 GPU",
                },
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                raw_path = _download_r2_key(str(reference_key), tmp / "raw_ref")
                _, meta, output_url = self._analyze_and_build_profile(
                    raw_path, tmp, user_id, profile_id
                )

            summary = (
                f"Voice analyzed: {meta['medianPitchHz']} Hz ({meta['registerLabel']}) "
                f"· {meta['clarityScore']}% Clarity"
            )
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "completed",
                    "progressPercent": 100,
                    "stepMessage": summary,
                    "outputUrl": output_url,
                },
            )
            return {"status": "completed", "outputUrl": output_url, "analysis": meta}

        except Exception as exc:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": "Voice clone analysis failed",
                    "errorMessage": str(exc)[:480],
                },
            )
            raise

    @modal.method()
    def synthesize_tts(self, job: dict[str, Any]) -> dict[str, Any]:
        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        script = str(data.get("script", "")).strip()
        voice_id = str(data.get("voiceId", "tunde-ng"))
        speed = float(max(0.75, min(1.3, float(data.get("speed", 1.0)))))
        stability = float(data.get("stability", 88))
        expressiveness = float(data.get("expressiveness", 50))
        fmt = str(data.get("format", "WAV 48kHz"))
        reference_r2_key = data.get("referenceR2Key")

        try:
            is_cloned_voice = bool(reference_r2_key)
            if is_cloned_voice:
                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 35,
                        "stepMessage": "Matching vocal timbre & accent with F5-TTS on T4 GPU",
                    },
                )
                with tempfile.TemporaryDirectory() as tmpdir:
                    tmp = Path(tmpdir)
                    ref_wav, ref_text = self._load_or_upgrade_f5_profile(
                        user_id, voice_id, str(reference_r2_key), tmp
                    )
                    f5 = self._get_f5_tts()
                    cfg_strength = round(1.6 + (stability / 100.0) * 1.1, 2)
                    sway_coef = round(-1.0 + ((expressiveness - 50.0) / 100.0) * 0.4, 2)

                    infer_kwargs: dict[str, Any] = {
                        "ref_file": str(ref_wav),
                        "ref_text": ref_text,
                        "gen_text": script,
                        "nfe_step": 32,
                        "cfg_strength": cfg_strength,
                        "speed": speed,
                    }
                    sig_params = inspect.signature(f5.infer).parameters
                    if "sway_sampling_coef" in sig_params:
                        infer_kwargs["sway_sampling_coef"] = sway_coef
                    if "cross_fade_duration" in sig_params:
                        infer_kwargs["cross_fade_duration"] = 0.15

                    wav_out, sample_rate, _ = f5.infer(**infer_kwargs)
                    samples = wav_out
            else:
                preset_label = EDGE_VOICE_PRESET_MAP.get(
                    voice_id, VOICE_PRESET_MAP.get(voice_id, "af_heart")
                )
                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 35,
                        "stepMessage": f"Synthesizing studio voice ({preset_label})",
                    },
                )
                samples, sample_rate, _ = self._run_preset_tts(
                    script, voice_id, speed, expressiveness
                )

            final_bytes, ext = _encode_audio_bytes(samples, int(sample_rate), fmt)
            output_url = _upload_audio_to_r2(final_bytes, user_id, job_id, ext)

            done_msg = (
                "Cloned voice rendered with F5-TTS flow-matching on T4 GPU"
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


@app.function(
    image=vc_image,
    gpu="T4",
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    scaledown_window=120,
    timeout=600,
)
def run_seed_vc(job: dict[str, Any]) -> dict[str, Any]:
    """
    Zero-shot Diffusion Transformer voice conversion (Seed-VC) with automatic F0 pitch-register alignment.
    """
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
                "progressPercent": 25,
                "stepMessage": "Conditioning source vocal & target reference on T4 GPU",
            },
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            src_raw = _download_r2_key(str(source_key), tmp / "src_raw")
            src_wav = _condition_studio_wav(src_raw, tmp / "src_clean.wav", max_seconds=90)

            target_wav = tmp / "target_clean.wav"
            if target_ref_key:
                vc_profile_key = f"users/{user_id}/voice/profiles/{target_voice_id}_vc.wav"
                base_profile_key = f"users/{user_id}/voice/profiles/{target_voice_id}.wav"
                loaded = False
                for candidate_key in (vc_profile_key, base_profile_key):
                    try:
                        _download_r2_key(candidate_key, target_wav)
                        loaded = True
                        break
                    except Exception:
                        continue
                if not loaded:
                    raw_t = _download_r2_key(str(target_ref_key), tmp / "target_raw")
                    _condition_studio_wav(raw_t, target_wav, max_seconds=25)
            else:
                preset_key = VoiceEngine().ensure_preset_reference_r2.remote(target_voice_id)
                _download_r2_key(preset_key, target_wav)

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 60,
                    "stepMessage": "Running 30-step Seed-VC diffusion & pitch alignment on T4 GPU",
                },
            )

            out_dir = tmp / "seed_vc_out"
            out_dir.mkdir(parents=True, exist_ok=True)
            cmd = [
                "python",
                "inference.py",
                "--source",
                str(src_wav),
                "--target",
                str(target_wav),
                "--output",
                str(out_dir),
                "--diffusion-steps",
                "30",
                "--length-adjust",
                "1.0",
                "--inference-cfg-rate",
                "0.75",
                "--f0-condition",
                "False",
                "--auto-f0-adjust",
                "True",
                "--fp16",
                "True",
            ]
            proc = subprocess.run(
                cmd,
                cwd=SEED_VC_DIR,
                capture_output=True,
                text=True,
            )
            wav_outputs = sorted(out_dir.glob("*.wav"))
            if proc.returncode != 0 or not wav_outputs:
                err_tail = (proc.stderr or proc.stdout)[-420:]
                raise RuntimeError(f"Seed-VC conversion failed: {err_tail}")

            weights_vol.commit()
            samples, sr = sf.read(str(wav_outputs[0]), dtype="float32")
            final_bytes, ext = _encode_audio_bytes(samples, int(sr), fmt)
            output_url = _upload_audio_to_r2(final_bytes, user_id, job_id, ext)

        _notify_webhook(
            webhook_url,
            webhook_secret,
            {
                "status": "completed",
                "progressPercent": 100,
                "stepMessage": "Voice converted with Seed-VC & uploaded to Cloudflare R2",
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


@app.function(image=router_image)
@modal.asgi_app()
def fastapi_app():
    from fastapi import FastAPI, Request

    web_app = FastAPI(title="WONDER VoiceEngine v2")

    @web_app.post("/voice_tts")
    async def handle_tts(request: Request):
        body = await request.json()
        call = await VoiceEngine().synthesize_tts.spawn.aio(body)
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/voice_clone")
    async def handle_clone(request: Request):
        body = await request.json()
        call = await VoiceEngine().register_voice_clone.spawn.aio(body)
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/voice_convert")
    async def handle_convert(request: Request):
        body = await request.json()
        call = await run_seed_vc.spawn.aio(body)
        return {"accepted": True, "runId": call.object_id}

    return web_app
