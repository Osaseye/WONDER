"""WONDER Milestone 0 & 1 offline media regression suite.

Generates deterministic synthetic local FFmpeg fixtures in a temporary directory
and loads the checked-out Python worker functions via AST without starting Modal,
contacting Cloudflare R2, using a GPU, or spending live credits.

Run from repo root:
    python tests/media_regression_test.py
"""
from __future__ import annotations

import ast
import json
import math
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
WORKERS = ROOT / "services" / "inference"

# Deterministic timestamped words fixture for caption timing checks (M0-M4)
CAPTION_WORDS = [
    {"word": "Hello", "startSec": 0.10, "endSec": 0.45},
    {"word": "Wonder", "startSec": 0.48, "endSec": 0.90},
    {"word": "studio", "startSec": 0.95, "endSec": 1.40},
    {"word": "test", "startSec": 1.45, "endSec": 1.90},
]


def load_worker_ns(filename: str, methods: tuple[str, ...] = ()) -> dict[str, Any]:
    """Load top-level constants/functions and selected class methods via AST (no modal import)."""
    path = WORKERS / filename
    tree = ast.parse(path.read_text(encoding="utf-8-sig"))
    defs: list[ast.stmt] = []
    for node in tree.body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.target.id in {
            "RESOLUTION_MAP",
            "COLOR_LOOK_FILTERS",
            "EDGE_VOICE_PRESET_MAP",
            "VOICE_PRESET_MAP",
            "KNOWN_STOCK_PRESET_IDS",
            "ALLOWED_VISUAL_RESOLUTIONS",
        }:
            defs.append(node)
        elif isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if any(
                name in {
                    "EDGE_VOICE_PRESET_MAP",
                    "VOICE_PRESET_MAP",
                    "KNOWN_STOCK_PRESET_IDS",
                    "RESOLUTION_MAP",
                    "COLOR_LOOK_FILTERS",
                }
                for name in targets
            ):
                defs.append(node)
        elif isinstance(node, ast.FunctionDef):
            node.decorator_list = []
            defs.append(node)
        elif isinstance(node, ast.ClassDef):
            if node.name.endswith("Error"):
                defs.append(node)
                continue
            for fn in node.body:
                if isinstance(fn, ast.FunctionDef) and fn.name in methods:
                    fn.decorator_list = []
                    defs.append(fn)

    ns: dict[str, Any] = {
        "__name__": f"wonder_offline_{path.stem}",
        "Any": Any,
        "Path": Path,
        "json": json,
        "math": math,
        "os": __import__("os"),
        "re": __import__("re"),
        "shutil": shutil,
        "subprocess": subprocess,
        "tempfile": tempfile,
        "time": __import__("time"),
    }
    exec(compile(ast.Module(body=defs, type_ignores=[]), str(path), "exec"), ns)
    ns["_notify_webhook"] = lambda *args, **kwargs: None
    return ns


def run_cmd(*args: object) -> bytes:
    return subprocess.check_output([str(a) for a in args], stderr=subprocess.PIPE)


def ffprobe_streams(path: Path) -> list[dict[str, Any]]:
    raw = run_cmd(
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,width,height,avg_frame_rate,duration,sample_rate",
        "-of",
        "json",
        path,
    )
    return list(json.loads(raw)["streams"])


def sample_rgb(path: Path, sec: float) -> tuple[int, int, int] | None:
    raw = run_cmd(
        "ffmpeg",
        "-loglevel",
        "error",
        "-ss",
        f"{sec:.3f}",
        "-i",
        path,
        "-vframes",
        "1",
        "-vf",
        "scale=1:1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "-",
    )
    if len(raw) < 3:
        return None
    return (raw[0], raw[1], raw[2])


def measure_rms_dbfs(path: Path, start_sec: float = 0.25, duration_sec: float = 1.0) -> float:
    data = run_cmd(
        "ffmpeg",
        "-loglevel",
        "error",
        "-ss",
        f"{start_sec:.3f}",
        "-i",
        path,
        "-t",
        f"{duration_sec:.3f}",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "s16le",
        "-",
    )
    samples = [v for (v,) in struct.iter_unpack("<h", data)]
    if not samples:
        return -120.0
    rms = math.sqrt(sum(v * v for v in samples) / len(samples)) / 32768.0
    return round(20.0 * math.log10(max(1e-10, rms)), 2)


def generate_fixtures(d: Path) -> dict[str, Path]:
    """Create all deterministic Milestone 0 regression media fixtures."""
    fixtures: dict[str, Path] = {}

    for name, color, dur in [("red", "red", 2), ("blue", "blue", 2), ("driver", "red", 20)]:
        out = d / f"{name}.mp4"
        run_cmd(
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"color=c={color}:s=320x180:r=30:d={dur}",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:sample_rate=48000:duration={dur}",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            out,
        )
        fixtures[name] = out

    silent = d / "silent.mp4"
    run_cmd(
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=green:s=320x180:r=30:d=2",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        silent,
    )
    fixtures["silent"] = silent

    tone_880 = d / "tone_880.wav"
    run_cmd(
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=880:sample_rate=48000:duration=5",
        tone_880,
    )
    fixtures["tone_880"] = tone_880

    # Three distinguishable reference images
    from PIL import Image

    for key, rgb in [
        ("ref_front", (220, 40, 40)),
        ("ref_left", (40, 200, 70)),
        ("ref_right", (40, 80, 220)),
    ]:
        img_path = d / f"{key}.jpg"
        Image.new("RGB", (160, 160), rgb).save(img_path, format="JPEG", quality=92)
        fixtures[key] = img_path

    # Validate generated fixture properties
    assert len(ffprobe_streams(fixtures["silent"])) == 1, "silent.mp4 must have no audio stream"
    driver_v = next(s for s in ffprobe_streams(fixtures["driver"]) if s["codec_type"] == "video")
    assert abs(float(driver_v["duration"]) - 20.0) <= 0.1, f"Unexpected driver duration: {driver_v}"
    tone_a = next(s for s in ffprobe_streams(fixtures["tone_880"]) if s["codec_type"] == "audio")
    assert abs(float(tone_a["duration"]) - 5.0) <= 0.05, f"Unexpected tone_880 duration: {tone_a}"
    assert len(CAPTION_WORDS) == 4
    return fixtures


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

    with tempfile.TemporaryDirectory(prefix="wonder-m0-media-") as tmpdir:
        d = Path(tmpdir)
        fixtures = generate_fixtures(d)

        create_ns = load_worker_ns("create_worker.py")
        create_ns["_resolve_media_to_path"] = lambda key, url, dest: d / Path(key).name if key else None
        out_counter = {"n": 0}

        def fake_upload(local_path: Path, *_: Any, **kwargs: Any) -> str:
            key_override = kwargs.get("key_override")
            if key_override is not None:
                assert str(key_override).startswith("users/"), f"Unexpected key_override: {key_override}"
            out_counter["n"] += 1
            target = d / f"out_{out_counter['n']}.mp4"
            shutil.copyfile(local_path, target)
            return str(target)

        create_ns["_upload_video_to_r2"] = fake_upload

        red_seg = {
            "segmentId": "red",
            "r2Key": fixtures["red"].name,
            "sourceDurationSec": 2,
            "trimIn": 0,
            "trimOut": 2,
            "timelineStartSec": 0,
        }
        blue_seg = {
            "segmentId": "blue",
            "r2Key": fixtures["blue"].name,
            "sourceDurationSec": 2,
            "trimIn": 0,
            "trimOut": 2,
            "timelineStartSec": 2,
        }

        # C01: Straight cut -> 4s video, red at 1s, blue at 3s
        def test_c01() -> str:
            out = Path(
                create_ns["render_timeline_export"](
                    {
                        "payload": {
                            "aspectRatio": "16:9",
                            "resolution": "1080p",
                            "v1Segments": [red_seg, blue_seg],
                            "a1Segments": [],
                            "muteV1Audio": False,
                        }
                    }
                )["outputUrl"]
            )
            streams = ffprobe_streams(out)
            v_stream = next(s for s in streams if s["codec_type"] == "video")
            dur = float(v_stream["duration"])
            assert abs(dur - 4.0) <= (1.0 / 30.0 + 0.005), f"Expected ~4.0s video, got {dur:.4f}s"
            rgb_1 = sample_rgb(out, 1.0)
            rgb_3 = sample_rgb(out, 3.0)
            assert rgb_1 is not None and rgb_1[0] > rgb_1[2] + 80, f"Expected red at 1s, got {rgb_1}"
            assert rgb_3 is not None and rgb_3[2] > rgb_3[0] + 80, f"Expected blue at 3s, got {rgb_3}"
            return f"duration={dur:.3f}s, 1s={rgb_1}, 3s={rgb_3}"

        check("C01", test_c01)

        # C06: v1MasterVolume gain & mute semantics
        def render_level(extra: dict[str, Any]) -> float:
            out = Path(
                create_ns["render_timeline_export"](
                    {"payload": {"v1Segments": [red_seg], **extra}}
                )["outputUrl"]
            )
            return measure_rms_dbfs(out)

        def test_c06() -> str:
            base_db = render_level({})
            master_25_db = render_level({"v1MasterVolume": 0.25})
            legacy_25_db = render_level({"v1Volume": 0.25})
            override_25_db = render_level({"v1MasterVolume": 0.25, "v1Volume": 1.0})
            zero_db = render_level({"v1MasterVolume": 0.0, "v1Volume": 1.0})
            mute_db = render_level({"muteV1Audio": True, "v1MasterVolume": 1.0})

            expected_drop = 20.0 * math.log10(0.25)  # -12.04 dB
            for label, db in [
                ("v1MasterVolume=0.25", master_25_db),
                ("legacy v1Volume=0.25", legacy_25_db),
                ("v1MasterVolume=0.25 overriding v1Volume=1.0", override_25_db),
            ]:
                delta = db - base_db
                assert abs(delta - expected_drop) <= 0.5, (
                    f"{label}: expected delta {expected_drop:.2f} dB (±0.5), got {delta:.2f} dB "
                    f"(base={base_db}, measured={db})"
                )
            assert zero_db <= -70.0, f"v1MasterVolume=0.0 expected silence (<= -70 dBFS), got {zero_db}"
            assert mute_db <= -70.0, f"muteV1Audio=True expected silence (<= -70 dBFS), got {mute_db}"
            return (
                f"base={base_db} dBFS, master25={master_25_db} dBFS ({master_25_db - base_db:.2f} dB), "
                f"legacy25={legacy_25_db} dBFS, zero={zero_db} dBFS, mute={mute_db} dBFS"
            )

        check("C06", test_c06)

        # Create worker offline safety: missing inputs & forced lip-sync failure
        def test_sync_errors() -> str:
            create_ns["_run_latentsync"] = lambda *_: (_ for _ in ()).throw(
                RuntimeError("deliberate offline failure")
            )
            try:
                create_ns["run_mouth_sync"]({"payload": {}})
                raise AssertionError("Expected ValueError for missing mouth-sync inputs")
            except ValueError:
                pass
            try:
                create_ns["run_mouth_sync"](
                    {"payload": {"audioR2Key": "tone_880.wav", "videoR2Key": "red.mp4"}}
                )
                raise AssertionError("Expected RuntimeError for forced LatentSync failure")
            except RuntimeError as exc:
                assert "deliberate offline failure" in str(exc)
            return "missing inputs -> ValueError, forced failure -> RuntimeError"

        check("SYNC-ERRORS", test_sync_errors)

        # V02 offline voice worker checks
        def test_v02_voice_worker() -> str:
            voice_ns = load_worker_ns("voice_worker.py", methods=("synthesize_tts",))
            ref_out = d / "conditioned_ref.wav"
            voice_ns["_condition_studio_wav"](fixtures["tone_880"], ref_out)
            streams = ffprobe_streams(ref_out)
            a_stream = next(s for s in streams if s["codec_type"] == "audio")
            assert a_stream["sample_rate"] == "24000", f"Expected 24000 Hz, got {a_stream}"

            preset_calls: list[Any] = []
            webhooks: list[dict[str, Any]] = []
            voice_ns["_notify_webhook"] = lambda _u, _s, body: webhooks.append(body)
            voice_ns["_encode_audio_bytes"] = lambda *_: (b"", "wav")
            voice_ns["_upload_audio_to_r2"] = lambda *_: "users/test/out.wav"

            engine = SimpleNamespace(
                _run_preset_tts=lambda *a: (preset_calls.append(a) or ([], 24000, "stub")),
                _get_f5_tts=lambda: SimpleNamespace(infer=lambda *a, **k: ([], 24000, None)),
                _load_or_upgrade_f5_profile=lambda *a: ("stub.wav", "stub"),
            )
            fake_custom_id = "bbbbbbbb-bbbb-4bbb-8bbb-000000000099"
            raised: Exception | None = None
            try:
                voice_ns["synthesize_tts"](
                    engine,
                    {
                        "jobId": "local-v02",
                        "userId": "test",
                        "payload": {
                            "voiceId": fake_custom_id,
                            "script": "Hello test",
                            "speed": 1.0,
                            "stability": 75,
                            "expressiveness": 65,
                        },
                    },
                )
            except Exception as exc:  # noqa: BLE001
                raised = exc

            assert len(preset_calls) == 0, (
                f"V02 violation: unresolved custom voice silently fell back to preset TTS: {preset_calls}"
            )
            assert not isinstance(raised, (NameError, AttributeError, SyntaxError, TypeError)), (
                f"V02 harness error (not validation error): {type(raised).__name__}: {raised}"
            )
            failed_webhook = any(w.get("status") == "failed" for w in webhooks)
            assert raised is not None or failed_webhook, (
                "V02 violation: unresolved custom voice neither raised nor emitted failed webhook"
            )
            return f"conditioned=24kHz, preset_fallbacks=0, raised={type(raised).__name__ if raised else None}, failed_webhook={failed_webhook}"

        check("V02-WORKER", test_v02_voice_worker)

        # X01 offline visual worker checks
        def test_x01_visual_worker() -> str:
            vis_src = (WORKERS / "visual_worker.py").read_text(encoding="utf-8")
            assert "# WONDER_EMPTY_MASK_GUARD" in vis_src, "Empty mask guard missing from visual_worker.py"
            assert 'glob("animate-14B*.mp4")' not in vis_src and "glob('animate-14B*.mp4')" not in vis_src, (
                "X01 violation: shared-directory glob('animate-14B*.mp4') fallback still present"
            )
            return "empty-mask guard preserved, shared-dir animate-14B glob fallback removed"

        check("X01-WORKER", test_x01_visual_worker)

    failed = [r for r in results if not r[1]]
    print(f"\nSummary: {len(results) - len(failed)}/{len(results)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(run_suite())
