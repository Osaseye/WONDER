"""
One-shot Modal script to download and cache open-source LivePortrait & LatentSync
checkpoints onto the persistent `wonder-model-weights` Modal Volume (`/weights`).

Run once:
  .\.venv\Scripts\modal.exe run download_weights.py
"""

from __future__ import annotations

from pathlib import Path
import modal

app = modal.App("wonder-weights-downloader")
weights_vol = modal.Volume.from_name("wonder-model-weights", create_if_missing=True)

dl_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "huggingface_hub>=0.26.0",
    "hf-transfer>=0.1.8",
)


@app.function(
    image=dl_image,
    volumes={"/weights": weights_vol},
    timeout=1800,
    env={"HF_HUB_ENABLE_HF_TRANSFER": "1"},
)
def fetch_all_weights() -> dict[str, object]:
    from huggingface_hub import snapshot_download

    lp_dir = Path("/weights/liveportrait")
    ls_dir = Path("/weights/latentsync")
    lp_dir.mkdir(parents=True, exist_ok=True)
    ls_dir.mkdir(parents=True, exist_ok=True)

    print("[1/2] Downloading KlingTeam/LivePortrait weights into /weights/liveportrait ...")
    snapshot_download(
        repo_id="KlingTeam/LivePortrait",
        local_dir=str(lp_dir),
        ignore_patterns=["*.git*", "README.md", "docs/*"],
    )

    print("[2/2] Downloading ByteDance/LatentSync-1.5 weights into /weights/latentsync ...")
    snapshot_download(
        repo_id="ByteDance/LatentSync-1.5",
        local_dir=str(ls_dir),
        allow_patterns=["latentsync_unet.pt", "whisper/tiny.pt", "config.json"],
    )

    weights_vol.commit()

    lp_files = sum(1 for _ in lp_dir.rglob("*") if _.is_file())
    ls_files = sum(1 for _ in ls_dir.rglob("*") if _.is_file())
    print(f"Done! Cached {lp_files} LivePortrait files and {ls_files} LatentSync files.")
    return {"liveportrait_files": lp_files, "latentsync_files": ls_files}


@app.local_entrypoint()
def main():
    result = fetch_all_weights.remote()
    print("Volume commit verified:", result)
