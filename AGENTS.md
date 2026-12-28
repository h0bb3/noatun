# Noatun landing page

This public repository serves https://h0bb3.github.io/noatun/.

The app and renderer live in the separate, private `h0bb3/noatun-impl`
repository. Do not copy their source, binaries, scene buffers or signing
material into this public repository.

## Publicering

Färdigt och testat arbete mergas till `main`, pushas och publiceras av
agenten utan att fråga först. Användaren granskar efteråt. En push till
en separat gren är inte färdig leverans.

Här betyder publicering GitHub Pages på https://h0bb3.github.io/noatun/.
Pages bygger automatiskt från roten av `main` (legacy Pages build) när
main pushas. Ingen separat bygg- eller uppladdningsåtgärd behövs. Agenten
kontrollerar att Pages-bygget för den nya committen lyckas och att
livesidan levererar de avsedda filerna innan arbetet rapporteras klart.
Sista steget efter push av main är det läsande kvittot från t263/t310.

```sh
python3 tools/check_published.py --commit origin/main
```

Det väntar på att alla filer ska stämma med den committen i ett och samma
kontrollvarv och skriver kvittot under `.local/published/`. Tidsgränsen är
15 minuter som standard.

Användarens ja krävs fortfarande för att skicka till andra människor i
användarens namn (mejl, YouTube, sociala medier), köp och pengar, radering
av data eller resurser, hemligheter samt ändringar i projekt som andra
äger, exempelvis jobbets repon. Att uppdatera den egna Pages-sidan ingår
i uppdraget; att exempelvis lägga ut filmen på YouTube behöver ett eget
godkännande. Redan lämnade godkännanden gäller fortsatt. När ett ja behövs:
ställ en tydlig fråga i chatten och avisera användaren, inte bara en
anteckning i en rapport.

Bakgrund: användarens beslut 2026-12-10 i Minnet m29, förtydligat i m30.
Användaren vill slippa hålla reda på och leta upp väntande publiceringar;
granskningen sker när resultatet är tillgängligt. Regeln står här för att
även agenter utanför circus ska hitta projektets publiceringsvillkor.

## Hero film

`index.html` uses `img/hero.mp4` with `autoplay muted loop playsinline`,
`aria-hidden="true"` and a poster from `img/hero.jpg`. The poster is also the
Open Graph preview, at 1600 × 900. Keep those dimensions and attributes.
The film is silent H.264 High, yuv420p, 1280 × 720, 30 fps, 270 frames / 9 s,
with MP4 metadata at the front for progressive playback. There is no WebM
alternative. Since t287 a second encode, `img/hero-540.mp4` (960 × 540,
CRF 30, otherwise the same contract), is served to windows up to
1000 × 1000 px (phones either way round); see t287 and t291 below. The t316
camera tracks a reef shark and cuts back to the opening angle at the loop.

The video source is deliberately stored in `data-src`, with `preload="none"`.
JavaScript attaches it only when reduced motion is off. CSS alone cannot
prevent a hidden video downloading or playing. Reduced motion, including
a live preference change, restores the poster and hides the playback button.
The button works with keyboard and touch; a user's pause survives scrolling
away and back. Leaving the viewport or hiding the tab also pauses playback.
Without JavaScript the poster and a normal YouTube link remain usable.

The YouTube iframe is created only on activation. Its preview shares the
exact hero poster URL to reuse that download. `tools/render_hero.py` therefore
expects three poster references (hero, preview, Open Graph), and one
reference to each film (hero.mp4 and hero-540.mp4), both in `data-src`.

The original hero was added on 2026-11-22. Its shot matches `02-kelp` in
the renderer's `native/tools/reel.py`: world 26, fly keys 8–9 with 2.5 m
added to the camera and target heights, fov 0.85, animation starting at
12 s. After the owner reported a polygonal leaf passing too close on the
right, the first camera key and its target were shifted 3 m to camera-left
in the horizontal plane. The final key stays in its original position,
so the offset smoothly disappears during the shot. Moving the whole path
left instead brings other leaves too close later. The previous version of
`tools/hero-shot.json` at 8758d72 preserves those coordinates.
Do not silently regenerate the coordinates when the world generator changes;
inspect the resulting path for obstructions and composition.

The 2026-12-10 refresh was rendered from clean noatun-impl main commit
`e71f609` (world generator 17)
on homarchy's NVIDIA RTX 4050 using Vulkan. It includes the current
caustics, sand, fog and vegetation changes; a comparison with the old
film is not an isolated caustics-only experiment. No colour grading is added.

## Regenerate on Linux

Use a prepared noatun-impl checkout with its generated `native/assets/scene`
and `native/assets/audio` present, as described in its native README.
Requirements: its pinned Rust toolchain, native Linux build dependencies,
a Vulkan GPU/driver, Python 3 and FFmpeg with libx264. No headset, Android
SDK or signing key is needed.

From this website checkout:

```sh
python3 tools/render_hero.py /absolute/path/to/noatun-impl
```

The script builds from `native/` to select the pinned toolchain. It renders
the saved shot at `--size=2560 --preset=high --q:world=26 --q:feature_creature=shark`,
with foveation, dynamic resolution and dynamic detail disabled. The renderer averages two
subpixel samples and crops its square render to a 2560 × 1440 master.
The web encode uses Lanczos downsampling and libx264 slow / CRF 25; the
phone encode the same at 960 × 540 / CRF 30. The
poster is frame zero of the master, downsampled to 1600 × 900. The script
updates all film/poster URLs in `index.html` with a `?v=` content hash,
including the Open Graph image, so returning visitors get the new assets.

Each attempt gets its own ignored directory `.local/hero/runs/<run id>/`
with `manifest.json`; a render keeps its master, render log, saved shot and
provenance there (see t262 below). The renderer also produces an unused
portrait master. After rendering, the script requires all 270 camera
positions to clear solid rock and verifies the master before saving its
provenance. Use `--encode-only --run <run id>` to repeat encoding from a
certified master, or plain `--encode-only` for the older flat t207 cache;
see the validation contract below. Old masters without that metadata
require a fresh render and cannot be silently adopted.

Before committing, check `ffprobe img/hero.mp4`, inspect the first, middle
and last frames plus the poster, and compare with the previous film.
Show before/after stills for owner review. Keep local masters out of git.
Merge the completed feature branch into main and push main to trigger
Pages publication; no separate build is needed. Verify the Pages build
and compare the live film and poster with the committed files before
reporting completion. The owner reviews the published result afterwards.

## Hero validation and replacement (t207)

- `provenance.json` version 2 (in a run directory, or the flat t207
  `.local/hero/` cache) binds the master and render log
  by SHA-256 to a saved `hero-shot.json`, full camera/render recipe, clean
  renderer commit, exact render options and successful 0/270 rock-clearance
  report. A fresh render invalidates the old certificate before replacing
  inputs; it certifies only after success, with unchanged source revision
  and recipe. Build/render from a clean private checkout.
- `--encode-only` checks that evidence against the current recipe. It does
  not relabel an old render with the supplied checkout's current commit;
  that positional checkout argument is unused for encoding. Missing,
  legacy or inconsistent evidence gives a command to render again without
  `--encode-only`, before touching site assets. Keep the master, log,
  saved shot and provenance together when moving a local render cache.
- FFprobe counts decoded frames and verifies a 2560 × 1440 master, 30 fps,
  270 frames and 9 seconds (half-frame duration tolerance). FFmpeg then
  fully decodes it with fatal errors. Delivery checks additionally enforce
  silent H.264 High/yuv420p at 1280 × 720, MP4 moov before mdat, and a single
  1600 × 900 JPEG. No GPU is needed for these checks or re-encoding.
- Film, poster and versioned HTML (one reference per film/three poster references; t287 added the phone film) are all
  staged and checked before any destination changes. Original files are
  backed up under the attempt's `publish-*` directory; caught installation errors restore
  earlier replacements. If rollback itself fails, backups remain and the
  error gives their location. The renames (four since t287) are **not one atomic update**:
  SIGKILL/power loss can leave a mixed set and requires inspection/recovery.
  See `docs/t207-hero-validation.md` for the backup mapping and limits.
- Run `python3 -m unittest discover -s tools -p 'test_*.py' -v` with FFmpeg
  and ffprobe installed, plus the required `npm test`. Python tests use
  temporary synthetic movies and stubbed rendering; they never run a GPU
  render or change the real site's assets/private renderer.

## Hero render isolation (t262)

- Every invocation of `tools/render_hero.py` creates
  `.local/hero/runs/<UTC time>Z-<pid>-<random>/` with `manifest.json`
  (mode, status running/published/failed/interrupted, source run, per-step
  program/time limit/duration/status, published hashes or error). A render
  writes `hero-shot.json`, `render.log`, `master*` and finally
  `provenance.json` only there; encode staging (`encode-*`) and t207
  backups (`publish-*`) also live in the attempt's own directory.
- `--encode-only --run <id>` reuses exactly that run's master and only if
  its v2 provenance verifies. Its evidence is read, never rewritten: the new
  attempt's manifest records `source_run` and the provenance SHA-256.
  There is no implicit "latest". **Backward compatibility:** plain
  `--encode-only` means `--run legacy`, the flat t207 `.local/hero/` cache,
  under exactly the t207 rules (verified v2 provenance or a refusal telling
  you to render again). New renders never write the flat layout. `--run`
  without `--encode-only` is a usage error. A full render encodes its own run.
- Only publication is serialized: `fcntl.flock` on `.local/hero/publish.lock`
  (holder pid/run written in it; waits `--lock-timeout`, default 600 s, then
  fails without changes). The kernel releases it when the holder dies, even
  on SIGKILL. Under the lock the script re-checks that hero.mp4, hero.jpg
  and index.html still equal the snapshot taken before encoding; if another
  attempt published meanwhile it refuses, so master/poster/film/HTML never
  mix. Renders may run in parallel in separate run directories.
- Time limits per child process (seconds, CLI `--<step>-timeout`): git 60,
  build 3600, render 7200, ffprobe 600, ffmpeg 1800. Each child starts in its
  own session/process group; on timeout, Ctrl-C or SIGTERM the script sends
  SIGTERM to that group, SIGKILL after 5 s, then writes status
  failed/interrupted to the manifest and exits 1/130. It never signals
  processes it did not start (another agent's renderer is untouched).
  SIGKILL of the script itself still cannot run this cleanup (t207 limits).
- Camera, quality, colour and encoder parameters are unchanged; no public
  re-render was made. Tests use real hanging Python fixtures (with a
  grandchild), real SIGINT/SIGTERM to the CLI, a SIGKILLed lock holder and
  two concurrent real CLI encodes. See `docs/t262-render-isolation.md`.

## Gallery stills, 2026-12-11

The great white, hammerhead school and longship pictures were rendered on
homarchy's NVIDIA RTX 4050 / Vulkan from noatun-impl commit
`bf6df0fa0aaf3c3921dcc8fb4385aeba42c38c20` (generator 17). Only rendered
images were brought into this repository. The hero film and 1600 × 900
poster were not regenerated. No colour grading or scene changes were made.
The high preset includes the current animal motion, sand and caustics.

These are equivalent render commands from a prepared private checkout's
`native/` directory. Shot JSON contains camera instructions, not scene
buffers; keep the intermediate render files outside this public repository.

```sh
cargo build --locked --release
shots=/tmp/noatun-stills-t111
mkdir -p "$shots"
cat > "$shots/great-white.json" <<'JSON'
{"follow":0,"keys":[[3.2,0.6,0.8,0]],"fov":0.65,"still":true,"time":12}
JSON
cat > "$shots/hammerheads.json" <<'JSON'
{"follow":0,"keys":[[7,1,-2,-3]],"fov":0.75,"still":true,"time":12}
JSON
cat > "$shots/longship.json" <<'JSON'
{"around":[68.47021484375,-42.75,-40.09022521972656],"keys":[[22,6,172,2]],"fov":0.75,"still":true,"time":12}
JSON
render_still() {
  XDG_DATA_HOME="$shots/data" target/release/abyssal-native --headless \
    --preset=high --q:foveation=false --q:dynamic_resolution=false \
    --q:dynamic_detail=false --size=2560 "--q:world=$2" "$3" \
    "--reel=$shots/$1.json" "--out=$shots/$1"
}
render_still great-white 14 --q:feature_creature=greatwhite
render_still hammerheads 7 --q:feature_creature=hammerhead
render_still longship 2 --q:feature=longship
```

The renderer averages two subpixel samples into a square PNG. Crop its
centre to 16:9, then downsample with ImageMagick; repeat for each shot:

```sh
magick "$shots/great-white.png" -gravity center -crop 2560x1440+0+0 \
  +repage -resize 1280x720 -strip -quality 75 great-white.webp
magick "$shots/great-white.png" -gravity center -crop 2560x1440+0+0 \
  +repage -resize 640x360 -strip -quality 75 great-white-640.webp
```

All gallery images have 1280 × 720 and 640 × 360 WebP variants, explicit
dimensions and `srcset`/`sizes` matching the grid. The nine older JPEGs
remain as originals; their WebP variants use ImageMagick `-resize 1280x`
or `-resize 640x`, `-strip -quality 75`. The hero poster keeps its original
size, format and content hash.

The animals described as “bläckfiskar” in Swedish are **squid**, not octopus
(the app's drifters have eight arms and two tentacles). The great white and
hammerheads belong in the Tripo credit, per native/CREDITS.md; squid and
the procedural longship do not belong in that list.

Validation used Chromium 158, 390 × 844 CSS pixels / DPR 2, empty cache,
150 ms latency and 1.6 Mbit/s, before and after with the same full-page
scroll. The website's requested resource bodies fell from 5.11 MB to
4.83 MB with the hero film, and to 1.00 MB with reduced motion (decimal
MB; excludes third-party traffic and playback of the separate YouTube film).
Keyboard pause/resume, persistent pause, viewport pause, live motion
preference changes, no-JavaScript fallback, and 640 px selection at DPR 1
were checked. All 28 website URLs returned HTTP 200. External links were
also checked: Tripo's existing sponsored invite returns a Cloudflare bot
challenge (403) to automation; the other eight destinations returned 200.
Keep the invite intact rather than dropping its referral parameters to
make an automated link check pass.

## Enlarged gallery (t139)

- Every thumbnail is a real link to its existing 1280 × 720 delivery WebP.
  Keep the thumbnail `srcset`, `sizes`, lazy loading and dimensions. No
  renderer, new master image or private app resource is needed for this UI.
- JavaScript enhances those links with a native modal `dialog` only when
  `showModal` is supported. Without JavaScript or native dialog support,
  ordinary image navigation remains. Modified clicks still open image links.
  The viewer image has **no `src` before opening**; only the selected image
  is assigned, with no full-size neighbour preloading. Close removes that source.
- The gallery has no transitions or animation. The thumbnail row can
  scroll smoothly unless reduced motion is requested (t1309). Its
  script is separate from the unchanged hero/YouTube script. Do not reset
  the user's hero pause when opening or closing a picture.
- Escape, Close and clicks on the empty area around the picture share cleanup: restore the
  original thumbnail's focus and page scroll, even after browsing other
  images. Native dialog makes the background inert; Tab wraps between the
  gallery controls. Left/right arrows browse except on the focused, zoomed
  image region, where they pan. Touch uses 44px-minimum controls and native
  image scrolling; pinch zoom is not disabled.
- Fit shows the full picture. Maximum zoom uses at least the 1280px image
  width or twice its fitted width. Changing pictures resets the zoom.
  Keyboard shortcuts move focus to the image region so arrows can pan at once.
  Keep Close/navigation reachable at small viewport sizes (see t234 for the
  current full-window layout and zoom gestures).
- `tools/check_gallery.mjs` exercises Chromium at 390 × 844, 844 × 390 and
  1440 × 1000, with touch emulation, focus, zoom/pan, fallback, hero pause
  and reduced motion. It writes ignored screenshots/results under
  `.local/gallery-qa/`. The public page has no added runtime dependency.
  See `docs/t139-gallery.md` for reproduction and before/after resource costs.

### Thumbnail strip (t1309)

Build the row on first opening, after assigning the selected full-size
image. Use only the existing 640w files for the buttons. The row can
request small pictures that the page grid has yet to load. A failed
thumbnail falls back to its number and keeps its accessible name. Do
not retry a known broken tile or use the strip for the t1018 preview.

In Chromium 159, opening Hammerheads at 390 × 844 / DPR 2 and rotating
to 844 × 390 let two pending grid images adopt the strip's cached 640w
files. Rotating back then fetched whale.webp and night.webp behind the
viewer. Hold pending tiles' sizes at their opening widths while the
dialog is open and restore the responsive sizes on every Close.

Keep the current thumbnail as the row's single Tab stop. Centre it on
opening and resize, including after Fit. Respect reduced motion on
selection changes. Keep the buttons outside the live caption. Only
the row's contents may scroll horizontally in the readability check.

The strip hides at 520px height or less, below 20rem with large text,
and at every zoom step. Measure fit with the strip present and the
zoomed viewport after hiding it. Keep the arrows fixed through this
change. At 390 × 844 Next is now centred near y=544. The double-tap
test also covers a second press landing on the strip at y=798.

Both browser suites run `tools/check_gallery_strip.mjs`. For the live
Orcas checks and screenshots in `.local/gallery-qa/live/`, run
`CHROMIUM=/usr/bin/chromium npm test -- --filmstrip-live` before the
published-file receipt. Use `--filmstrip` for just the local cases.
On homarchy a short symlink to the checkout's ignored temporary
directory works for TMPDIR. Chromium's SingletonSocket path exceeded
the Unix socket limit with the full noatun-site-t93/.local/tmp path.

## Keeping the zoomed subject in view (t763)

- Follow the image point at the centre of `.gallery-stage` after a pan.
  The manual copy field and the dynamic viewport can both change its
  size. Observe the stage only while zoomed. A pinch that changes only
  the browser's visual viewport needs no adjustment from the gallery.
- The browser can clamp the old scroll position **before** it reports
  the new size. Ignore scroll events with stale dimensions. Keep the
  unrounded target across consecutive resizes, even at a temporary edge,
  so rotating back recovers the subject. Fit, Next and Close clear it.
- At maximum zoom the image covers the unpadded stage with at least 25% extra
  room for panning on each axis. At 390 × 844 the stage is 736px tall,
  already taller than the 720px source. Keep using the selected WebP.
- `tools/check_gallery.mjs` records rendered image fractions in
  `results.json` under `zoomResize`. Measure drift in CSS pixels at the
  **new** image size, at most 2px where centring is possible. The phone
  case also checks the nearest reachable edge and zero image requests
  during rotation. The desktop case continues a drag across a resize.
- Capture the mouse pointer on a zoomed press. Otherwise a release over
  the toolbar or caption can turn the drag into a Fit click, and release
  outside the window can leave an active drag for the next resize. Leave
  touch scrolling and pinch gestures to the browser.

### Stepping through magnifications (t1090)

The scale is relative to the fitted picture. Measure it with the actual
fit CSS, including the desktop gutters or space for portrait arrows.
Keep four equal-ratio steps to the t763 maximum and preserve the step
on resize. At 390 × 844 Hammerheads goes through widths of 390, 558,
799, 1143 and 1636 CSS px. A tap or Enter opens the middle step.
The same action fits again. The toolbar and plain + and − keys step
both ways. Zero fits. Leave browser zoom, the picker and copy field alone.

Keep the original image point and pointer position for further steps
until a pan or resize. Then follow the image point at the stage centre.
Read scroll offsets before stepping because a pan can precede its scroll
event. A picture can now fit on just one axis. Flex auto margins centre
that axis and leave the full overflow reachable on the other one.

Hide the zoom group until the full image loads, including on preview
and retry. The scale stays accessible when large text leaves room for
only the two buttons. Keep the 44px targets steady at both limits.
Both browser suites run `tools/check_gallery_zoom.mjs` with Hammerheads.
The resize and drag checks in `check_gallery.mjs` still use maximum zoom
so both axes can scroll.

Measure the actual pan before stepping. In WebKit at 320 × 390 and
200% text a 197.609375px stage rounded a requested 164.71px scroll
down to 164px. Comparing the next step to the request gave a 2.20px
error. The visible point moved only 0.84px. Check the pan and the
subsequent zoom separately against the same 2px limit.

### Pinch on a trackpad and reset (t1117)

Chromium and Firefox report a trackpad pinch as wheel events with
`ctrlKey`, the same as Ctrl+wheel. Over the picture and its arrows they
step through the t1090 levels around the pointer. Pinch deltas are
small, so 30px in one direction makes a step. A mouse notch of about
120px still makes only one. Prevent the event at both limits too, or
the page starts zooming there. Leave the ordinary wheel, touch pinch and
browser zoom over the toolbar and caption alone. Desktop Safari sends its own gesture
events for a pinch and is not covered.

The visible scale is a button that fits the picture. It is disabled at
1× and keeps its width. A separate visually hidden `output` announces
the scale, because assistive technology ignores live regions inside a
button. Where large text leaves no room, remove the button rather than
clip it, so Tab never lands on something invisible.

## Reproducible browser checks (t186)

- Use Node.js 20+ and npm. From a clean clone run `npm ci`, then
  `CHROMIUM=/usr/bin/chromium npm test` (substitute the installed browser's
  absolute path). `npm test` runs `tools/check_gallery.mjs` with the locked
  `playwright-core` and `axe-core` development dependencies.
- Dependency installation and checks must never silently download a browser.
  To opt into Playwright's Chromium, run
  `npm exec -- playwright-core install chromium`, then `npm test` without
  `CHROMIUM`. Chromium still needs its platform's system libraries.
  `PLAYWRIGHT_MODULE` remains an override for established external installs.
- Browser startup happens before the local server starts listening. Missing
  browsers and failed assertions exit nonzero; cleanup closes browser and
  server before writing results, so report errors cannot leave a server alive.
  `.local/` and `node_modules/` stay ignored. This is tooling only: no runtime
  dependencies, site build or change to root-of-main Pages publication.

### WebKit gallery checks (t1030)

Site checks installs the locked Playwright WebKit and runs
`npm run test:webkit` in separate timed steps. Locally `npm test` reports
the skip. Opt in with `npm exec -- playwright-core install webkit` and
`npm run test:webkit`. An explicit WebKit run fails if the browser is
missing. Only Chromium uses `CHROMIUM` and `PLAYWRIGHT_MODULE`.

Use the Hammerheads tile at DPR 2 for the normal viewer and both 404
layouts. Test 390 × 844 and 844 × 390, then double the root font size
at 844 × 390 without changing the viewport. Measure the rendered boxes
before tapping Retry can scroll anything into view. CSS from fd20feb
reproduces a 292px canvas ending at y=346 over text starting at y=269
in Playwright WebKit 27.2. Keep the WebKit screenshots and results in
`.local/gallery-qa/webkit/` so Chromium's evidence survives either failure.

## Gallery load recovery (t185)

- Each selected image gets 15 seconds to load. Failure or timeout offers
  **Try again** under the message in the image area; Previous, Next and Close
  remain available.
  There are no automatic retries. Keep this English label with the English UI.
- Every attempt uses a new image element and its own completion handlers and
  deadline. Navigation and Close cancel the pending attempt; settled or old
  attempts cannot change the active opening's image, caption, status or zoom.
  A retry gets a unique `gallery-retry` query on the selected delivery URL so
  it cannot reuse a cached error or join the old stalled request. Ordinary
  selections retain their original cacheable URLs; no neighbours are fetched.
- Hiding a focused Retry moves focus to the image region. Hidden controls are excluded from Tab wrapping. Normal opener focus,
  page scroll restoration, image links without JS and hero pause are preserved.
- `npm test` also runs `tools/check_gallery_recovery.mjs`: controlled real
  requests and Playwright's browser clock exercise timeout, 404/retry, slow
  success, rapid selection and close/reopen at all three gallery viewport sizes.
  Checks include decoded visible pixels, alt/caption/status, zoom and exact
  request counts with the hero already user-paused. See
  `docs/t185-gallery-recovery.md` for the verification record.

### Preview after a failed image request (t1018)

At failure or the 15-second deadline, copy only the selected tile's
already available `img/<id>-640.webp` to a 640 × 360 canvas. Check
`currentSrc` against the stable ID. With width descriptors, `naturalWidth`
can be 168 CSS pixels for the 640w Hammerheads file at 390px. A broken,
pending or 1280w tile keeps the original text-only error. Never assign
another URL or wait for the tile to load.

Keep the canvas out of the zoom path. Its pixels pass pointer events to
the stage for swipes, but a tap within the picture must neither zoom nor
close. Remove it before starting any request and on Close. Let only the
canvas shrink in a flex column. At 844 × 390, WebKit gave a grid canvas
with `max-height: 100%` the whole 292px of available height, overlapping
the status and Retry. Chromium and Firefox respected the smaller row.
Keep the text and focus ring on the dark background below the picture.

The recovery checks let all 12 tiles settle before opening, count both
sizes and compare the preview pixels to the selected tile. The Hammerheads
axe checks require measured contrast for both the status and Retry.
An inconclusive result over an image would otherwise pass unnoticed.

## Gallery links and history (t206)

- `gallery-history.js` contains the gallery enhancement. Keep its explicit
  `data-gallery-id` values stable even if images, captions or order change.
  The page links use `#image-<id>`; these intentionally are not DOM anchor
  IDs, so native fragment scrolling cannot move the background of the modal.
  Thumbnail `href`s remain delivery WebPs for modified clicks and no-JS use.
- Opening a thumbnail or an About link pushes one entry. Previous/Next replace that entry.
  The namespaced `history.state.noatunGallery` stores the on-site predecessor,
  original opener and scroll position, including across reload. Only entries
  created this way use Back for Close/Escape/backdrop; direct links without
  this marker clear their fragment with replaceState and stay on this page.
  Popstate/hashchange share an idempotent handler to avoid duplicate loads.
- Unknown or unrelated fragments are left untouched and close an open viewer;
  ordinary anchor navigation keeps its native scroll behavior. Returning to
  the preceding entry restores focus to the opener and the saved scroll position.
- **Copy image link** (an icon button with `aria-label="Copy image link"`,
  `title="Copy image link (C)"` and `aria-keyshortcuts="C"`; it switches to
  a check mark and **Link copied** when copied) uses Clipboard API when available. Success shows
  a floating **Link copied** status pill (`role="status"`, kept in the DOM when empty
  with clip-path hiding and `pointer-events: none` so screen readers announce updates;
  clicking/tapping the visible pill does not close the viewer or fit a zoomed image)
  below the toolbar for 2.5 s without shifting toolbar controls or the image, then resets
  the icon, tooltip and label; a repeat copy restarts the timer, and switching images or
  closing clears it immediately (t1132). Pressing **C** (case-insensitive, ignoring
  `Ctrl`/`Meta`/`Alt`, `repeat`, IME composition and focus inside `<select>` or the manual
  copy `<input>`) triggers the same copy path in an open viewer, including while zoomed (t1217).
  Denial or missing API reveals a selected, readonly field for manual copy. Arrow, Home and
  End keys in that field edit the selection rather than switching images. Late clipboard
  results (resolve or reject) are ignored after a new selection or close, just like late image responses.
- **Home** and **End** in the open viewer jump directly to the first (`1 / 12`) and last
  (`12 / 12`) picture when focus is not in the picture `<select>`, the manual copy `<input>`
  or on a zoomed `.gallery-stage`; pressing them when already at that end is a no-op with
  no redundant image request (t1132).
- `npm test` includes `tools/check_gallery_history.mjs`, alongside both existing
  suites. Its controlled requests verify history during 404/timeout/retry and
  pending loads, with no neighbour requests. See `docs/t206-gallery-history.md`.

### Closing a shared picture (t1108)

For Close, Escape or a margin click, check who created the history
entry before clearing the fragment. With no gallery opener, focus the
tile for the last selection. Use `current` even while an image is
loading or the address bar trails a burst of key presses. Measure the
tile after unlocking scroll. Centre it below the live navigation or
align its top with room for the focus ring if it is too tall.

Finish scrolling in the same turn as closing the dialog. The hero
observer samples the page then, and a delayed scroll can start a film
request at the top. Browser Back after a manual hash change can still
return to a playing hero. Entries from Pictures and About keep their
original opener and reading position, including after reload.

Observe hero intersection only while the dialog is closed. Returning
to the top in the same frame as Close can otherwise leave the hero
marked offscreen even when Play is pressed. Chromium never observed
it leaving the viewport, so it reports no change on return. The
playback test scrolls back just after the dialog observer runs.
Chromium also delivered two entries in a single callback on a quick
return, first offscreen and then visible. Read the last one.

With the history quota exhausted, WebKit 27.2 can scroll back to the
top on a bare `#` even after hashchange and two animation frames if
an image is still loading. The right tile still has focus. Intercept
only that direct Close navigation for manual scrolling and focus.
An intercepted replacement can clear history.state, so keep ordinary
fragment replacements for image changes and entries with an opener.

### Holding a gallery arrow in WebKit (t1078)

Playwright WebKit 27.2 counts pushState and replaceState together.
Opening the great white from its tile used one of 100 calls per ten
seconds. With ArrowRight every 35 ms the 100th press threw SecurityError
and left Orcas selected. Use real time for this test. The browser's
quota clock is independent of Playwright's page clock.

Show every selection immediately and copy from that selection. Only
the address bar can lag. After eight quick changes, allow one write
per 150 ms. Releasing a held arrow can use the next interval early.
Keep that allowance across openings. Save the last choice before an
owned Close goes Back, and discard pending writes on history traversal
or direct Close. A delayed write must never change the preceding page.

Back before keyup can leave the entry's URL one or more pictures behind.
Remember the pending selection by NavigationHistoryEntry.id and forget
it on write or disposal. Another visit to the same URL is a different
entry. Without the Navigation API, traversal uses the last saved fragment.

During t1090, WebKit 27.2 sometimes returned to the longship after the
visitor had chosen Hammerheads. Garbage collection between Back and
Forward changed the JavaScript wrapper while the entry ID stayed the
same. A WeakMap lost the selection. Keep the requestGC() in the rapid
history check to exercise this even when the browser has memory to spare.

If the quota is already spent, WebKit retains history.state when
location.replace changes just the fragment. Removing the fragment
entirely this way reloads the document, so use a bare # for this rare
direct Close. Ignore the fallback's queued hashchange when the address
is already accounted for. It can otherwise undo a newer selection.
The WebKit test spends the quota first and issues several clicks in
one task to exercise that ordering.

### Opening pictures from About (t971, t1260)

Only `.shots` defines the gallery IDs, captions and order. Each About
link uses `data-gallery-open` to reference one of those IDs and keeps the
same delivery WebP as its thumbnail for ordinary browser navigation.
Keep the version 1 history key `opener` equal to the bare image ID for
thumbnails, including old entries. The seven About text links (`tholos`,
`longship`, `manta`, `whale`, `orca`, `great-white`, `hammerheads`) use
`about:<id>` so changing pictures, Forward and reload can recover the
original link even when the current fragment names a different picture.
Keep `data-gallery-open` values unique across About because `openers`
keys each one by `about:<id>`; `tools/check_site.py` enforces uniqueness,
known IDs and matching `img/<id>.webp` hrefs. Keep a non-breaking space
(`a&nbsp;`) after the leading article in the four `a …` About links so a
lone `"a"` never strands as a narrow underlined fragment at line ends.
In `@media print`, keep About gallery links free of `::after` image URLs
(only `.filmlink` prints its external YouTube URL). A direct `#image-<id>`
closes at the last selection's thumbnail (t1108).

### Returning to a link and opening with a mouse (t989–t991)

- A phone rotation can move an About link behind the sticky navigation
  even without the viewer. Keep the saved scroll position unless the
  opener's vertical limits change. The optional v1 `range` records the
  scroll offsets that fit the opener between the live nav and the bottom
  of the window, with 8px for focus. Measure before locking the page and
  after unlocking it. Clamp only on return, leaving the entry intact for
  Forward, reload and rotation back. A tall tile aligns at its top.
- Keep the vertical tap padding on prose links. Each line fragment needs
  horizontal space for its inset keyboard outline even before focus so
  wrapping stays stable. The separate film control keeps its own styling.

### Wrapped About links in WebKit (t1069)

Playwright WebKit 27.2 needs `-webkit-box-decoration-break: clone`
before the standard property. At 844 × 390 on Windows the unprefixed
rule alone left zero space after “Viking” and before “longship”.
Compare each link fragment with a Range around its text. With the
prefix the two gaps were 3px and 2px, enough for the inset outline,
and the paragraph stayed 140px high. If the system font keeps the
link on one line, narrow the paragraph only for the wrapped-link test.

### Double-clicks and double-taps across the dialog (t991, t1002, t1003, t1039)

The second press can land on the empty stage, decoded picture or a
control after opening. After Close or a click in the margin it can land
on another thumbnail or the sticky navigation. Chromium counts both
mouse clicks and touch taps across this change of target. Use that
count only for consecutive presses on the destination side. After a
suppressed click, watch the next press too. A third press on Try again
can close the viewer while the request is pending (Chromium counts
1, 2, 3). A delay would also block a new single click at the same point.
Keep the guard tied to the selected image element. The native picker
can change the picture without a click. In the recovery test the
browser still counts a tap on the new picture as the second tap,
even after the page clock has advanced ten seconds.

Cancel the second `mousedown` before it takes focus and the `click`
before it reaches a handler or follows a link. Waiting for `dblclick`
is too late. Leave pointer and touch events available for swipes and
browser pinch zoom. Keyboard activation, Escape and history traversal
do not start a double-click.

`tools/check_gallery_openers.mjs` holds the image response for the
empty-stage mouse case and waits for decode in the other case. For
touch, supply both timestamps to Chromium so the 120 and 250 ms gaps
are independent of CI speed. Wait for Back to finish between presses
when testing Close. Otherwise both can hit the still-open dialog.

### Double-clicks and double-taps on Try again (t1029, t1039)

Retry stays inside the dialog. Arm the same guard **after**
`showImage` replaces the image, so it follows this attempt through loading,
success and another immediate failure. The button's old position can be
over the margin in portrait or over the decoded image in landscape. A
second click can even find Retry again. A new single click needs no delay.
The recovery and opener checks share Chromium's timestamped touch input
in `tools/double_tap.mjs`. Changing pictures still ends the guard.

Playwright WebKit 27.2 reports two clicks with `detail=1` and
`pointerType=mouse` even for two finger taps 250 ms apart. The actual
`pointerdown` events identify touch. Observe them on the document so
the opening press and the press after Close are both available. Compare
successive primary touch starts within 300 ms and 20 CSS px. In Chromium at
390 × 844, DPR 2, two contacts 250 ms apart still counted as a double-tap
at 20px separation and as new taps at 24px. The 8px drag threshold was
too small for separate finger contacts. Compare event timestamps on the
next press. Never hold the first action or time out the whole stage.
Mouse, keyboard and taps elsewhere stay immediate. The WebKit tests
offset the second tap by 16px in portrait. For Close, use a point inside
both Close and the rightmost menu link (About since t1409). In landscape
WebKit can redirect the tap at the centre of Close to this link even
when `elementFromPoint` returns the nav.

Playwright's WebKit tap command has no timestamp argument. In the two
cross-dialog cases, space primary `pointerdown` event timestamps 250 ms
apart in the test window. Leave hit testing, coordinates, click events
and the asynchronous Back real. A 378 ms gap on return correctly followed
the menu link as a new tap. With 250 ms input timestamps the viewer stayed at
the opener even with a 604 ms test delay. The Retry cases use native time.

### Keyboard focus on Close (t1040)

In Playwright WebKit 27.2, `showModal()` can give the autofocus button
`:focus-visible` after a tap or mouse click. Refocusing an already focused
button does not change the ring. Blur and refocus with `focusVisible: false`
only when the opener click identifies a pointer and the ring is present.
Firefox 159 reports `detail=1` even for Enter on a link. Its empty
`pointerType` distinguishes this from a tap or mouse click. Keep native
autofocus for Enter, direct links and history traversal. Check
both the active element and the rendered outline, including after Tab
and Shift+Tab. The touch checks use Playwright emulation.

### Focus when the gallery closes (t1045)

Use the closing action to decide whether the original tile or About link
gets a ring. Keep that choice only until the asynchronous Back completes.
An independent history traversal leaves visibility to the browser. Closing
a direct link uses the same restoration immediately.

After Enter opens a picture, WebKit 27.2 can restore the link with a
ring before the gallery focuses it, even when a tap closes the dialog.
Firefox 159 can do the reverse after a mouse opening and Escape or Enter.
Refocus only if the existing ring disagrees with the closing action.
In the WebKit checks, Enter on the restored link exercises a keyboard
opening even though Tab skips links. Check the outline style as well as
focus. WebKit can report a 3px width even when the style is `none`.

A dialog `cancel` alone does not identify Escape. Chromium 160 also
dispatches it for `dialog.requestClose()` without a key press. Leave that
case to the browser. Clear the Escape state on history sync because
keyup can reach the restored link. For the next touch check, tap a
different tile. Chromium can retain a previous keyboard ring when a tap
lands on the same focused link, as it did before t1045.

### Touch and hover after Close (t1007)

Chromium can leave `:hover` on the element under the second tap even
when the click is cancelled. At 390 × 844 a double-tap on Close over
the last menu link left it gold next to the active link. Tapping twice in the
empty margin can also highlight a thumbnail behind the viewer. Keep
hover effects under `@media (hover: hover)` and leave `aria-current` and
`:focus-visible` independent. Check the rendered colours and outline
before and after the gesture. The URL, focus and scroll can all be right
while the extra highlight is visible.

### Choosing a picture in the viewer (t795)

The t234 counter now shares one 44px target with **Choose picture**.
Keep the full captions in the native list and below the picture. The
longest name would crowd Copy and Close in a 320px toolbar. Size the
select itself to the whole target. A 1px border on its wrapper reduced
the usable height to 42px. Check both 1 and 12 with DejaVu Sans as well
as Liberation Sans so the picture stays still when the count gains a digit.

Let the browser handle arrows and type-ahead on the select. Only its
`change` event should navigate. Chromium on Linux can commit a highlighted
choice even when Escape dismisses the popup. Test Escape on an untouched
list separately from moving the highlight and committing with Enter.

An outside press should dismiss just the list (t823). Headless Chromium
can clear `:open` before delivering that press. With the system popup
on X11 the page may instead get only the release and a click on the
common parent of the picker and the release target. Cover both paths
and check that the next ordinary click still works. Inspect the popup
in a window as well. Page screenshots omit it. Chromium uses the
select's text and background colours even though the closed control
is transparent over the label (t824).

Keep a cancelled interaction separate from an outside click (t827).
A window switch can dismiss the list with no click or blur on the page. A
touch scroll starting on the select can end in `pointercancel` even
before the list opens. In either case the next press belongs to the
viewer. Clearing the picker state on blur must still leave an outside
click already in progress suppressed.

After opening with Space, X11 can deliver just a pointer release
outside the list, with no press or click (t829). Test a second click
on the same spot. Moving to a different element can hide a stale
open state. Also switch windows with the pointer parked on Next and
click without moving. No pointer or focus event reliably signals that
the list closed in this case. Only observe `:open` while it is open.
Sample it on `pointerover` and release as well. A click can follow Space
or Escape within a frame, and dragging from the picker to the picture
leaves the list open in headless Chromium.

## Hero playback recovery (t228)

- `hero-playback.js` owns poster/loading/playing/paused/blocked/error states.
  Initial HTML keeps autoplay/muted/loop/playsinline and data-src/preload=none;
  JavaScript disables native autoplay before attaching a source, and starts
  only through guarded play(). Intersection and tab visibility gate startup.
- Loading or interrupted playback has a 15-second deadline. Repeated stalled
  events cannot extend it; a stalled download with playable buffered frames
  is not itself a playback failure. File failures require **Retry background
  video**; autoplay denial requires **Play background video**. Neither retries
  on timers, scroll, visibility or motion preference changes.
- Each play attempt uses a new video element to isolate old media events and
  promises. Pause cancels the source, shows the poster and retains the time
  for resume. User pause survives gallery use, scrolling and motion changes.
  Explicit file retry adds a unique hero-retry query; other starts retain
  the cacheable URL. Reduced motion never attaches a source, including at
  first load. If its change hides the focused button, focus goes to the title.
- The visible fallback image is created from the video's existing poster URL;
  keep t207/t287's one reference per film / three poster references in HTML unchanged. No media
  assets were regenerated. `tools/fixtures/hero.mp4` is a synthetic 160x90,
  2-second H.264 test pattern used only by the browser checks, not the site.
- `npm test` includes `tools/check_hero_playback.mjs` at the three gallery
  viewports. It uses real MP4 responses, held/404/invalid media requests and
  controlled play promises, media events, visibility and browser time.
  Browser assertions have a 10-second limit (navigation: 20 seconds).

## Embedded film lifecycle (t229, revised by t234, t1143, t1167, t1171)

- `film-player.js` enhances the existing external preview link into a Play
  button. Play creates one YouTube-nocookie iframe, marks `#film-player`
  with `data-open` and moves focus into the iframe. While the player is
  open, a discreet **Close player** button (`.film-close`) appears in
  `.film-meta` (hidden at rest and without JavaScript, styled in `--mist`
  like the external link, left-aligned while `.film-status` is hidden so
  **Watch on YouTube** stays anchored). Up to 500 px wide, the `4K, 85
  seconds` suffix hides while **Close player** is open in the normal state
  so both controls share one 44 px row without jumping the layout.
- Activating **Close player** destroys the iframe, cancels the 12-second
  loading timer, clears `data-open`, `aria-busy` and any slow-load status/
  Reload button, restores **Play the film** and returns focus to it.
  Reloading keeps `data-open` set so the hero does not flicker.
- `film-player.js` closes any active YouTube iframe without moving focus
  away from the dialog when the modal gallery opens: it listens to a
  synchronous `gallery:beforeopen` event dispatched on `#gallery` by
  `gallery-history.js` before `window.scrollY` and `openerRange` are
  recorded (keeping the `MutationObserver` on `#gallery[open]` as a
  fallback). `gallery-history.js` measures the opener's viewport `top`
  around `gallery:beforeopen` and calls `window.scrollBy` for any shift
  (or the first gallery tile on non-click openings when visible), so
  closing a wrapped slow-load `.film-meta` on phone (~70 px at 390 px,
  and ~44 px at 844 px depending on the system font) keeps the exact visual reading position on close and
  across reload/Forward without falsely shifting 2-column desktop layouts
  where column 1 sets the section height (t1171). Plain `Escape` closes
  the open player and returns focus to **Play the film** whenever
  `#gallery` is closed and focus is in the parent document (a cross-origin
  YouTube iframe still owns keys when focus is inside it). Modified
  `Escape`, composed or default-prevented events, and `Escape` while the
  player is closed or the gallery is open are left alone.
- `hero-playback.js` observes `data-open` on `#film-player` (like
  `#gallery[open]`) and gates `allowed()` and `awaitingPoster()` on it,
  unobserving the hero while either overlay is open and starting a fresh
  `IntersectionObserver` observation on close so a same-frame scroll back
  to the hero cannot leave `inView` stuck false. While the player is open,
  background video decoding is aborted and `.motion-toggle` and
  `.hero-status` are hidden (`.hero-controls` keeps `min-height: 46px` so
  the hero foot does not shift) so no inert Play button is shown or able
  to clear `userPaused`. Closing the player restores the control and lets
  the hero resume as usual unless user-paused, errored, blocked, held,
  reduced-motion or out of view.
- There are no YouTube/ytimg/googlevideo requests before Play. The preview
  retains the exact hero poster URL. No-JS visitors keep the ordinary link;
  reduced-motion users can still explicitly play this separate film.
- Loading text is for assistive technology only (visually hidden status).
  Only if the iframe has not fired load after 12 seconds does a visible
  quiet line and a text-styled **Reload player** appear; Reload replaces the
  iframe only on that user action, never on a timer. iframe.load is not
  evidence that a cross-origin video can play (blocked pages also fire it),
  so after load nothing is claimed and nothing extra is shown: the discreet
  **Watch on YouTube** link under the film is the permanent fallback.
  Removed frames' load events and timers cannot change the active player.
- `npm test` includes `tools/check_film_player.mjs` and
  `tools/check_hero_playback.mjs`. Controlled cross-origin iframe
  documents, blocked requests and held loads verify keyboard/touch, focus,
  no-JS, reduced motion, exact request/frame counts, hidden recovery until
  the deadline, inert replaced/closed frames and hero pause/resume at
  desktop (including 1440 × 1200), phone and landscape. These checks do
  not depend on the availability of the real YouTube player.

## Section navigation (t227)

- The first keyboard link is **Skip to content**, targeting `main#content`.
  The sticky, wrapping **On this page** navigation links to `#film`,
  `#pictures` and `#about`. These are native HTML links and work
  without JavaScript. Their visible headings and main use tabindex=-1;
  scroll margins leave room for the navigation, including 200% text zoom.
- `#film` now identifies the visible Film heading. The player container is
  `#film-player`, referenced by Reload's aria-controls. The YouTube ID
  is unchanged. Keep section IDs stable.
- Do not give gallery `#image-<id>` fragments matching DOM anchor IDs. They
  remain exclusively managed by gallery-history.js. Native history between
  sections restores saved scroll/focus; gallery Back/Close still restores
  the original thumbnail and its exact scroll position. There is no new
  scroll/focus script or smooth-scroll animation.
- Keep the three page scripts deferred. Native fragment scrolling can still
  follow the hero observer's first intersection: hero startup therefore holds
  autoplay for an initial target below the viewport until the first scroll or
  hash change (or explicit Play). That scroll uses current geometry, avoiding
  a transient top-of-page MP4 request. Normal pause/resume is unchanged.
- `npm test` includes `tools/check_navigation.mjs` at 320, 390, 844 and
  1440 px, with JS on/off, direct URLs, skip/keyboard focus, 200% root text
  size and section/gallery history. Fresh deep links with reduced motion
  off are also checked for zero hero/YouTube requests. Text zoom uses a
  direct style property: Playwright addStyleTag waits indefinitely in a
  JavaScript-disabled document in this browser, even though DOM eval works.

### Return to the opening (t782)

Keep the menu ship's `#top` on the hero header and include it in the
section scroll margin. At 320px with 200% text the wrapped nav
is 100px tall. Its negative margin still offsets only 76px, so aligning
the header alone leaves 24px of scroll and a partly darkened menu.
Check for zero scroll as well as focus. Back should recover the saved
position even when the previous fragment is `#pictures` and the reader
was partway down the gallery. The footer reuses the drawing via `#ship`
and stays decorative.

### Active section indicator (t905)

Keep `section-nav.js` deferred after `gallery-history.js`,
`hero-playback.js` and `film-player.js` (and keep `/section-nav.js` in
`tools/check_gallery.mjs`'s local server allowlist). Pairing `.site-nav`
links with `section[aria-labelledby]` leaves `.ship` (`#top`) out and
marks at most one link with `aria-current="location"`; the opening hero
stays unmarked. Draw the indicator with an absolutely positioned `::after`
hairline inside `.site-nav a` (no transition) so marking never changes
the navigation's dimensions or link boxes. Draw it as a border, not a
background: forced colours (Windows high contrast) replaces backgrounds
with the page colour and hides the line (t941). Follow the live `.site-nav`
bottom through `ResizeObserver` on `.site-nav` and `document.body` (plus
scroll, resize, `hashchange`, `popstate`, `pageshow`, `load` and
`document.fonts.ready`) so wrapped 200% text and orientation changes stay
exact, and mark the last section at the bottom of the page even on tall
viewports where `#about` starts below the nav. Update directly without
gating on `requestAnimationFrame` so paused fake-clock checks (such as
direct `#about`) settle immediately without rewriting URL, focus,
history or starting media requests.

## Site checks in CI (t230)

- `.github/workflows/site-checks.yml` runs on push, pull_request and manual
  dispatch, on Ubuntu 24.04 with Node 24 and Python 3 from the runner. It
  runs npm ci and explicitly installs the lockfile's Playwright Chromium
  and WebKit with OS libraries. It runs both browser checks, Python tests
  and `python3 tools/check_site.py` with FFmpeg/ffprobe installed.
  No private checkout or GPU is involved.
  Actions are pinned to commits. Local npm ci/test still download no browser.
- `check_site.py` checks index.html's href/src/poster/data-src and **every**
  srcset alternative, including local absolute URLs under the Pages prefix.
  Ordinary fragments must name DOM IDs; image- fragments use the stable
  gallery IDs from t206 and must not also be DOM IDs. Reordering gallery
  images is allowed; intentional additions/removals require updating the
  validator's stable-ID set. Relative paths may not leave the Pages root.
- Hero/preview/OG URLs must agree, keep current content hashes and declare
  the expected dimensions. The checker reuses render_hero.versioned_html
  and verify_media for the existing reference/decoded-delivery contracts;
  it does not duplicate FFmpeg logic, encode media or need render provenance.
  External URLs are listed, never fetched; third-party downtime cannot fail CI.
- The CLI exits nonzero and writes `.local/site-checks.json` on failure.
  Negative CLI fixtures in test_check_site.py cover missing alternate srcset
  files, broken links/anchors, duplicate/changed gallery IDs, wrong poster
  references and dimensions. They copy public assets to temporary directories
  (do not assume /tmp and the checkout support cross-directory hard links).
- CI preserves `.local/ci/`, `.local/gallery-qa/` and the site report in a
  seven-day artifact even after failure. Hidden-file inclusion is deliberate
  because reports live under .local. The browser runner already records the
  failing state, screenshot and stack before closing the browser/server.
  Validation must leave git status clean; reports/caches remain ignored.
- Ubuntu CI exposed a long technical link overflowing at 320px/200% with
  wider system fonts. Main content allows overflow-wrap:anywhere. Navigation
  checks also try a wide monospace link label and report overflowing element
  bounds/text, so local font differences cannot hide this regression.
- Site checks is separate from the existing root-of-main Pages publication.
  It neither deploys nor cancels a Pages build. Check the suites before a
  main push, then verify both CI and the Pages build for the delivered commit.

## Design pass for film and gallery controls (t234)

- The owner found the visible fallback controls (boxy Stop/Reload, Previous/
  Zoom/Copy/Next text buttons, "1 / 12 ·") unprofessional for a cinematic
  site. Rule: robustness controls stay in the code and tests but appear
  only when needed (load timeout/error, clipboard denial, keyboard focus).
  Do not reintroduce always-visible fallback buttons.
- Film: a round play glyph with a small letter-spaced label over the poster;
  under the film one quiet right-aligned line, **Watch on YouTube · 4K,
  85 seconds**. Slow-load recovery: see t229.
- Gallery viewer: an opaque full-window dialog (#02090d). Top row: counter
  (`1 / 12`, aria-hidden; screen readers get "Image 1 of 12:" in the live
  caption), a link icon (copy) and × (Close). Round 48px chevron buttons
  flank the image region in DOM/Tab order (see t1063 for portrait).
  The caption is small, centred at the bottom.
- Since t1090 the toolbar also offers zoom steps. Click or tap on the
  picture to toggle zoom at that point. Enter or Space on the focused
  image region zooms at the centre. Arrows pan
  while the zoomed region is focused. Mouse drag pans a zoomed picture
  without fitting; on a fitted (`1×`) picture, a horizontal touch swipe
  (>50px, `|dx| > 1.5 * |dy|`) browses and a downward touch swipe
  (`dy > 60px`, `dy > 1.5 * |dx|`) closes through `requestClose(event)`
  with no animations, restoring opener focus without a keyboard ring,
  saved scroll and history (including direct `#image-*` links). Both
  swipes are ignored while the browser is pinch-zoomed
  (`visualViewport.scale > 1.01`), and any second touch cancels the
  active gesture so pinch-zoom never triggers a browse or close; zoomed
  touch panning stays completely native (t1217). The fitted image is sized with container
  query units to its 16:9 box, so a click beside it is an "empty area"
  click: it fits a zoomed picture, otherwise closes like a backdrop.
  Zoomed mode resets `place-items` to keep the left edge reachable.
- Fitted stage uses `touch-action: pinch-zoom` so swipes reach JS; zoomed
  mode restores `auto` for native touch panning. No transitions inside the
  dialog (t139 asserts none); the film preview's hover fade only runs with
  `prefers-reduced-motion: no-preference`.
- Design review t240 fixes: the embed URL carries `rel=0&playsinline=1&
  iv_load_policy=3` (the end screen otherwise suggested another channel's
  videos); `[tabindex="-1"]:focus` has no outline, so /#film or the skip
  link does not draw a full-width ring around a heading/main, while
  tabbable controls keep their `:focus-visible` ring; the zoomed stage hides
  its scrollbars (`scrollbar-width: none` and `::-webkit-scrollbar`). Tests
  assert all three.
- Before/after screenshots (390 px and desktop) were shown to the owner in
  circus; `.local/gallery-qa/` regenerates current ones with `npm test`.

### Portrait gallery arrows (t1063, t1075)

Below 720px the fitted photo can use the whole width. In portrait,
offset both arrows from the centre of their grid row by half the
16:9 photo height plus a gap and half a button. Limit the offset
against the actual row height. At 320 × 390 the wrapped caption in
DejaVu Sans leaves just 52px below the photo. Reserving an extra 8px
put 4px of each button on the photo. At 320 × 568 with 200% text,
each margin can be just 36px. Move the fitted photo up only as far
as needed to clear the arrows, within the space above it.

Keep the targets steady through loading, zoom and failure. At 390 × 844,
returning Previous to the centre on zoom would put it back under the
finger on the shark's tail at (46, 428). The second tap should fit the
photo. Moving Next back on a 404 made a second press at (358, 574)
close the viewer. Test two distinct taps at the same coordinates.
A Playwright locator would follow the moving button and miss the bug.

The arrow offset uses the grid row height, which is also the height
of the stage containing the notice. Align Try again between the arrows
using that same offset. Simply centring the whole error message put
the last line over the buttons with 200% text at 360 × 640. At
320 × 390 with 200% text the wrapped picker can leave only 195px for
the entire notice. Size the status to fit there and leave space for
the Retry focus ring.

### Changing captions with large text (t1076)

At 320 × 568 with 200% root text, changing from the great white to
Hammerheads used to move both arrows down 76px. The second tap zoomed
the new photo or closed the viewer on a 404. Measure both buttons from
the first picture, even when opening on a short caption. Test repeated
presses at fixed coordinates in both directions.

All twelve thumbnail labels share one grid cell with the visible caption.
Their hidden text still participates in layout, so the tallest wrapping
sets the height again after rotation or a font change. Keep those labels
outside the live region. Only the selected caption and position should
be announced. Opening or dismissing the manual link field can still
resize the stage independently of the caption.

In short windows with large text, the picker can otherwise consume three
lines above the image. Keep the count and chevron visible and the full
accessible name. At 320 × 390, check the copy field's focus ring and
the whole 16:9 picture together. Once the space above the photo runs
out, fit it within the stage height minus 56px for the arrows and gap.

## Published-file receipt (t263, t310)

- `tools/check_published.py --commit <rev>` is the documented last
  publication step, run by hand after pushing main. It is opt-in and
  network-dependent, so it is **not** part of Site checks/offline CI. Its
  tests (`tools/test_check_published.py`) use a local HTTP fixture only.
- The manifest is read from the git commit (`git show <sha>:<path>`), not
  the working tree; `--source DIR` reads a directory instead (tests). It
  covers index.html and every local file index.html references through
  href/src/poster/data-src/srcset/og:image (scripts, icon, delivery WebPs,
  hero poster and film), each with SHA-256 and size. The unreferenced
  JPEG originals are never requested; external links (YouTube, GitHub, the
  log on the same host, analytics) are never followed. Absolute URLs under
  https://h0bb3.github.io/noatun/ (og:image) map to `--base-url`.
- Each file is fetched at the URL the page requests (including `?v=`),
  with `Accept-Encoding: identity` and a bounded read of expected size + 1
  byte. Statuses: match, mismatch (old/other bytes), wrong-type (MIME not in
  the extension's allowed list, e.g. an HTML 200 page instead of an image),
  http-error (404 etc.), network-error. Redirects outside the base fail.
- Exit 0 requires a single full round of matching GETs. After a failure,
  poll just the outstanding files every `--interval` (20 s). When they
  match, immediately read the entire manifest again, including index.html.
  Earlier matches can go stale while a film catches up. Even a complete
  round samples one client sequentially. Content can change between GETs
  or differ across CDN caches.
- All rounds share `--timeout` (900 s for Pages and the CDN cache).
  Exit 1 means no full round passed in time. Exit 2 covers usage errors
  before any request. In `.local/published/published-<sha12>-<time>.{json,md}`,
  `rounds` includes partial polls. `result_round` identifies the last
  attempt at the whole manifest, the sole source of observations and
  deviations even if polling continued. A deadline cutting that attempt
  short sets `result_round_complete` to false and marks late or skipped
  GETs as `timeout`.
- No cache-busting query is added: the receipt reflects what visitors are
  served, and the deadline absorbs the CDN cache. See
  `docs/t263-published-check.md`.

## Gallery image validation (t261, t324)

- `check_site.py` decodes every local `<img>` src, **every** srcset candidate
  and each gallery link's viewer target (`a[data-gallery-id]` href). It uses
  the same reference() URL/fragment/basepath rules, so nothing new is fetched.
- Decoder: the FFmpeg/ffprobe already installed for t207/t230 (Ubuntu's
  `ffmpeg` package locally and in CI); no new dependency. ffprobe gives the
  content-detected codec and natural size; `ffmpeg -xerror -err_detect
  explode` fully decodes, and **any** decoder stderr counts as failure
  (a truncated JPEG otherwise exits 0 with only "overread"). A magic-byte
  check per extension (.webp RIFF/WEBP, .jpg FFD8FF, .png) is independent.
- Rules: a `Nw` descriptor must equal the natural pixel width; every
  candidate and the viewer image must keep the img's declared width/height
  proportion (1 px rounding); the viewer image must be exactly the declared
  delivery size (1280 × 720). CSS display (`object-fit`, `aspect-ratio`)
  is ignored on purpose; only natural sizes are compared.
- `.local/site-checks.json` has an `images` list: HTML line, element,
  attribute (`src`, `srcset[i]`, `href (viewer image)`), URL, file, type,
  width, height, descriptor and errors. Test fixtures (truncation, JPEG
  behind .webp, wrong proportion, wrong descriptor, wrong later candidate,
  undersized viewer image) re-encode copies with libwebp in temp dirs; they
  never touch `img/`. See `docs/t261-image-validation.md`.
- Each stable gallery ID owns `img/<id>-640.webp` (640w) and
  `img/<id>.webp` (1280w, src and viewer href). Match resolved paths by ID
  and width descriptor. Both the cards and the candidates may change order.
  Update this mapping deliberately if delivery paths change.
- Only compare the two delivery WebPs. Several old JPEGs show different
  scenes. The normal full decode also produces 96 × 54 RGB24 samples
  using area scaling. The mean absolute channel error between 640w and
  href must be at most 4.0 out of 255. In t324 the largest error after
  recompression was 1.7005 and the closest of 132 wrong pairings of the
  published files scored 10.943. Recheck the separation when replacing
  stills. Visually similar shots or a consistent replacement of both
  files can pass. Review the actual subject and captions separately.
  The report's `gallery_pairs` holds both HTML locations, paths, score,
  tolerance and errors. See the calibration in `docs/t261-image-validation.md`.

## Public content and headset testing (t284, t1409)

- The public site has three chapters. Film comes first, then Pictures
  and About. Credits follows About. The owner asked to remove Status
  in t1409. Keep development progress and internal headset test lists
  in the repository. About describes the default experience implemented
  on noatun-impl's main branch and installed on the Quest. Avoid release
  dates, platform announcements or download promises.
- About is now the last menu link and sits under the viewer's Close
  button. Start the double-tap tests in Pictures so About is inactive.
  A separate tap on Film must work immediately. At 200% text three links
  can fit on one row at 390px. Use 320px to test a wrapped menu on rotation.
  At 1440 × 2200, About and Credits fit below the menu together. Test
  that About is marked at the bottom even when it starts below the menu.
- Record a headset test only when the owner has confirmed trying the
  feature. Automatic checks alone cannot establish that.
- As of 2026-12-12 (impl main aad9d83): tried = the big animals' bending,
  close passes and threats (t127) and the reef sharks (t127/t248). Not yet
  tried = spatial orca/shark sound (t106), small fish making way (t105),
  reef-fish boids (t268, only when the dive's animal is tropical), orca
  and hammerhead schools as boids behind a leader with the orca calf at
  its mother (t271; the great white and reef sharks swim alone), and reef
  sharks fleeing the diver (t267).
- Everything lively is off in the `original` preset; the copy describes
  the default experience and does not mention presets.

## Accessibility and load budget (t283, t311, t755)

- `npm test` also runs `tools/check_accessibility.mjs` and
  `tools/check_load_budget.mjs` (called from check_gallery.mjs). Both always
  run and write their JSON (`.local/gallery-qa/a11y.json`,
  `.local/gallery-qa/load-budget.json`) before either fails the run; CI's
  existing always-uploaded artifact carries them. No continue-on-error.
- axe-core is an exact devDependency (4.14.1) injected from node_modules, no
  CDN. At 390 and 1440 px it checks rest, the open gallery, the loaded
  player and the three recovery states below. Keep `iframes: false` so axe
  checks the iframe element and leaves its third-party document out.
  serious/critical fail unless `tools/a11y-baseline.json` lists rule +
  target with a reason. The baseline is for findings whose fix would change
  how the page looks (proposals for a Claude design pass); invisible fixes
  (labels, roles, landmarks) are made instead. A baseline entry that no
  longer occurs fails too, so the list stays current. At t283 the page had
  no axe violations of any impact, so the baseline is empty.
- For the recovery runs, reuse `tools/recovery_fixtures.mjs` with
  the functional checks. The hammerheads tile uses 640w at both normal
  DPRs (2 and 1), leaving its 1280w viewer request available for a local
  404. Also run this case at 844 × 390, DPR 2 (t1018).
  A featured tile can reuse an already loaded image. Wait for the
  held iframe request before advancing the browser clock past 12 s.
  The denied clipboard field receives focus from the page, so Shift+Tab
  out before testing Tab back in. Never focus the target in the test.
  Record role, name and keyboard checks separately and let axe finish
  all widths before failing a name mismatch. Removing the text from
  Retry in a temporary copy must give three critical `button-name` findings.
  See [the report guide](docs/t230-site-checks.md).
- Load budget: 390x844, DPR 2, CDP Slow 4G (150 ms RTT, 1.6 Mbit/s down,
  750 kbit/s up) and 4x CPU slowdown, cache disabled, no input. It counts
  every request (analytics is stubbed but counted) until the network has
  been quiet for 2 s or 30 s have passed, and records LCP time and element.
- Measured at t283 (same locally and on the CI runner): 11 requests,
  4,319,281 bytes, of which 482,705 without the film; LCP 4.17-4.20 s on the
  hero poster (`img` /img/hero.jpg, inserted by hero-playback.js). Limits in
  `tools/load-budget.json`: 14 requests, 4,900,000 bytes, 560,000 bytes
  without the film, LCP 6,500 ms, LCP element the hero poster.
- **Superseded by t287 below.** At t283 the background film (img/hero.mp4,
  3.8 MB) was downloaded in full on a phone before any interaction
  whenever motion is allowed: it was 89 % of the bytes. The budget records this (`videoCompleteBeforeInteraction:
  true`) rather than hiding it; reduced motion already fetches no MP4. Not
  changing it was deliberate (it changes what the visitor sees); options
  for a design pass: a smaller mobile encode, no autoplay under Save-Data
  or narrow screens, or start the film only after the poster is LCP and
  the page is idle. Lower the limits in the same commit as such a change.
- The local test server ignores Range requests, so the film arrives as one
  200 response; GitHub Pages serves ranges. The totals are comparable from
  run to run, not a copy of a real phone's waterfall.
- Since t311 the normal 390 × 844 Slow 4G run **requires** the complete
  phone film before input. The old `videoCompleteBeforeInteraction: true`
  allowed a full download but also passed with zero MP4 requests. The
  `expectedVideoBeforeInteraction` path in `tools/load-budget.json` is
  independent of the maximum costs. Derive `?v=` from the first 12 hex
  digits of the local film's SHA-256, as in `render_hero.versioned_html`.
  Neither the observed URL nor the short t228 playback fixture determines
  the expected file. Reduced motion, Save-Data and 2G keep their own tests.
- CDP's `loadingFinished.encodedDataLength` includes HTTP headers for our
  server. Keep that transfer cost separate from `dataReceived.dataLength`
  summed for the body (at t311, 1,192,450 vs 1,192,297 bytes). Require one
  finished HTTP 200 media request, exact URL and body size, then compare
  the captured response's SHA-256 after timing without a second fetch.
- The load and axe reports run before playback assertions so a missing
  film cannot hide either report. Negative browser cases write their own
  `load-failures/<case>/load-budget.json` under `.local/gallery-qa/`.
  Each must fail on delivery while the poster LCP and all costs pass.
  See `docs/t230-site-checks.md`.
- Negative control (t283): a throwaway branch with the alt removed from one
  gallery image and longship.webp replaced by a 766 kB noise image made
  Site checks red on both checks (image-alt critical; bytes over budget).
- Visible copy uses curly apostrophes (&rsquo;).
- test_check_site.py finds index.html line numbers from the markup instead
  of hard-coding them, so adding CSS or copy above the gallery is safe.

## Phone film and delayed start (t287)

- `#hero-video` has two sources, both in `data-src`: first
  `img/hero-540.mp4` with `media="(max-width: 1000px) and (max-height:
  1000px)"`, then `img/hero.mp4` without media. Both limits: phones in
  portrait (430 × 932) and landscape (932 × 430) get 540p, while a
  portrait iPad (820 × 1180, film upscaled ~2.2× in CSS px) and desktops
  keep 720p (design review t287). `hero-playback.js` takes the first source whose media
  matches (the last is the fallback), removes the others from its clone and
  gives only that one a src; an unsourced `<source>` would fire `error`.
  The choice is made per play attempt (rotation after start does not swap
  the film). `check_site.py` enforces the order, the media string
  (`MOBILE_MEDIA`, keep it equal to index.html) and both content hashes.
- The phone encode is 960 × 540, libx264 slow / CRF 30, 1.19 MB (hero.mp4
  is 3.84 MB). 540 rather than 360: on a 390 × 844 phone the cover-cropped
  film is already upscaled about 1.6×, and 360p looked smeared in the kelp.
  t287's first copy was encoded from the published 720p hero.mp4. **t289
  re-encoded it from the 2560 × 1440 master** (1,192,297 bytes, was
  1,142,891; PSNR against the master +0.3 dB overall and in the top half
  at frames 0/135/255). That master is homarchy's flat t207-era cache
  (`noatun-site-t93/.local/hero/`): it has no v2 provenance, so
  `render_hero.py --encode-only` (`--run legacy`) correctly refuses it,
  and no runs/ master exists. It is proven to be the published film's
  source instead: render_hero's exact ffmpeg commands on it reproduce
  img/hero.mp4 and img/hero.jpg bit for bit (ffmpeg n9.0.2). hero-540 was
  therefore encoded by hand with render_hero's own `mobile` command and
  checked with its `verify_media`/`versioned_html`; no provenance was
  written or invented. Do not copy that master into a runs/ directory as
  if certified. A future fresh render certifies a new master as usual.
- Autoplay waits until the poster has loaded (or failed, or 10 s passed)
  and the page is idle (`requestIdleCallback`, 1 s timeout; 200 ms timer without it), so
  the film no longer competes with the LCP poster. With Save-Data or an
  `effectiveType` of `slow-2g`/`2g` the poster stays and the existing
  button reads **Play background video**; no status line is shown. An
  explicit Play overrides both holds. No new visible control was added.
  While only the poster is awaited, autoplay is still pending, so the
  button reads **Pause background video** (not Play, which the design
  review flagged as misleading), and pressing it pauses before any MP4
  request.
- Measured with the t283 profile (390 × 844, DPR 2, Slow 4G, 4× CPU):
  4,325,390 → 1,633,323 bytes, LCP 4.36 → 2.85 s on the poster; the phone
  film still completes before interaction on Slow 4G (it is a 4g-class
  connection). Desktop (1440) is unchanged and still gets hero.mp4.
  Limits in `tools/load-budget.json` lowered to 1,900,000 bytes, 13
  requests and LCP 4,000 ms.
- `check_hero_playback.mjs` asserts the film path per viewport (phone and
  844 px landscape get hero-540) and that Save-Data and 2G fetch nothing
  until Play. Before/after screenshots at 390 and 1440 px (film paused at
  3.0 s) were shown in circus and reviewed per Minnet m45.

## Quiet buffering (t290)

- Before t290 every `waiting`/`stalled` event set state `loading` at once:
  the film was hidden behind the poster (a jump back to frame 0), the
  status line said **Loading background video…** and the button
  **Cancel background video**. On Slow 4G at 1440 px that happened 18
  times in 20 s. Rule now: a short wait stays quiet.
- A rebuffer during playback keeps state `playing`: the last film frame
  stays on screen and the button keeps **Pause background video** (same
  action as Cancel). The first load still has state `loading` behind the
  poster, but its button reads Pause too.
- Only 3 s of continuous waiting (`attempt.slow`) shows the loading line
  and switches the button to Cancel (state `loading`); `playing` cancels
  the timer. The 15-second deadline from the first waiting event is
  unchanged and never extended (t228), so a stuck film still ends in the
  error/Retry state.
- `check_hero_playback.mjs` checks the quiet first 3 s of the initial load
  and repeated short rebuffers at all three viewports. The probe in the
  task's report (Slow 4G, 20 s) went from 18 to 0 status-line showings at
  1440 px and from 1 to 0 at 390 px.

## Slow connections pick the small film (t291)

- At t291 hero.mp4 averaged 3.4 Mbit/s and froze 20 times (8.8 s of 20 s) at
  1440 px on the Slow 4G profile, whose `effectiveType` is still `4g`.
  `hero-playback.js` now takes the first (smallest) source, hero-540.mp4,
  at any window size when the hero poster (which loads before the film
  since t287) arrived at under 5 Mbit/s, measured with Resource Timing:
  `encodedBodySize * 8 / (responseEnd - responseStart)`, first entry with
  `transferSize > 0`. A cached poster gives no estimate; then the media
  queries decide. Result at 1440 px on Slow 4G: 1 wait, 0.0 s frozen;
  unthrottled 1440 still gets hero.mp4 (poster in 2-6 ms locally).
- **Do not use `navigator.connection.downlink` for this.** The design
  review found that headed Chromium reports about 1.5 Mbit/s on any
  network until it has measured one itself (even on ~58 Mbit/s, and
  after downloading hero.mp4), headless reports about 10, and under CDP
  emulation it shows the emulated value. The first version of t291 used it
  and would have given nearly every desktop Chrome/Edge visitor 540p.
- The kept `<source>` loses its `media` attribute in the clone: the
  browser evaluates `media` itself and otherwise rejects the phone film
  on a desktop (NETWORK_NO_SOURCE, shown as "could not load").
- A rebuffer longer than 3 s now keeps the frozen film frame under the
  loading line (`video.hidden` is false for `loading` once the attempt has
  played, `attempt.shown`); the poster (frame 0) returns only before the
  first frame, on pause and on failure, so resuming does not jump twice.
- `check_hero_playback.mjs`: a CDP-throttled poster (Slow 4G) must give
  hero-540 at all three viewports, and a fast poster must keep the
  viewport's film even when a stubbed `downlink` claims 1.5 Mbit/s.
  Both cases assert a real estimate (CI: about 1.2-1.3 Mbit/s throttled,
  hundreds or thousands unthrottled) and run **without**
  `page.clock.install()`: Playwright's fake clock also replaces
  `performance.getEntries*` with functions returning `[]`, which silently
  removes the estimate. Without the fake clock the film may start before
  a poster-visible assertion, so those cases wait for `playing` instead.
  Screenshots of the frozen frame under the loading line (390/1440 px)
  were reviewed per m45.

## Sunken Gardens design and eight stills (t316)

- The wordmark and ship are inline SVG, with the title also present as
  text. The hero, including the navigation and Pause, fits on the first
  screen. The 16px band of page colour at its foot ends the actual media
  just short of the viewport. Chromium 158 excluded a viewport-sized
  background from LCP and reported the subtitle instead of the poster.
  Keep the poster check in the load budget. Leave enough space above the
  Film heading for a direct #film visit to scroll *all* of the hero out
  of view (t227), and align the top of the player below the sticky nav.
- The hero button's visible glyph, tooltip and accessible text follow the
  same action, including Pause while waiting for the poster and Cancel on
  a prolonged wait. Only the error state uses a visible Retry label.
  The gallery still has the same 12 fragment IDs, links and browsing order.
  Keep sizes in sync with both grids. At 390px / DPR 2, the smaller tiles
  use 640w and featured tiles use 1280w. Opening a tile always uses 1280w.
- New stills were captured in a separate clean noatun-impl worktree at
  `c827fd324a93f9475ce51305dcb71e57b890020d` on homarchy (RTX 4050,
  Vulkan). Use the headless high-preset recipe above, with the three
  adaptive options off and size 2560. Each shot has still=true and one
  key. Set world and feature_creature as below, leaving the creature
  unforced for the ruins. Crop the centre to 2560 × 1440, then resize
  independently from that crop with ImageMagick, strip and use WebP
  quality 78 at 1280, 75 at 640. No grading. Keep the shot inputs,
  intermediates and logs outside this public repo. The older JPG originals
  are historical and no longer reproduce the corresponding new WebPs.

| Gallery ID | World | Creature | Follow | Key | FOV | Time |
| --- | ---: | --- | ---: | --- | ---: | ---: |
| great-white | 14 | greatwhite | 0 | -1.85, 0.25, 1.9, 0.4 | 0.54 | 30 |
| hammerheads | 7 | hammerhead | 0 | -4.3475, 0.5875, 4.465, -1.7 | 0.51 | 30 |
| orca | 7 | orca | 0 | -5.5225, -1.5275, 1.0575, -1.65 | 0.72 | 22 |
| whale | 7 | whale | 0 | 2.65, -1.2, -0.8, -0.2 | 0.82 | 7 |
| shark | 26 | shark | 0 | 2.65, -1.2, -0.8, 0 | 0.82 | 7 |
| manta | 26 | manta | 0 | -2.35, -0.65, 0.45, 0.2 | 0.68 | 22 |
| reef | 42817 | tropical | 17 | 6.2275, -2.82, -1.88, 0 | 0.62 | 7 |
| tholos | 26 | — | around¹ | 18, 2, 146, 6.4 | 0.74 | 12 |

¹ Use `"around":[10.599292755126953,-39.75,10.285308837890625]` instead of
follow. The longship, statue, submarine and night view are unchanged.

The t185/t206 controlled network cases run desktop at DPR 0.7 so even
856px tiles use the 640w candidate and the tests can stall every viewer
request independently. At DPR 1 Chromium had already fetched or joined
those exact URLs for the large tiles. The normal gallery suite verifies
the real first group at desktop DPR 1 and both phone orientations at DPR 2.

## Reef shark hero (t316, 2026-12-12)

- `tools/hero-shot.json` follows creature 0 in world 26. The four keys
  move from a three-quarter view to a broadside view and fall behind
  the shark over 9 s. Start at animation time 5 s with fov 0.79 and no
  easing. Keep `--q:feature_creature=shark` in the certified render options
  so the renderer selects the intended subject.
- Fresh `tools/render_hero.py` run on homarchy from the same clean
  c827fd324a93f9475ce51305dcb71e57b890020d worktree as the stills above.
  The local site worktree noatun-site-t316 holds run
  `20261212T124129Z-869344-7886c6` under `.local/hero/runs/` with v2
  provenance and 0/270 unsafe frames. Master SHA-256
  `58dcc7fe5a75eaa2813711b39e676e99012d95cccd124b38f7226e457e977f94`.
  Final encode run `20261212T124918Z-929679-c8a681` reverified the master
  and records the hashes of both films, the poster and the finished HTML.
  Both MP4s came directly from that 2560 × 1440 master. The 720p encode
  is 2,330,474 bytes, 540p is 775,053 bytes and frame zero supplies
  the 181,596-byte poster, Film preview and social image. Keep the
  t291 threshold at 5 Mbit/s and the existing Save-Data and 2G behaviour.
- In portrait, align the poster and video at 43% horizontally so the nose
  stays in view as the shark turns. Keep the wordmark below the eye
  and allow the controls to flow below it on short screens and text zoom.
  Place the Film play symbol and label together at lower left. A centred
  play symbol covers the shark's head on the shared preview.
  For browser comparisons wait for playback to reach the sample time.
  Seeking on a local server that ignores Range can return frame zero.

## Background video and the gallery (t321)

- Keep `gallery-history.js` before `hero-playback.js`, both deferred. A slow
  gallery script must resolve the initial fragment before autoplay can run.
  Keep the fragment matching in the gallery. An unknown ID or a browser
  without `showModal` leaves the dialog closed and autoplay unaffected.
- An opaque dialog does not change the hero's intersection. Its `open`
  attribute gates playback. Observe only that attribute so a change of
  image or a retry cannot restart the film. On close, sample geometry
  after scroll restoration. Reuse normal stop/resume and keep the last
  position if another interruption happens before metadata arrives.
- The t206 history checks run cold with motion allowed as well as reduced.
  Only the resume check emulates Pages' HTTP 206 for Chromium's `bytes=0-`.
  The local HTTP 200 has no usable seek range at `loadedmetadata`. Leave
  t311's full HTTP 200 mobile film requirement intact for ordinary visits.
  See `docs/t206-gallery-history.md` for the before/after request counts.

## Phone readability (t338)

- `npm test` runs `tools/check_readability.mjs` alongside axe and the load
  budget. For just this check after `npm ci`, run
  `CHROMIUM=/usr/bin/chromium node tools/check_gallery.mjs --readability`.
  Use `--readability-live` instead to check Pages after deployment. Only
  the explicit live run visits Pages. It still stubs analytics and holds
  the YouTube request locally. Keep the published-file receipt last.
- `.local/gallery-qa/readability.json` contains the measurements and
  findings. The adjacent `readability-<width>-{page,gallery}.jpg` files
  show the page and the open viewer in CSS pixels. Site checks retains
  these with its other artifacts. Live results go in `.local/gallery-qa/live/`.
- Test 320, 360, 390 and 430px at DPR 2 and 1440px at DPR 1. Measure the
  actual lines after fonts load, including inline links. Use the longest
  line in each prose block to test column width. Short copy and final
  fragments need not fill a line. Test size and spacing on captions and
  film labels too. Inspect visible targets individually, including the
  image, the external film link and the normally hidden Retry and Reload
  controls when shown. The strict 24px check includes inline links, so
  its findings alone do not establish WCAG violations.
- Since t344/t362 the baseline is **empty** with both Liberation Sans
  (homarchy) and DejaVu Sans (CI). Keep it that way: fix the page.
- Keep `tools/readability-baseline.json` limited to the t316 design.
  Remove resolved combinations of rule, width and target. New findings,
  worse values and stale entries fail. Chromium's `system-ui` resolved to
  Liberation Sans on homarchy and wraps differently with DejaVu Sans.
  Entries with `font` apply only to the measured family. Never change
  site typography in the check to make line breaks match. Visible fixes
  belong to a separate design pass. The isolated HTML fixtures in the
  check must keep failing on their intended rules.

## Reading rhythm: About, film, gallery and credits (t344, t362)

- Removed every t338 baseline entry by changing the page, not the check
  or its limits. Body text stays 17px; everything a phone reader reads is
  at least 16px (Play the film, the film line, the gallery hint, the
  viewer caption, the credits). Tile captions use line height 1.4.
- Measures are set in `ch` so the line length survives the system-font
  lottery: About paragraphs, the notes and each credit
  have `max-width: 62ch` (about 75-80 characters at 1440 in Liberation
  and DejaVu); the leads have 42ch. A px column gave 44 characters in
  DejaVu and 50 in Liberation for the same box, so do not go back to it.
- Desktop sections use `1fr / 1.75fr` (was 2fr) so the left column with
  the film lead is wide enough for 45+ characters in DejaVu. The film
  is about 770px wide at 1440 instead of 806px.
- The About notes (The name, How it's built) are stacked in the text
  column under a hairline, at 1.75rem, not side by side: in two columns
  DejaVu gave them 44-character lines.
- `--edge` starts at 16px (was 20px) so a 320px phone gets a 288px text
  column. Keep the wording intact when fixing line lengths.
- Inline links in `main p` get `padding-block: .25em`: 24px+ tall tap
  targets without changing the line box. The film's YouTube link is the
  whole 44px row. Film meta is .9rem on desktop to stay quiet (t234),
  1rem at 1000px and below.
- `check_readability.mjs` checks About at all five widths with no
  baseline. Paragraphs and subheadings need at least 16px. Phone layouts
  must fit without horizontal scrolling. The fixtures catch a missing
  About section, a 14px paragraph and a paragraph wider than the phone.
- DejaVu Sans is not installed on homarchy. To reproduce CI's breaks,
  point `FONTCONFIG_FILE` at a config that adds a DejaVu directory and
  prepends `DejaVu Sans` to `sans-serif` with `mode="prepend_first"`;
  Chromium's `system-ui` follows it. Run both fonts before pushing.
- index.html grew by 1,214 bytes (324 gzipped); no new fonts or files.

## Credits, navigation and colour scheme (t368, t369, t370)

- The footer is a quiet colophon after chapter 03 (About).
  It has a `.chapter` label **Credits** (no number), the `--quiet` tone
  `#8fa9ab` (7.4:1 on --deep), line height 1.5 and 14px gaps. It stays
  16px (t344). From 1001px the footer follows the chapters' grid (t372,
  below). At 760-1000px, where the chapters are one column, the label
  spans both footer columns and the SMK credit is
  `footer p:nth-child(4)`, in column 2, rows 2-3. Moving the label or
  adding a paragraph changes that index.
- `.site-nav` is fully opaque (`var(--deep)`) once it has submerged; it
  still starts transparent over the hero through the scroll-driven
  `submerge` animation. With the old `#04161ef5`, text that scrolled
  under the menu showed through as ghost text.
- `<meta name="color-scheme" content="dark">` tells the browser the page
  is dark, so native scrollbars and controls stay dark for visitors whose
  system uses a light theme. The page's own CSS was already identical
  in light and dark.
- `check_readability.mjs` checks both at every width with no baseline.
  After scrolling to #about the nav background alpha must be 1, and a
  `Canvas` probe must resolve dark in Playwright's default light scheme.
  Fixtures reject a 96% nav and a page without the meta. Load
  `about:blank` before each fixture: `setContent` reuses the document,
  which keeps an earlier fixture's colour scheme.

## Footer on the chapter grid (t372)

- From 1001px the footer uses the sections' `minmax(0, 1fr) /
  minmax(0, 1.75fr)` template and `min(6vw, 88px)` column gap. The
  Credits label sits in column 1 (`align-self: start`, on the first
  line) like a chapter title and all four credits are stacked in
  column 2, so they start on the same text axis as About
  (x = 598 at 1440, 425 at 1024, 839 at 1920). Measured before: the
  SMK credit began 149px right of the axis at 1440 and the left column
  ran across it.
- Rejected: keeping two credit columns on the chapter template. The
  left column then has 36-character lines at 1001-1024px (45 is the
  floor, t344). With everything in column 2 the longest line of each
  credit is 50-65 characters in both Liberation and DejaVu Sans at
  1001, 1024 and 1440. The footer is taller; that is the cost.
- `footer p:nth-child(4)` now only applies at 760-1000px; the 1001px
  rule overrides it with `grid-row: auto`. Credits keep their order,
  wording, 16px, 62ch and tone. Phone (390) and tablet (820) are
  unchanged pixel for pixel in layout.


## Repeating the browser suites (t484)

The historical Circus names refer to stages of the same Chromium run.
The December 11 counts include development runs before the current main.
They do not give a failure rate for a single revision. Record the tested
commit and keep deliberately broken probes separate from ordinary runs.

| Circus name | Coverage in the current runner |
| --- | --- |
| `noatun-site/t139-gallery` | `check_gallery.mjs` opening, controls, touch, focus, fallback and resource use |
| `noatun-browser-t227` | `check_navigation.mjs` section links, history, text zoom, JS on and off |
| `noatun-browser-t228` | `check_hero_playback.mjs` playback, errors, cancellations and connection policy |
| `noatun-gallery` | Combined functional run including the above, embedded film (t229/t234), gallery recovery (t185) and history (t206) |

After `npm ci`, run all four together with
`CHROMIUM=/usr/bin/chromium npm test -- --functional`. A clean streak
requires a new process each time. This loop stops at the first failure
and saves each result in its own directory.

```sh
set -e
series=$(mktemp -d)
for i in $(seq 1 10); do
  CHROMIUM=/usr/bin/chromium npm test -- --functional
  cp .local/gallery-qa/results.json "$series/$i.json"
done
```

For release validation keep using `CHROMIUM=/usr/bin/chromium npm test`.
It also runs the load budget, negative delivery fixtures, readability and
axe. Keep the timed load budget away from concurrent local stress runs.
To run just those, use `npm test -- --reports`. Together with
`--functional` it covers the full set. Parallel runs need separate
checkouts because each run replaces the files in `.local/gallery-qa/`.
Run `test_render_hero.py` in the foreground. A shell script's `&` makes
its children ignore SIGINT, and the interrupt test then times out.
Site checks runs the full set once per push or PR. For ten independent
jobs on one commit, manually dispatch Site checks with `repeat` checked.
Each job keeps its own artifact and a failure never retries or cancels
the other samples.

- The phone network comparison must let playback start before scrolling.
  Delaying the idle callback by 900 ms made both motion-enabled rows
  silently omit the film. Reduced motion must still fetch no film.
- A held Playwright route has no response. Count arrivals in the route
  handler, including those before the triggering action returns. Delaying
  the player route by 220 ms reproduced a false zero with the old 100 ms
  wait. The YouTube and analytics fixtures take precedence over a final
  guard that blocks unexpected external requests.
- Playwright's installed clock advances between calls until paused. Freeze
  it after playback starts to test the exact 2999/3000 ms status boundary.
  The real Resource Timing cases still need an unmodified clock (t291).
- In the blocked-player test, stay at the film for the fallback click.
  Returning to the hero and immediately scrolling back lost the pointer
  events entirely in 11 of 25 desktop probes with CI Chromium 159. The
  document saw both scrolls and no click. Staying at the film passed
  25/25, including the content of the stubbed destination. Only the
  manual pause scenario needs to return to the hero.

## Print layout and hero tooltip (t1231)

- `@media print` in `index.html` switches `:root` to `color-scheme: light`
  with dark ink on `#fff` (>= 7:1 contrast on white) without touching the
  HTML hero/poster references required by `tools/render_hero.py` and
  `tools/check_site.py`.
- With JavaScript enabled, `hero-playback.js` injects `.hero > img` for the
  poster; `.hero:has(> img) video { display: none; }` hides the `<video>`
  so the compact top masthead prints the poster `<img>` alongside the dark
  wordmark without drop-shadow or scrim. Without JavaScript, `#hero-video`
  stays visible and renders its `poster` attribute in the same box;
  `.hero > video` sets `-webkit-print-color-adjust: exact; print-color-adjust: exact;`
  and `.hero > video::-webkit-media-controls { display: none !important; }`
  because Chromium otherwise forces native media controls when scripting is
  disabled and paints their panel white over the poster when "Background
  graphics" (`printBackground: false`) is off.
- Interactive chrome (`.skip-link`, `.site-nav`, `.dive`, `.hero-controls`,
  `.film`, `.film iframe`, `.film-preview`, `.film-play`, `.film-label`,
  `.film-status`, `.film-reload`, `.film-close`, `.gallery-hint` and
  `<dialog class="gallery">`, including `[open]`) is hidden in print.
  `.filmlink a[href]::after` prints the YouTube URL in plain text.
- Decorative hairlines (`.chapter::before`, `.sub::after`) use borders
  so they print even when "Background graphics" is disabled.
- Section 02 Pictures omits `break-inside: avoid` on the outer `<section>`
  (12 images span more than one A4 page, so avoiding breaks there leaves
  page 1 half empty); instead its heading uses `break-after: avoid` and
  all 12 `.shots li` cards use a uniform 2-column grid with
  `break-inside: avoid`, alongside `.hero`, `.feature`, `.story`,
  `.notes > div` and `footer`.
- `hero-playback.js` keeps `.motion-toggle`'s `title` equal to its current
  action label (`Pause`/`Play`/`Cancel`/`Retry background video`) while
  visible and removes `title` whenever `toggle.hidden` is true (reduced
  motion or open embedded YouTube player).
- `tools/check_print.mjs` runs as part of `npm test` (including
  `--functional`) and verifies print contrast, light `Canvas`, hidden
  controls/overlays, compact hero poster (JS on and off), plain-text
  YouTube URL, `break-inside: avoid` and A4 PDF generation.
  `tools/check_hero_playback.mjs` asserts `.motion-toggle`'s `title`
  across every playback and hidden state.

## Gallery tooltips, `aria-keyshortcuts` and IME/minus guards (t1244)

- Every icon-only button in `#gallery` exposes both a `title` tooltip with
  its keyboard shortcut and a matching `aria-keyshortcuts` attribute in
  `index.html`: `.gallery-prev` (`Previous image (←)` / `ArrowLeft`),
  `.gallery-next` (`Next image (→)` / `ArrowRight`), `.gallery-close`
  (`Close (Esc)` / `Escape`), `.gallery-zoom-out` (`Zoom out (−)` / `-`),
  `.gallery-zoom-fit` (`Show the whole picture (0)` / `0`),
  `.gallery-zoom-in` (`Zoom in (+)` / `Plus =`) and `.gallery-copy`
  (`Copy image link (C)` / `C`). Per WAI-ARIA 1.2 `#aria-keyshortcuts`,
  `+` is the key-combination delimiter, so the plus key itself must be
  named `Plus` rather than a bare `+`. The top-nav ship link `.site-nav a.ship`
  also carries `title="Back to top"`.
- `#gallery`'s `keydown` handler in `gallery-history.js` returns early when
  `event.isComposing` is true so active IME composition never triggers
  zoom, navigation, copy, `Enter`/`Space` or `Tab` wrapping. Zoom-out
  shortcuts accept both ASCII `-` and Unicode minus `−` (U+2212).
- `tools/check_gallery_zoom.mjs` (run under both Chromium and WebKit)
  checks all seven gallery buttons' `title` and `aria-keyshortcuts`,
  Unicode minus zoom-out and `isComposing` protection;
  `tools/check_navigation.mjs` verifies `.site-nav a.ship`'s `title`.

## Gallery slideshow (t1348)

- `.gallery-play` sits between the zoom group and Copy. Zoom is hidden
  while a picture loads, so anything left of it would move every time.
  The button keeps the name **Slideshow** and reports its state with
  `aria-pressed`. A name that also changed to "Pause slideshow" would be
  read as "Pause, pressed". The icon and tooltip change. **P** toggles it.
- Five seconds are counted from the moment a picture has loaded. A slow
  one is waited for and a failed one pauses. Play on a failed picture
  asks for it again. No neighbour is preloaded, as before.
- It starts only when asked. Zoom (including browser pinch), any manual
  picture change, a press on the picture, the picker, copying the link,
  history traversal, a hidden tab and Close pause it. It never resumes
  by itself. Play on a zoomed picture fits it first. The caption's
  `aria-live` is off while it runs.
- Automatic changes go through `navigate(index, true)`, so the address
  follows under the t1078 history allowance. Every other caller pauses.
  Every history traversal pauses too. Two entries can show the same
  picture, so comparing indexes is not enough.
- An automatic change must not move focus. The zoom group stays in the
  toolbar while the next picture loads (its buttons do nothing until
  then), and focus entering the thumbnail row pauses.
- The extra button cost the room for the visible scale at 320px, and on
  large text up to 461px. The scale stays in the hidden `output`, and
  zoom steps, tap, Enter and 0 still fit the picture. On phones the
  `1 / 12` text stops growing with the root font size (`4.4vw`), or
  320–360px at 200% text scrolls sideways. DejaVu Sans (CI) is 9px
  wider than Liberation at 360px, so check both fonts.
- `tools/check_gallery_slideshow.mjs` runs in both browser suites with a
  paused Playwright clock.

## Gallery shortcuts (t1401)

- Shortcuts is a second native modal inside the viewer. Its clicks and
  key events still pass through the parent dialog. Keep the viewer's
  capture listener, shortcut handler and Tab loop out of the way while
  help is open. Close help on history sync so a Back/Forward trip never
  leaves an orphan modal. Opening pauses the slideshow until explicit Play.
- After Escape dismisses help, or after reload, Chromium and WebKit can
  send a non-cancelable `cancel` to the viewer. It closes before the tile's
  asynchronous Back completes. Use the saved page overflow as the cleanup
  guard. Checking only `gallery.open` can leave scrolling locked and focus
  lost. In the two-Escape test keep script evaluations out of the key
  sequence as they can supply a fresh user activation.
- Touch zoom in the picture is a single tap. Pinch belongs to the browser.
  Swiping sideways or down works only when fitted. In Playwright WebKit
  on Windows a touch context can have zero `navigator.maxTouchPoints`
  and still match `(any-pointer: coarse)`.
- At normal text size eight 44px targets fit at 360px with 3px gutters.
  Keep the scale and its Fit action before the total. The picker shows
  the current number and chevron below 390px, with the full count in the
  live caption. At 200% the scale needs 404px and the total needs 478px.
  Keep the picker focus ring inset. Check intermediate text sizes too.
  With DejaVu Sans at 125%, restoring normal gaps at a fixed 414px
  moved Close 2px out of the window. Keep this threshold relative to text.
- WebKit on Windows can coalesce Fit and rotation in the filmstrip test.
  The strip is hidden both before Fit and in landscape and its observer
  misses the momentary 390px width. Observe the viewer size as well so
  focus leaves the hidden thumbnail and shortcuts still work.
  At 1440px WebKit can also start the strip's first 640w requests after
  the large image has loaded. Wait for the visible thumbnails to decode
  before counting requests during zoom.
- `tools/check_gallery_shortcuts.mjs` runs with both browser suites.
  Use `--shortcuts` for just these cases or `--shortcuts-live` on Pages,
  after either `npm test --` or `npm run test:webkit --`. Keep the published
  receipt last. The read-only Python checks also run on Windows. The
  Linux renderer imports `fcntl` only when taking its publication lock.
  The offline receipt fixture gives each closed-port request its own
  short timeout. Windows can otherwise spend the full one-second test
  deadline on the first connection. Live timeouts are unchanged.

## Gallery fullscreen (t1418)

- Fullscreen goes on `.gallery-shell`. Browsers refuse it on a `dialog`,
  and Playwright WebKit 27.2 draws a fullscreen `:root` over the open
  dialog. The shell works in both, with help opening above it.
- The ninth toolbar button needs 48px beyond the full row, so it shows from
  644px at normal text and 932px at 200%. Narrower toolbars are unchanged.
  F works at every width where the browser supports fullscreen, and help
  then lists it. The name stays **Fullscreen** with `aria-pressed`.
- Real Chromium and WebKit windows spend Escape on fullscreen without
  sending the page a keydown, even with help open. If the key is held, the
  page then gets only repeats. Those must not close the viewer, so an
  Escape repeat without its first press is ignored. A synthetic Escape
  in headless Chromium does reach the page, as `cancel`.
- Close, Back and an early Close (before the request is granted) leave
  fullscreen too. The window can shrink after the change event, so the
  reading position is restored again on resize for up to two seconds,
  until the visitor scrolls, presses, types or goes further in the history.
  A grant that arrives after Close is undone, also when the viewer has been
  opened again. WebKit drops focus while leaving and gets it back on the
  change event, so wait for that in tests.
- `env(fullscreen-inset-top)` leaves room for the close button Safari on
  iPad lays over the page. This has not been tried on an iPad.
- `tools/check_gallery_fullscreen.mjs` runs in both suites. Use
  `--fullscreen`, or `--fullscreen-live` on Pages. Headless windows keep
  their size in fullscreen, so the test resizes the viewport itself.
- WebKit lacks system libraries on homarchy. Run its suite in the
  `mcr.microsoft.com/playwright:v<version>-noble` container instead.
