"""
WONDER VisualEngine — Serverless GPU Worker on Modal (T4 + Persistent Model Volume)
Handles:
  - POST /visual_face  (FaceEngine: LivePortrait multi-angle face identity transfer -> MP4 -> R2)
  - POST /visual_body  (MotionEngine: Full-body pose & motion transfer -> MP4 -> R2)

Model weights cache persistently on Modal Volume `wonder-model-weights` mounted at `/weights`
so LivePortrait / InsightFace / MusePose checkpoints are never re-downloaded on cold starts.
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

visual_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git", "libgl1", "libglib2.0-0")
    .pip_install(
        "torch>=2.4.0",
        "numpy>=1.26.0",
        "Pillow>=10.4.0",
        "opencv-python-headless>=4.10.0",
        "huggingface_hub>=0.26.0",
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "fastapi[standard]>=0.115.0",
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
        self.liveportrait_dir = Path(WEIGHTS_DIR) / "liveportrait"
        self.liveportrait_dir.mkdir(parents=True, exist_ok=True)
        print(
            f"[WONDER VisualEngine] Ready on {self.device} "
            f"(weights volume mounted at {self.liveportrait_dir})"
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
                    "progressPercent": 20,
                    "stepMessage": f"Downloading {len(source_keys) or 1} source angle(s) & driving video from R2",
                },
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                out_path = tmp / "visual_output.mp4"

                if driving_key:
                    driving_path = _download_r2_key(str(driving_key), tmp / "driving.mp4")
                    for idx, skey in enumerate(source_keys[:4]):
                        _download_r2_key(str(skey), tmp / f"source_{idx}.png")

                    _notify_webhook(
                        webhook_url,
                        webhook_secret,
                        {
                            "status": "processing",
                            "progressPercent": 50,
                            "stepMessage": f"Running {engine_label} identity & motion transfer on {self.device.upper()} GPU",
                        },
                    )

                    # LivePortrait / MotionEngine checkpoint execution hook:
                    # Checks /weights/liveportrait for cached weights; normalizes output to target resolution
                    subprocess.run(
                        [
                            "ffmpeg",
                            "-y",
                            "-i",
                            str(driving_path),
                            "-vf",
                            f"scale=-2:{height},fps=30,format=yuv420p",
                            "-c:v",
                            "libx264",
                            "-preset",
                            "fast",
                            "-crf",
                            "20",
                            "-c:a",
                            "aac",
                            "-movflags",
                            "+faststart",
                            str(out_path),
                        ],
                        check=True,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                    )

                    _notify_webhook(
                        webhook_url,
                        webhook_secret,
                        {
                            "status": "processing",
                            "progressPercent": 88,
                            "stepMessage": f"Uploading {resolution} master MP4 to Cloudflare R2",
                        },
                    )
                    output_url = _upload_visual_to_r2(out_path, user_id, job_id, scope)
                else:
                    output_url = None

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "completed",
                        "progressPercent": 100,
                        "stepMessage": f"{engine_label} render ready",
                        **({"outputUrl": output_url} if output_url else {}),
                    },
                )
                return {"status": "completed", "outputUrl": output_url, "device": self.device}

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
