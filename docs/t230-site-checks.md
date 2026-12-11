# t230: reproducible site checks

Site checks runs on push, pull request and manual dispatch with read-only
repository permission. It uses Ubuntu 24.04, Node 24, the locked Playwright
Core dependency and an explicit Chromium + OS dependency install. FFmpeg and
ffprobe are installed before validation. The three GitHub Actions are pinned
to full commits. Root-of-main Pages publication is unchanged.

The first Ubuntu run caught 320px overflow at 200% text size. Main text now
wraps long technical link labels, including with wider fallback fonts. A
monospace-link regression check reproduces the failure independently of the
local font set; overflow reports include element bounds and text.

The workflow runs the existing npm test and Python suite, plus check_site.py.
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
To reproduce CI's browser selection explicitly, install the locked browser:

```sh
npm exec -- playwright-core install --with-deps chromium
npm test
```

The dependency command may need system-package privileges. It is never run
implicitly by npm ci or npm test. No GPU, headset, private renderer or browser
credentials are required. Analytics and third-party players are controlled
fixtures in the browser tests.

## Reference contract and failure fixtures

check_site.py reads index.html with Python's HTML parser. It checks all local
href/src/poster/data-src attributes and every comma-separated srcset candidate.
The site's srcset URLs contain no literal commas; encode a comma as %2C.
The Pages origin/prefix is treated as local even in absolute canonical/OG URLs.
Ordinary fragments need a DOM ID; image- fragments need a known gallery ID.
Gallery IDs may change order but remain stable and unique.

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
