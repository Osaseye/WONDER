"""
WONDER VisualEngine — Serverless GPU Worker on Modal (T4)
Handles:
  - POST /visual_face  (FaceEngine: multi-angle InsightFace + inswapper_128 + GFPGAN 1.4 video face swap -> MP4 -> R2)
  - POST /visual_body  (MotionEngine: full-body & facial reenactment via LivePortrait -> MP4 -> R2)

Uses cached checkpoints on Modal Volume `wonder-model-weights`:
  - `/weights/faceswap` (InsightFace buffalo_l, inswapper_128.onnx, gfpgan_1.4.onnx)
  - `/weights/liveportrait` (LivePortrait checkpoints)
"""

import math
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
FACESWAP_DIR = f"{WEIGHTS_DIR}/faceswap"
LIVEPORTRAIT_DIR = "/opt/LivePortrait"

INSWAPPER_URLS = [
    "https://huggingface.co/ezioruan/inswapper_128.onnx/resolve/main/inswapper_128.onnx",
    "https://huggingface.co/datasets/Gourieff/ReActor/resolve/main/models/inswapper_128.onnx",
]
GFPGAN_ONNX_URLS = [
    "https://huggingface.co/facefusion/models-3.0.0/resolve/main/gfpgan_1.4.onnx",
]

visual_image = (
    modal.Image.from_registry(
        "nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04",
        add_python="3.11",
    )
    .apt_install(
        "ffmpeg",
        "git",
        "build-essential",
        "libgl1",
        "libglib2.0-0",
        "libsm6",
        "libxext6",
    )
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
        "ffmpeg-python>=0.2.0",
        "pyyaml>=6.0.1",
        "tqdm>=4.66.0",
        "tyro>=0.8.5",
        "rich>=13.7.0",
        "cython>=3.0.0",
        "onnx>=1.16.0",
        "onnxruntime-gpu>=1.18.0",
        "insightface>=0.7.3",
        "einops>=0.8.0",
        "pykalman>=0.9.7",
        "lmdb>=1.5.1",
        "matplotlib>=3.8.0",
        "albumentations>=1.4.0,<2.0.0",
        "huggingface_hub>=0.26.0",
        "boto3>=1.35.0",
        "httpx>=0.27.0",
        "fastapi[standard]>=0.115.0",
    )
    .run_commands(
        "pip uninstall -y onnxruntime && pip install --force-reinstall --no-deps 'onnxruntime-gpu>=1.18.0'",
        f"git clone --depth 1 https://github.com/KwaiVGI/LivePortrait.git {LIVEPORTRAIT_DIR}",
    )
    .env(
        {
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


def _download_model_if_missing(dest: Path, urls: list[str], label: str) -> bool:
    """Download a model file atomically if missing or empty. Returns True if downloaded."""
    if dest.exists() and dest.stat().st_size > 1_000_000:
        return False

    import httpx

    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp_dest = dest.with_suffix(dest.suffix + ".tmp")
    last_err: Exception | None = None

    for url in urls:
        try:
            print(f"[WONDER VisualEngine] Downloading {label} from {url} ...")
            with httpx.Client(follow_redirects=True, timeout=300.0) as client:
                with client.stream("GET", url) as resp:
                    resp.raise_for_status()
                    with open(tmp_dest, "wb") as f:
                        for chunk in resp.iter_bytes(chunk_size=1024 * 1024):
                            if chunk:
                                f.write(chunk)
            if tmp_dest.stat().st_size < 1_000_000:
                raise RuntimeError(f"Downloaded {label} file is unexpectedly small")
            os.replace(tmp_dest, dest)
            print(f"[WONDER VisualEngine] Cached {label} at {dest} ({dest.stat().st_size} bytes)")
            return True
        except Exception as exc:
            last_err = exc
            print(f"[WONDER VisualEngine] Download failed for {label} ({url}): {exc}")
            if tmp_dest.exists():
                try:
                    tmp_dest.unlink()
                except OSError:
                    pass

    raise RuntimeError(f"Failed to download {label} from all mirrors: {last_err}")


def _get_ort_providers(use_cuda: bool) -> list[str]:
    import onnxruntime as ort

    if hasattr(ort, "preload_dlls"):
        try:
            ort.preload_dlls()
        except Exception:
            pass

    available = ort.get_available_providers()
    if use_cuda and "CUDAExecutionProvider" in available:
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]


def _build_feathered_ellipse_mask(size: int = 512):
    import cv2
    import numpy as np

    mask = np.zeros((size, size), dtype=np.float32)
    center = (size // 2, int(size * 0.53))
    axes = (int(size * 0.34), int(size * 0.41))
    cv2.ellipse(mask, center, axes, 0, 0, 360, 1.0, -1)
    mask = cv2.GaussianBlur(mask, (65, 65), 24)
    # Keep mask strictly 0 near crop borders to prevent any seam or box artifact
    border = 16
    mask[:border, :] = 0.0
    mask[-border:, :] = 0.0
    mask[:, :border] = 0.0
    mask[:, -border:] = 0.0
    mask = cv2.GaussianBlur(mask, (21, 21), 8)
    max_val = float(mask.max())
    if max_val > 0.0:
        mask = mask / max_val
    return mask


def _match_skin_tone_lab(restored_bgr, reference_bgr, inner_mask):
    """Subtly align LAB color statistics of GFPGAN output to the swapped crop for natural skin tone."""
    import cv2
    import numpy as np

    valid = inner_mask > 0.35
    if int(np.count_nonzero(valid)) < 256:
        return restored_bgr

    src_lab = cv2.cvtColor(restored_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    ref_lab = cv2.cvtColor(reference_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)

    out_lab = src_lab.copy()
    # Channel 0 (L): subtle 35% match to keep GFPGAN contrast; channels 1,2 (a,b): 75% match for natural skin tone
    blend_strengths = (0.35, 0.75, 0.75)
    for ch, strength in enumerate(blend_strengths):
        s_vals = src_lab[:, :, ch][valid]
        r_vals = ref_lab[:, :, ch][valid]
        s_mean, s_std = float(s_vals.mean()), float(s_vals.std()) + 1e-5
        r_mean, r_std = float(r_vals.mean()), float(r_vals.std()) + 1e-5
        scale = min(max(r_std / s_std, 0.7), 1.4)
        matched = (src_lab[:, :, ch] - s_mean) * scale + r_mean
        out_lab[:, :, ch] = src_lab[:, :, ch] * (1.0 - strength) + matched * strength

    out_lab = np.clip(out_lab, 0.0, 255.0).astype(np.uint8)
    return cv2.cvtColor(out_lab, cv2.COLOR_LAB2BGR)


@app.cls(
    image=visual_image,
    gpu="L4",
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
        self.ort_providers = _get_ort_providers(self.device == "cuda")

        # 1. LivePortrait weights symlink for `scope == "body"`
        cached_lp = Path(WEIGHTS_DIR) / "liveportrait"
        repo_weights = Path(LIVEPORTRAIT_DIR) / "pretrained_weights"
        if cached_lp.exists():
            if repo_weights.is_symlink() or repo_weights.exists():
                subprocess.run(["rm", "-rf", str(repo_weights)], check=False)
            repo_weights.symlink_to(cached_lp)
            self.weights_ready = True
        else:
            self.weights_ready = False

        # 2. FaceSwap engine state (InsightFace buffalo_l + inswapper_128 + GFPGAN 1.4 ONNX)
        self.faceswap_ready = False
        self.face_analyzer = None
        self.face_swapper = None
        self.gfpgan_session = None
        self.gfpgan_input_name = None
        self.feathered_mask = _build_feathered_ellipse_mask(512)

        try:
            self._ensure_faceswap_ready()
        except Exception as exc:
            print(f"[WONDER VisualEngine] FaceSwap warm-load warning (will retry on demand): {exc}")

        print(
            f"[WONDER VisualEngine] Ready on {self.device} "
            f"(providers={self.ort_providers}, faceswap={self.faceswap_ready}, "
            f"liveportrait={self.weights_ready})"
        )

    def _ensure_faceswap_ready(self) -> None:
        if self.faceswap_ready:
            return

        import insightface
        import onnxruntime as ort
        from insightface.app import FaceAnalysis

        if hasattr(ort, "preload_dlls"):
            try:
                ort.preload_dlls(cuda=True, cudnn=True)
            except Exception as preload_exc:
                print(f"[WONDER VisualEngine] ORT preload_dlls note: {preload_exc}")

        fs_root = Path(FACESWAP_DIR)
        fs_root.mkdir(parents=True, exist_ok=True)
        buffalo_dir = fs_root / "models" / "buffalo_l"
        had_buffalo = buffalo_dir.exists() and any(buffalo_dir.glob("*.onnx"))

        inswapper_path = fs_root / "inswapper_128.onnx"
        gfpgan_path = fs_root / "gfpgan_1.4.onnx"

        downloaded_any = False
        if _download_model_if_missing(inswapper_path, INSWAPPER_URLS, "inswapper_128.onnx"):
            downloaded_any = True
        if _download_model_if_missing(gfpgan_path, GFPGAN_ONNX_URLS, "gfpgan_1.4.onnx"):
            downloaded_any = True

        providers = self.ort_providers
        try:
            analyzer = FaceAnalysis(
                name="buffalo_l",
                root=str(fs_root),
                providers=providers,
            )
            ctx_id = 0 if "CUDAExecutionProvider" in providers else -1
            analyzer.prepare(ctx_id=ctx_id, det_size=(640, 640))
        except Exception as exc:
            print(f"[WONDER VisualEngine] FaceAnalysis GPU init failed ({exc}); falling back to CPU")
            providers = ["CPUExecutionProvider"]
            self.ort_providers = providers
            analyzer = FaceAnalysis(
                name="buffalo_l",
                root=str(fs_root),
                providers=providers,
            )
            analyzer.prepare(ctx_id=-1, det_size=(640, 640))

        if not had_buffalo and buffalo_dir.exists():
            downloaded_any = True

        try:
            swapper = insightface.model_zoo.get_model(
                str(inswapper_path),
                providers=providers,
            )
        except Exception as exc:
            print(f"[WONDER VisualEngine] INSwapper GPU init failed ({exc}); falling back to CPU")
            providers = ["CPUExecutionProvider"]
            self.ort_providers = providers
            swapper = insightface.model_zoo.get_model(
                str(inswapper_path),
                providers=providers,
            )

        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        try:
            gfpgan_sess = ort.InferenceSession(
                str(gfpgan_path),
                sess_options=sess_opts,
                providers=providers,
            )
        except Exception as exc:
            print(f"[WONDER VisualEngine] GFPGAN GPU init failed ({exc}); falling back to CPU")
            gfpgan_sess = ort.InferenceSession(
                str(gfpgan_path),
                sess_options=sess_opts,
                providers=["CPUExecutionProvider"],
            )

        if downloaded_any:
            try:
                weights_vol.commit()
                print("[WONDER VisualEngine] Committed FaceSwap weights to persistent Modal Volume")
            except Exception as exc:
                print(f"[WONDER VisualEngine] Volume commit warning: {exc}")

        self.face_analyzer = analyzer
        self.face_swapper = swapper
        self.gfpgan_session = gfpgan_sess
        self.gfpgan_input_name = gfpgan_sess.get_inputs()[0].name
        self.faceswap_ready = True
        print(
            f"[WONDER VisualEngine] ONNX active providers — "
            f"gfpgan={gfpgan_sess.get_providers()}, "
            f"inswapper={getattr(swapper, 'session', None).get_providers() if getattr(swapper, 'session', None) else providers}"
        )

    def _pick_largest_face(self, faces: list[Any]):
        def _score(f: Any) -> float:
            x1, y1, x2, y2 = f.bbox
            area = max(0.0, float(x2 - x1)) * max(0.0, float(y2 - y1))
            det = float(getattr(f, "det_score", 1.0))
            return area * max(det, 0.1)

        return max(faces, key=_score)

    def _select_target_face(
        self,
        faces: list[Any],
        prev_center: tuple[float, float] | None,
        frame_diag: float,
    ):
        if len(faces) == 1 or prev_center is None:
            return self._pick_largest_face(faces)

        px, py = prev_center
        max_jump = frame_diag * 0.25
        best_face = None
        best_dist = float("inf")
        for f in faces:
            x1, y1, x2, y2 = f.bbox
            cx, cy = 0.5 * float(x1 + x2), 0.5 * float(y1 + y2)
            dist = math.hypot(cx - px, cy - py)
            if dist < best_dist and dist <= max_jump:
                best_dist = dist
                best_face = f

        return best_face if best_face is not None else self._pick_largest_face(faces)

    def _build_multi_angle_source_face(self, source_paths: list[Path]):
        import cv2
        import numpy as np

        embeddings: list[Any] = []
        weights: list[float] = []
        base_face = None

        for idx, src_path in enumerate(source_paths):
            img = cv2.imread(str(src_path))
            if img is None:
                print(f"[WONDER VisualEngine] Skipping unreadable source image: {src_path.name}")
                continue

            faces = self.face_analyzer.get(img)
            if not faces:
                print(f"[WONDER VisualEngine] No face detected in source angle #{idx} ({src_path.name}); skipping")
                continue

            best = self._pick_largest_face(faces)
            emb = getattr(best, "normed_embedding", None)
            if emb is None and getattr(best, "embedding", None) is not None:
                raw_e = np.asarray(best.embedding, dtype=np.float32)
                n = float(np.linalg.norm(raw_e))
                if n > 0.0:
                    emb = raw_e / n

            if emb is None:
                continue

            emb_arr = np.asarray(emb, dtype=np.float32).reshape(-1)
            embeddings.append(emb_arr)
            # Front photo (idx == 0) gets slightly higher anchor weight while preserving multi-angle pose invariance
            weights.append(1.35 if idx == 0 else 1.0)
            if base_face is None:
                base_face = best

        if base_face is None or not embeddings:
            raise RuntimeError(
                "No clear face detected in the uploaded source photos. Please upload a clear front-facing photo."
            )

        stacked = np.stack(embeddings, axis=0)
        fused = np.average(stacked, axis=0, weights=np.asarray(weights, dtype=np.float32)).astype(np.float32)
        norm = float(np.linalg.norm(fused))
        if norm > 0.0:
            fused = fused / norm

        # InsightFace Face.normed_embedding is a property computed from self["embedding"]
        base_face["embedding"] = fused
        print(
            f"[WONDER VisualEngine] Multi-angle source identity fused from "
            f"{len(embeddings)}/{len(source_paths)} source photos"
        )
        return base_face

    def _restore_and_blend_face(self, swapped_frame, target_face):
        import cv2
        import numpy as np

        kps = getattr(target_face, "kps", None)
        if kps is None or len(kps) != 5 or self.gfpgan_session is None:
            return swapped_frame

        # Standard FFHQ 512x512 5-point landmark template for GFPGAN 1.4
        ffhq_512 = np.array(
            [
                [192.98138, 239.94708],
                [318.90277, 240.19360],
                [256.63416, 314.01935],
                [201.26117, 371.41043],
                [313.08905, 371.15118],
            ],
            dtype=np.float32,
        )

        affine_m, _ = cv2.estimateAffinePartial2D(
            np.asarray(kps, dtype=np.float32),
            ffhq_512,
            method=cv2.LMEDS,
        )
        if affine_m is None:
            return swapped_frame

        crop_bgr = cv2.warpAffine(
            swapped_frame,
            affine_m,
            (512, 512),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )

        # Preprocess BGR uint8 -> RGB float32 NCHW in [-1, 1]
        inp = crop_bgr[:, :, ::-1].astype(np.float32) / 255.0
        inp = (inp - 0.5) / 0.5
        inp = np.transpose(inp, (2, 0, 1))[np.newaxis, ...]

        out = self.gfpgan_session.run(None, {self.gfpgan_input_name: inp})[0][0]
        out = np.clip((out + 1.0) * 127.5, 0.0, 255.0).astype(np.uint8)
        restored_bgr = np.transpose(out, (1, 2, 0))[:, :, ::-1].copy()

        # Align skin tone in LAB space & blend 80% restored / 20% raw swap for natural texture
        restored_bgr = _match_skin_tone_lab(restored_bgr, crop_bgr, self.feathered_mask)
        blended_crop = cv2.addWeighted(restored_bgr, 0.80, crop_bgr, 0.20, 0)

        h, w = swapped_frame.shape[:2]
        inv_m = cv2.invertAffineTransform(affine_m)
        warped_face = cv2.warpAffine(
            blended_crop,
            inv_m,
            (w, h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(0, 0, 0),
        )
        warped_mask = cv2.warpAffine(
            self.feathered_mask,
            inv_m,
            (w, h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=0.0,
        )
        mask_3ch = np.clip(warped_mask, 0.0, 1.0)[:, :, np.newaxis]
        composited = (
            warped_face.astype(np.float32) * mask_3ch
            + swapped_frame.astype(np.float32) * (1.0 - mask_3ch)
        )
        return np.clip(composited, 0.0, 255.0).astype(np.uint8)

    def _run_video_faceswap(
        self,
        driving_path: Path,
        source_paths: list[Path],
        out_raw_path: Path,
        webhook_url: str | None,
        webhook_secret: str | None,
    ) -> dict[str, Any]:
        import cv2

        self._ensure_faceswap_ready()

        source_face = self._build_multi_angle_source_face(source_paths)

        cap = cv2.VideoCapture(str(driving_path))
        if not cap.isOpened():
            raise RuntimeError("Unable to open driving video for face swap")

        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if not math.isfinite(fps) or fps <= 1.0 or fps > 120.0:
            fps = 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if width <= 0 or height <= 0:
            cap.release()
            raise RuntimeError("Invalid driving video dimensions")

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(out_raw_path), fourcc, fps, (width, height))
        if not writer.isOpened():
            cap.release()
            raise RuntimeError("Unable to initialize output video writer")

        frame_diag = math.hypot(width, height)
        prev_center: tuple[float, float] | None = None
        frame_idx = 0
        swapped_frames = 0
        last_pct_sent = 35
        loop_t0 = time.monotonic()

        try:
            while True:
                ok, frame = cap.read()
                if not ok:
                    break

                faces = self.face_analyzer.get(frame)
                if faces:
                    target_face = self._select_target_face(faces, prev_center, frame_diag)
                    x1, y1, x2, y2 = target_face.bbox
                    prev_center = (0.5 * float(x1 + x2), 0.5 * float(y1 + y2))
                    swapped = self.face_swapper.get(
                        frame,
                        target_face,
                        source_face,
                        paste_back=True,
                    )
                    enhanced = self._restore_and_blend_face(swapped, target_face)
                    writer.write(enhanced)
                    swapped_frames += 1
                else:
                    writer.write(frame)

                frame_idx += 1
                if total_frames > 0:
                    pct = 35 + int((frame_idx / total_frames) * 48)
                    if pct >= last_pct_sent + 5 and pct <= 83:
                        last_pct_sent = pct
                        elapsed_loop = max(0.2, time.monotonic() - loop_t0)
                        fps_rate = frame_idx / elapsed_loop
                        rem_frames = max(0, total_frames - frame_idx)
                        rem_sec = int(max(6, (rem_frames / max(0.05, fps_rate)) + 8))
                        eta_label = (
                            f"~{rem_sec // 60}m {rem_sec % 60}s left"
                            if rem_sec >= 60
                            else f"~{rem_sec}s left"
                        )
                        _notify_webhook(
                            webhook_url,
                            webhook_secret,
                            {
                                "status": "processing",
                                "progressPercent": pct,
                                "stepMessage": f"Swapping face ({frame_idx}/{total_frames} frames · {eta_label})...",
                            },
                        )
        finally:
            cap.release()
            writer.release()

        if frame_idx == 0:
            raise RuntimeError("Driving video contained no readable video frames")
        if swapped_frames == 0:
            raise RuntimeError(
                "No clear face detected in the driving video. Please use a video with a visible face."
            )

        print(
            f"[WONDER VisualEngine] FaceSwap complete: {swapped_frames}/{frame_idx} frames swapped "
            f"at {width}x{height} @ {fps:.2f}fps"
        )
        return {
            "framesTotal": frame_idx,
            "framesSwapped": swapped_frames,
            "fps": fps,
            "width": width,
            "height": height,
        }

    @modal.method()
    def render_transfer(self, job: dict[str, Any], scope: str) -> dict[str, Any]:
        job_id = job["jobId"]
        user_id = job["userId"]
        data = job.get("payload", {})
        webhook_url = job.get("webhookUrl")
        webhook_secret = job.get("webhookSecret")

        resolution = str(data.get("resolution", "1080p"))
        target_short_side = 2160 if resolution == "4K" else 1080
        driving_key = data.get("drivingVideoR2Key")
        source_keys: list[str] = list(data.get("sourceR2Keys", []))

        try:
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "processing",
                    "progressPercent": 18,
                    "stepMessage": "Preparing your photo and video...",
                },
            )

            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                out_path = tmp / "visual_output.mp4"

                if not driving_key:
                    raise RuntimeError("Missing drivingVideoR2Key for visual transfer")

                driving_path = _download_r2_key(str(driving_key), tmp / "driving.mp4")
                source_paths: list[Path] = []
                for idx, skey in enumerate(source_keys[:4]):
                    raw_ext = Path(str(skey)).suffix.lower()
                    ext = raw_ext if raw_ext in {".png", ".jpg", ".jpeg", ".webp"} else ".png"
                    p = _download_r2_key(str(skey), tmp / f"source_{idx}{ext}")
                    source_paths.append(p)

                if not source_paths:
                    raise RuntimeError("Missing source photo for visual transfer")

                _notify_webhook(
                    webhook_url,
                    webhook_secret,
                    {
                        "status": "processing",
                        "progressPercent": 32,
                        "stepMessage": "Analyzing subject and motion...",
                    },
                )

                swap_stats: dict[str, Any] = {}
                if scope == "face":
                    rendered_raw = tmp / "faceswap_raw.mp4"
                    swap_stats = self._run_video_faceswap(
                        driving_path=driving_path,
                        source_paths=source_paths,
                        out_raw_path=rendered_raw,
                        webhook_url=webhook_url,
                        webhook_secret=webhook_secret,
                    )

                    _notify_webhook(
                        webhook_url,
                        webhook_secret,
                        {
                            "status": "processing",
                            "progressPercent": 85,
                            "stepMessage": "Finalizing video and original audio...",
                        },
                    )

                    # Preserve native orientation & FPS; cap shorter side at 1080p/4K and ensure even dimensions
                    src_w = int(swap_stats["width"])
                    src_h = int(swap_stats["height"])
                    short_side = min(src_w, src_h)
                    if short_side > target_short_side:
                        ratio = target_short_side / float(short_side)
                        out_w = max(2, int(round(src_w * ratio)) // 2 * 2)
                        out_h = max(2, int(round(src_h * ratio)) // 2 * 2)
                    else:
                        out_w = max(2, (src_w // 2) * 2)
                        out_h = max(2, (src_h // 2) * 2)
                    scale_filter = f"scale={out_w}:{out_h},format=yuv420p"
                    ffmpeg_cmd = [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(rendered_raw),
                        "-i",
                        str(driving_path),
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0?",
                        "-shortest",
                        "-vf",
                        scale_filter,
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
                        "-movflags",
                        "+faststart",
                        str(out_path),
                    ]
                else:
                    # scope == "body": preserve LivePortrait pipeline cleanly
                    if not self.weights_ready:
                        raise RuntimeError("Visual transfer weights are not mounted on volume")

                    lp_out_dir = tmp / "lp_out"
                    lp_out_dir.mkdir(parents=True, exist_ok=True)
                    source_path = source_paths[0]

                    _notify_webhook(
                        webhook_url,
                        webhook_secret,
                        {
                            "status": "processing",
                            "progressPercent": 48,
                            "stepMessage": "Generating visual transfer...",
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
                    if lp_run.returncode != 0:
                        print(
                            f"[WONDER VisualEngine] LivePortrait failed (rc={lp_run.returncode}):\n"
                            f"STDOUT:\n{lp_run.stdout[-1500:]}\n"
                            f"STDERR:\n{lp_run.stderr[-2500:]}"
                        )
                        raise RuntimeError(
                            "Unable to process visual transfer. Make sure a clear subject is visible in both photo and video."
                        )

                    candidates = [
                        p
                        for p in lp_out_dir.glob("*.mp4")
                        if "concat" not in p.name.lower()
                    ]
                    if not candidates:
                        print(
                            f"[WONDER VisualEngine] LivePortrait produced no output MP4.\n"
                            f"STDOUT:\n{lp_run.stdout[-1500:]}\n"
                            f"STDERR:\n{lp_run.stderr[-1500:]}"
                        )
                        raise RuntimeError(
                            "Unable to process visual transfer. Make sure a clear subject is visible in both photo and video."
                        )
                    rendered_raw = candidates[0]

                    _notify_webhook(
                        webhook_url,
                        webhook_secret,
                        {
                            "status": "processing",
                            "progressPercent": 82,
                            "stepMessage": "Finalizing your video...",
                        },
                    )

                    ffmpeg_cmd = [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(rendered_raw),
                        "-i",
                        str(driving_path),
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0?",
                        "-shortest",
                        "-vf",
                        f"scale=-2:{target_short_side},fps=30,format=yuv420p",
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
                        "stepMessage": "Visual transfer complete",
                        "outputUrl": output_url,
                    },
                )
                return {
                    "status": "completed",
                    "outputUrl": output_url,
                    "device": self.device,
                    "engine": "faceswap-insightface-gfpgan" if scope == "face" else "liveportrait",
                    "sourceAnglesProvided": len(source_paths),
                    **swap_stats,
                }

        except Exception as exc:
            print(f"[WONDER VisualEngine] Transfer error: {exc}")
            _notify_webhook(
                webhook_url,
                webhook_secret,
                {
                    "status": "failed",
                    "stepMessage": "Visual transfer failed",
                    "errorMessage": "Unable to process face transfer. Make sure a clear face is visible in both photo and video.",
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
