"""
WONDER CreateEngine v2 — Serverless Multi-Lane EDL Compositor, Auto-Captions & AI Mouth-Sync on Modal
Handles:
  - POST /auto_captions      (Synchronous 1-Click Faster-Whisper CPU int8 editorial captions)
  - POST /create_export      (Full EDL V1/V2 trim, Cutaway/PiP, A1/A2 mix + auto-ducking, ASS burned captions -> R2)
  - POST /mouth_sync         (T4 GPU LatentSync-1.5 audio-to-mouth alignment -> MP4 -> R2)
  - POST /create_mouth_sync  (Alias for POST /mouth_sync)

Deploy:
  modal deploy services/inference/create_worker.py
"""

import json
import os
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import modal

app = modal.App("wonder-create-engine")

weights_vol = modal.Volume.from_name("wonder-model-weights", create_if_missing=True)
WEIGHTS_DIR = "/weights"
LATENTSYNC_DIR = "/opt/LatentSync"

# Lightweight router image for instant ASGI HTTP cold starts
router_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]>=0.115.0"
)

# Base LatentSync + FFmpeg image (preserves mediapipe + protobuf<4 compatibility for T4 lip-sync)
latentsync_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git", "libgl1", "libglib2.0-0", "libsm6", "libxext6")
    .pip_install(
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "fastapi[standard]>=0.115.0",
    )
    .run_commands(
        f"git clone --depth 1 https://github.com/bytedance/LatentSync.git {LATENTSYNC_DIR}",
        f"pip install -r {LATENTSYNC_DIR}/requirements.txt",
    )
    .env({"HF_HOME": f"{WEIGHTS_DIR}/hf", "PYTHONPATH": LATENTSYNC_DIR})
)

# Full compositor + Whisper + ASS subtitle image
create_image = (
    latentsync_image
    .apt_install("fonts-dejavu-core", "libass9", "fontconfig")
    .pip_install("faster-whisper>=1.1.0")
    .run_commands("fc-cache -fv")
    .env({"HF_HOME": f"{WEIGHTS_DIR}/hf", "PYTHONPATH": LATENTSYNC_DIR})
)

RESOLUTION_MAP: dict[tuple[str, str], tuple[int, int]] = {
    ("16:9", "1080p"): (1920, 1080),
    ("16:9", "4K"): (3840, 2160),
    ("9:16", "1080p"): (1080, 1920),
    ("9:16", "4K"): (2160, 3840),
    ("1:1", "1080p"): (1080, 1080),
    ("1:1", "4K"): (2160, 2160),
}

_WHISPER_MODEL: Any = None


def _get_whisper_model():
    """Load Faster-Whisper base.en on CPU int8 to avoid CUDA libcublas.so.12 conflicts."""
    global _WHISPER_MODEL
    if _WHISPER_MODEL is None:
        from faster_whisper import WhisperModel

        os.makedirs(f"{WEIGHTS_DIR}/hf", exist_ok=True)
        _WHISPER_MODEL = WhisperModel(
            "base.en",
            device="cpu",
            compute_type="int8",
            cpu_threads=4,
            download_root=f"{WEIGHTS_DIR}/hf",
        )
        try:
            weights_vol.commit()
        except Exception as exc:
            print(f"[WONDER CreateEngine] Volume commit note: {exc}")
    return _WHISPER_MODEL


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


def _resolve_media_to_path(
    item_r2_key: str | None,
    item_url: str | None,
    dest_path: Path,
) -> Path | None:
    """
    Download media from either a Cloudflare R2 key OR an http(s) URL (presigned R2 / CDN).
    Returns dest_path on success, or None when neither a valid R2 key nor http(s) URL is given.
    """
    import httpx

    key = str(item_r2_key or "").strip()
    url = str(item_url or "").strip()

    if key.startswith(("http://", "https://")) and not url:
        url = key
        key = ""

    if key:
        try:
            _download_r2_key(key, dest_path)
            if dest_path.exists() and dest_path.stat().st_size > 0:
                return dest_path
        except Exception as exc:
            if not url.startswith(("http://", "https://")):
                raise RuntimeError(f"Failed to download R2 key '{key}': {exc}") from exc
            print(f"[WONDER CreateEngine] R2 key '{key}' fallback to URL ({exc})")

    if url.startswith(("http://", "https://")):
        with httpx.Client(timeout=90.0, follow_redirects=True) as client:
            with client.stream("GET", url) as resp:
                resp.raise_for_status()
                with open(dest_path, "wb") as out_f:
                    for chunk in resp.iter_bytes(chunk_size=65536):
                        if chunk:
                            out_f.write(chunk)
        if dest_path.exists() and dest_path.stat().st_size > 0:
            return dest_path

    return None


def _upload_video_to_r2(
    local_path: Path,
    user_id: str,
    job_id: str,
    prefix: str,
    key_override: str | None = None,
) -> str:
    bucket = os.environ.get("R2_BUCKET", "wonder-media")
    key = key_override or f"users/{user_id}/create/{prefix}/{int(time.time())}-{job_id}.mp4"
    s3 = _get_r2_client()
    s3.upload_file(
        str(local_path),
        bucket,
        key,
        ExtraArgs={"ContentType": "video/mp4"},
    )
    public_base = os.environ.get("R2_PUBLIC_BASE_URL")
    if public_base:
        return f"{public_base.rstrip('/')}/{key}"
    return s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": bucket, "Key": key},
        ExpiresIn=86400,
    )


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
        print(f"[WONDER CreateEngine] Webhook warning: {exc}")


def _run_ffmpeg(cmd: list[str], cwd: Path | None = None) -> None:
    proc = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "")[-600:]
        raise RuntimeError(f"FFmpeg command failed ({proc.returncode}): {tail}")


def _probe_output_metadata(
    path: Path,
    *,
    provider: str = "ffmpeg",
    actualMode: str | None = None,
    actualSpeaker: str | None = None,
) -> dict[str, Any]:
    """Probe a finished media file via ffprobe and return measured metadata.

    Raises RuntimeError on missing, empty, corrupt, or streamless files.
    """
    media_path = Path(path)
    if not media_path.exists() or not media_path.is_file():
        raise RuntimeError(f"Output media file is missing: {media_path.name}")
    size_bytes = media_path.stat().st_size
    if size_bytes <= 0:
        raise RuntimeError(f"Output media file is empty: {media_path.name}")

    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,sample_rate,duration:stream_tags=rotate:side_data_list",
            "-of",
            "json",
            str(media_path),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()[:300]
        raise RuntimeError(
            f"Unable to probe output media ({media_path.name}): {err or f'ffprobe rc={proc.returncode}'}"
        )

    try:
        parsed = json.loads(proc.stdout or "{}")
    except Exception as exc:
        raise RuntimeError(f"Invalid ffprobe JSON for {media_path.name}: {exc}") from exc

    streams = parsed.get("streams") or []
    if not streams:
        raise RuntimeError(f"Output media has no streams: {media_path.name}")

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if video_stream is None and audio_stream is None:
        raise RuntimeError(f"Output media has no audio or video streams: {media_path.name}")

    width: int | None = None
    height: int | None = None
    fps: float | None = None
    if video_stream is not None:
        raw_w = video_stream.get("width")
        raw_h = video_stream.get("height")
        if raw_w and raw_h:
            width = int(raw_w)
            height = int(raw_h)
            rot = int((video_stream.get("tags") or {}).get("rotate") or 0)
            for sd in video_stream.get("side_data_list") or []:
                if "rotation" in sd:
                    rot = int(sd["rotation"])
            if abs(rot) in (90, 270):
                width, height = height, width
        rate_str = str(
            video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate") or ""
        ).strip()
        if "/" in rate_str:
            num_s, den_s = rate_str.split("/", 1)
            try:
                num, den = float(num_s), float(den_s)
                if den > 0 and num > 0:
                    fps = round(num / den, 3)
            except ValueError:
                pass
        elif rate_str:
            try:
                val = float(rate_str)
                if val > 0:
                    fps = round(val, 3)
            except ValueError:
                pass

    sample_rate: int | None = None
    if audio_stream is not None and audio_stream.get("sample_rate") is not None:
        try:
            sr_val = int(audio_stream["sample_rate"])
            if sr_val > 0:
                sample_rate = sr_val
        except (TypeError, ValueError):
            pass

    raw_dur = (
        (parsed.get("format") or {}).get("duration")
        or (video_stream or {}).get("duration")
        or (audio_stream or {}).get("duration")
    )
    try:
        duration_sec = round(float(raw_dur), 3) if raw_dur is not None else 0.0
    except (TypeError, ValueError):
        duration_sec = 0.0
    if duration_sec <= 0.0:
        raise RuntimeError(f"Output media has invalid duration ({duration_sec}s): {media_path.name}")

    codec_src = video_stream if video_stream is not None else audio_stream
    codec = str((codec_src or {}).get("codec_name") or "").strip() or None

    return {
        "durationSec": duration_sec,
        "width": width,
        "height": height,
        "fps": fps,
        "sampleRate": sample_rate,
        "hasAudio": audio_stream is not None,
        "hasVideo": video_stream is not None,
        "codec": codec,
        "actualSpeaker": actualSpeaker,
        "actualMode": actualMode,
        "provider": provider,
        "sizeBytes": size_bytes,
    }


def _probe_media_info(path: Path) -> dict[str, Any]:
    """Return {'duration': float, 'has_video': bool, 'has_audio': bool} via ffprobe."""
    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type",
            "-of",
            "json",
            str(path),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    if proc.returncode != 0:
        return {"duration": 0.0, "has_video": False, "has_audio": False}
    try:
        parsed = json.loads(proc.stdout or "{}")
    except Exception:
        return {"duration": 0.0, "has_video": False, "has_audio": False}

    streams = parsed.get("streams") or []
    has_video = any(s.get("codec_type") == "video" for s in streams)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    raw_dur = (parsed.get("format") or {}).get("duration")
    try:
        duration = max(0.0, float(raw_dur)) if raw_dur is not None else 0.0
    except (TypeError, ValueError):
        duration = 0.0
    return {"duration": duration, "has_video": has_video, "has_audio": has_audio}


def _normalize_volume(raw_vol: Any, default: float = 1.0) -> float:
    try:
        vol = float(raw_vol)
    except (TypeError, ValueError):
        return default
    if vol < 0.0:
        return 0.0
    # Support both normalized [0..1.5] and percentage [0..100] payloads gracefully
    if vol > 2.5:
        vol = vol / 100.0
    return min(vol, 2.5)


def _resolve_v1_master_volume(
    edl: dict[str, Any],
    data: dict[str, Any] | None = None,
) -> float:
    """
    Standardize on `v1MasterVolume`. Read legacy `v1Volume` ONLY when `v1MasterVolume`
    is absent (missing or None). Preserve explicit 0 and mute.
    """
    root = data if isinstance(data, dict) else {}
    if bool(edl.get("muteV1Audio") or root.get("muteV1Audio") or False):
        return 0.0
    if "v1MasterVolume" in edl and edl.get("v1MasterVolume") is not None:
        return _normalize_volume(edl.get("v1MasterVolume"), default=1.0)
    if "v1MasterVolume" in root and root.get("v1MasterVolume") is not None:
        return _normalize_volume(root.get("v1MasterVolume"), default=1.0)
    if "v1Volume" in edl and edl.get("v1Volume") is not None:
        return _normalize_volume(edl.get("v1Volume"), default=1.0)
    if "v1Volume" in root and root.get("v1Volume") is not None:
        return _normalize_volume(root.get("v1Volume"), default=1.0)
    return 1.0


def _extract_16k_mono_wav(source_path: Path, wav_out: Path) -> bool:
    """Extract 16kHz mono PCM WAV for Faster-Whisper. Returns False if source has no audio."""
    info = _probe_media_info(source_path)
    if not info["has_audio"]:
        return False
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(wav_out),
        ]
    )
    return wav_out.exists() and wav_out.stat().st_size > 44


def _transcribe_wav_to_captions(wav_path: Path) -> list[dict[str, Any]]:
    """
    Transcribe 16kHz WAV with Faster-Whisper (CPU int8, word_timestamps=True) and group words
    into punchy CapCut-style 3-6 word editorial phrases (<= 38 chars or pause > 0.45s).
    """
    model = _get_whisper_model()
    try:
        segments_iter, _ = model.transcribe(
            str(wav_path),
            beam_size=3,
            word_timestamps=True,
            vad_filter=True,
        )
        segments = list(segments_iter)
    except Exception:
        segments_iter, _ = model.transcribe(
            str(wav_path),
            beam_size=3,
            word_timestamps=True,
            vad_filter=False,
        )
        segments = list(segments_iter)

    words: list[tuple[float, float, str]] = []
    for seg in segments:
        seg_words = getattr(seg, "words", None) or []
        if seg_words:
            for w in seg_words:
                token = str(getattr(w, "word", "") or "").strip()
                if not token:
                    continue
                w_start = max(0.0, float(getattr(w, "start", seg.start) or 0.0))
                w_end = max(w_start + 0.08, float(getattr(w, "end", w_start + 0.2) or (w_start + 0.2)))
                words.append((w_start, w_end, token))
        else:
            tokens = str(getattr(seg, "text", "") or "").strip().split()
            if not tokens:
                continue
            s_start = max(0.0, float(seg.start or 0.0))
            s_end = max(s_start + 0.25, float(seg.end or (s_start + 1.0)))
            step = (s_end - s_start) / len(tokens)
            for idx, tok in enumerate(tokens):
                words.append((s_start + idx * step, s_start + (idx + 1) * step, tok))

    if not words:
        return []

    phrases: list[list[tuple[float, float, str]]] = []
    current: list[tuple[float, float, str]] = []

    for w_start, w_end, token in words:
        if current:
            prev_end = current[-1][1]
            prev_tok = current[-1][2]
            pause = w_start - prev_end
            candidate_text = " ".join([item[2] for item in current] + [token])
            sentence_break = len(current) >= 3 and prev_tok.endswith((".", "!", "?", ";", ":"))

            if (
                len(current) >= 6
                or len(candidate_text) > 38
                or pause > 0.45
                or sentence_break
            ):
                phrases.append(current)
                current = []

        current.append((w_start, w_end, token))

    if current:
        phrases.append(current)

    captions: list[dict[str, Any]] = []
    for idx, phrase in enumerate(phrases):
        text = " ".join(item[2] for item in phrase).strip()
        if not text:
            continue
        start_sec = round(max(0.0, phrase[0][0]), 2)
        end_sec = round(max(start_sec + 0.25, phrase[-1][1]), 2)
        if captions and start_sec < captions[-1]["endSec"]:
            captions[-1]["endSec"] = round(
                max(captions[-1]["startSec"] + 0.12, start_sec - 0.02),
                2,
            )
        captions.append(
            {
                "id": f"cap-{len(captions)}",
                "startSec": start_sec,
                "endSec": end_sec,
                "text": text,
            }
        )

    return captions


def _format_ass_time(seconds: float) -> str:
    sec = max(0.0, float(seconds))
    total_cs = int(round(sec * 100))
    cs = total_cs % 100
    total_s = total_cs // 100
    s = total_s % 60
    total_m = total_s // 60
    m = total_m % 60
    h = total_m // 60
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


COLOR_LOOK_FILTERS: dict[str, str] = {
    "warm": "colorbalance=rs=0.08:gs=0.02:bs=-0.06,eq=contrast=1.04:saturation=1.12",
    "mono": "hue=s=0,eq=contrast=1.18:brightness=0.02",
    "vivid": "eq=contrast=1.08:saturation=1.32",
    "cinematic": "colorbalance=rs=-0.03:gs=0.01:bs=0.05,eq=contrast=1.12:saturation=0.92",
}


def _clamp_playback_rate(raw_rate: Any) -> float:
    try:
        rate = float(raw_rate)
    except (TypeError, ValueError):
        return 1.0
    if rate != rate:
        return 1.0
    return max(0.5, min(2.0, rate))


def _clamp_zoom(raw_zoom: Any) -> float:
    try:
        zoom = float(raw_zoom)
    except (TypeError, ValueError):
        return 1.0
    if zoom != zoom:
        return 1.0
    return max(1.0, min(2.0, zoom))


def _clamp_pan_y(raw_pan_y: Any) -> float:
    try:
        pan_y = float(raw_pan_y)
    except (TypeError, ValueError):
        return 50.0
    if pan_y != pan_y:
        return 50.0
    return max(0.0, min(100.0, pan_y))


def _build_canvas_video_fc(
    in_label: str,
    out_label: str,
    width: int,
    height: int,
    fit_mode: str,
    zoom: float,
    pan_y: float,
    pre_filters: list[str],
    post_filters: list[str],
    tag_prefix: str = "cv",
) -> str:
    """Build an FFmpeg filter_complex segment for fit / blur / fill canvas framing."""
    mode = (fit_mode or "fit").lower()
    if mode == "blur":
        pre = ",".join(pre_filters)
        pre_chain = f"{pre}," if pre else ""
        post = ",".join(post_filters)
        post_chain = f",{post}" if post else ""
        return (
            f"{in_label}{pre_chain}split=2[{tag_prefix}_bg_in][{tag_prefix}_fg_in];"
            f"[{tag_prefix}_bg_in]scale={width}:{height}:force_original_aspect_ratio=increase,"
            f"crop={width}:{height},boxblur=20:2,setsar=1[{tag_prefix}_bg];"
            f"[{tag_prefix}_fg_in]scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"setsar=1[{tag_prefix}_fg];"
            f"[{tag_prefix}_bg][{tag_prefix}_fg]overlay=(W-w)/2:(H-h)/2{post_chain}{out_label}"
        )

    if mode == "fill":
        scaled_w = max(width, (int(round(width * zoom)) // 2) * 2)
        scaled_h = max(height, (int(round(height * zoom)) // 2) * 2)
        pan_frac = pan_y / 100.0
        frame_filter = (
            f"scale={scaled_w}:{scaled_h}:force_original_aspect_ratio=increase,"
            f"crop={width}:{height}:(iw-ow)/2:(ih-oh)*{pan_frac:.4f},setsar=1"
        )
    else:
        frame_filter = (
            f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1"
        )

    chain = ",".join(pre_filters + [frame_filter] + post_filters)
    return f"{in_label}{chain}{out_label}"


def _write_ass_subtitles(
    captions: list[dict[str, Any]],
    ass_path: Path,
    width: int,
    height: int,
    aspect: str,
    caption_style: str = "pill",
    caption_pos_y: float = 84.0,
) -> bool:
    """Write editorial DejaVu Sans .ass subtitles with style (pill/outline/minimal) and vertical positioning."""
    valid_cues: list[tuple[float, float, str]] = []
    for cue in captions:
        text = str(cue.get("text") or "").strip()
        if not text:
            continue
        try:
            start_s = max(0.0, float(cue.get("startSec", 0.0)))
            end_s = max(start_s + 0.15, float(cue.get("endSec", start_s + 1.2)))
        except (TypeError, ValueError):
            continue
        escaped = (
            text.replace("\r", "")
            .replace("\n", r"\N")
            .replace("{", "(")
            .replace("}", ")")
        )
        valid_cues.append((start_s, end_s, escaped))

    if not valid_cues:
        return False

    if aspect == "9:16":
        base_font_size = max(40, int(round(width * 0.055)))
        margin_h = max(64, int(round(width * 0.08)))
    elif aspect == "1:1":
        base_font_size = max(38, int(round(height * 0.052)))
        margin_h = max(64, int(round(width * 0.08)))
    else:
        base_font_size = max(38, int(round(height * 0.052)))
        margin_h = max(80, int(round(width * 0.08)))

    try:
        pos_y = max(10.0, min(90.0, float(caption_pos_y)))
    except (TypeError, ValueError):
        pos_y = 84.0

    if pos_y <= 30.0:
        alignment = 8
        margin_v = max(24, int(round(height * (pos_y / 100.0))))
    elif pos_y <= 65.0:
        alignment = 5
        margin_v = 0
    else:
        alignment = 2
        margin_v = max(24, int(round(height * ((100.0 - pos_y) / 100.0))))

    style_key = str(caption_style or "pill").lower()
    if style_key == "outline":
        font_size = max(38, int(round(base_font_size * 1.04)))
        bold = -1
        border_style = 1
        outline_px = max(4, int(round(font_size * 0.11)))
        shadow_px = max(2, int(round(font_size * 0.04)))
        outline_colour = "&H00000000"
        back_colour = "&H80000000"
    elif style_key == "minimal":
        font_size = max(30, int(round(base_font_size * 0.84)))
        bold = 0
        border_style = 1
        outline_px = 1
        shadow_px = max(2, int(round(font_size * 0.055)))
        outline_colour = "&H90000000"
        back_colour = "&H60000000"
    else:
        # "pill" (default): BorderStyle=3 opaque dark box
        font_size = base_font_size
        bold = -1
        border_style = 3
        outline_px = max(8, int(round(font_size * 0.22)))
        shadow_px = 0
        outline_colour = "&H330B0A0A"
        back_colour = "&H800B0A0A"

    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {width}",
        f"PlayResY: {height}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, "
        "Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Default,DejaVu Sans,{font_size},&H00FFFFFF,&H00FFFFFF,{outline_colour},{back_colour},"
        f"{bold},0,0,0,100,100,0,0,{border_style},{outline_px},{shadow_px},{alignment},{margin_h},{margin_h},{margin_v},1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    for start_s, end_s, escaped in valid_cues:
        lines.append(
            f"Dialogue: 0,{_format_ass_time(start_s)},{_format_ass_time(end_s)},Default,,0,0,0,,{escaped}"
        )

    ass_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return True


def _merge_intervals(
    intervals: list[tuple[float, float]],
    max_duration: float,
    gap_tolerance: float = 0.25,
) -> list[tuple[float, float]]:
    cleaned: list[tuple[float, float]] = []
    for s, e in sorted(intervals, key=lambda x: x[0]):
        s_clamped = max(0.0, s - 0.06)
        e_clamped = min(max_duration, e + 0.10)
        if e_clamped <= s_clamped + 0.05:
            continue
        if cleaned and s_clamped <= cleaned[-1][1] + gap_tolerance:
            cleaned[-1] = (cleaned[-1][0], max(cleaned[-1][1], e_clamped))
        else:
            cleaned.append((s_clamped, e_clamped))
    return cleaned


def _compute_trim_bounds(
    seg: dict[str, Any],
    probed_duration: float,
    default_dur: float = 4.0,
) -> tuple[float, float, float]:
    try:
        trim_in = max(0.0, float(seg.get("trimIn") or 0.0))
    except (TypeError, ValueError):
        trim_in = 0.0

    if probed_duration > 0.15 and trim_in >= probed_duration - 0.1:
        trim_in = max(0.0, probed_duration - 0.25)

    raw_out = seg.get("trimOut")
    trim_out: float | None = None
    if raw_out is not None:
        try:
            parsed_out = float(raw_out)
            if parsed_out > trim_in + 0.05:
                trim_out = parsed_out
        except (TypeError, ValueError):
            trim_out = None

    if trim_out is None:
        if probed_duration > trim_in + 0.05:
            trim_out = probed_duration
        else:
            try:
                src_dur = float(seg.get("sourceDurationSec") or default_dur)
            except (TypeError, ValueError):
                src_dur = default_dur
            trim_out = max(trim_in + 0.25, src_dur)
    elif probed_duration > 0.15:
        trim_out = min(trim_out, probed_duration)
        if trim_out <= trim_in + 0.05:
            trim_out = probed_duration

    clip_dur = max(0.1, trim_out - trim_in)
    return trim_in, trim_out, clip_dur


@app.function(
    image=create_image,
    cpu=4.0,
    memory=4096,
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    scaledown_window=180,
    timeout=180,
)
def generate_auto_captions(body: dict[str, Any]) -> dict[str, Any]:
    """
    Synchronous 1-Click Auto-Captions endpoint powered by Faster-Whisper (base.en, CPU int8).
    Accepts { audioR2Key?, audioUrl?, videoR2Key?, videoUrl? }.
    """
    data = body.get("payload") if isinstance(body.get("payload"), dict) else body

    audio_r2_key = data.get("audioR2Key")
    audio_url = data.get("audioUrl")
    video_r2_key = data.get("videoR2Key")
    video_url = data.get("videoUrl")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        source_path: Path | None = None

        if audio_r2_key or audio_url:
            try:
                source_path = _resolve_media_to_path(
                    audio_r2_key,
                    audio_url,
                    tmp / "input_audio.media",
                )
            except Exception as exc:
                print(f"[WONDER CreateEngine] Audio source resolve warning: {exc}")

        if source_path is None and (video_r2_key or video_url):
            source_path = _resolve_media_to_path(
                video_r2_key,
                video_url,
                tmp / "input_video.media",
            )

        if source_path is None:
            return {"captions": []}

        wav_path = tmp / "speech_16k.wav"
        has_audio = _extract_16k_mono_wav(source_path, wav_path)
        if not has_audio:
            return {"captions": []}

        captions = _transcribe_wav_to_captions(wav_path)
        return {"captions": captions}


@app.function(
    image=create_image,
    cpu=4.0,
    memory=8192,
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    timeout=600,
)
def render_timeline_export(job: dict[str, Any]) -> dict[str, Any]:
    job_id = str(job.get("jobId") or f"exp-{int(time.time())}")
    user_id = str(job.get("userId") or "anonymous")
    data = job.get("payload") if isinstance(job.get("payload"), dict) else {}
    edl = data.get("timeline") if isinstance(data.get("timeline"), dict) else data
    webhook_url = job.get("webhookUrl")
    webhook_secret = job.get("webhookSecret")

    aspect = str(edl.get("aspectRatio") or data.get("aspectRatio") or "16:9")
    resolution = str(edl.get("resolution") or data.get("resolution") or "1080p")
    width, height = RESOLUTION_MAP.get((aspect, resolution), (1920, 1080))
    canvas_fit_mode = str(edl.get("canvasFitMode") or data.get("canvasFitMode") or "fit").lower()
    edl_zoom = _clamp_zoom(edl.get("zoom") if edl.get("zoom") is not None else data.get("zoom", 1.0))
    edl_pan_y = _clamp_pan_y(edl.get("panY") if edl.get("panY") is not None else data.get("panY", 50.0))
    v2_layout_mode = str(edl.get("v2LayoutMode") or data.get("v2LayoutMode") or "cutaway").lower()
    raw_pip_placement = edl.get("pipPlacement") or data.get("pipPlacement") or {}
    if not isinstance(raw_pip_placement, dict):
        raw_pip_placement = {}
    pip_corner = str(raw_pip_placement.get("corner") or "bottom-right").lower()
    try:
        pip_scale_pct = max(20.0, min(48.0, float(raw_pip_placement.get("scalePct") or 30.0)))
    except (TypeError, ValueError):
        pip_scale_pct = 30.0
    pip_overlay_coords = {
        "top-left": "28:28",
        "top-right": "W-w-28:28",
        "bottom-left": "28:H-h-28",
        "bottom-right": "W-w-28:H-h-28",
    }.get(pip_corner, "W-w-28:H-h-28")

    raw_v1_segments: list[dict[str, Any]] = list(edl.get("v1Segments") or data.get("v1Segments") or [])
    raw_v2_segments: list[dict[str, Any]] = list(edl.get("v2Segments") or data.get("v2Segments") or [])
    raw_a1_segments: list[dict[str, Any]] = list(edl.get("a1Segments") or data.get("a1Segments") or [])
    raw_a2_segments: list[dict[str, Any]] = list(edl.get("a2Segments") or data.get("a2Segments") or [])

    video_keys: list[str] = list(data.get("videoR2Keys") or edl.get("videoR2Keys") or [])
    audio_keys: list[str] = list(data.get("audioR2Keys") or edl.get("audioR2Keys") or [])

    burn_captions = bool(edl.get("burnCaptions") or data.get("burnCaptions") or False)
    captions_input: list[dict[str, Any]] = list(edl.get("captions") or data.get("captions") or [])
    caption_style = str(edl.get("captionStyle") or data.get("captionStyle") or "pill").lower()
    raw_caption_pos_y = (
        edl.get("captionPosY") if edl.get("captionPosY") is not None else data.get("captionPosY")
    )
    try:
        caption_pos_y = max(
            10.0,
            min(90.0, float(raw_caption_pos_y if raw_caption_pos_y is not None else 84.0)),
        )
    except (TypeError, ValueError):
        caption_pos_y = 84.0

    mute_v1_audio = bool(edl.get("muteV1Audio") or data.get("muteV1Audio") or False)
    v1_volume = _resolve_v1_master_volume(edl, data)
    auto_duck_a2 = edl.get("autoDuckA2", data.get("autoDuckA2", True)) is not False

    try:
        _notify_webhook(
            webhook_url,
            webhook_secret,
            {
                "status": "processing",
                "progressPercent": 20,
                "stepMessage": "Preparing your timeline...",
            },
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            out_path = tmp / "master.mp4"

            # 1. Resolve V1 segments (EDL v1Segments OR legacy videoR2Keys)
            v1_specs: list[dict[str, Any]] = []
            if raw_v1_segments:
                ordered_v1 = sorted(
                    enumerate(raw_v1_segments),
                    key=lambda pair: (float(pair[1].get("timelineStartSec") or 0.0), pair[0]),
                )
                for idx, seg in ordered_v1:
                    resolved = _resolve_media_to_path(
                        seg.get("r2Key"),
                        seg.get("sourceUrl") or seg.get("videoUrl") or seg.get("url"),
                        tmp / f"raw_v1_{idx}.mp4",
                    )
                    if resolved is not None:
                        v1_specs.append({"path": resolved, "seg": seg})
            elif video_keys:
                for idx, key in enumerate(video_keys):
                    resolved = _resolve_media_to_path(key, None, tmp / f"raw_v1_{idx}.mp4")
                    if resolved is not None:
                        v1_specs.append({"path": resolved, "seg": {"trimIn": 0.0}})

            # Normalize and concatenate V1 segments (with canvasFitMode, playbackRate, colorLook, fades, xfade)
            norm_v1_paths: list[Path] = []
            norm_v1_meta: list[dict[str, Any]] = []

            for idx, item in enumerate(v1_specs):
                raw_p: Path = item["path"]
                seg: dict[str, Any] = item["seg"]
                info = _probe_media_info(raw_p)
                if not info["has_video"]:
                    continue
                trim_in, _trim_out, clip_dur = _compute_trim_bounds(seg, info["duration"])
                rate = _clamp_playback_rate(seg.get("playbackRate", 1.0))
                eff_dur = max(0.1, clip_dur / rate)
                seg_fit_mode = str(seg.get("canvasFitMode") or canvas_fit_mode).lower()
                seg_zoom = _clamp_zoom(seg.get("zoom") if seg.get("zoom") is not None else edl_zoom)
                seg_pan_y = _clamp_pan_y(seg.get("panY") if seg.get("panY") is not None else edl_pan_y)
                color_look = str(seg.get("colorLook") or "none").lower()

                max_fade = max(0.0, eff_dur * 0.48 - 0.005)
                try:
                    fi = max(0.0, min(2.5, float(seg.get("fadeInSec") or 0.0)))
                except (TypeError, ValueError):
                    fi = 0.0
                try:
                    fo = max(0.0, min(2.5, float(seg.get("fadeOutSec") or 0.0)))
                except (TypeError, ValueError):
                    fo = 0.0
                fi = min(fi, max_fade)
                fo = min(fo, max_fade)

                pre_v1: list[str] = ["setpts=PTS-STARTPTS"]
                if abs(rate - 1.0) > 0.001:
                    pre_v1.append(f"setpts=PTS/{rate:.4f}")
                pre_v1.append("fps=30")

                post_v1: list[str] = []
                if color_look in COLOR_LOOK_FILTERS:
                    post_v1.append(COLOR_LOOK_FILTERS[color_look])
                if fi > 0.02:
                    post_v1.append(f"fade=t=in:st=0:d={fi:.3f}")
                if fo > 0.02:
                    fo_start = max(0.0, eff_dur - fo)
                    post_v1.append(f"fade=t=out:st={fo_start:.3f}:d={fo:.3f}")
                post_v1.append("format=yuv420p")

                v1_fc = _build_canvas_video_fc(
                    "[0:v]",
                    "[vout]",
                    width,
                    height,
                    seg_fit_mode,
                    seg_zoom,
                    seg_pan_y,
                    pre_v1,
                    post_v1,
                    tag_prefix=f"v1_{idx}",
                )

                norm_p = tmp / f"norm_v1_{idx}.mp4"
                if info["has_audio"]:
                    af_parts: list[str] = []
                    if abs(rate - 1.0) > 0.001:
                        af_parts.append(f"atempo={rate:.4f}")
                    af_parts.append(
                        "aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo"
                    )
                    full_fc = f"{v1_fc};[0:a]{','.join(af_parts)}[aout]"
                    _run_ffmpeg(
                        [
                            "ffmpeg",
                            "-y",
                            "-ss",
                            f"{trim_in:.3f}",
                            "-t",
                            f"{clip_dur:.3f}",
                            "-i",
                            str(raw_p),
                            "-filter_complex",
                            full_fc,
                            "-map",
                            "[vout]",
                            "-map",
                            "[aout]",
                            "-c:v",
                            "libx264",
                            "-preset",
                            "ultrafast",
                            "-crf",
                            "18",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "192k",
                            str(norm_p),
                        ]
                    )
                else:
                    _run_ffmpeg(
                        [
                            "ffmpeg",
                            "-y",
                            "-ss",
                            f"{trim_in:.3f}",
                            "-t",
                            f"{clip_dur:.3f}",
                            "-i",
                            str(raw_p),
                            "-f",
                            "lavfi",
                            "-t",
                            f"{eff_dur:.3f}",
                            "-i",
                            "anullsrc=r=48000:cl=stereo",
                            "-filter_complex",
                            v1_fc,
                            "-map",
                            "[vout]",
                            "-map",
                            "1:a:0",
                            "-shortest",
                            "-c:v",
                            "libx264",
                            "-preset",
                            "ultrafast",
                            "-crf",
                            "18",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "192k",
                            str(norm_p),
                        ]
                    )
                norm_info = _probe_media_info(norm_p)
                actual_dur = max(0.25, norm_info["duration"] or eff_dur)
                t_in = str(seg.get("transitionIn") or "none").lower()
                try:
                    t_dur = max(0.0, min(1.5, float(seg.get("transitionDurationSec") or 0.0)))
                except (TypeError, ValueError):
                    t_dur = 0.0
                norm_v1_paths.append(norm_p)
                norm_v1_meta.append(
                    {
                        "path": norm_p,
                        "duration": actual_dur,
                        "transition_in": t_in,
                        "transition_dur": t_dur,
                    }
                )

            v1_base_path = tmp / "v1_base.mp4"
            if len(norm_v1_paths) == 1:
                v1_base_path = norm_v1_paths[0]
            elif len(norm_v1_paths) > 1:
                xfade_map = {
                    "dissolve": "fade",
                    "fade_black": "fadeblack",
                    "fade_white": "fadewhite",
                }
                has_transitions = any(
                    m["transition_in"] in xfade_map and m["transition_dur"] >= 0.1
                    for m in norm_v1_meta[1:]
                )
                xfade_ok = False
                if has_transitions:
                    try:
                        xf_cmd = ["ffmpeg", "-y"]
                        for m in norm_v1_meta:
                            xf_cmd += ["-i", str(m["path"])]
                        xf_filters: list[str] = []
                        for i_idx in range(len(norm_v1_meta)):
                            xf_filters.append(
                                f"[{i_idx}:v]settb=AVTB,fps=30,format=yuv420p[xv{i_idx}]"
                            )
                            xf_filters.append(
                                f"[{i_idx}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[xa{i_idx}]"
                            )
                        cur_v = "[xv0]"
                        cur_a = "[xa0]"
                        cum_dur = norm_v1_meta[0]["duration"]
                        for step_i in range(1, len(norm_v1_meta)):
                            nxt = norm_v1_meta[step_i]
                            raw_t = nxt["transition_in"]
                            xf_name = xfade_map.get(raw_t)
                            max_safe = max(0.05, min(cum_dur * 0.45, nxt["duration"] * 0.45))
                            td = min(nxt["transition_dur"], max_safe) if xf_name else 0.0
                            out_v = f"[xvo{step_i}]"
                            out_a = f"[xao{step_i}]"
                            if xf_name and td >= 0.08:
                                offset = max(0.05, cum_dur - td)
                                xf_filters.append(
                                    f"{cur_v}[xv{step_i}]xfade=transition={xf_name}:duration={td:.3f}:offset={offset:.3f}{out_v}"
                                )
                                xf_filters.append(
                                    f"{cur_a}[xa{step_i}]acrossfade=d={td:.3f}:c1=tri:c2=tri{out_a}"
                                )
                                cum_dur = offset + nxt["duration"]
                            else:
                                xf_filters.append(
                                    f"{cur_v}[xv{step_i}]concat=n=2:v=1:a=0{out_v}"
                                )
                                xf_filters.append(
                                    f"{cur_a}[xa{step_i}]concat=n=2:v=0:a=1{out_a}"
                                )
                                cum_dur = cum_dur + nxt["duration"]
                            cur_v = out_v
                            cur_a = out_a
                        xf_cmd += [
                            "-filter_complex",
                            ";".join(xf_filters),
                            "-map",
                            cur_v,
                            "-map",
                            cur_a,
                            "-c:v",
                            "libx264",
                            "-preset",
                            "ultrafast",
                            "-crf",
                            "18",
                            "-pix_fmt",
                            "yuv420p",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "192k",
                            str(v1_base_path),
                        ]
                        _run_ffmpeg(xf_cmd)
                        xfade_ok = True
                    except Exception as xf_exc:
                        print(f"[WONDER CreateEngine] xfade fallback to concat: {xf_exc}")

                if not xfade_ok:
                    concat_txt = tmp / "v1_concat.txt"
                    concat_txt.write_text(
                        "\n".join(f"file '{p.as_posix()}'" for p in norm_v1_paths),
                        encoding="utf-8",
                    )
                    _run_ffmpeg(
                        [
                            "ffmpeg",
                            "-y",
                            "-f",
                            "concat",
                            "-safe",
                            "0",
                            "-i",
                            str(concat_txt),
                            "-c:v",
                            "libx264",
                            "-preset",
                            "ultrafast",
                            "-crf",
                            "18",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "192k",
                            str(v1_base_path),
                        ]
                    )
            else:
                # Estimate timeline duration if audio/V2 segments exist, else clean 4s branded master
                est_dur = 4.0
                for seg_group in (raw_v2_segments, raw_a1_segments, raw_a2_segments):
                    for s in seg_group:
                        try:
                            t0 = max(0.0, float(s.get("timelineStartSec") or 0.0))
                            ti = max(0.0, float(s.get("trimIn") or 0.0))
                            to = float(s.get("trimOut") or s.get("sourceDurationSec") or (ti + 4.0))
                            r = _clamp_playback_rate(s.get("playbackRate", 1.0))
                            est_dur = max(est_dur, t0 + max(0.5, (to - ti) / r))
                        except (TypeError, ValueError):
                            pass
                est_dur = min(est_dur, 300.0)
                _run_ffmpeg(
                    [
                        "ffmpeg",
                        "-y",
                        "-f",
                        "lavfi",
                        "-i",
                        f"color=c=white:s={width}x{height}:d={est_dur:.3f}:r=30",
                        "-f",
                        "lavfi",
                        "-i",
                        "anullsrc=r=48000:cl=stereo",
                        "-t",
                        f"{est_dur:.3f}",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "ultrafast",
                        "-pix_fmt",
                        "yuv420p",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "192k",
                        str(v1_base_path),
                    ]
                )

            base_info = _probe_media_info(v1_base_path)
            total_duration = max(0.5, base_info["duration"] or 4.0)

            # 2. Composite V2 overlays (cutaway full-frame OR 30% bottom-right PiP with 28px margin)
            v_composited_path = v1_base_path
            valid_v2: list[dict[str, Any]] = []
            for idx, seg in enumerate(raw_v2_segments):
                resolved = _resolve_media_to_path(
                    seg.get("r2Key"),
                    seg.get("sourceUrl") or seg.get("videoUrl") or seg.get("url"),
                    tmp / f"raw_v2_{idx}.mp4",
                )
                if resolved is None:
                    continue
                v2_info = _probe_media_info(resolved)
                if not v2_info["has_video"]:
                    continue
                trim_in, _trim_out, clip_dur = _compute_trim_bounds(seg, v2_info["duration"])
                try:
                    t_start = max(0.0, float(seg.get("timelineStartSec") or 0.0))
                except (TypeError, ValueError):
                    t_start = 0.0
                if t_start >= total_duration:
                    continue
                mode = str(seg.get("layoutMode") or v2_layout_mode or "cutaway").lower()
                rate = _clamp_playback_rate(seg.get("playbackRate", 1.0))
                eff_dur = clip_dur / rate
                out_dur = min(eff_dur, max(0.1, total_duration - t_start))
                src_read_dur = min(clip_dur, out_dur * rate)
                valid_v2.append(
                    {
                        "path": resolved,
                        "trim_in": trim_in,
                        "src_read_dur": src_read_dur,
                        "out_dur": out_dur,
                        "t_start": t_start,
                        "mode": mode,
                        "rate": rate,
                        "color_look": str(seg.get("colorLook") or "none").lower(),
                        "fit_mode": str(seg.get("canvasFitMode") or canvas_fit_mode).lower(),
                        "zoom": _clamp_zoom(seg.get("zoom") if seg.get("zoom") is not None else edl_zoom),
                        "pan_y": _clamp_pan_y(seg.get("panY") if seg.get("panY") is not None else edl_pan_y),
                    }
                )

            if valid_v2:
                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 45,
                        "stepMessage": "Rendering video...",
                    },
                )
                v_composited_path = tmp / "v_composited.mp4"
                v2_cmd = ["ffmpeg", "-y", "-i", str(v1_base_path)]
                filter_parts: list[str] = []
                prev_v = "[0:v]"
                pip_w = max(64, (int(round(width * (pip_scale_pct / 100.0))) // 2) * 2)

                for j, v2_item in enumerate(valid_v2):
                    in_idx = j + 1
                    t_start = v2_item["t_start"]
                    out_dur = v2_item["out_dur"]
                    t_end = t_start + out_dur
                    rate = v2_item["rate"]
                    color_look = v2_item["color_look"]
                    v2_cmd += [
                        "-ss",
                        f"{v2_item['trim_in']:.3f}",
                        "-t",
                        f"{v2_item['src_read_dur']:.3f}",
                        "-i",
                        str(v2_item["path"]),
                    ]
                    pre_v2: list[str] = ["setpts=PTS-STARTPTS"]
                    if abs(rate - 1.0) > 0.001:
                        pre_v2.append(f"setpts=PTS/{rate:.4f}")
                    pre_v2.append("fps=30")

                    post_v2: list[str] = []
                    if color_look in COLOR_LOOK_FILTERS:
                        post_v2.append(COLOR_LOOK_FILTERS[color_look])
                    post_v2.append("format=yuv420p")
                    post_v2.append(f"setpts=PTS+{t_start:.3f}/TB")

                    if v2_item["mode"] == "pip":
                        pip_chain = ",".join(pre_v2 + [f"scale={pip_w}:-2,setsar=1"] + post_v2)
                        filter_parts.append(f"[{in_idx}:v]{pip_chain}[v2s_{j}]")
                        filter_parts.append(
                            f"{prev_v}[v2s_{j}]overlay={pip_overlay_coords}:eof_action=pass:"
                            f"enable='between(t,{t_start:.3f},{t_end:.3f})'[vo_{j}]"
                        )
                    else:
                        filter_parts.append(
                            _build_canvas_video_fc(
                                f"[{in_idx}:v]",
                                f"[v2s_{j}]",
                                width,
                                height,
                                v2_item["fit_mode"],
                                v2_item["zoom"],
                                v2_item["pan_y"],
                                pre_v2,
                                post_v2,
                                tag_prefix=f"v2_{j}",
                            )
                        )
                        filter_parts.append(
                            f"{prev_v}[v2s_{j}]overlay=0:0:eof_action=pass:"
                            f"enable='between(t,{t_start:.3f},{t_end:.3f})'[vo_{j}]"
                        )
                    prev_v = f"[vo_{j}]"

                v2_cmd += [
                    "-filter_complex",
                    ";".join(filter_parts),
                    "-map",
                    prev_v,
                    "-map",
                    "0:a:0",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-crf",
                    "18",
                    "-c:a",
                    "copy",
                    str(v_composited_path),
                ]
                _run_ffmpeg(v2_cmd)

            # 3. Resolve & Mix Audio (V1 source audio + A1 Voice + A2 Music with 0.22x ducking under A1)
            legacy_replace_v1 = False
            if not raw_a1_segments and not raw_a2_segments and audio_keys:
                legacy_replace_v1 = True
                raw_a1_segments = [
                    {
                        "r2Key": audio_keys[0],
                        "trimIn": 0.0,
                        "timelineStartSec": 0.0,
                        "volume": 1.0,
                        "muted": False,
                    }
                ]

            resolved_a1: list[dict[str, Any]] = []
            a1_intervals: list[tuple[float, float]] = []
            for idx, seg in enumerate(raw_a1_segments):
                if seg.get("muted") is True:
                    continue
                vol = _normalize_volume(seg.get("volume", 1.0))
                if vol <= 0.001:
                    continue
                resolved = _resolve_media_to_path(
                    seg.get("r2Key"),
                    seg.get("sourceUrl") or seg.get("audioUrl") or seg.get("url"),
                    tmp / f"raw_a1_{idx}.media",
                )
                if resolved is None:
                    continue
                ainfo = _probe_media_info(resolved)
                if not ainfo["has_audio"]:
                    continue
                trim_in, trim_out, clip_dur = _compute_trim_bounds(seg, ainfo["duration"])
                try:
                    t_start = max(0.0, float(seg.get("timelineStartSec") or 0.0))
                except (TypeError, ValueError):
                    t_start = 0.0
                if t_start >= total_duration:
                    continue
                rate = _clamp_playback_rate(seg.get("playbackRate", 1.0))
                max_tl_dur = max(0.1, total_duration - t_start)
                eff_dur = min(clip_dur / rate, max_tl_dur)
                eff_end = min(trim_out, trim_in + eff_dur * rate)
                eff_dur = max(0.1, (eff_end - trim_in) / rate)
                try:
                    fade_in_sec = max(0.0, min(eff_dur * 0.48, float(seg.get("fadeInSec") or 0.0)))
                except (TypeError, ValueError):
                    fade_in_sec = 0.0
                try:
                    fade_out_sec = max(0.0, min(eff_dur * 0.48, float(seg.get("fadeOutSec") or 0.0)))
                except (TypeError, ValueError):
                    fade_out_sec = 0.0
                a1_intervals.append((t_start, t_start + eff_dur))
                resolved_a1.append(
                    {
                        "path": resolved,
                        "trim_in": trim_in,
                        "trim_out": eff_end,
                        "eff_dur": eff_dur,
                        "delay_ms": int(round(t_start * 1000)),
                        "volume": vol,
                        "rate": rate,
                        "fade_in": fade_in_sec,
                        "fade_out": fade_out_sec,
                    }
                )

            merged_duck_intervals = _merge_intervals(a1_intervals, total_duration)

            resolved_a2: list[dict[str, Any]] = []
            for idx, seg in enumerate(raw_a2_segments):
                if seg.get("muted") is True:
                    continue
                vol = _normalize_volume(seg.get("volume", 1.0))
                if vol <= 0.001:
                    continue
                resolved = _resolve_media_to_path(
                    seg.get("r2Key"),
                    seg.get("sourceUrl") or seg.get("audioUrl") or seg.get("url"),
                    tmp / f"raw_a2_{idx}.media",
                )
                if resolved is None:
                    continue
                ainfo = _probe_media_info(resolved)
                if not ainfo["has_audio"]:
                    continue
                trim_in, trim_out, clip_dur = _compute_trim_bounds(seg, ainfo["duration"])
                try:
                    t_start = max(0.0, float(seg.get("timelineStartSec") or 0.0))
                except (TypeError, ValueError):
                    t_start = 0.0
                if t_start >= total_duration:
                    continue
                rate = _clamp_playback_rate(seg.get("playbackRate", 1.0))
                max_tl_dur = max(0.1, total_duration - t_start)
                eff_dur = min(clip_dur / rate, max_tl_dur)
                eff_end = min(trim_out, trim_in + eff_dur * rate)
                eff_dur = max(0.1, (eff_end - trim_in) / rate)
                try:
                    fade_in_sec = max(0.0, min(eff_dur * 0.48, float(seg.get("fadeInSec") or 0.0)))
                except (TypeError, ValueError):
                    fade_in_sec = 0.0
                try:
                    fade_out_sec = max(0.0, min(eff_dur * 0.48, float(seg.get("fadeOutSec") or 0.0)))
                except (TypeError, ValueError):
                    fade_out_sec = 0.0
                resolved_a2.append(
                    {
                        "path": resolved,
                        "trim_in": trim_in,
                        "trim_out": eff_end,
                        "eff_dur": eff_dur,
                        "delay_ms": int(round(t_start * 1000)),
                        "volume": vol,
                        "rate": rate,
                        "duck": auto_duck_a2 and (seg.get("duckUnderA1", True) is not False),
                        "fade_in": fade_in_sec,
                        "fade_out": fade_out_sec,
                    }
                )

            mixed_audio_path = tmp / "mixed_audio.wav"
            audio_cmd = [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-t",
                f"{total_duration:.3f}",
                "-i",
                "anullsrc=r=48000:cl=stereo",
            ]
            audio_filters: list[str] = [
                "[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[bed]"
            ]
            mix_labels: list[str] = ["[bed]"]
            next_in = 1

            include_v1_audio = (
                not mute_v1_audio
                and not legacy_replace_v1
                and v1_volume > 0.001
                and len(norm_v1_paths) > 0
            )
            if include_v1_audio:
                audio_cmd += ["-i", str(v_composited_path)]
                audio_filters.append(
                    f"[{next_in}:a]aresample=48000,"
                    f"aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                    f"volume={v1_volume:.3f}[v1a]"
                )
                mix_labels.append("[v1a]")
                next_in += 1

            for m, a1_item in enumerate(resolved_a1):
                audio_cmd += ["-i", str(a1_item["path"])]
                tempo_clause = (
                    f",atempo={a1_item['rate']:.4f}"
                    if abs(a1_item["rate"] - 1.0) > 0.001
                    else ""
                )
                fade_clauses = ""
                if a1_item["fade_in"] > 0.02:
                    fade_clauses += f",afade=t=in:st=0:d={a1_item['fade_in']:.3f}"
                if a1_item["fade_out"] > 0.02:
                    fo_start = max(0.0, a1_item["eff_dur"] - a1_item["fade_out"])
                    fade_clauses += f",afade=t=out:st={fo_start:.3f}:d={a1_item['fade_out']:.3f}"
                delay_clause = (
                    f",adelay={a1_item['delay_ms']}:all=1"
                    if a1_item["delay_ms"] > 0
                    else ""
                )
                audio_filters.append(
                    f"[{next_in}:a]atrim=start={a1_item['trim_in']:.3f}:end={a1_item['trim_out']:.3f},"
                    f"asetpts=PTS-STARTPTS{tempo_clause},aresample=48000,"
                    f"aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                    f"volume={a1_item['volume']:.3f}{fade_clauses}{delay_clause}[a1_{m}]"
                )
                mix_labels.append(f"[a1_{m}]")
                next_in += 1

            duck_expr = "+".join(
                f"between(t,{s:.2f},{e:.2f})" for s, e in merged_duck_intervals[:40]
            )
            for n, a2_item in enumerate(resolved_a2):
                audio_cmd += ["-i", str(a2_item["path"])]
                tempo_clause = (
                    f",atempo={a2_item['rate']:.4f}"
                    if abs(a2_item["rate"] - 1.0) > 0.001
                    else ""
                )
                fade_clauses = ""
                if a2_item["fade_in"] > 0.02:
                    fade_clauses += f",afade=t=in:st=0:d={a2_item['fade_in']:.3f}"
                if a2_item["fade_out"] > 0.02:
                    fo_start = max(0.0, a2_item["eff_dur"] - a2_item["fade_out"])
                    fade_clauses += f",afade=t=out:st={fo_start:.3f}:d={a2_item['fade_out']:.3f}"
                delay_clause = (
                    f",adelay={a2_item['delay_ms']}:all=1"
                    if a2_item["delay_ms"] > 0
                    else ""
                )
                duck_clause = (
                    f",volume=0.22:enable='{duck_expr}'"
                    if (a2_item["duck"] and duck_expr)
                    else ""
                )
                audio_filters.append(
                    f"[{next_in}:a]atrim=start={a2_item['trim_in']:.3f}:end={a2_item['trim_out']:.3f},"
                    f"asetpts=PTS-STARTPTS{tempo_clause},aresample=48000,"
                    f"aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                    f"volume={a2_item['volume']:.3f}{fade_clauses}{delay_clause}{duck_clause}[a2_{n}]"
                )
                mix_labels.append(f"[a2_{n}]")
                next_in += 1

            if len(mix_labels) == 1:
                audio_filters.append("[bed]anull[aout]")
            else:
                audio_filters.append(
                    f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:"
                    f"duration=first:dropout_transition=0:normalize=0,"
                    f"alimiter=limit=0.95:level=0[aout]"
                )

            audio_cmd += [
                "-filter_complex",
                ";".join(audio_filters),
                "-map",
                "[aout]",
                "-t",
                f"{total_duration:.3f}",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-c:a",
                "pcm_s16le",
                str(mixed_audio_path),
            ]
            _run_ffmpeg(audio_cmd)

            # 4. Optional Burned Captions (.ass via DejaVu Sans Bold + Faster-Whisper auto-fallback)
            ass_filename: str | None = None
            if burn_captions:
                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 65,
                        "stepMessage": "Rendering video...",
                    },
                )
                final_captions = captions_input
                if not final_captions:
                    whisper_wav = tmp / "mix_16k.wav"
                    if _extract_16k_mono_wav(mixed_audio_path, whisper_wav):
                        final_captions = _transcribe_wav_to_captions(whisper_wav)

                ass_path = tmp / "captions.ass"
                if _write_ass_subtitles(
                    final_captions,
                    ass_path,
                    width,
                    height,
                    aspect,
                    caption_style=caption_style,
                    caption_pos_y=caption_pos_y,
                ):
                    ass_filename = "captions.ass"

            # 5. Final Master H.264 + AAC MP4 Encode
            final_cmd = [
                "ffmpeg",
                "-y",
                "-i",
                str(v_composited_path),
                "-i",
                str(mixed_audio_path),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
            ]
            if ass_filename:
                final_cmd += ["-vf", f"ass={ass_filename}"]

            final_cmd += [
                "-t",
                f"{total_duration:.3f}",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
            _run_ffmpeg(final_cmd, cwd=tmp)

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 85,
                    "stepMessage": "Finalizing export...",
                },
            )

            output_metadata = _probe_output_metadata(
                out_path,
                provider="ffmpeg",
                actualMode=f"export:{aspect}:{resolution}",
            )
            output_r2_key = f"users/{user_id}/create/exports/{int(time.time())}-{job_id}.mp4"
            output_url = _upload_video_to_r2(
                out_path, user_id, job_id, "exports", key_override=output_r2_key
            )

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "completed",
                    "progressPercent": 100,
                    "stepMessage": "Export complete",
                    "outputUrl": output_url,
                    "outputR2Key": output_r2_key,
                    "outputMetadata": output_metadata,
                },
            )
            return {
                "status": "completed",
                "outputUrl": output_url,
                "outputR2Key": output_r2_key,
                "outputMetadata": output_metadata,
            }

    except Exception as exc:
        print(f"[WONDER CreateEngine] Export error: {exc}")
        _notify_webhook(
            webhook_url,
            webhook_secret,
            {
                "status": "failed",
                "stepMessage": "Export failed",
                "errorMessage": "Unable to export video. Please check your timeline clips and try again.",
            },
        )
        raise


def _run_latentsync(video: Path, audio: Path, out: Path, steps: int = 20) -> None:
    """Run ByteDance LatentSync-1.5 lip-sync using weights cached on the volume."""
    cached = Path(WEIGHTS_DIR) / "latentsync"
    ckpt_dir = Path(LATENTSYNC_DIR) / "checkpoints"
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    unet = cached / "latentsync_unet.pt"
    whisper = cached / "whisper" / "tiny.pt"
    if not unet.exists() or not whisper.exists():
        raise FileNotFoundError("LatentSync weights missing from /weights/latentsync")

    (ckpt_dir / "whisper").mkdir(exist_ok=True)
    for link, target in (
        (ckpt_dir / "latentsync_unet.pt", unet),
        (ckpt_dir / "whisper" / "tiny.pt", whisper),
    ):
        if link.is_symlink() or link.exists():
            link.unlink()
        link.symlink_to(target)

    cmd = [
        "python",
        "-m",
        "scripts.inference",
        "--unet_config_path",
        "configs/unet/stage2.yaml",
        "--inference_ckpt_path",
        "checkpoints/latentsync_unet.pt",
        "--inference_steps",
        str(max(10, min(steps, 50))),
        "--guidance_scale",
        "1.5",
        "--video_path",
        str(video),
        "--audio_path",
        str(audio),
        "--video_out_path",
        str(out),
    ]
    proc = subprocess.run(cmd, cwd=LATENTSYNC_DIR, capture_output=True, text=True)
    if proc.returncode != 0 or not out.exists():
        raise RuntimeError((proc.stderr or proc.stdout)[-400:])
    weights_vol.commit()


@app.function(
    image=latentsync_image,
    gpu="T4",
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    timeout=600,
)
def run_mouth_sync(job: dict[str, Any]) -> dict[str, Any]:
    """
    GPU-accelerated AI Mouth-Sync worker (T4 + LatentSync-1.5 volume mounted at /weights).
    Supports videoR2Key/videoUrl AND audioR2Key/audioUrl.
    """
    job_id = str(job.get("jobId") or f"sync-{int(time.time())}")
    user_id = str(job.get("userId") or "anonymous")
    data = job.get("payload") if isinstance(job.get("payload"), dict) else {}
    webhook_url = job.get("webhookUrl")
    webhook_secret = job.get("webhookSecret")

    video_key = data.get("videoR2Key")
    video_url = data.get("videoUrl") or data.get("sourceVideoUrl")
    audio_key = data.get("audioR2Key")
    audio_url = data.get("audioUrl") or data.get("sourceAudioUrl")

    try:
        _notify_webhook(
            webhook_url,
            webhook_secret,
            {
                "status": "processing",
                "progressPercent": 40,
                "stepMessage": "Syncing mouth movement...",
            },
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            out_path = tmp / "mouth_synced.mp4"

            v_path = _resolve_media_to_path(video_key, video_url, tmp / "input.mp4")
            raw_a_path = _resolve_media_to_path(audio_key, audio_url, tmp / "raw_voice.media")

            if v_path is not None and raw_a_path is not None:
                a_path = tmp / "voice.wav"
                _run_ffmpeg(
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(raw_a_path),
                        "-ac",
                        "1",
                        "-ar",
                        "24000",
                        "-c:a",
                        "pcm_s16le",
                        str(a_path),
                    ]
                )
                _run_latentsync(
                    v_path,
                    a_path,
                    out_path,
                    int(data.get("inferenceSteps", 20)),
                )
                output_metadata = _probe_output_metadata(
                    out_path,
                    provider="modal",
                    actualMode="latentsync-1.5",
                )
                output_r2_key = f"users/{user_id}/create/mouth-sync/{int(time.time())}-{job_id}.mp4"
                output_url = _upload_video_to_r2(
                    out_path, user_id, job_id, "mouth-sync", key_override=output_r2_key
                )
            else:
                raise ValueError("Both video and audio inputs are required for AI Mouth-Sync.")

            if not output_url:
                raise RuntimeError("Mouth-Sync produced no output video URL.")

            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "completed",
                    "progressPercent": 100,
                    "stepMessage": "Mouth-Sync complete",
                    "outputUrl": output_url,
                    "outputR2Key": output_r2_key,
                    "outputMetadata": output_metadata,
                },
            )
            return {
                "status": "completed",
                "outputUrl": output_url,
                "outputR2Key": output_r2_key,
                "outputMetadata": output_metadata,
            }

    except Exception as exc:
        print(f"[WONDER CreateEngine] Mouth-sync error: {exc}")
        _notify_webhook(
            webhook_url,
            webhook_secret,
            {
                "status": "failed",
                "stepMessage": "Mouth sync failed",
                "errorMessage": "Unable to sync mouth movement. Please make sure a clear face and audio track are present.",
            },
        )
        raise


@app.function(image=router_image)
@modal.asgi_app()
def fastapi_app():
    from fastapi import FastAPI, Request

    web_app = FastAPI(title="WONDER CreateEngine v2")

    @web_app.get("/health")
    async def handle_health():
        return {"ok": True, "service": "wonder-create-engine"}

    @web_app.post("/auto_captions")
    async def handle_auto_captions(request: Request):
        body = await request.json()
        return await generate_auto_captions.remote.aio(body)

    @web_app.post("/create_export")
    async def handle_export(request: Request):
        body = await request.json()
        call = await render_timeline_export.spawn.aio(body)
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/mouth_sync")
    @web_app.post("/create_mouth_sync")
    async def handle_mouth_sync(request: Request):
        body = await request.json()
        call = await run_mouth_sync.spawn.aio(body)
        return {"accepted": True, "runId": call.object_id}

    return web_app
