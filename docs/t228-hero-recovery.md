# t228: background video recovery

The poster stays visible until playback starts, including on network and
media errors. Loading is cancellable and limited to 15 seconds. Retry is an
explicit action with a fresh request URL; autoplay policy denial offers Play
instead. The same button keeps focus throughout loading, errors and retry.
Reduced motion hides it and moves its focus to the title when necessary.

Every attempt uses a new video element. Its identity guards all callbacks;
old play resolutions also pause their old element. Pause/viewport/tab/motion
changes cancel pending work before removing the source. User pause persists.
Normal resumes use the original cacheable source (or successful retry URL)
and restore the last playback position when metadata is available.

The runtime fallback reuses the exact poster URL, preserving the HTML
reference contract and no-JavaScript poster. The YouTube code and gallery
state are independent.

Run `npm ci`, `CHROMIUM=/usr/bin/chromium npm test`, and the Python suite in
README. Hero checks exercise 1440x1000, 390x844 and 844x390, with keyboard
and emulated touch. They check decoded frames from a small real movie,
404, invalid MP4, a held request and deadline, autoplay denial, manual retry,
late promises/events/responses, persistent pause, simulated tab visibility,
scroll and live/initial reduced motion. Assertions include exact request
counts, poster visibility, source removal, labels and focus. Screenshots
and results are under `.local/gallery-qa/`. These are Chromium checks, not
physical-device or Safari certification.

The synthetic movie can be regenerated independently of private resources:

```sh
ffmpeg -f lavfi -i testsrc2=size=160x90:rate=10 -t 2 -c:v libx264 \
  -preset veryslow -pix_fmt yuv420p -movflags +faststart -an tools/fixtures/hero.mp4
```

Media semantics: [play() errors](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play)
and [stalled events](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/stalled_event).

Validation on 2026-12-11: all 60 browser scenarios and 24 Python tests passed
with Chromium 158.0.8127.107. Phone and landscape timeout screenshots were
inspected. Film, poster, gallery images and saved camera recipe are unchanged.
