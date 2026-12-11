# t261: decoded gallery images and srcset sizes

Before t261, `check_site.py` only checked that srcset files existed; it fully
decoded just the hero film and poster. A broken WebP, a JPEG renamed to
`.webp`, or a 640w candidate that is really 600 px wide could pass CI.

## What is checked

For each `<img>` in index.html (hero preview and all twelve gallery
thumbnails), and for each thumbnail's enclosing `a[data-gallery-id]`:

| Reference | Checks |
| --- | --- |
| `src` | decodes; type matches extension; proportion = declared width/height |
| `srcset[i]` | as src, plus `Nw` = natural width; descriptors unique; `sizes` present |
| `href (viewer image)` | as src, plus natural size = declared size (1280 × 720) |

Each file is probed once (25 files, 49 references; about 4 s locally).
Missing files are still reported once by the existing reference pass.

## Decoder choice

FFmpeg/ffprobe are already required (t207 hero checks) and installed in the
Site checks workflow with `apt-get install ffmpeg`, which includes libwebp
and libjpeg decoding. Pillow or ImageMagick would add an install step and a
second decoder to keep in sync. ffprobe detects the codec from content, so a
mislabelled file reports `mjpeg` behind `.webp`. A truncated JPEG makes
plain `ffmpeg -xerror` exit 0 with only an `overread` message, so the
checker adds `-err_detect explode` and also fails on any decoder stderr.
Current assets decode silently.

Natural sizes, not CSS, are compared: `.shots img` uses `aspect-ratio` and
`object-fit: cover`, which crop the display box. A test changes that CSS to
1:1 and expects the check to stay green.

## Evidence

```sh
python3 -m unittest discover -s tools -p 'test_*.py' -v
python3 tools/check_site.py
```

Negative fixtures in `tools/test_check_site.py` (temporary copies only):

- `test_truncated_gallery_image`: half of `orca-640.webp` → full decode failed,
  reported at `index.html:210` `srcset[0]`.
- `test_wrong_encoding_behind_extension`: JPEG bytes in `manta-640.webp` →
  `encoded as mjpeg` and signature mismatch.
- `test_wrong_viewer_and_thumbnail_proportion`: 1280 × 800 `whale.webp` →
  src, srcset[1] and viewer image all fail proportion.
- `test_descriptor_mismatch_with_correct_proportion`: 600 px file under 640w.
- `test_wrong_later_srcset_candidate`: second candidate points to the 640 px file
  with `1280w`.
- `test_viewer_image_must_be_declared_delivery_size`: viewer href to the 640 px file.

The real-asset test asserts 48 gallery references (12 × src, two srcset
candidates, viewer) decode as WebP at 640 × 360 or 1280 × 720. t207's hero
reference/decoded-media contracts are unchanged. No image, film or HTML was
changed or re-encoded.
