# Noatun: Sunken Gardens

The landing page at https://h0bb3.github.io/noatun/.

A diving garden in VR, native on Meta Quest 3. Based on
[Abyssal Garden](https://github.com/Noniv/abyssal-garden) by Maksymilian Dendura / Noniv.

Use Film, Pictures, About and Status to jump to a section, or the keyboard
Skip to content link to pass the header. These links also work without
JavaScript. See [navigation checks](docs/t227-section-navigation.md).

The twelve game images open in an accessible gallery with captions,
keyboard navigation and zoom/pan. Image links also work without JavaScript.
If an image fails or takes longer than 15 seconds, **Try again** retries the
selected image; navigation and Close remain available.
Each image can be bookmarked, for example
[the longship](https://h0bb3.github.io/noatun/#image-longship).
**Copy image link** copies the current picture's page link, or shows a
selected text field for manual copying when clipboard access is unavailable.
Back closes a gallery opened from a thumbnail, and Forward restores it;
browsing images does not add more history steps.
Closing a shared link focuses the thumbnail of the last picture you viewed.
Opening from Pictures or About preserves your place when you close the viewer.
The background video stays unloaded on direct image links. Opening the
viewer during playback pauses the video. Closing it can resume playback
when the header is in view and the visitor's settings allow it.

Browser checks require Node.js 20+ and npm. From a fresh clone, install the
locked development dependency and use an existing Chromium executable:

```sh
npm ci
CHROMIUM=/usr/bin/chromium npm test
```

Replace `/usr/bin/chromium` with your browser's absolute path. Neither
`npm ci` nor `npm test` downloads a browser. If you want Playwright's own
Chromium instead, explicitly install it once, then run without `CHROMIUM`:

```sh
npm exec -- playwright-core install chromium
npm test
```

The system must also provide Chromium's OS libraries. A missing browser
produces an actionable error and a nonzero exit; failed checks close the
browser and local server too. `npm test` runs `node tools/check_gallery.mjs`.
Use `PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core/index.mjs` for an
existing Playwright installation if required by your environment; leave it
unset to use the locked dependency. Screenshots/results go to
`.local/gallery-qa/`. The public site has no runtime dependencies or build
step: GitHub Pages still serves the root of `main` directly.
See [the gallery verification record](docs/t139-gallery.md) for the exact
test conditions and resource measurements.
The same command includes [gallery load-recovery checks](docs/t185-gallery-recovery.md).
It also includes [direct-link, history and clipboard checks](docs/t206-gallery-history.md).

The WebKit gallery check is a separate, optional local run. It covers the
full picture, both image error layouts and zoom after **Try again**.
Install the locked WebKit browser explicitly once.

```sh
npm exec -- playwright-core install webkit
```

```sh
npm run test:webkit
```

The [embedded film](docs/t229-film-controls.md) first contacts YouTube
when you press Play. Focus moves to the player. If the iframe is still
loading after 12 seconds, **Reload player** appears. The external
**Watch on YouTube** link stays available throughout.

The [accessibility checks](docs/t230-site-checks.md#accessibility-t283-t755)
cover the page, gallery and player at 390 and 1440 px. They also check
the accessible names and keyboard access for **Try again** after an image
error, **Reload player** during a slow load and the **Copy this link** field
when the browser denies clipboard access.

Background video errors show the poster and offer an explicit retry.
Loading is limited to 15 seconds; user pause and reduced motion are respected.
The same test command includes [hero recovery checks](docs/t228-hero-recovery.md).

Hero regeneration and safe reuse of a local render are documented in
[AGENTS.md](AGENTS.md), [the validation record](docs/t207-hero-validation.md)
and [render isolation](docs/t262-render-isolation.md) (per-attempt run
directories, publication lock, time limits and Ctrl-C handling).
Tooling checks require Python 3, FFmpeg with libx264 and libwebp, and ffprobe:

```sh
python3 -m unittest discover -s tools -p 'test_*.py' -v
```

They use temporary synthetic movies, without a GPU or a private renderer checkout.

The [Site checks workflow](https://github.com/h0bb3/noatun/actions/workflows/site-checks.yml)
runs on pushes and pull requests. It explicitly installs Chromium, WebKit, FFmpeg and
ffprobe, runs the browser/Python checks, and checks the page's own references:

```sh
python3 tools/check_site.py
```

This offline check includes every srcset alternative, local file/anchor
links, stable gallery IDs, and the hero's poster/preview/OG URLs, dimensions,
content hashes and decoded media. Every gallery thumbnail, srcset candidate
and viewer image is fully decoded and its real type, width and proportion
checked. The checker also verifies the four WebP references for each gallery
ID and compares the small image with the enlarged one to catch swapped files
([image validation](docs/t261-image-validation.md)). External URLs are reported without network
requests. A failure exits nonzero with file/attribute details and a JSON report
at `.local/site-checks.json`. The Python suite includes negative CLI fixtures.

CI keeps logs, JSON reports and browser screenshots for seven days, including
on failure. Open the run's `site-checks-<run-id>` artifact. Tests leave tracked
files unchanged. See [CI and reference checks](docs/t230-site-checks.md).
GitHub Pages continues to publish the root of main independently of these checks.

After pushing main, `python3 tools/check_published.py --commit origin/main`
checks the live site over HTTPS. Every page file must match that commit
by size, SHA-256 and Content-Type in one full round of GETs. The JSON
and Markdown receipts under `.local/published/` identify the round and
any deviations. This read-only step runs manually outside CI.
See [the published-file receipt](docs/t263-published-check.md).
