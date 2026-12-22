"""WONDER Milestone 2 offline worker metadata probe regression suite.

Generates deterministic synthetic local FFmpeg / WAV fixtures in a temp directory
and tests `_probe_output_metadata` directly from all three Python workers via AST
without starting Modal, touching R2, using a GPU, or making network calls.

Run from repo root:
    python tests/m2_worker_probe_test.py
"""
from __future__ import annotations

import ast
import inspect
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
WORKERS = ROOT / "services" / "inference"


def load_worker_functions(filename: str) -> dict[str, Any]:
    """Load top-level helper functions and safe constants via AST (no modal import)."""
    path = WORKERS / filename
    tree = ast.parse(path.read_text(encoding="utf-8-sig"))
    defs: list[ast.stmt] = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef):
            node.decorator_list = []
            defs.append(node)
        elif isinstance(node, ast.ClassDef) and node.name.endswith("Error"):
            defs.append(node)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id in {
                "RESOLUTION_MAP",
                "COLOR_LOOK_FILTERS",
                "EDGE_VOICE_PRESET_MAP",
                "VOICE_PRESET_MAP",
                "KNOWN_STOCK_PRESET_IDS",
                "ALLOWED_VISUAL_RESOLUTIONS",
                "DEFAULT_PROVIDER",
            }:
                defs.append(node)
        elif isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if any(
                name in {
                    "RESOLUTION_MAP",
                    "COLOR_LOOK_FILTERS",
                    "EDGE_VOICE_PRESET_MAP",
                    "VOICE_PRESET_MAP",
                    "KNOWN_STOCK_PRESET_IDS",
                    "ALLOWED_VISUAL_RESOLUTIONS",
                }
                for name in targets
            ):
                defs.append(node)

    ns: dict[str, Any] = {
        "__name__": f"wonder_m2_probe_{path.stem}",
        "Any": Any,
        "Path": Path,
        "json": json,
        "math": math,
        "os": os,
        "shutil": shutil,
        "subprocess": subprocess,
        "tempfile": tempfile,
    }
    exec(compile(ast.Module(body=defs, type_ignores=[]), str(path), "exec"), ns)
    return ns


def run_cmd(*args: object) -> bytes:
    return subprocess.check_output([str(a) for a in args], stderr=subprocess.PIPE)


def generate_fixtures(d: Path) -> dict[str, Path]:
    landscape_av = d / "landscape_av.mp4"
    run_cmd(
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=640x360:r=30:d=2",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=2",
        "-ac",
        "2",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        landscape_av,
    )

    portrait_silent = d / "portrait_silent.mp4"
    run_cmd(
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=360x640:r=24:d=1.5",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        portrait_silent,
    )

    audio_48k = d / "audio_48k.wav"
    run_cmd(
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=880:sample_rate=48000:duration=3",
        "-ac",
        "1",
        audio_48k,
    )

    empty_file = d / "empty.mp4"
    empty_file.write_bytes(b"")

    corrupt_file = d / "corrupt.mp4"
    corrupt_file.write_bytes(b"not a real media file at all 1234567890")

    return {
        "landscape_av": landscape_av,
        "portrait_silent": portrait_silent,
        "audio_48k": audio_48k,
        "empty": empty_file,
        "corrupt": corrupt_file,
        "missing": d / "does_not_exist.mp4",
    }


def call_probe(fn, path: Path, **extra: Any) -> dict[str, Any]:
    sig = inspect.signature(fn)
    params = sig.parameters
    has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
    kwargs = {k: v for k, v in extra.items() if has_var_kw or k in params}
    result = fn(path, **kwargs)
    assert isinstance(result, dict), f"Expected dict from _probe_output_metadata, got {type(result)}"
    return result


def assert_not_hardcoded_duration(meta: dict[str, Any], expected: float, tol: float, label: str) -> None:
    dur = meta.get("durationSec")
    assert isinstance(dur, (int, float)) and not isinstance(dur, bool), (
        f"{label}: expected numeric durationSec, got {dur!r}"
    )
    assert abs(float(dur) - expected) <= tol, (
        f"{label}: expected durationSec ~{expected}s (±{tol}s), got {dur}s"
    )


def assert_rejects_invalid(fn, fixtures: dict[str, Path], label: str) -> None:
    for bad_key in ("missing", "empty", "corrupt"):
        bad_path = fixtures[bad_key]
        raised: Exception | None = None
        returned: Any = None
        try:
            returned = call_probe(fn, bad_path)
        except Exception as exc:  # noqa: BLE001
            raised = exc
        assert raised is not None, (
            f"{label} ({bad_key}): expected exception on invalid media, got {returned!r}"
        )
        assert not isinstance(raised, (NameError, AttributeError, SyntaxError, TypeError)), (
            f"{label} ({bad_key}): harness/code bug instead of probe error: {type(raised).__name__}: {raised}"
        )


def run_suite() -> int:
    results: list[tuple[str, bool, str]] = []

    def check(test_id: str, fn) -> None:
        try:
            detail = fn()
            results.append((test_id, True, detail))
            print(f"[PASS] {test_id}: {detail}")
        except Exception as exc:  # noqa: BLE001
            results.append((test_id, False, str(exc)))
            print(f"[FAIL] {test_id}: {exc}")

    with tempfile.TemporaryDirectory(prefix="wonder-m2-probe-") as tmpdir:
        d = Path(tmpdir)
        fixtures = generate_fixtures(d)

        for worker_file, check_video, check_audio in [
            ("create_worker.py", True, True),
            ("visual_worker.py", True, False),
            ("voice_worker.py", False, True),
        ]:
            def make_test(wf: str, do_video: bool, do_audio: bool):
                def _run() -> str:
                    ns = load_worker_functions(wf)
                    assert "_probe_output_metadata" in ns, (
                        f"{wf} does not define top-level _probe_output_metadata"
                    )
                    probe = ns["_probe_output_metadata"]
                    notes: list[str] = []

                    if do_video:
                        meta_land = call_probe(
                            probe,
                            fixtures["landscape_av"],
                            provider="modal",
                            actualMode="landscape",
                        )
                        assert_not_hardcoded_duration(meta_land, 2.0, 0.15, f"{wf} landscape_av")
                        assert meta_land.get("width") == 640, f"{wf}: width={meta_land.get('width')}"
                        assert meta_land.get("height") == 360, f"{wf}: height={meta_land.get('height')}"
                        assert meta_land.get("hasVideo") is True, f"{wf}: hasVideo={meta_land.get('hasVideo')}"
                        assert meta_land.get("hasAudio") is True, f"{wf}: hasAudio={meta_land.get('hasAudio')}"
                        fps = meta_land.get("fps")
                        assert isinstance(fps, (int, float)) and abs(float(fps) - 30.0) <= 0.5, (
                            f"{wf}: expected fps ~30, got {fps!r}"
                        )
                        sr = meta_land.get("sampleRate")
                        assert sr == 48000, f"{wf}: expected sampleRate 48000, got {sr!r}"
                        assert isinstance(meta_land.get("codec"), str) and meta_land["codec"], (
                            f"{wf}: expected non-empty codec, got {meta_land.get('codec')!r}"
                        )
                        notes.append(
                            f"landscape={meta_land['width']}x{meta_land['height']}@{fps}fps/{meta_land['durationSec']}s/sr={sr}"
                        )

                        meta_port = call_probe(
                            probe,
                            fixtures["portrait_silent"],
                            provider="modal",
                            actualMode="portrait",
                        )
                        assert_not_hardcoded_duration(meta_port, 1.5, 0.15, f"{wf} portrait_silent")
                        assert meta_port.get("width") == 360, f"{wf}: port width={meta_port.get('width')}"
                        assert meta_port.get("height") == 640, f"{wf}: port height={meta_port.get('height')}"
                        assert meta_port.get("hasVideo") is True
                        assert meta_port.get("hasAudio") is False, f"{wf}: expected hasAudio=False, got {meta_port.get('hasAudio')!r}"
                        pfps = meta_port.get("fps")
                        assert isinstance(pfps, (int, float)) and abs(float(pfps) - 24.0) <= 0.5, (
                            f"{wf}: expected port fps ~24, got {pfps!r}"
                        )
                        notes.append(
                            f"portrait_silent={meta_port['width']}x{meta_port['height']}@{pfps}fps/{meta_port['durationSec']}s/audio=False"
                        )

                    if do_audio:
                        meta_wav = call_probe(
                            probe,
                            fixtures["audio_48k"],
                            provider="modal",
                            actualSpeaker="tunde-ng",
                            actualMode="tts",
                        )
                        assert_not_hardcoded_duration(meta_wav, 3.0, 0.1, f"{wf} audio_48k")
                        assert meta_wav.get("hasAudio") is True, f"{wf}: wav hasAudio={meta_wav.get('hasAudio')}"
                        assert meta_wav.get("hasVideo") is False, f"{wf}: wav hasVideo={meta_wav.get('hasVideo')}"
                        assert meta_wav.get("sampleRate") == 48000, (
                            f"{wf}: wav expected sampleRate 48000, got {meta_wav.get('sampleRate')!r}"
                        )
                        assert isinstance(meta_wav.get("codec"), str) and meta_wav["codec"], (
                            f"{wf}: wav expected non-empty codec, got {meta_wav.get('codec')!r}"
                        )
                        notes.append(f"wav=sr={meta_wav['sampleRate']}/{meta_wav['durationSec']}s/codec={meta_wav['codec']}")

                    assert_rejects_invalid(probe, fixtures, wf)
                    notes.append("invalid(missing/empty/corrupt)=rejected")
                    return "; ".join(notes)

                return _run

            check(f"M2-PROBE:{worker_file}", make_test(worker_file, check_video, check_audio))

    failed = [r for r in results if not r[1]]
    print(f"\nSummary: {len(results) - len(failed)}/{len(results)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(run_suite())
