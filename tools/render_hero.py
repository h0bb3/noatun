#!/usr/bin/env python3
"""Render and verify the landing-page film using a prepared private checkout."""

import argparse
import contextlib
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import signal
import struct
import subprocess
import tempfile
import time
from fractions import Fraction
from pathlib import Path


RENDER_OPTIONS = [
    "--headless", "--size=2560", "--preset=high", "--q:world=26", "--q:feature_creature=shark",
    "--q:foveation=false", "--q:dynamic_resolution=false", "--q:dynamic_detail=false",
]
CLEARANCE = {"minimum_metres": 0.4, "unsafe_frames": 0, "frames": 270}
REGENERATE = ("Run python3 tools/render_hero.py /absolute/path/to/noatun-impl "
              "without --encode-only to create a verified master. "
              "Legacy files cannot establish render provenance; do not invent metadata.")


# Upper bounds in seconds per child process, overridable on the command line.
# They bound a stuck child; they are not performance targets.
# Delivery media published together with index.html (t287 added the phone film).
SITE_MEDIA = ("img/hero.mp4", "img/hero.jpg", "img/hero-540.mp4")
DEFAULT_TIMEOUTS = {"git": 60, "build": 3600, "render": 7200, "ffprobe": 600, "ffmpeg": 1800}
TIMEOUTS = dict(DEFAULT_TIMEOUTS)
DEFAULT_LOCK_TIMEOUT = 600
GRACE_SECONDS = 5
RUN_ID = re.compile(r"[0-9]{8}T[0-9]{6}Z-[0-9]+-[0-9a-f]{6}")


class HeroError(RuntimeError):
    pass


class Interrupted(BaseException):
    """Raised by the SIGTERM handler; Ctrl-C arrives as KeyboardInterrupt."""


def stop_process_group(process):
    """Stop one child we started in its own session, and everything in its group.

    Only the group created for this child is signalled, never another
    agent's renderer or the caller's own process group.
    """
    for sig, wait in ((signal.SIGTERM, GRACE_SECONDS), (signal.SIGKILL, None)):
        try:
            os.killpg(process.pid, sig)
        except (ProcessLookupError, PermissionError):
            pass
        try:
            process.wait(timeout=wait)
            break
        except subprocess.TimeoutExpired:
            continue
    # Members of the group may outlive the leader; make sure none remain.
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def run(command, step=None, timeout=None, **kwargs):
    """subprocess.run(check=True) with a per-step time limit and own process group.

    On timeout, Ctrl-C or SIGTERM the child's whole group is stopped before
    the exception propagates, so no stuck encoder or renderer is left behind.
    """
    command = [str(part) for part in command]
    if timeout is None:
        timeout = TIMEOUTS.get(step or Path(command[0]).name)
    if kwargs.pop("capture_output", False):
        kwargs["stdout"] = kwargs["stderr"] = subprocess.PIPE
    started = time.monotonic()
    process = subprocess.Popen(command, start_new_session=True, **kwargs)
    status = "ok"
    try:
        stdout, stderr = process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired as error:
        status = "timed-out"
        stop_process_group(process)
        raise HeroError(f"{step or command[0]} exceeded its {timeout} s time limit and was stopped: "
                        f"{' '.join(command[:3])} ...") from error
    except BaseException:
        status = "interrupted"
        stop_process_group(process)
        raise
    finally:
        if Attempt.current is not None:
            Attempt.current.step(step or Path(command[0]).name, command, timeout,
                                 time.monotonic() - started, status, process.returncode)
    if process.returncode:
        raise subprocess.CalledProcessError(process.returncode, command, stdout, stderr)
    return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)


class Attempt:
    """One render or encode attempt with its own directory and manifest.json."""

    current = None

    def __init__(self, root, mode):
        runs = root / "runs"
        runs.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        while True:
            self.id = f"{stamp}-{os.getpid()}-{secrets.token_hex(3)}"
            self.dir = runs / self.id
            try:
                self.dir.mkdir()
                break
            except FileExistsError:
                continue
        self.data = {"version": 1, "id": self.id, "mode": mode, "status": "running", "pid": os.getpid(),
                     "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                     "timeouts": dict(TIMEOUTS), "steps": []}
        self.save()

    def save(self):
        temporary = self.dir / "manifest.json.tmp"
        temporary.write_bytes(json_bytes(self.data))
        temporary.replace(self.dir / "manifest.json")

    def update(self, **values):
        self.data.update(values)
        self.save()

    def step(self, name, command, timeout, seconds, status, returncode):
        self.data["steps"].append({"step": name, "program": command[0], "timeout": timeout,
                                   "seconds": round(seconds, 3), "status": status, "returncode": returncode})
        with contextlib.suppress(OSError):
            self.save()

    def finish(self, status, error=None):
        self.data.update(status=status, finished=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        if error is not None:
            self.data["error"] = str(error)
        self.save()


@contextlib.contextmanager
def publication_lock(site, timeout=DEFAULT_LOCK_TIMEOUT, owner=""):
    """Serialize replacement of the published hero files.

    flock is released by the kernel when the holder exits, also on SIGKILL,
    so a crashed attempt never leaves a stale lock behind.
    """
    # Read-only site and Pages checks also import this module on Windows.
    import fcntl

    path = site / ".local" / "hero" / "publish.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
    try:
        deadline = time.monotonic() + timeout
        announced = False
        while True:
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                holder = path.read_text(errors="replace").strip() or "unknown holder"
                if time.monotonic() >= deadline:
                    raise HeroError(f"Another hero publication holds {path} ({holder}); waited {timeout} s. "
                                    "Retry when it has finished; site files were not changed") from None
                if not announced:
                    print(f"Waiting for the hero publication lock ({holder})", flush=True)
                    announced = True
                time.sleep(0.2)
        os.ftruncate(descriptor, 0)
        os.write(descriptor, f"pid {os.getpid()} {owner}\n".encode())
        yield path
    finally:
        os.close(descriptor)


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def json_bytes(value):
    return (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()


def recipe_for(site):
    shot = json.loads((site / "tools" / "hero-shot.json").read_text())
    if not isinstance(shot, dict) or shot.get("seconds") != 9 or shot.get("fps") != 30:
        raise HeroError("hero-shot.json must describe the documented 9 seconds at 30 fps")
    return {"shot": shot, "render_options": RENDER_OPTIONS}


def check_clearance(log):
    reports = re.findall(r"camera within 0\.4 m of rock in (\d+) of (\d+) frames", log.read_text())
    if reports != [("0", "270")]:
        raise HeroError(f"Camera clearance is not verified for all 270 frames: {log}")


def check_faststart(path):
    """Check top-level MP4 boxes, including extended-size boxes; never search payload bytes."""
    boxes = {}
    length = path.stat().st_size
    with path.open("rb") as source:
        while source.tell() < length:
            offset = source.tell()
            header = source.read(8)
            if len(header) != 8:
                raise HeroError(f"Truncated MP4 header: {path}")
            size, kind = struct.unpack(">I4s", header)
            header_size = 8
            if size == 1:
                extended = source.read(8)
                if len(extended) != 8:
                    raise HeroError(f"Truncated MP4 extended header: {path}")
                size = struct.unpack(">Q", extended)[0]
                header_size = 16
            elif size == 0:
                size = length - offset
            if size < header_size or offset + size > length:
                raise HeroError(f"Invalid MP4 box size: {path}")
            boxes.setdefault(kind, offset)
            source.seek(offset + size)
    if b"moov" not in boxes or b"mdat" not in boxes or boxes[b"moov"] > boxes[b"mdat"]:
        raise HeroError(f"MP4 metadata must precede media data (faststart): {path}")


def verify_media(path, kind):
    """Count actual frames, check metadata, then decode every frame with fatal errors."""
    try:
        data = json.loads(run([
            "ffprobe", "-v", "error", "-count_frames", "-show_streams", "-show_format",
            "-of", "json", path,
        ], capture_output=True, text=True).stdout)
        streams = data["streams"]
        videos = [stream for stream in streams if stream.get("codec_type") == "video"]
        if len(videos) != 1:
            raise ValueError("expected exactly one video/image stream")
        stream = videos[0]
        dimensions = {"master": (2560, 1440), "video": (1280, 720), "mobile": (960, 540),
                      "poster": (1600, 900)}[kind]
        if (stream["width"], stream["height"]) != dimensions:
            raise ValueError(f"expected dimensions {dimensions[0]} x {dimensions[1]}")
        if kind == "poster":
            if stream["codec_name"] != "mjpeg" or int(stream["nb_read_frames"]) != 1:
                raise ValueError("expected a single JPEG frame")
        else:
            if any(Fraction(stream[key]) != 30 for key in ("avg_frame_rate", "r_frame_rate")):
                raise ValueError("expected 30 fps")
            if int(stream["nb_read_frames"]) != 270:
                raise ValueError("expected 270 decoded frames")
            if stream.get("nb_frames", "N/A") != "N/A" and int(stream["nb_frames"]) != 270:
                raise ValueError("declared frame count differs from 270")
            for duration in (stream["duration"], data["format"]["duration"]):
                if not math.isclose(float(duration), 9, rel_tol=0, abs_tol=1 / 60):
                    raise ValueError("expected 9 seconds (tolerance half a frame)")
        if kind in ("video", "mobile", "poster") and len(streams) != 1:
            raise ValueError("delivery files must contain only the image/video, without audio")
        if kind in ("video", "mobile"):
            if (stream["codec_name"], stream["profile"], stream["pix_fmt"]) != ("h264", "High", "yuv420p"):
                raise ValueError("expected H.264 High with yuv420p")
            check_faststart(path)
        run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-err_detect", "explode",
             "-i", path, "-map", "0:v:0", "-f", "null", "-"], capture_output=True, text=True)
    except (ValueError, KeyError, TypeError, ZeroDivisionError, subprocess.CalledProcessError) as error:
        detail = error.stderr.strip() if isinstance(error, subprocess.CalledProcessError) else str(error)
        raise HeroError(f"Invalid {kind} {path}: {detail}") from error


def save_provenance(work, recipe, commit, command):
    check_clearance(work / "render.log")
    verify_media(work / "master_wide.mp4", "master")
    record = {
        "version": 2, "recipe": recipe, "renderer_commit": commit, "renderer_clean": True,
        "command": [str(part) for part in command], "camera_clearance": CLEARANCE,
        "master_sha256": digest(work / "master_wide.mp4"),
        "render_log_sha256": digest(work / "render.log"),
    }
    temporary = work / "provenance.json.tmp"
    temporary.write_bytes(json_bytes(record))
    temporary.replace(work / "provenance.json")


def verify_provenance(work, recipe):
    try:
        record = json.loads((work / "provenance.json").read_text())
        if record.get("version") != 2 or record.get("recipe") != recipe:
            raise HeroError("Missing versioned provenance or the camera/render recipe has changed")
        if not re.fullmatch(r"[0-9a-f]{40}", record.get("renderer_commit", "")) or record.get("renderer_clean") is not True:
            raise HeroError("Missing clean renderer revision")
        command = record.get("command", [])
        if (not isinstance(command, list) or not all(isinstance(part, str) for part in command)
                or len(command) != len(RENDER_OPTIONS) + 3 or command[3:] != RENDER_OPTIONS
                or not command[0].endswith("/abyssal-native")
                or not command[1].startswith("--reel=") or not command[2].startswith("--out=")):
            raise HeroError("Render command does not match the saved recipe")
        if json.loads((work / "hero-shot.json").read_text()) != recipe["shot"]:
            raise HeroError("Saved camera description does not match this recipe")
        if record.get("camera_clearance") != CLEARANCE:
            raise HeroError("Missing successful camera clearance check")
        check_clearance(work / "render.log")
        for filename, key in (("master_wide.mp4", "master_sha256"), ("render.log", "render_log_sha256")):
            if digest(work / filename) != record.get(key):
                raise HeroError(f"{filename} does not match its saved render provenance")
        return record
    except (OSError, ValueError, TypeError, AttributeError, HeroError) as error:
        raise HeroError(f"Cannot reuse the local master: {error}. {REGENERATE}") from error


def renderer_revision(native):
    if run(["git", "status", "--porcelain"], step="git", cwd=native, capture_output=True, text=True).stdout.strip():
        raise HeroError("Render from a clean noatun-impl checkout so the saved commit identifies the source")
    return run(["git", "rev-parse", "HEAD"], step="git", cwd=native, capture_output=True, text=True).stdout.strip()


def render_master(site, native, work, recipe):
    commit = renderer_revision(native)
    run(["cargo", "build", "--locked", "--release"], step="build", cwd=native)
    # Invalidate the old certificate before overwriting any of its inputs.
    (work / "provenance.json").unlink(missing_ok=True)
    (work / "master_wide.mp4").unlink(missing_ok=True)
    (work / "hero-shot.json").write_bytes(json_bytes(recipe["shot"]))
    command = [native / "target" / "release" / "abyssal-native",
               f"--reel={work / 'hero-shot.json'}", f"--out={work / 'master'}", *RENDER_OPTIONS]
    print(f"Rendering; progress is in {work / 'render.log'}", flush=True)
    with (work / "render.log").open("w") as log:
        run(command, step="render", cwd=native, stdout=log, stderr=subprocess.STDOUT)
    if renderer_revision(native) != commit or recipe_for(site) != recipe:
        raise HeroError("Renderer revision or camera recipe changed during rendering; render again")
    save_provenance(work, recipe, commit, command)


def versioned_html(original, video, poster, mobile):
    html = original.decode("utf-8")
    for asset, expected in ((video, 1), (mobile, 1), (poster, 3)):
        relative = f"img/{asset.name}"
        html, count = re.subn(re.escape(relative) + r"(?:\?v=[0-9a-f]+)?",
                              f"{relative}?v={digest(asset)[:12]}", html)
        if count != expected:
            raise HeroError(f"Expected {expected} references to {relative} in index.html, found {count}")
    return html.encode("utf-8")


def install_products(site, work, products, original_html):
    """Stage and back up everything before replacing; roll back caught failures.

    Each rename is atomic, but the set of four renames is not. Backups are
    deliberately retained if rollback itself fails. SIGKILL/power loss cannot
    run this handler; see docs/t207-hero-validation.md for manual recovery.
    """
    transaction = Path(tempfile.mkdtemp(prefix="publish-", dir=work))
    installed = []
    retain = False
    try:
        prepared = []
        for index, (source, destination) in enumerate(products):
            backup, staged = transaction / f"old-{index}", transaction / f"new-{index}"
            shutil.copy2(destination, backup)
            shutil.copy2(source, staged)
            staged.chmod(destination.stat().st_mode & 0o777)
            for path in (backup, staged):
                with path.open("rb") as stream:
                    os.fsync(stream.fileno())
            prepared.append((staged, destination, backup))
        if (site / "index.html").read_bytes() != original_html:
            raise HeroError("index.html changed during encoding; retry against the current page")
        for staged, destination, backup in prepared:
            os.replace(staged, destination)
            installed.append((destination, backup))
    except BaseException as error:
        failures = []
        for destination, backup in reversed(installed):
            try:
                # Copy the backup so recovery evidence survives a second failure.
                restore = transaction / f"restore-{backup.name}"
                shutil.copy2(backup, restore)
                os.replace(restore, destination)
            except OSError as rollback_error:
                failures.append(f"{destination}: {rollback_error}")
        if failures:
            retain = True
            raise HeroError(f"Publication failed ({error}); rollback also failed: {'; '.join(failures)}. "
                            f"Keep and restore backups from {transaction}") from error
        raise HeroError(f"Publication failed; previous site files are intact: {error}") from error
    finally:
        if not retain:
            shutil.rmtree(transaction, ignore_errors=True)


def site_snapshot(site):
    return {name: digest(site / name) for name in (*SITE_MEDIA, "index.html")}


def encode_master(site, work, recipe, attempt=None, lock_timeout=DEFAULT_LOCK_TIMEOUT):
    """Encode the verified master in ``work`` and publish it under the lock.

    ``work`` is only read. Staging and backups go to the attempt's own
    directory (``work`` itself without an attempt, as in t207).
    """
    record = verify_provenance(work, recipe)
    master = work / "master_wide.mp4"
    verify_media(master, "master")
    scratch = attempt.dir if attempt else work
    original_html = (site / "index.html").read_bytes()
    before = site_snapshot(site)
    with tempfile.TemporaryDirectory(prefix="encode-", dir=scratch) as temporary:
        staging = Path(temporary)
        video, poster, page = staging / "hero.mp4", staging / "hero.jpg", staging / "index.html"
        mobile = staging / "hero-540.mp4"
        run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-y", "-i", master,
            "-map", "0:v:0", "-an", "-vf", "scale=1280:720:flags=lanczos,setsar=1",
            "-c:v", "libx264", "-preset", "slow", "-crf", "25", "-profile:v", "high",
            "-level:v", "3.1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-map_metadata", "-1", video,
        ], step="ffmpeg")
        run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-y", "-i", master,
            "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=1600:900:flags=lanczos,setsar=1",
            "-q:v", "2", "-update", "1", poster,
        ], step="ffmpeg")
        # Phones and narrow windows (t287): same master, 960 x 540, about a third of the bytes.
        run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-y", "-i", master,
            "-map", "0:v:0", "-an", "-vf", "scale=960:540:flags=lanczos,setsar=1",
            "-c:v", "libx264", "-preset", "slow", "-crf", "30", "-profile:v", "high",
            "-level:v", "3.1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-map_metadata", "-1", mobile,
        ], step="ffmpeg")
        verify_media(video, "video")
        verify_media(poster, "poster")
        verify_media(mobile, "mobile")
        page.write_bytes(versioned_html(original_html, video, poster, mobile))
        if recipe_for(site) != recipe or verify_provenance(work, recipe) != record:
            raise HeroError("Master, provenance or recipe changed during encoding; retry")
        products = [(video, site / "img" / "hero.mp4"), (poster, site / "img" / "hero.jpg"),
                    (mobile, site / "img" / "hero-540.mp4"), (page, site / "index.html")]
        with publication_lock(site, lock_timeout, f"run {attempt.id}" if attempt else ""):
            if site_snapshot(site) != before:
                raise HeroError("Published hero files changed during encoding (another publication?); "
                                "retry against the current page")
            install_products(site, scratch, products, original_html)
            if attempt:
                attempt.update(published=site_snapshot(site))
    print(f"Updated hero.mp4, hero.jpg, hero-540.mp4 and index.html from renderer {record['renderer_commit']}")
    return record


def resolve_source(root, selection):
    """Map --run to a master directory. Only verify_provenance decides validity."""
    if selection == "legacy":
        return root
    if not RUN_ID.fullmatch(selection or ""):
        raise HeroError(f"--run must be 'legacy' or a run id like 20261211T120000Z-1234-abcdef, not {selection!r}")
    source = root / "runs" / selection
    if not (source / "provenance.json").is_file():
        candidates = sorted(path.parent.name for path in (root / "runs").glob("*/provenance.json"))
        raise HeroError(f"Run {selection} has no certified master. Certified runs: "
                        f"{', '.join(candidates) or 'none'}")
    return source


def interrupt_on_sigterm(signum, frame):
    raise Interrupted(f"signal {signal.Signals(signum).name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("renderer", type=Path, help="Root of the noatun-impl checkout (used only when rendering)")
    parser.add_argument("--encode-only", action="store_true",
                        help="Reuse a certified master instead of rendering (see --run)")
    parser.add_argument("--run", default="legacy", metavar="ID",
                        help="With --encode-only: the run id under .local/hero/runs/ whose certified master to "
                             "encode, or 'legacy' (default) for the t207 flat .local/hero/ layout")
    for step, seconds in DEFAULT_TIMEOUTS.items():
        parser.add_argument(f"--{step}-timeout", type=float, default=seconds, metavar="SECONDS",
                            help=f"Time limit per {step} child process (default {seconds})")
    parser.add_argument("--lock-timeout", type=float, default=DEFAULT_LOCK_TIMEOUT, metavar="SECONDS",
                        help=f"Wait for another publication to finish (default {DEFAULT_LOCK_TIMEOUT})")
    args = parser.parse_args()
    if args.run != "legacy" and not args.encode_only:
        parser.error("--run selects an existing master and requires --encode-only")
    for step in DEFAULT_TIMEOUTS:
        TIMEOUTS[step] = getattr(args, f"{step}_timeout")
    site = Path(__file__).resolve().parents[1]
    root = site / ".local" / "hero"
    signal.signal(signal.SIGTERM, interrupt_on_sigterm)
    attempt = None
    try:
        root.mkdir(parents=True, exist_ok=True)
        attempt = Attempt.current = Attempt(root, "encode-only" if args.encode_only else "render")
        print(f"Run {attempt.id}: report in {attempt.dir / 'manifest.json'}", flush=True)
        recipe = recipe_for(site)
        if args.encode_only:
            source = resolve_source(root, args.run)
            attempt.update(source_run=args.run, source_provenance_sha256=digest(source / "provenance.json")
                           if (source / "provenance.json").is_file() else None)
        else:
            source = attempt.dir
            render_master(site, args.renderer.resolve() / "native", source, recipe)
            attempt.update(certified=True, source_run=attempt.id)
        encode_master(site, source, recipe, attempt, args.lock_timeout)
        attempt.finish("published")
    except (KeyboardInterrupt, Interrupted) as error:
        if attempt:
            attempt.finish("interrupted", str(error) or type(error).__name__)
        parser.exit(130, f"Interrupted; own child processes stopped. Incomplete report: "
                         f"{attempt.dir / 'manifest.json' if attempt else 'none'}\n")
    except (HeroError, OSError, ValueError, subprocess.CalledProcessError) as error:
        cause = error.__cause__
        interrupted = isinstance(cause, (KeyboardInterrupt, Interrupted))
        if attempt:
            attempt.finish("interrupted" if interrupted else "failed", error)
        parser.exit(130 if interrupted else 1, f"Error: {error}\n")
    finally:
        Attempt.current = None


if __name__ == "__main__":
    main()
