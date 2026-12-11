#!/usr/bin/env python3
"""Render and verify the landing-page film using a prepared private checkout."""

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path


RENDER_OPTIONS = [
    "--headless", "--size=2560", "--preset=high", "--q:world=26",
    "--q:foveation=false", "--q:dynamic_resolution=false", "--q:dynamic_detail=false",
]
CLEARANCE = {"minimum_metres": 0.4, "unsafe_frames": 0, "frames": 270}
REGENERATE = ("Run python3 tools/render_hero.py /absolute/path/to/noatun-impl "
              "without --encode-only to create a verified master. "
              "Legacy files cannot establish render provenance; do not invent metadata.")


class HeroError(RuntimeError):
    pass


def run(command, **kwargs):
    return subprocess.run([str(part) for part in command], check=True, **kwargs)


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
        dimensions = {"master": (2560, 1440), "video": (1280, 720), "poster": (1600, 900)}[kind]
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
        if kind in ("video", "poster") and len(streams) != 1:
            raise ValueError("delivery files must contain only the image/video, without audio")
        if kind == "video":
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
    if run(["git", "status", "--porcelain"], cwd=native, capture_output=True, text=True).stdout.strip():
        raise HeroError("Render from a clean noatun-impl checkout so the saved commit identifies the source")
    return run(["git", "rev-parse", "HEAD"], cwd=native, capture_output=True, text=True).stdout.strip()


def render_master(site, native, work, recipe):
    commit = renderer_revision(native)
    run(["cargo", "build", "--locked", "--release"], cwd=native)
    # Invalidate the old certificate before overwriting any of its inputs.
    (work / "provenance.json").unlink(missing_ok=True)
    (work / "master_wide.mp4").unlink(missing_ok=True)
    (work / "hero-shot.json").write_bytes(json_bytes(recipe["shot"]))
    command = [native / "target" / "release" / "abyssal-native",
               f"--reel={work / 'hero-shot.json'}", f"--out={work / 'master'}", *RENDER_OPTIONS]
    print(f"Rendering; progress is in {work / 'render.log'}", flush=True)
    with (work / "render.log").open("w") as log:
        run(command, cwd=native, stdout=log, stderr=subprocess.STDOUT)
    if renderer_revision(native) != commit or recipe_for(site) != recipe:
        raise HeroError("Renderer revision or camera recipe changed during rendering; render again")
    save_provenance(work, recipe, commit, command)


def versioned_html(original, video, poster):
    html = original.decode("utf-8")
    for asset, expected in ((video, 1), (poster, 3)):
        relative = f"img/{asset.name}"
        html, count = re.subn(re.escape(relative) + r"(?:\?v=[0-9a-f]+)?",
                              f"{relative}?v={digest(asset)[:12]}", html)
        if count != expected:
            raise HeroError(f"Expected {expected} references to {relative} in index.html, found {count}")
    return html.encode("utf-8")


def install_products(site, work, products, original_html):
    """Stage and back up everything before replacing; roll back caught failures.

    Each rename is atomic, but the set of three renames is not. Backups are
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


def encode_master(site, work, recipe):
    record = verify_provenance(work, recipe)
    master = work / "master_wide.mp4"
    verify_media(master, "master")
    original_html = (site / "index.html").read_bytes()
    with tempfile.TemporaryDirectory(prefix="encode-", dir=work) as temporary:
        staging = Path(temporary)
        video, poster, page = staging / "hero.mp4", staging / "hero.jpg", staging / "index.html"
        run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-y", "-i", master,
            "-map", "0:v:0", "-an", "-vf", "scale=1280:720:flags=lanczos,setsar=1",
            "-c:v", "libx264", "-preset", "slow", "-crf", "25", "-profile:v", "high",
            "-level:v", "3.1", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-map_metadata", "-1", video,
        ])
        run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-y", "-i", master,
            "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=1600:900:flags=lanczos,setsar=1",
            "-q:v", "2", "-update", "1", poster,
        ])
        verify_media(video, "video")
        verify_media(poster, "poster")
        page.write_bytes(versioned_html(original_html, video, poster))
        if recipe_for(site) != recipe or verify_provenance(work, recipe) != record:
            raise HeroError("Master, provenance or recipe changed during encoding; retry")
        install_products(site, work, [(video, site / "img" / "hero.mp4"),
                                     (poster, site / "img" / "hero.jpg"), (page, site / "index.html")], original_html)
    print(f"Updated hero.mp4, hero.jpg and index.html from renderer {record['renderer_commit']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("renderer", type=Path, help="Root of the noatun-impl checkout (used only when rendering)")
    parser.add_argument("--encode-only", action="store_true", help="Reuse a verified .local/hero/master_wide.mp4")
    args = parser.parse_args()
    site = Path(__file__).resolve().parents[1]
    work = site / ".local" / "hero"
    try:
        work.mkdir(parents=True, exist_ok=True)
        recipe = recipe_for(site)
        if not args.encode_only:
            render_master(site, args.renderer.resolve() / "native", work, recipe)
        encode_master(site, work, recipe)
    except (HeroError, OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Error: {error}\n")


if __name__ == "__main__":
    main()
