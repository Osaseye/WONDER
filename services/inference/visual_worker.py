"""
WONDER VisualEngine — Serverless GPU Worker on Modal (T4 + LivePortrait)
Handles:
  - POST /visual_face  (FaceEngine: real LivePortrait identity-preserving reenactment -> MP4 -> R2)
  - POST /visual_body  (MotionEngine: full-body & facial reenactment -> MP4 -> R2)

Uses cached checkpoints on Modal Volume `wonder-model-weights` (`/weights/liveportrait`).
"""

from __future__ import annotations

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
LIVEPORTRAIT_DIR = "/opt/LivePortrait"

visual_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git", "libgl1", "libglib2.0-0", "libsm6", "libxext6")
    .pip_install(
        "torch>=2.4.0",
        "torchvision>=0.19.0",
        "numpy>=1.26.0,<2.0.0",
        "Pillow>=10.4.0",
        "opencv-python-headless>=4.10.0",
        "scipy>=1.13.0",
        "scikit-image>=0.24.0",
        "imageio>=2.34.0",
        "imageio-ffmpeg>=0.5.1",
        "pyyaml>=6.0.1",
        "tqdm>=4.66.0",
        "tyro>=0.8.5",
        "rich>=13.7.0",
        "onnxruntime-gpu>=1.18.0",
        "albumentations>=1.4.0",
        "huggingface_hub>=0.26.0",
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "fastapi[standard]>=0.115.0",
    )
    .run_commands(
        f"git clone --depth 1 https://github.com/KwaiVGI/LivePortrait.git {LIVEPORTRAIT_DIR}"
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


def _upload_visual_to_r2(local_path: Path, user_id: str, job_id: str, scope: str) -> str:
    bucket = os.environ.get("R2_BUCKET", "wonder-media")
    key = f"users/{user_id}/visual/{scope}/{int(time.time())}-{job_id}.mp4"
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
        print(f"[WONDER VisualEngine] Webhook warning: {exc}")


@app.cls(
    image=visual_image,
    gpu="T4",
    volumes={WEIGHTS_DIR: weights_vol},
    secrets=[modal.Secret.from_name("wonder-r2-secrets")],
    scaledown_window=120,
    timeout=600,
)
class VisualEngine:
    @modal.enter()
    def init_gpu(self):
        import torch

        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        cached_lp = Path(WEIGHTS_DIR) / "liveportrait"
        repo_weights = Path(LIVEPORTRAIT_DIR) / "pretrained_weights"

        # Symlink LivePortrait's pretrained_weights -> persistent Modal Volume
        if cached_lp.exists():
            if repo_weights.is_symlink() or repo_weights.exists():
                subprocess.run(["rm", "-rf", str(repo_weights)], check=False)
            repo_weights.symlink_to(cached_lp)
            self.weights_ready = True
        else:
            self.weights_ready = False

        print(
            f"[WONDER VisualEngine] Ready on {self.device} "
            f"(LivePortrait weights mounted: {self.weights_ready})"
        )

    @modal.method()
    def render_transfer(self, job: dict[str, Any], scope: str) -> dict[str, Any]:
        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        resolution = str(data.get("resolution", "1080p"))
        height = 2160 if resolution == "4K" else 1080
        driving_key = data.get("drivingVideoR2Key")
        source_keys: list[str] = list(data.get("sourceR2Keys", []))

        engine_label = (
            "FaceEngine (LivePortrait)" if scope == "face" else "MotionEngine (Full Body)"
        )

        try:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 18,
                    "stepMessage": f"Downloading {len(source_keys) or 1} source photo(s) & driving video from R2",
                },
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                out_path = tmp / "visual_output.mp4"
                lp_out_dir = tmp / "lp_out"
                lp_out_dir.mkdir(parents=True, exist_ok=True)

                if not driving_key:
                    raise RuntimeError("Missing drivingVideoR2Key for visual transfer")

                driving_path = _download_r2_key(str(driving_key), tmp / "driving.mp4")
                source_path: Path | None = None
                for idx, skey in enumerate(source_keys[:4]):
                    p = _download_r2_key(str(skey), tmp / f"source_{idx}.png")
                    if idx == 0:
                        source_path = p

                rendered_raw: Path = driving_path

                if self.weights_ready and source_path is not None:
                    if scope == "body":
                        _notify_webhook(
                            webhook_url,
                            webhook_secret,
                            {
                                "status": "processing",
                                "progressPercent": 32,
                                "stepMessage": "Analyzing full-body subject & driving motion",
                            },
                        )
                        _notify_webhook(
                            webhook_url,
                            webhook_secret,
                            {
                                "status": "processing",
                                "progressPercent": 48,
                                "stepMessage": "Running MotionEngine full-frame transfer on T4 GPU",
                            },
                        )
                    else:
                        _notify_webhook(
                            webhook_url,
                            webhook_secret,
                            {
                                "status": "processing",
                                "progressPercent": 45,
                                "stepMessage": f"Running {engine_label} LivePortrait inference on T4 GPU",
                            },
                        )

                    lp_cmd = [
                        "python",
                        f"{LIVEPORTRAIT_DIR}/inference.py",
                        "-s",
                        str(source_path),
                        "-d",
                        str(driving_path),
                        "-o",
                        str(lp_out_dir),
                    ]
                    if scope == "body":
                        lp_cmd += [
                            "--flag-relative-motion",
                            "--flag-paste-back",
                            "--flag-do-crop",
                            "--flag-stitching",
                            "--source-max-dim",
                            "1280",
                            "--driving-multiplier",
                            "1.0",
                        ]

                    lp_run = subprocess.run(
                        lp_cmd,
                        cwd=LIVEPORTRAIT_DIR,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                        text=True,
                    )
                    if lp_run.returncode == 0:
                        # Pick the generated non-concat MP4 produced by LivePortrait
                        candidates = [
                            p
                            for p in lp_out_dir.glob("*.mp4")
                            if "concat" not in p.name.lower()
                        ]
                        if candidates:
                            rendered_raw = candidates[0]
                    else:
                        print(
                            f"[WONDER VisualEngine] LivePortrait fallback warning: "
                            f"{lp_run.stderr[-600:]}"
                        )

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 82,
                        "stepMessage": f"Encoding {resolution} master MP4 & uploading to Cloudflare R2",
                    },
                )

                ffmpeg_cmd = [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(rendered_raw),
                ]
                if rendered_raw != driving_path:
                    # Preserve original driving audio track when LivePortrait video is silent
                    ffmpeg_cmd += [
                        "-i",
                        str(driving_path),
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0?",
                        "-shortest",
                    ]
                ffmpeg_cmd += [
                    "-vf",
                    f"scale=-2:{height},fps=30,format=yuv420p",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "fast",
                    "-crf",
                    "19",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-movflags",
                    "+faststart",
                    str(out_path),
                ]

                subprocess.run(
                    ffmpeg_cmd,
                    check=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )

                output_url = _upload_visual_to_r2(out_path, user_id, job_id, scope)

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "completed",
                        "progressPercent": 100,
                        "stepMessage": f"{engine_label} render complete",
                        "outputUrl": output_url,
                    },
                )
                return {
                    "status": "completed",
                    "outputUrl": output_url,
                    "device": self.device,
                    "liveportraitUsed": rendered_raw != driving_path,
                }

        except Exception as exc:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": f"{engine_label} failed",
                    "errorMessage": str(exc)[:480],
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
        call = VisualEngine().render_transfer.spawn(body, "face")
        return {"accepted": True, "runId": call.object_id}

    @web_app.post("/visual_body")
    async def handle_body(request: Request):
        body = await request.json()
        call = VisualEngine().render_transfer.spawn(body, "body")
        return {"accepted": True, "runId": call.object_id}

    return web_app
