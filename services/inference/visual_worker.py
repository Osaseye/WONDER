"""
WONDER VisualEngine — Serverless H100 GPU Worker on Modal (Wan 2.2-Animate-14B)
Handles:
  - POST /visual_face  (Wan 2.2-Animate-14B Replacement Mode + Relighting LoRA -> full head, hair, jawline & face replacement in driving video -> MP4 -> R2)
  - POST /visual_body  (Wan 2.2-Animate-14B Character Animation / Full-Body Replacement -> MP4 -> R2)

Uses persistent Modal Volume `wonder-model-weights`:
  - `/weights/wan22-animate` (Wan-AI/Wan2.2-Animate-14B + process_checkpoint + relighting_lora)
"""

import json
import os
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import modal

app = modal.App("wonder-visual-engine")

weights_vol = modal.Volume.from_name("wonder-model-weights", create_if_missing=True)
WEIGHTS_DIR = "/weights"
WAN_CKPT_DIR = f"{WEIGHTS_DIR}/wan22-animate"
WAN_REPO_DIR = "/opt/Wan2.2"

visual_image = (
    modal.Image.from_registry(
        "nvidia/cuda:12.4.1-cudnn-devel-ubuntu22.04",
        add_python="3.11",
    )
    .apt_install(
        "ffmpeg",
        "git",
        "build-essential",
        "ninja-build",
        "libgl1",
        "libglib2.0-0",
        "libsm6",
        "libxext6",
    )
    .pip_install(
        "torch==2.5.1",
        "torchvision==0.20.1",
        "torchaudio==2.5.1",
        extra_index_url="https://download.pytorch.org/whl/cu124",
    )
    .pip_install(
        "packaging",
        "ninja",
        "wheel",
        "setuptools",
        "numpy>=1.26.0,<2.0.0",
        "Pillow>=10.4.0",
        "opencv-python-headless>=4.10.0",
        "scipy>=1.13.0",
        "scikit-image>=0.24.0",
        "imageio>=2.34.0",
        "imageio-ffmpeg>=0.5.1",
        "decord>=0.6.0",
        "einops>=0.8.0",
        "diffusers>=0.31.0",
        "transformers>=4.49.0",
        "accelerate>=1.1.0",
        "safetensors>=0.4.5",
        "peft>=0.13.0",
        "ftfy",
        "easydict",
        "tqdm>=4.66.0",
        "onnx>=1.16.0",
        "onnxruntime-gpu>=1.18.0",
        "huggingface_hub[hf_transfer]>=0.26.0",
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "fastapi[standard]>=0.115.0",
    )
    .run_commands(
        f"git clone --depth 1 https://github.com/Wan-Video/Wan2.2.git {WAN_REPO_DIR}",
        # Install Wan2.2 base & animate requirements (excluding flash_attn which is installed cleanly below)
        f"grep -vi 'flash' {WAN_REPO_DIR}/requirements.txt > /tmp/wan_req.txt && pip install -r /tmp/wan_req.txt",
        f"if [ -f {WAN_REPO_DIR}/requirements/requirements_animate.txt ]; then grep -vi 'flash' {WAN_REPO_DIR}/requirements/requirements_animate.txt > /tmp/wan_anim_req.txt && pip install -r /tmp/wan_anim_req.txt; fi",
        # Pin huggingface_hub<1.0 for transformers 4.51.3 / diffusers compatibility
        "pip install --upgrade 'huggingface_hub[hf_transfer]>=0.34.0,<1.0'",
        "pip uninstall -y kernels || true",
        "pip install --prefer-binary --only-binary=:all: flash-attn || true",
        # Ensure GPU onnxruntime is active for preprocessing (DWPose / SAM2 / face detection)
        "pip uninstall -y onnxruntime || true",
        "pip install --force-reinstall --no-deps 'onnxruntime-gpu>=1.18.0'",
    )
    .run_commands(
        # Install Wan2.2 Animate preprocessor requirements (SAM2, loguru, pandas, sentencepiece, etc.)
        f"for f in $(find {WAN_REPO_DIR} -maxdepth 3 -name '*animate*.txt'); do echo Installing $f; grep -viE 'flash|onnxruntime' $f > /tmp/anim_req.txt && CC=gcc CXX=g++ TORCH_CUDA_ARCH_LIST='9.0' pip install --no-build-isolation -r /tmp/anim_req.txt; done",
        "pip install loguru 'moviepy<2.0' hydra-core iopath omegaconf timm",
        "pip uninstall -y onnxruntime || true",
        "pip install --force-reinstall --no-deps 'onnxruntime-gpu>=1.18.0'",
    )
    .run_commands(
        # Install official prebuilt FlashAttention-2 wheel for PyTorch 2.5 + CUDA 12 + Python 3.11 (~3.5x faster on H100)
        "pip install --no-deps https://github.com/Dao-AILab/flash-attention/releases/download/v2.7.4.post1/flash_attn-2.7.4.post1+cu12torch2.5cxx11abiFALSE-cp311-cp311-linux_x86_64.whl",
        "python -c 'import flash_attn; print(\"FLASH_ATTN_READY:\", flash_attn.__version__)'",
        # Remove optional SAM-2 C++ _C extension and make fill_holes_in_mask_scores a safe no-op (Wan2.2 dilates/blurs masks anyway)
        "rm -f /src/sam-2/sam2/_C*.so /usr/local/lib/python3.11/site-packages/sam2/_C*.so",
        "python -c 'p=\"/src/sam-2/sam2/utils/misc.py\"; s=open(p).read(); s=s.replace(\"def fill_holes_in_mask_scores(mask, max_area):\", \"def fill_holes_in_mask_scores(mask, max_area):\\n    return mask\\n\\ndef _unused_fill_holes(mask, max_area):\"); open(p,\"w\").write(s); print(\"PATCHED_SAM2_MISC\")'",
        # Install audio deps imported by wan/__init__.py (WanS2V)
        "pip install librosa soundfile",
        "python -c 'import librosa, soundfile; print(\"AUDIO_DEPS_OK\")'",
    )
    .env(
        {
            "HF_HUB_ENABLE_HF_TRANSFER": "1",
            "LD_LIBRARY_PATH": (
                "/usr/local/lib/python3.11/site-packages/nvidia/cudnn/lib:"
                "/usr/local/lib/python3.11/site-packages/nvidia/cublas/lib:"
                "/usr/local/lib/python3.11/site-packages/nvidia/curand/lib:"
                "/usr/local/lib/python3.11/site-packages/nvidia/cufft/lib:"
                "/usr/local/lib/python3.11/site-packages/nvidia/cuda_runtime/lib:"
                "/usr/local/cuda/lib64:/usr/local/cuda/extras/CUPTI/lib64:/usr/lib/x86_64-linux-gnu"
            ),
        }
    )
)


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


def _upload_visual_to_r2(
    local_path: Path,
    user_id: str,
    job_id: str,
    scope: str,
    key_override: str | None = None,
) -> str:
    bucket = os.environ.get("R2_BUCKET", "wonder-media")
    key = key_override or f"users/{user_id}/visual/{scope}/{int(time.time())}-{job_id}.mp4"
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


def _probe_output_metadata(
    path: Path,
    *,
    provider: str = "modal",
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
            "-show_format",
            "-show_streams",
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
        print(f"[WONDER VisualEngine] Webhook warning: {exc}")


def _probe_video_meta(video_path: Path, strict: bool = False) -> tuple[int, int, float]:
    """Return (width, height, duration_sec) accounting for rotation metadata.

    When ``strict=True``, raise RuntimeError if the file is missing, empty,
    unreadable by ffprobe, or contains no valid video stream.
    """
    if strict:
        if not video_path.exists() or not video_path.is_file():
            raise RuntimeError(f"Expected video output file is missing: {video_path.name}")
        if video_path.stat().st_size <= 0:
            raise RuntimeError(f"Expected video output file is empty: {video_path.name}")

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        str(video_path),
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0:
        if strict:
            err_detail = (res.stderr or res.stdout or "").strip()[:300]
            raise RuntimeError(
                f"Video output file is unreadable ({video_path.name}): {err_detail or f'ffprobe rc={res.returncode}'}"
            )
        return 720, 1280, 10.0

    try:
        info = json.loads(res.stdout)
        streams = info.get("streams") or []
        if not streams:
            if strict:
                raise RuntimeError(f"Video output file has no video stream: {video_path.name}")
            return 720, 1280, 10.0
        stream = streams[0]
        raw_w = stream.get("width")
        raw_h = stream.get("height")
        if strict and (not raw_w or not raw_h):
            raise RuntimeError(
                f"Video output file is missing valid dimensions: {video_path.name}"
            )
        w = int(raw_w or 720)
        h = int(raw_h or 1280)
        dur_raw = stream.get("duration") or (info.get("format") or {}).get("duration")
        dur = float(dur_raw or (0.0 if strict else 10.0))
        rot = int((stream.get("tags") or {}).get("rotate") or 0)
        for sd in stream.get("side_data_list") or []:
            if "rotation" in sd:
                rot = int(sd["rotation"])
        if abs(rot) in (90, 270):
            w, h = h, w
        if strict and (w <= 0 or h <= 0):
            raise RuntimeError(
                f"Video output file has invalid dimensions {w}x{h}: {video_path.name}"
            )
        return w, h, dur
    except RuntimeError:
        raise
    except Exception as exc:
        if strict:
            raise RuntimeError(
                f"Failed to parse video metadata for {video_path.name}: {exc}"
            ) from exc
        return 720, 1280, 10.0


def _ensure_wan_weights() -> Path:
    """Download Wan-AI/Wan2.2-Animate-14B once onto persistent Modal Volume."""
    ckpt_dir = Path(WAN_CKPT_DIR)
    process_ckpt = ckpt_dir / "process_checkpoint"
    config_json = ckpt_dir / "config.json"

    if config_json.exists() and process_ckpt.exists():
        return ckpt_dir

    from huggingface_hub import snapshot_download

    ckpt_dir.mkdir(parents=True, exist_ok=True)
    print("[WONDER VisualEngine] Downloading Wan-AI/Wan2.2-Animate-14B to Modal Volume...")
    t0 = time.monotonic()
    snapshot_download(
        repo_id="Wan-AI/Wan2.2-Animate-14B",
        local_dir=str(ckpt_dir),
    )
    print(f"[WONDER VisualEngine] Downloaded Wan2.2-Animate-14B in {time.monotonic() - t0:.1f}s")
    try:
        weights_vol.commit()
        print("[WONDER VisualEngine] Committed Wan2.2-Animate-14B weights to persistent Volume")
    except Exception as exc:
        print(f"[WONDER VisualEngine] Volume commit warning: {exc}")
    return ckpt_dir


@app.cls(
    image=visual_image,
    gpu="H100",
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    scaledown_window=180,
    timeout=1200,
)
class VisualEngine:
    @modal.enter()
    def init_gpu(self):
        import torch

        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.gpu_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu"
        self.ckpt_ready = (Path(WAN_CKPT_DIR) / "config.json").exists()

        # Patch SAM-2's optional C++ _C import at runtime so get_connected_components never crashes or raises ImportError
        for misc_candidate in (
            Path("/src/sam-2/sam2/utils/misc.py"),
            Path("/usr/local/lib/python3.11/site-packages/sam2/utils/misc.py"),
        ):
            if misc_candidate.exists():
                txt = misc_candidate.read_text(encoding="utf-8")
                if "from sam2 import _C" in txt:
                    txt = txt.replace(
                        "from sam2 import _C",
                        "return torch.zeros_like(mask, dtype=torch.int32), torch.zeros_like(mask, dtype=torch.int32)  # patched",
                    )
                    misc_candidate.write_text(txt, encoding="utf-8")
                    print(f"[WONDER VisualEngine] Patched SAM-2 misc at {misc_candidate}")

        # Guard Wan 2.2's get_aug_mask against empty SAM-2 masks (prevents ValueError in process_pipepline.py)
        import re

        preprocess_dir = Path(WAN_REPO_DIR) / "wan/modules/animate/preprocess"
        if preprocess_dir.exists():
            for py_file in preprocess_dir.glob("*.py"):
                txt = py_file.read_text(encoding="utf-8")
                if "def get_aug_mask(" in txt and "# WONDER_EMPTY_MASK_GUARD" not in txt:
                    patched, count = re.subn(
                        r"(def get_aug_mask\(\s*([a-zA-Z_]\w*)[^\)]*\):\r?\n)",
                        (
                            r"\1"
                            r"    # WONDER_EMPTY_MASK_GUARD\n"
                            r"    import numpy as _np\n"
                            r"    if \2 is None or not _np.any(\2):\n"
                            r"        return _np.zeros_like(\2) if \2 is not None else \2\n"
                        ),
                        txt,
                        count=1,
                    )
                    if count > 0:
                        py_file.write_text(patched, encoding="utf-8")
                        print(f"[WONDER VisualEngine] Patched empty-mask guard in get_aug_mask at {py_file}")

        print(
            f"[WONDER VisualEngine] Wan 2.2-Animate-14B container ready on {self.gpu_name} "
            f"(weights cached: {self.ckpt_ready})"
        )

    @modal.method()
    def render_transfer(self, job: dict[str, Any], scope: str) -> dict[str, Any]:
        job_id = str(job["jobId"])
        user_id = str(job["userId"])
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        resolution = str(data.get("resolution", "720p"))
        pipeline = "wan2.2-animate-14b-replace-relight"
        max_native_short_side = 720
        target_short_side = 720
        driving_key = data.get("drivingVideoR2Key")
        source_keys: list[str] = [str(k) for k in (data.get("sourceR2Keys") or [])]

        try:
            if resolution not in {"720p"}:
                raise ValueError(
                    f"Unsupported or unverified visual resolution '{resolution}'. "
                    f"Pipeline '{pipeline}' renders at max 720p native (720x1280 / 1280x720)."
                )
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 15,
                    "stepMessage": "Downloading source photo & driving video...",
                },
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                out_path = tmp / "visual_output.mp4"

                if not driving_key:
                    raise RuntimeError("Missing drivingVideoR2Key for visual transfer")
                if not source_keys:
                    raise RuntimeError("Missing source photo for visual transfer")

                selected_source_key = source_keys[0]
                unused_source_keys = source_keys[1:]
                print(
                    f"[WONDER VisualEngine] Job={job_id} scope={scope} pipeline={pipeline} "
                    f"requested_resolution={resolution} driving_key={driving_key} "
                    f"selected_reference_key={selected_source_key} "
                    f"all_reference_keys={source_keys} "
                    f"unused_reference_keys={unused_source_keys}"
                )

                driving_raw = _download_r2_key(str(driving_key), tmp / "driving_raw.mp4")

                # Normalize driving video to Wan 2.2 native 16fps (2x fewer diffusion chunks -> 2x faster on H100)
                # Note: Ubuntu 22.04 apt FFmpeg (4.4.x) uses `-vsync cfr`; FFmpeg 5.1+ / 9.x requires `-fps_mode cfr`.
                max_dur_sec = max(2, min(16, int(data.get("maxDurationSec") or 16)))
                driving_path = tmp / "driving.mp4"
                subprocess.run(
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(driving_raw),
                        "-t",
                        str(max_dur_sec),
                        "-vf",
                        "fps=16",
                        "-vsync",
                        "cfr",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "fast",
                        "-crf",
                        "18",
                        "-pix_fmt",
                        "yuv420p",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "192k",
                        str(driving_path),
                    ],
                    check=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )

                # Download primary source photo (convert to clean JPEG for Wan2.2 preprocessor)
                raw_ext = Path(selected_source_key).suffix.lower()
                ext = raw_ext if raw_ext in {".png", ".jpg", ".jpeg", ".webp"} else ".jpg"
                src_raw = _download_r2_key(selected_source_key, tmp / f"source_raw{ext}")
                source_path = tmp / "source.jpg"
                from PIL import Image, ImageOps

                with Image.open(src_raw) as im:
                    im = ImageOps.exif_transpose(im).convert("RGB")
                    im.save(source_path, format="JPEG", quality=96)

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 24,
                        "stepMessage": "Preparing Wan 2.2-Animate-14B GPU engine...",
                    },
                )
                ckpt_dir = _ensure_wan_weights()
                self.ckpt_ready = True

                # Match resolution_area to driving video orientation (576x1024 / 1024x576 keeps 16-aligned sharpness while avoiding H100 timeouts)
                vid_w, vid_h, _vid_dur = _probe_video_meta(driving_path)
                if vid_h > vid_w:
                    res_w, res_h = "576", "1024"
                else:
                    res_w, res_h = "1024", "576"

                proc_dir = tmp / "process_results"
                proc_dir.mkdir(parents=True, exist_ok=True)

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 36,
                        "stepMessage": "Extracting 3D pose, face & occlusion masks...",
                    },
                )

                preprocess_cmd = [
                    "python",
                    "-X",
                    "faulthandler",
                    f"{WAN_REPO_DIR}/wan/modules/animate/preprocess/preprocess_data.py",
                    "--ckpt_path",
                    str(ckpt_dir / "process_checkpoint"),
                    "--video_path",
                    str(driving_path),
                    "--refer_path",
                    str(source_path),
                    "--save_path",
                    str(proc_dir),
                    "--resolution_area",
                    res_w,
                    res_h,
                    "--fps",
                    "16",
                    "--iterations",
                    "3",
                    "--k",
                    "7",
                    "--w_len",
                    "1",
                    "--h_len",
                    "1",
                    "--replace_flag",
                ]

                t_pre = time.monotonic()
                pre_run = subprocess.run(
                    preprocess_cmd,
                    cwd=WAN_REPO_DIR,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                )
                required_pre = ["src_pose.mp4", "src_face.mp4", "src_bg.mp4", "src_mask.mp4"]
                pre_outputs_ok = all(
                    (proc_dir / fname).exists() and (proc_dir / fname).stat().st_size > 1024
                    for fname in required_pre
                )
                if pre_run.returncode != 0 and not pre_outputs_ok:
                    stderr_text = pre_run.stderr or ""
                    fatal_idx = stderr_text.find("Fatal Python error")
                    if fatal_idx >= 0:
                        err_snippet = stderr_text[fatal_idx : fatal_idx + 1200].strip()
                    else:
                        err_snippet = (stderr_text or pre_run.stdout or "")[-1000:].strip()
                    print(
                        f"[WONDER VisualEngine] Wan2.2 preprocess failed (rc={pre_run.returncode}):\n"
                        f"STDOUT:\n{pre_run.stdout[-1500:]}\n"
                        f"STDERR:\n{stderr_text[-2500:]}"
                    )
                    raise RuntimeError(
                        f"Preprocess failed (rc={pre_run.returncode}): {err_snippet}"
                    )
                if pre_run.returncode != 0 and pre_outputs_ok:
                    print(
                        f"[WONDER VisualEngine] Preprocess exited rc={pre_run.returncode} on teardown "
                        f"but all 4 preprocessed videos are valid — continuing to generate.py!"
                    )
                print(f"[WONDER VisualEngine] Preprocess finished in {time.monotonic() - t_pre:.1f}s")

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 54,
                        "stepMessage": "Replacing head, hair & lighting on H100 GPU...",
                    },
                )

                wan_raw_out = tmp / "wan_output.mp4"
                gen_cmd = [
                    "python",
                    "-u",
                    f"{WAN_REPO_DIR}/generate.py",
                    "--task",
                    "animate-14B",
                    "--ckpt_dir",
                    str(ckpt_dir),
                    "--src_root_path",
                    str(proc_dir),
                    "--refert_num",
                    "5",
                    "--sample_steps",
                    "16",
                    "--offload_model",
                    "False",
                    "--convert_model_dtype",
                    "--replace_flag",
                    "--use_relighting_lora",
                    "--save_file",
                    str(wan_raw_out),
                ]

                t_gen = time.monotonic()
                gen_proc = subprocess.Popen(
                    gen_cmd,
                    cwd=WAN_REPO_DIR,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    bufsize=1,
                )
                gen_tail_lines: list[str] = []
                last_hook_t = time.monotonic()
                stream_pct = 55
                assert gen_proc.stdout is not None
                for raw_line in gen_proc.stdout:
                    line = raw_line.rstrip()
                    if line:
                        print(f"[Wan2.2] {line}", flush=True)
                        gen_tail_lines.append(line)
                        if len(gen_tail_lines) > 40:
                            gen_tail_lines.pop(0)
                    now_t = time.monotonic()
                    if now_t - last_hook_t >= 12.0 and stream_pct < 85:
                        last_hook_t = now_t
                        stream_pct = min(85, stream_pct + 4)
                        _notify_webhook(
                            webhook_url,
                            webhook_secret,
                            {
                                "status": "processing",
                                "progressPercent": stream_pct,
                                "stepMessage": f"Rendering head, hair & lighting on H100 ({int(now_t - t_gen)}s)...",
                            },
                        )
                gen_rc = gen_proc.wait()
                if gen_rc != 0:
                    err_tail = "\n".join(gen_tail_lines[-15:])[-800:].strip()
                    raise RuntimeError(
                        f"Generate failed (rc={gen_rc}): {err_tail}"
                    )
                print(f"[WONDER VisualEngine] Wan2.2 generate finished in {time.monotonic() - t_gen:.1f}s")

                # Require this job's own validated output file (no shared-directory newest-file fallback)
                raw_w, raw_h, raw_dur = _probe_video_meta(wan_raw_out, strict=True)
                print(
                    f"[WONDER VisualEngine] Job={job_id} validated raw Wan2.2 output "
                    f"path={wan_raw_out} size={wan_raw_out.stat().st_size}B "
                    f"actual_raw={raw_w}x{raw_h} duration={raw_dur:.3f}s"
                )

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 88,
                        "stepMessage": "Finalizing video with original audio...",
                    },
                )

                short_side = min(raw_w, raw_h)
                if short_side > target_short_side:
                    scale_ratio = target_short_side / float(short_side)
                    final_w = max(2, (int(round(raw_w * scale_ratio)) // 2) * 2)
                    final_h = max(2, (int(round(raw_h * scale_ratio)) // 2) * 2)
                else:
                    final_w = max(2, (raw_w // 2) * 2)
                    final_h = max(2, (raw_h // 2) * 2)

                pts_filter = ""
                if _vid_dur > 0.5 and raw_dur > 0.5 and abs(raw_dur - _vid_dur) / _vid_dur > 0.08:
                    pts_scale = _vid_dur / raw_dur
                    pts_filter = f"setpts=PTS*{pts_scale:.6f},fps=24,"
                    print(
                        f"[WONDER VisualEngine] Job={job_id} normalizing Wan2.2 timing "
                        f"raw_dur={raw_dur:.3f}s -> target_dur={_vid_dur:.3f}s (pts_scale={pts_scale:.4f})"
                    )

                subprocess.run(
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(wan_raw_out),
                        "-i",
                        str(driving_path),
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0?",
                        "-shortest",
                        "-vf",
                        f"{pts_filter}scale={final_w}:{final_h},format=yuv420p",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "fast",
                        "-crf",
                        "17",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "192k",
                        "-movflags",
                        "+faststart",
                        str(out_path),
                    ],
                    check=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )

                actual_w, actual_h, actual_dur = _probe_video_meta(out_path, strict=True)
                output_metadata = _probe_output_metadata(
                    out_path,
                    provider="modal",
                    actualMode=f"{pipeline}:{scope}",
                )
                actual_res_label = f"{actual_w}x{actual_h}"
                print(
                    f"[WONDER VisualEngine] Job={job_id} complete scope={scope} "
                    f"pipeline={pipeline} selected_reference_key={selected_source_key} "
                    f"requested_resolution={resolution} target_area={res_w}x{res_h} "
                    f"actual_output={actual_res_label} duration={actual_dur:.3f}s "
                    f"max_native_short_side={max_native_short_side}"
                )

                output_r2_key = f"users/{user_id}/visual/{scope}/{int(time.time())}-{job_id}.mp4"
                output_url = _upload_visual_to_r2(
                    out_path, user_id, job_id, scope, key_override=output_r2_key
                )

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "completed",
                        "progressPercent": 100,
                        "stepMessage": "Visual transfer complete",
                        "outputUrl": output_url,
                        "outputR2Key": output_r2_key,
                        "outputMetadata": output_metadata,
                        "width": actual_w,
                        "height": actual_h,
                        "durationSec": round(actual_dur, 3),
                        "engine": pipeline,
                        "scope": scope,
                        "selectedReferenceKey": selected_source_key,
                        "requestedResolution": resolution,
                        "actualResolution": actual_res_label,
                    },
                )
                return {
                    "status": "completed",
                    "outputUrl": output_url,
                    "outputR2Key": output_r2_key,
                    "outputMetadata": output_metadata,
                    "device": self.gpu_name,
                    "engine": pipeline,
                    "scope": scope,
                    "pipeline": pipeline,
                    "selectedReferenceKey": selected_source_key,
                    "requestedResolution": resolution,
                    "actualResolution": actual_res_label,
                    "width": actual_w,
                    "height": actual_h,
                    "durationSec": round(actual_dur, 3),
                }

        except Exception as exc:
            print(f"[WONDER VisualEngine] Transfer error: {exc}")
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": "Visual transfer failed",
                    "errorMessage": str(exc)[:300]
                    or "Unable to process visual transfer. Make sure a clear subject is visible.",
                },
            )
            raise


@app.function(image=visual_image)
@modal.asgi_app()
def fastapi_app():
    from fastapi import FastAPI, Request

    web_app = FastAPI(title="WONDER VisualEngine")

    @web_app.post("/visual_face")
    async def handle_face(request: Request):
        body = await request.json()
        call = await VisualEngine().render_transfer.spawn.aio(body, "face")
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/visual_body")
    async def handle_body(request: Request):
        body = await request.json()
        call = await VisualEngine().render_transfer.spawn.aio(body, "body")
        return {"accepted": True, "runId": call.object_id}

    return web_app
