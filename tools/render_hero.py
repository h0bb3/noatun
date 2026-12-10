#!/usr/bin/env python3
"""Render the landing-page film using a prepared, private noatun-impl checkout."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path


def run(command, **kwargs):
    subprocess.run([str(part) for part in command], check=True, **kwargs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("renderer", type=Path, help="Root of the noatun-impl checkout")
    parser.add_argument("--encode-only", action="store_true", help="Reuse .local/hero/master_wide.mp4")
    args = parser.parse_args()
    site = Path(__file__).resolve().parents[1]
    native = args.renderer.resolve() / "native"
    work = site / ".local" / "hero"
    work.mkdir(parents=True, exist_ok=True)
    master = work / "master_wide.mp4"

    if not args.encode_only:
        # Building from native/ also selects its pinned Rust toolchain.
        run(["cargo", "build", "--locked", "--release"], cwd=native)
        commit = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=native, text=True
        ).strip()
        command = [
            native / "target" / "release" / "abyssal-native",
            "--headless",
            f"--reel={site / 'tools' / 'hero-shot.json'}",
            f"--out={work / 'master'}",
            "--size=2560",
            "--preset=high",
            "--q:world=26",
            "--q:foveation=false",
            "--q:dynamic_resolution=false",
            "--q:dynamic_detail=false",
        ]
        (work / "provenance.json").write_text(json.dumps({
            "renderer_commit": commit,
            "command": [str(part) for part in command],
            "shot": json.loads((site / "tools" / "hero-shot.json").read_text()),
        }, indent=2) + "\n")
        print(f"Rendering; progress is in {work / 'render.log'}", flush=True)
        with (work / "render.log").open("w") as log:
            run(command, cwd=native, stdout=log, stderr=subprocess.STDOUT)
        # The renderer reports any camera positions too close to solid rock.
        if "camera within 0.4 m of rock in 0 of 270 frames" not in (work / "render.log").read_text():
            raise SystemExit(f"Check camera clearance in {work / 'render.log'} before encoding")

    if not master.is_file():
        raise SystemExit(f"Missing master: {master}")
    # Encode to staging files so a failed command leaves the existing site intact.
    video = work / "hero.mp4"
    poster = work / "hero.jpg"
    run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", master,
        "-map", "0:v:0", "-an", "-vf", "scale=1280:720:flags=lanczos,setsar=1",
        "-c:v", "libx264", "-preset", "slow", "-crf", "25",
        "-profile:v", "high", "-level:v", "3.1", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", "-map_metadata", "-1", video,
    ])
    run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", master,
        "-frames:v", "1", "-vf", "scale=1600:900:flags=lanczos,setsar=1",
        "-q:v", "2", "-update", "1", poster,
    ])
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-i", video, "-f", "null", "-"])
    page = site / "index.html"
    html = page.read_text()
    # The poster is shared by the hero, Open Graph and the film's click-to-load preview.
    for asset, expected in ((video, 1), (poster, 3)):
        relative = f"img/{asset.name}"
        version = hashlib.sha256(asset.read_bytes()).hexdigest()[:12]
        html, count = re.subn(
            re.escape(relative) + r"(?:\?v=[0-9a-f]+)?",
            f"{relative}?v={version}", html,
        )
        if count != expected:
            raise SystemExit(f"Expected {expected} references to {relative} in index.html, found {count}")
    video.replace(site / "img" / "hero.mp4")
    poster.replace(site / "img" / "hero.jpg")
    page.write_text(html)
    print(f"Updated {site / 'img' / 'hero.mp4'} and hero.jpg")


if __name__ == "__main__":
    main()
