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

## Matching gallery images (t324)

Each link with a stable `data-gallery-id` must contain one thumbnail.
The link's `href`, the image's `src` and the 1280w candidate must resolve
to `img/<id>.webp`. The 640w candidate must resolve to
`img/<id>-640.webp`. The same Pages URL resolver handles all four
references, including absolute site URLs, percent escapes and query strings.
The checker identifies cards by ID and candidates by width, so reordering
either list is safe. External URLs cannot stand in for local WebPs.

A path check alone misses a swap of two files' contents. The existing
FFmpeg decode also scales each delivery WebP to 96 × 54 with
`scale=96:54:flags=area` and outputs one RGB24 frame in memory. We
compare the 640w image with the actual viewer target. The old JPEGs can
show different scenes after t316 and play no part in this comparison.

For each corresponding red, green and blue value, take the absolute
difference. Their mean over 15,552 values is the RGB mean absolute error
(MAE), on a scale from 0 to 255. Zero means identical samples. Area
averaging reduces the effect of compression noise and fine detail while
retaining colour and the position of large shapes.

### Calibration on the t316 delivery images

Measured on `b2bed3e` with FFmpeg n9.0.2. Each row compares one 640w
image with all twelve 1280w images. The final column shows the smallest
of its eleven incorrect matches. Values are rounded for display.

| Small image ID | Correct MAE | Closest wrong MAE and large image ID |
| --- | ---: | --- |
| `great-white` | 0.651 | 15.077 (`hammerheads`) |
| `hammerheads` | 0.591 | 10.953 (`orca`) |
| `longship` | 1.105 | 40.469 (`tholos`) |
| `manta` | 1.007 | 29.604 (`great-white`) |
| `night` | 0.906 | 75.564 (`longship`) |
| `orca` | 0.706 | 10.943 (`hammerheads`) |
| `reef` | 1.049 | 23.052 (`hammerheads`) |
| `shark` | 0.964 | 27.294 (`whale`) |
| `statue` | 1.103 | 30.719 (`submarine`) |
| `submarine` | 0.996 | 28.868 (`great-white`) |
| `tholos` | 0.981 | 35.531 (`hammerheads`) |
| `whale` | 0.751 | 20.298 (`orca`) |

For a compression control, FFmpeg scaled each 1280w WebP to 640 × 360
and encoded it with libwebp in temporary directories. The largest MAE
among the twelve pairs was 1.7005 at quality 35, 1.2904 at 60 and 0.6434
at 90. The inclusive **4.0** limit gives more than twice the highest
observed error after recompression and stays below half the smallest
error across the 132 mismatched delivery pairs. The comparison uses the
unrounded score. Run the tests above after a gallery refresh to check
that these groups remain separate.

This catches substantially different compositions under the same filenames.
Very similar shots or small local changes can pass. A crop, colour shift
or other deliberate edit to just one size can fail. The score cannot
identify the subject, verify the caption or catch both files being
replaced together with the same wrong scene under the expected names.

### CLI evidence

On the previous checker all three changes below passed. The new CLI exits
1 and records each failure in `.local/site-checks.json`. Its `gallery_pairs`
list gives the ID, link and image HTML lines, resolved paths by attribute
or descriptor, `rgb_mae`, `max_rgb_mae` and errors. An unavailable comparison
has a null score and a reason. The existing `images` list retains individual
decode and dimension errors.

| Mutation on a temporary copy | Diagnostic |
| --- | --- |
| Only shark href points to manta | Wrong href, MAE 40.5953 |
| Only shark 640w points to manta | Wrong 640w path, MAE 40.5620 |
| Exchange the two small WebPs' bytes under unchanged names | Shark MAE 40.5620 and manta MAE 40.5953, both over 4.0 |

`tools/test_check_site.py` runs the CLI on these copies, on changes to
`src` and 1280w, and on swapped IDs with visually matching pairs. It also
checks the unmodified page, alternate URL spellings, reversed card and
candidate order and all three compression levels. A separate test checks
all 132 wrong combinations using the same decoded samples and metric.
