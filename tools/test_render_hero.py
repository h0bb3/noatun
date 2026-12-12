"""Synthetic FFmpeg integration and failure injection; never touches the real site's assets."""

import copy
import json
import os
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import render_hero as hero

ROOT = Path(__file__).resolve().parents[1]
COMMIT = "a" * 40

# A stand-in for a stuck ffprobe/ffmpeg/renderer: records its own and a
# grandchild's pid, then hangs. Real processes, so timeouts and signals are real.
HANG = """#!/usr/bin/env python3
import os, subprocess, sys, time
child = subprocess.Popen(["sleep", "600"])
with open(os.environ["HERO_TEST_PIDS"], "a") as out:
    out.write(f"{os.getpid()} {child.pid}\\n")
time.sleep(600)
"""


def alive(pid):
    try:
        state = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0]
    except (FileNotFoundError, ProcessLookupError):
        return False
    return state != "Z"


def wait_for(predicate, seconds=20):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.05)
    return False


class HeroTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
            raise RuntimeError("Install FFmpeg with libx264 and ffprobe before running these tests")
        cls.media_temp = tempfile.TemporaryDirectory()
        cls.media = Path(cls.media_temp.name)
        for name, size, fps, frames in [
            ("valid", "2560x1440", 30, 270), ("size", "64x64", 30, 270),
            ("fps", "2560x1440", 24, 216), ("length", "2560x1440", 30, 30),
        ]:
            hero.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=teal:s={size}:r={fps}",
                      "-frames:v", frames, "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast",
                      "-pix_fmt", "yuv420p", "-movflags", "+faststart", cls.media / f"{name}.mp4"])

    @classmethod
    def tearDownClass(cls):
        cls.media_temp.cleanup()

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.site = Path(self.temporary.name)
        (self.site / "img").mkdir()
        (self.site / "tools").mkdir()
        shutil.copy2(ROOT / "tools" / "hero-shot.json", self.site / "tools" / "hero-shot.json")
        self.work = self.site / ".local" / "hero"
        self.work.mkdir(parents=True)
        self.paths = [self.site / "img" / "hero.mp4", self.site / "img" / "hero.jpg", self.site / "index.html",
                      self.site / "img" / "hero-540.mp4"]
        self.paths[0].write_bytes(b"old video")
        self.paths[1].write_bytes(b"old poster")
        self.paths[3].write_bytes(b"old phone video")
        self.paths[2].write_bytes(b'<source data-src="img/hero-540.mp4?v=cccc" media="(max-width: 1000px) and (max-height: 1000px)">'
                                 b'<source data-src="img/hero.mp4?v=aaaa"><img src="img/hero.jpg?v=bbbb">'
                                 b'<img src="img/hero.jpg?v=bbbb"><meta content="https://example.test/img/hero.jpg?v=bbbb">')
        self.before = [path.read_bytes() for path in self.paths]
        self.recipe = hero.recipe_for(self.site)
        (self.work / "hero-shot.json").write_bytes(hero.json_bytes(self.recipe["shot"]))
        (self.work / "render.log").write_text("[reel] camera within 0.4 m of rock in 0 of 270 frames\n")
        shutil.copy2(self.media / "valid.mp4", self.work / "master_wide.mp4")
        self.record = {
            "version": 2, "recipe": copy.deepcopy(self.recipe), "renderer_commit": COMMIT, "renderer_clean": True,
            "command": ["/private/native/target/release/abyssal-native", "--reel=/saved/hero-shot.json", "--out=/saved/master",
                        *hero.RENDER_OPTIONS],
            "camera_clearance": dict(hero.CLEARANCE), "master_sha256": hero.digest(self.work / "master_wide.mp4"),
            "render_log_sha256": hero.digest(self.work / "render.log"),
        }
        self.write_record()

    def write_record(self):
        (self.work / "provenance.json").write_bytes(hero.json_bytes(self.record))

    def unchanged(self):
        self.assertEqual([path.read_bytes() for path in self.paths], self.before)

    def encode(self):
        hero.encode_master(self.site, self.work, self.recipe)

    def fake_encode(self, command, **kwargs):
        # Bypass expensive encoding only in I/O tests. Separate tests use real FFmpeg.
        Path(command[-1]).write_bytes(b"new " + Path(command[-1]).name.encode())
        return subprocess.CompletedProcess(command, 0)

    def products(self):
        staged = self.work / "staged"
        staged.mkdir()
        products = []
        for index, destination in enumerate(self.paths):
            source = staged / str(index)
            source.write_bytes(b"replacement " + str(index).encode())
            products.append((source, destination))
        return products

    def test_real_cli_encode_and_output_hashes(self):
        script = self.site / "tools" / "render_hero.py"
        shutil.copy2(ROOT / "tools" / "render_hero.py", script)
        result = hero.run([sys.executable, script, "/unused-renderer", "--encode-only"], capture_output=True, text=True)
        self.assertIn(COMMIT, result.stdout)
        html = self.paths[2].read_text()
        for path, count in zip(self.paths, (1, 3, 0, 1)):
            if count:
                self.assertEqual(html.count(f"img/{path.name}?v={hero.digest(path)[:12]}"), count)
        self.assertEqual(json.loads((self.work / "provenance.json").read_text()), self.record)
        self.assertFalse(list(self.work.glob("publish-*")))
        self.assertFalse(list(self.work.glob("encode-*")))
        # Independent inspection of the delivery format after the full CLI pipeline.
        info = json.loads(hero.run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", self.paths[0]],
                                  capture_output=True, text=True).stdout)["streams"]
        self.assertEqual(len(info), 1)
        self.assertEqual((info[0]["width"], info[0]["height"], info[0]["profile"], info[0]["pix_fmt"], info[0]["nb_frames"]),
                         (1280, 720, "High", "yuv420p", "270"))
        hero.verify_media(self.paths[3], "mobile")
        self.assertLess(self.paths[3].stat().st_size, self.paths[0].stat().st_size)

    def test_missing_and_legacy_provenance_rejects_before_encoding(self):
        for record in (None, {}, {"version": 1}, {"shot": self.recipe["shot"], "renderer_commit": COMMIT}):
            with self.subTest(record=record), mock.patch.object(hero, "run") as command:
                path = self.work / "provenance.json"
                if record is None:
                    path.unlink()
                else:
                    path.write_bytes(hero.json_bytes(record))
                with self.assertRaisesRegex(hero.HeroError, "without --encode-only"):
                    self.encode()
                command.assert_not_called()
                self.unchanged()

    def test_old_recipe_and_saved_camera_are_rejected(self):
        original = copy.deepcopy(self.record)
        for kind in ("shot", "options", "snapshot"):
            with self.subTest(kind=kind):
                self.record = copy.deepcopy(original)
                (self.work / "hero-shot.json").write_bytes(hero.json_bytes(self.recipe["shot"]))
                if kind == "shot":
                    self.record["recipe"]["shot"]["fov"] = 1.1
                elif kind == "options":
                    self.record["recipe"]["render_options"][-1] = "--q:dynamic_detail=true"
                else:
                    (self.work / "hero-shot.json").write_text("{}")
                self.write_record()
                with self.assertRaises(hero.HeroError):
                    self.encode()
                self.unchanged()

    def test_changed_master_or_log_hash_is_rejected(self):
        for filename in ("master_wide.mp4", "render.log"):
            with self.subTest(filename=filename):
                path = self.work / filename
                original = path.read_bytes()
                path.write_bytes(original + b"modified")
                with self.assertRaisesRegex(hero.HeroError, "does not match"):
                    self.encode()
                self.unchanged()
                path.write_bytes(original)

    def test_camera_approval_cannot_be_missing_failed_or_duplicated(self):
        for log in ("", "camera within 0.4 m of rock in 1 of 270 frames",
                    "camera within 0.4 m of rock in 0 of 269 frames",
                    "camera within 0.4 m of rock in 0 of 270 frames\n" * 2):
            with self.subTest(log=log):
                (self.work / "render.log").write_text(log)
                self.record["render_log_sha256"] = hero.digest(self.work / "render.log")
                self.write_record()
                with self.assertRaisesRegex(hero.HeroError, "Camera clearance"):
                    self.encode()
                self.unchanged()

    def test_incomplete_or_inconsistent_provenance_is_rejected(self):
        original = copy.deepcopy(self.record)
        for key, value in (("renderer_commit", "unknown"), ("renderer_clean", False),
                           ("command", ["wrong renderer"]), ("camera_clearance", None)):
            with self.subTest(key=key):
                self.record = copy.deepcopy(original)
                self.record[key] = value
                self.write_record()
                with self.assertRaises(hero.HeroError):
                    self.encode()
                self.unchanged()

    def test_real_wrong_size_fps_and_length_are_rejected(self):
        for name, message in (("size", "dimensions"), ("fps", "30 fps"), ("length", "270 decoded frames")):
            with self.subTest(name=name):
                shutil.copy2(self.media / f"{name}.mp4", self.work / "master_wide.mp4")
                self.record["master_sha256"] = hero.digest(self.work / "master_wide.mp4")
                self.write_record()
                with self.assertRaisesRegex(hero.HeroError, message):
                    self.encode()
                self.unchanged()

    def test_duration_rate_and_declared_count_metadata_are_checked(self):
        probe = json.loads(hero.run(["ffprobe", "-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json",
                                    self.work / "master_wide.mp4"], capture_output=True, text=True).stdout)
        for key, value, message in (("duration", "8.9", "9 seconds"), ("duration", "NaN", "9 seconds"),
                                    ("avg_frame_rate", "30000/1001", "30 fps"), ("nb_frames", "269", "declared frame")):
            with self.subTest(key=key, value=value):
                data = copy.deepcopy(probe)
                data["streams"][0][key] = value
                with mock.patch.object(hero, "run", return_value=subprocess.CompletedProcess([], 0, json.dumps(data))):
                    with self.assertRaisesRegex(hero.HeroError, message):
                        self.encode()
                self.unchanged()

    def test_decode_failure_after_valid_probe_leaves_site_intact(self):
        original_run = hero.run
        def fail_decode(command, **kwargs):
            if command[0] == "ffmpeg":
                self.assertIn("-xerror", command)
                raise subprocess.CalledProcessError(1, command, stderr="corrupt decoded frame")
            return original_run(command, **kwargs)
        with mock.patch.object(hero, "run", side_effect=fail_decode):
            with self.assertRaisesRegex(hero.HeroError, "corrupt decoded frame"):
                self.encode()
        self.unchanged()

    def test_damaged_master_fails_real_probe(self):
        (self.work / "master_wide.mp4").write_bytes(b"not a movie")
        self.record["master_sha256"] = hero.digest(self.work / "master_wide.mp4")
        self.write_record()
        with self.assertRaisesRegex(hero.HeroError, "Invalid master"):
            self.encode()
        self.unchanged()

    def test_wrong_html_reference_counts_leave_site_intact(self):
        for text in (b'<img src="img/hero.jpg">', self.before[2] + b'<video src="img/hero.mp4">',
                     self.before[2] + b'<img src="img/hero.jpg">'):
            with self.subTest(text=text):
                self.paths[2].write_bytes(text)
                self.before[2] = text
                with mock.patch.object(hero, "verify_media"), mock.patch.object(hero, "run", side_effect=self.fake_encode):
                    with self.assertRaisesRegex(hero.HeroError, "references"):
                        self.encode()
                self.unchanged()

    def test_failed_encode_and_delivery_verification_leave_site_intact(self):
        for failure in ("encode", "video", "poster", "mobile"):
            with self.subTest(failure=failure):
                def verify(path, kind):
                    if kind == failure:
                        raise hero.HeroError("bad delivery " + kind)
                def encode(command, **kwargs):
                    if failure == "encode":
                        raise subprocess.CalledProcessError(1, command)
                    return self.fake_encode(command, **kwargs)
                with mock.patch.object(hero, "verify_media", side_effect=verify), mock.patch.object(hero, "run", side_effect=encode):
                    with self.assertRaises((hero.HeroError, subprocess.CalledProcessError)):
                        self.encode()
                self.unchanged()

    def test_staged_html_write_failure_leaves_site_intact(self):
        write = Path.write_bytes
        def fail_write(path, data):
            if path.name == "index.html" and path.parent.name.startswith("encode-"):
                raise OSError("injected HTML disk error")
            return write(path, data)
        with mock.patch.object(hero, "verify_media"), mock.patch.object(hero, "run", side_effect=self.fake_encode), \
             mock.patch.object(Path, "write_bytes", fail_write):
            with self.assertRaisesRegex(OSError, "HTML disk error"):
                self.encode()
        self.unchanged()

    def test_all_backup_and_staging_copy_failures_leave_site_intact(self):
        products = self.products()
        original_copy = hero.shutil.copy2
        for failed_call in range(1, 2 * len(products) + 1):
            calls = 0
            def fail_copy(*args, **kwargs):
                nonlocal calls
                calls += 1
                if calls == failed_call:
                    raise OSError("injected copy error")
                return original_copy(*args, **kwargs)
            with self.subTest(failed_call=failed_call), mock.patch.object(hero.shutil, "copy2", side_effect=fail_copy):
                with self.assertRaisesRegex(hero.HeroError, "previous site files are intact"):
                    hero.install_products(self.site, self.work, products, self.before[2])
            self.unchanged()

    def test_each_install_rename_failure_rolls_back_all_files(self):
        products = self.products()
        original_replace = hero.os.replace
        for failed_call in (1, 2, 3):
            calls = 0
            def fail_replace(source, destination):
                nonlocal calls
                calls += 1
                if calls == failed_call:
                    raise OSError("injected rename error")
                return original_replace(source, destination)
            with self.subTest(failed_call=failed_call), mock.patch.object(hero.os, "replace", side_effect=fail_replace):
                with self.assertRaisesRegex(hero.HeroError, "previous site files are intact"):
                    hero.install_products(self.site, self.work, products, self.before[2])
            self.unchanged()
            self.assertFalse(list(self.work.glob("publish-*")))

    def test_fsync_failure_precedes_any_install(self):
        with mock.patch.object(hero.os, "fsync", side_effect=OSError("injected sync error")):
            with self.assertRaisesRegex(hero.HeroError, "previous site files are intact"):
                hero.install_products(self.site, self.work, self.products(), self.before[2])
        self.unchanged()

    def test_rollback_failure_retains_all_original_backups(self):
        original_replace = hero.os.replace
        calls = 0
        def fail_after_first(source, destination):
            nonlocal calls
            calls += 1
            if calls > 1:
                raise OSError("filesystem unavailable")
            return original_replace(source, destination)
        with mock.patch.object(hero.os, "replace", side_effect=fail_after_first):
            with self.assertRaisesRegex(hero.HeroError, "rollback also failed"):
                hero.install_products(self.site, self.work, self.products(), self.before[2])
        backups = list(self.work.glob("publish-*"))
        self.assertEqual(len(backups), 1)
        for index, contents in enumerate(self.before):
            self.assertEqual((backups[0] / f"old-{index}").read_bytes(), contents)

    def test_concurrent_html_edit_is_not_overwritten(self):
        edited = self.before[2] + b"<!-- another edit -->"
        self.paths[2].write_bytes(edited)
        with self.assertRaisesRegex(hero.HeroError, "index.html changed"):
            hero.install_products(self.site, self.work, self.products(), self.before[2])
        self.assertEqual(self.paths[2].read_bytes(), edited)
        self.assertEqual([p.read_bytes() for i, p in enumerate(self.paths) if i != 2],
                         [b for i, b in enumerate(self.before) if i != 2])

    def test_master_or_recipe_changed_during_encode_never_gets_installed(self):
        for changed in ("master", "recipe"):
            with self.subTest(changed=changed):
                master = self.work / "master_wide.mp4"
                shutil.copy2(self.media / "valid.mp4", master)
                (self.site / "tools" / "hero-shot.json").write_bytes(hero.json_bytes(self.recipe["shot"]))
                def encode(command, **kwargs):
                    result = self.fake_encode(command, **kwargs)
                    if Path(command[-1]).name == "hero.jpg":
                        if changed == "master":
                            master.write_bytes(b"replaced during encode")
                        else:
                            shot = dict(self.recipe["shot"], fov=1.1)
                            (self.site / "tools" / "hero-shot.json").write_bytes(hero.json_bytes(shot))
                    return result
                with mock.patch.object(hero, "verify_media"), mock.patch.object(hero, "run", side_effect=encode):
                    with self.assertRaises(hero.HeroError):
                        self.encode()
                self.unchanged()

    def test_delivery_codec_audio_and_poster_contract(self):
        video = {"codec_type": "video", "codec_name": "h264", "profile": "High", "pix_fmt": "yuv420p",
                 "width": 1280, "height": 720, "avg_frame_rate": "30/1", "r_frame_rate": "30/1",
                 "nb_read_frames": "270", "nb_frames": "270", "duration": "9.0"}
        poster = {"codec_type": "video", "codec_name": "mjpeg", "width": 1600, "height": 900, "nb_read_frames": "1"}
        for kind, key, value in (("video", "profile", "Baseline"), ("video", "pix_fmt", "yuv444p"),
                                 ("video", "audio", True), ("mobile", "width", 1280), ("mobile", "audio", True),
                                 ("poster", "width", 1280),
                                 ("poster", "codec_name", "png"), ("poster", "nb_read_frames", "2")):
            with self.subTest(kind=kind, key=key):
                stream = dict(poster if kind == "poster" else video)
                if kind == "mobile" and key != "width":
                    stream.update(width=960, height=540)
                stream[key] = value
                data = {"streams": [stream], "format": {"duration": "9.0"}}
                if key == "audio":
                    data["streams"].append({"codec_type": "audio"})
                with mock.patch.object(hero, "run", return_value=subprocess.CompletedProcess([], 0, json.dumps(data))):
                    with self.assertRaises(hero.HeroError):
                        hero.verify_media(self.work / "master_wide.mp4", kind)

    def test_renderer_revision_changed_during_render_is_not_certified(self):
        def render(command, **kwargs):
            if command[0] != "cargo":
                shutil.copy2(self.media / "valid.mp4", self.work / "master_wide.mp4")
                kwargs["stdout"].write("camera within 0.4 m of rock in 0 of 270 frames\n")
        with mock.patch.object(hero, "renderer_revision", side_effect=[COMMIT, "b" * 40]), \
             mock.patch.object(hero, "run", side_effect=render):
            with self.assertRaisesRegex(hero.HeroError, "changed during rendering"):
                hero.render_master(self.site, Path("/private/native"), self.work, self.recipe)
        self.assertFalse((self.work / "provenance.json").exists())
        self.unchanged()

    def test_faststart_requires_valid_boxes_and_moov_before_mdat(self):
        path = self.work / "boxes.mp4"
        box = lambda name, data=b"": struct.pack(">I4s", 8 + len(data), name) + data
        for content in (box(b"mdat") + box(b"moov"), box(b"mdat", b"moov"), b"truncated",
                        struct.pack(">I4s", 100, b"moov"), struct.pack(">I4s", 1, b"moov")):
            with self.subTest(content=content):
                path.write_bytes(content)
                with self.assertRaises(hero.HeroError):
                    hero.check_faststart(path)
        path.write_bytes(struct.pack(">I4sQ", 1, b"moov", 16) + box(b"mdat"))
        hero.check_faststart(path)

    def test_render_records_verified_snapshot_after_success(self):
        def render(command, **kwargs):
            if command[0] != "cargo":
                self.assertFalse((self.work / "provenance.json").exists())
                self.assertFalse((self.work / "master_wide.mp4").exists())
                shutil.copy2(self.media / "valid.mp4", self.work / "master_wide.mp4")
                kwargs["stdout"].write("camera within 0.4 m of rock in 0 of 270 frames\n")
            return subprocess.CompletedProcess(command, 0)
        with mock.patch.object(hero, "renderer_revision", return_value=COMMIT), \
             mock.patch.object(hero, "run", side_effect=render), mock.patch.object(hero, "verify_media") as verify:
            hero.render_master(self.site, Path("/private/native"), self.work, self.recipe)
            verify.assert_called_once_with(self.work / "master_wide.mp4", "master")
        record = hero.verify_provenance(self.work, self.recipe)
        self.assertEqual(record["renderer_commit"], COMMIT)
        self.unchanged()

    def test_failed_render_cannot_leave_old_approval_reusable(self):
        def render(command, **kwargs):
            if command[0] != "cargo":
                raise subprocess.CalledProcessError(1, command)
        with mock.patch.object(hero, "renderer_revision", return_value=COMMIT), mock.patch.object(hero, "run", side_effect=render):
            with self.assertRaises(subprocess.CalledProcessError):
                hero.render_master(self.site, Path("/private/native"), self.work, self.recipe)
        with self.assertRaisesRegex(hero.HeroError, "without --encode-only"):
            self.encode()
        self.unchanged()

    # --- t262: isolated attempts, publication lock, time limits, interrupts ---

    def install_cli(self):
        script = self.site / "tools" / "render_hero.py"
        shutil.copy2(ROOT / "tools" / "render_hero.py", script)
        return script

    def hanging_tools(self, *names):
        """A PATH whose named tools hang; returns (env, pid file)."""
        bin_dir = self.site / "fake-bin"
        bin_dir.mkdir(exist_ok=True)
        for name in names:
            (bin_dir / name).write_text(HANG)
            (bin_dir / name).chmod(0o755)
        pids = self.site / "pids.txt"
        env = dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", HERO_TEST_PIDS=str(pids))
        return env, pids

    def bystander(self):
        """Another agent's process: it must survive our timeouts and interrupts."""
        process = subprocess.Popen(["sleep", "600"])
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process

    def manifests(self):
        return [json.loads(path.read_text()) for path in sorted(self.work.glob("runs/*/manifest.json"))]

    def assert_group_stopped(self, pids):
        recorded = [int(pid) for line in pids.read_text().split("\n") if line for pid in line.split()]
        self.assertTrue(recorded)
        for pid in recorded:
            self.assertTrue(wait_for(lambda: not alive(pid), 10), f"process {pid} still runs")

    def test_timeout_stops_own_child_and_grandchild_only(self):
        env, pids = self.hanging_tools("ffprobe")
        other = self.bystander()
        started = time.monotonic()
        with self.assertRaisesRegex(hero.HeroError, "1 s time limit"):
            hero.run([self.site / "fake-bin" / "ffprobe"], step="ffprobe", timeout=1, env=env)
        self.assertLess(time.monotonic() - started, 1 + hero.GRACE_SECONDS + 3)
        self.assert_group_stopped(pids)
        self.assertIsNone(other.poll())

    def test_cli_timeout_saves_failed_report_and_leaves_site_intact(self):
        script = self.install_cli()
        env, pids = self.hanging_tools("ffprobe")
        result = subprocess.run([sys.executable, script, "/unused", "--encode-only", "--ffprobe-timeout", "1"],
                                env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("time limit", result.stderr)
        self.assert_group_stopped(pids)
        [manifest] = self.manifests()
        self.assertEqual((manifest["status"], manifest["source_run"], manifest["timeouts"]["ffprobe"]),
                         ("failed", "legacy", 1))
        self.assertEqual(manifest["steps"][-1]["status"], "timed-out")
        self.assertEqual(json.loads((self.work / "provenance.json").read_text()), self.record)
        self.unchanged()

    def test_cli_interrupt_stops_children_and_saves_incomplete_report(self):
        script = self.install_cli()
        for sig in (signal.SIGINT, signal.SIGTERM):
            with self.subTest(signal=sig.name):
                env, pids = self.hanging_tools("ffprobe")
                pids.unlink(missing_ok=True)
                other = self.bystander()
                cli = subprocess.Popen([sys.executable, script, "/unused", "--encode-only"], env=env,
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                self.assertTrue(wait_for(lambda: pids.exists() and pids.read_text().endswith("\n")))
                cli.send_signal(sig)
                _, stderr = cli.communicate(timeout=30)
                self.assertEqual(cli.returncode, 130, stderr)
                self.assertIn("Incomplete report", stderr)
                self.assert_group_stopped(pids)
                self.assertIsNone(other.poll())
                manifest = self.manifests()[-1]
                self.assertEqual(manifest["status"], "interrupted")
                self.assertEqual(manifest["steps"][-1]["status"], "interrupted")
                self.unchanged()

    def test_publication_lock_is_exclusive_and_released_when_holder_dies(self):
        holder = subprocess.Popen([sys.executable, "-c", (
            "import sys, time; sys.path.insert(0, sys.argv[1]); import render_hero as h; from pathlib import Path\n"
            "lock = h.publication_lock(Path(sys.argv[2]), owner='holder'); lock.__enter__()\n"
            "print('locked', flush=True); time.sleep(600)"), str(ROOT / "tools"), str(self.site)],
            stdout=subprocess.PIPE, text=True)
        self.addCleanup(holder.stdout.close)
        self.addCleanup(holder.wait)
        self.addCleanup(holder.kill)
        self.assertEqual(holder.stdout.readline().strip(), "locked")
        with self.assertRaisesRegex(hero.HeroError, f"pid {holder.pid} holder"):
            with hero.publication_lock(self.site, timeout=0.5):
                self.fail("lock acquired while held")
        # A blocked publication leaves everything as it was.
        with mock.patch.object(hero, "verify_media"), mock.patch.object(hero, "run", side_effect=self.fake_encode):
            with self.assertRaisesRegex(hero.HeroError, "holds"):
                hero.encode_master(self.site, self.work, self.recipe, lock_timeout=0.5)
        self.unchanged()
        holder.kill()  # SIGKILL: no cleanup code runs, the kernel releases flock.
        holder.wait()
        with hero.publication_lock(self.site, timeout=5):
            pass

    def test_publication_after_another_one_finished_is_refused(self):
        # The second attempt snapshots the site, a first attempt publishes
        # meanwhile, and the second must not install its products over it.
        inner_done = []
        def encode(command, **kwargs):
            result = self.fake_encode(command, **kwargs)
            if Path(command[-1]).name == "hero.jpg" and not inner_done:
                inner_done.append(True)
                def other(command, **kwargs):
                    Path(command[-1]).write_bytes(b"other " + Path(command[-1]).name.encode())
                    return subprocess.CompletedProcess(command, 0)
                with mock.patch.object(hero, "run", side_effect=other):
                    hero.encode_master(self.site, self.work, self.recipe)
            return result
        with mock.patch.object(hero, "verify_media"), mock.patch.object(hero, "run", side_effect=encode):
            with self.assertRaisesRegex(hero.HeroError, "changed during encoding"):
                hero.encode_master(self.site, self.work, self.recipe)
        video, poster = self.paths[0].read_bytes(), self.paths[1].read_bytes()
        self.assertEqual((video, poster), (b"other hero.mp4", b"other hero.jpg"))
        html = self.paths[2].read_text()
        self.assertIn(f"hero.mp4?v={hero.digest(self.paths[0])[:12]}", html)
        self.assertEqual(html.count(f"hero.jpg?v={hero.digest(self.paths[1])[:12]}"), 3)

    def test_two_real_cli_publications_never_mix_files(self):
        script = self.install_cli()
        run_id = "20261211T120000Z-1-abcdef"
        source = self.work / "runs" / run_id
        source.mkdir(parents=True)
        for name in ("hero-shot.json", "render.log", "master_wide.mp4", "provenance.json"):
            shutil.copy2(self.work / name, source / name)
        evidence = {path.name: path.read_bytes() for path in source.iterdir()}
        commands = [[sys.executable, script, "/unused", "--encode-only"],
                    [sys.executable, script, "/unused", "--encode-only", "--run", run_id]]
        processes = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                     for command in commands]
        results = [(process.wait(timeout=120), *process.communicate()) for process in processes]
        codes = sorted(code for code, _, _ in results)
        self.assertIn(0, codes, results)
        for code, _, stderr in results:
            if code:
                self.assertRegex(stderr, "changed during encoding|holds")
        html = self.paths[2].read_text()
        self.assertEqual(html.count(f"hero.mp4?v={hero.digest(self.paths[0])[:12]}"), 1)
        self.assertEqual(html.count(f"hero.jpg?v={hero.digest(self.paths[1])[:12]}"), 3)
        hero.verify_media(self.paths[0], "video")
        hero.verify_media(self.paths[1], "poster")
        hero.verify_media(self.paths[3], "mobile")
        self.assertEqual(html.count(f"hero-540.mp4?v={hero.digest(self.paths[3])[:12]}"), 1)
        # Each attempt has its own report; the selected evidence is not relabelled.
        manifests = self.manifests()
        self.assertEqual(len([m for m in manifests if m["mode"] == "encode-only"]), 2)
        self.assertEqual(sorted(m["source_run"] for m in manifests if m["id"] != run_id), sorted(["legacy", run_id]))
        self.assertEqual({path.name: path.read_bytes() for path in source.iterdir()}, evidence)
        self.assertEqual(json.loads((self.work / "provenance.json").read_text()), self.record)
        self.assertFalse(list(self.work.glob("runs/*/encode-*")))
        self.assertFalse(list(self.work.glob("runs/*/publish-*")))

    def test_render_attempts_get_separate_directories(self):
        attempts = [hero.Attempt(self.work, "render") for _ in range(2)]
        self.assertNotEqual(attempts[0].dir, attempts[1].dir)
        def render(command, **kwargs):
            if command[0] != "cargo":
                out = Path(command[2].removeprefix("--out=")).parent
                shutil.copy2(self.media / "valid.mp4", out / "master_wide.mp4")
                kwargs["stdout"].write(f"camera within 0.4 m of rock in 0 of 270 frames\n# {out.name}\n")
            return subprocess.CompletedProcess(command, 0)
        with mock.patch.object(hero, "renderer_revision", return_value=COMMIT), \
             mock.patch.object(hero, "run", side_effect=render), mock.patch.object(hero, "verify_media"):
            for attempt in attempts:
                hero.render_master(self.site, Path("/private/native"), attempt.dir, self.recipe)
        for attempt in attempts:
            self.assertIn(attempt.dir.name, (attempt.dir / "render.log").read_text())
            hero.verify_provenance(attempt.dir, self.recipe)
            self.assertEqual(hero.resolve_source(self.work, attempt.id), attempt.dir)
        # The t207 flat evidence was neither moved nor rewritten.
        self.assertEqual(json.loads((self.work / "provenance.json").read_text()), self.record)
        self.unchanged()

    def test_run_selection_is_explicit_and_requires_certified_master(self):
        uncertified = hero.Attempt(self.work, "render")
        (uncertified.dir / "master_wide.mp4").write_bytes(b"interrupted render")
        uncertified.finish("interrupted", "KeyboardInterrupt")
        for selection, message in (("../hero", "run id"), ("latest", "run id"), (uncertified.id, "no certified")):
            with self.subTest(selection=selection):
                with self.assertRaisesRegex(hero.HeroError, message):
                    hero.resolve_source(self.work, selection)
        self.assertEqual(hero.resolve_source(self.work, "legacy"), self.work)
        script = self.install_cli()
        result = subprocess.run([sys.executable, script, "/unused", "--run", uncertified.id],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("requires --encode-only", result.stderr)
        self.unchanged()


if __name__ == "__main__":
    unittest.main()
