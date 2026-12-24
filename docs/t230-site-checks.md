# t230: reproducible site checks

Site checks runs on push, pull request and manual dispatch with read-only
repository permission. It uses Ubuntu 24.04, Node 24, the locked Playwright
Core dependency and explicit Chromium and WebKit installs with OS libraries. FFmpeg and
ffprobe are installed before validation. The three GitHub Actions are pinned
to full commits. Root-of-main Pages publication is unchanged.

The first Ubuntu run caught 320px overflow at 200% text size. Main text now
wraps long technical link labels, including with wider fallback fonts. A
monospace-link regression check reproduces the failure independently of the
local font set; overflow reports include element bounds and text.

The workflow runs npm test, npm run test:webkit, the Python suite and check_site.py.
Checks run sequentially; a failed browser suite still allows the Python and
reference checks to report their results. An always-run artifact step retains
logs, JSON and screenshots for seven days, including hidden .local paths.
A final git-status check fails if validation changes the checkout.

## Local reproduction

```sh
npm ci
CHROMIUM=/usr/bin/chromium npm test
python3 -m unittest discover -s tools -p 'test_*.py' -v
python3 tools/check_site.py
```

A clean clone can use any existing compatible Chromium through CHROMIUM.
To reproduce CI's browser selection explicitly, install both locked browsers.

```sh
npm exec -- playwright-core install --with-deps chromium webkit
```

```sh
npm test
```

```sh
npm run test:webkit
```

The dependency command may need system-package privileges. It is never run
implicitly by npm ci or npm test. No GPU, headset, private renderer or browser
credentials are required. Analytics and third-party players are controlled
fixtures in the browser tests.

## WebKit gallery (t1030)

The Chromium command prints a skip locally. The separate WebKit command
is mandatory in Site checks. It fails on a missing browser or a failed
assertion. The two WebKit steps show installation and test time separately.
Look in `.local/ci/webkit.log` and `.local/gallery-qa/webkit/` for results
and screenshots.

Each phone layout opens Hammerheads normally, with a 404 for the full
picture, and with a 404 for both sizes. The checks measure the picture,
message, Retry and caption before interaction. Double-tapping Retry on
a preview or tapping it once in the text-only view must fetch the full
picture once and keep it fitted. Another tap must enlarge it.
The landscape run repeats with 200% text at the same viewport size.

## Accessibility (t283, t755, t1018)

`npm test` runs axe-core in six states at 390 × 844 and 1440 × 1000,
plus `gallery-error` at 844 × 390. The 13 entries in
`.local/gallery-qa/a11y.json` each have a sibling
`a11y-<width>-<state>.png`. Alongside `rest`, `gallery` and `player`, the
following states expose controls that normally stay hidden.

| State | Local fixture | Keyboard check |
| --- | --- | --- |
| `gallery-error` | Decode the small Hammerheads tile, then return HTTP 404 for the large image | Tab from Close through Previous and the preview to **Try again** |
| `player-slow` | Hold the iframe request and advance the browser clock by 12,001 ms | Tab from the iframe to **Reload player** |
| `clipboard-denied` | Reject the clipboard write for the selected image URL | Shift+Tab out of the selected **Copy this link** field and Tab back in |

Each recovery entry records the expected selector, role and exact accessible
name in `control`. Its `visible`, `named` and `keyboard` checks must all pass.
For `gallery-error`, check `previewFits` and `focusVisible` for clipping.
The `contrast` values for the explanation and Retry text must both reach
4.5:1. Missing measurements fail too.
The runner records axe violations of every impact. New serious or critical
findings and unused exceptions in `tools/a11y-baseline.json` fail the run.
To verify the failure path, remove only the text inside the
`.gallery-retry` button in a temporary copy and run the same suite there.
Expect exit 1 and a critical `button-name` in each `gallery-error` run.

## Mobile load and film delivery (t283, t311)

`npm test` measures a fresh 390 × 844 viewport at DPR 2, Slow 4G and
4× CPU slowdown without input. The window ends after two quiet seconds
or 30 seconds total. The limits in `tools/load-budget.json` remain 13
requests, 1,900,000 bytes total, 560,000 bytes excluding the film and
4,000 ms for the hero poster as the largest contentful paint (LCP).

A small transfer can also mean the film never arrived. The separate
`expectedVideoBeforeInteraction` setting names the required local file.
The checker derives its size, SHA-256 and versioned URL from the checkout.
It requires one media request for `/img/hero-540.mp4?v=<sha12>`, HTTP 200
and a completed response. The local server sends the entire file even when
Chromium requests a range. GitHub Pages can serve ranges, so this rule
applies only to the local load profile.

Read `.local/gallery-qa/load-budget.json` alongside the independent
`a11y.json` report. The `over` list covers costs and LCP. The `video`
object records `expectedUrl`, `actualUrl`, HTTP `status`, expected `size`,
`receivedBytes`, `complete` and the failure `reason`. A missing request or
response leaves the corresponding URL or status null. The `rows` list
shows each request and any network error. Transfer costs include headers,
so only the received body counts towards file size. After timing, the
checker reads Chromium's captured body and compares its full SHA-256
without making another request.

`tools/check_load_budget_failures.mjs` repeats the check with controlled
browser fixtures. It covers no request, no response, an abort, a 404, the
short playback fixture, a file one byte short, the desktop URL, a missing
version and a same-size body with one changed byte. The wrong URLs return
the phone bytes so the URL alone causes failure. Every case must keep a
valid poster LCP and stay within all limits. Its report goes under
`.local/gallery-qa/load-failures/<case>/`, leaving the normal result intact.

## Reference contract and failure fixtures

check_site.py reads index.html with Python's HTML parser. It checks all local
href/src/poster/data-src attributes and every comma-separated srcset candidate.
The site's srcset URLs contain no literal commas; encode a comma as %2C.
The Pages origin/prefix is treated as local even in absolute canonical/OG URLs.
Ordinary fragments need a DOM ID; image- fragments need a known gallery ID.
Gallery IDs may change order but remain stable and unique.
The [gallery image checks](t261-image-validation.md) match each ID to its
delivery paths and compare the decoded thumbnail and viewer pixels. The
`gallery_pairs` records in the site report identify mismatches by ID and
HTML line, with the files, measured difference and reason for failure.

The three poster references must share the same URL (absolute for OG), and
hero/preview/OG dimensions must match their delivery contract. The existing
render_hero.py functions verify hash/count references, decoded dimensions,
codec, frame count, duration and MP4 faststart. They only read delivery files.
External destinations are listed without network access, so bot protection,
offline YouTube or other third-party outages do not make the checks flaky.

`python3 -m unittest discover -s tools -p 'test_check_site.py' -v` runs real CLI
fixtures with a missing alternative srcset image, a broken local href,
duplicate/changed gallery ID, missing/unknown fragment, duplicate DOM ID,
wrong preview poster and wrong dimensions. Each invalid page must exit 1 and
write a failing JSON report. Valid gallery fragments and unavailable external
URLs also have a positive fixture, plus a real delivery-media check.

`.local/site-checks.json` lists local files, external URLs, gallery IDs and
all errors, including the HTML line and attribute for missing references.
CI's `.local/ci/` has full command logs. Browser results and screenshots,
including failure.png on a failed assertion, live in `.local/gallery-qa/`.
The workflow does not gate the independent legacy Pages build: verify both
for the main commit before reporting delivery.

Workflow conventions follow the official [Playwright CI guide](https://playwright.dev/docs/ci-intro)
and [artifact action documentation](https://github.com/actions/upload-artifact).
