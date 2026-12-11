# t263: verify published files against the delivered commit

Site checks (t230) validate a checkout before or at push, but GitHub Pages
publishes independently. `tools/check_published.py` closes that gap with a
read-only receipt of what https://h0bb3.github.io/noatun/ actually serves.

```sh
git push origin main
python3 tools/check_published.py --commit origin/main
```

Options: `--base-url` (default the Pages URL), `--timeout` (900 s),
`--interval` (20 s), `--request-timeout` (30 s), `--report-dir`
(default `.local/published/`), `--source DIR` (directory instead of git).

## What is compared

1. Expected files come from the commit itself: index.html plus every local
   target of href/src/poster/data-src/srcset/og:image, with SHA-256 and size.
   For the current page that is 31 files, about 5.1 MB, including the hero
   film. Unreferenced originals (the nine gallery JPEGs) and all external
   links are excluded.
2. Each file is fetched at the exact URL the page requests. The Content-Type
   must fit the extension (`image/webp`, `image/jpeg`, `video/mp4`,
   `text/html`, JavaScript types, `image/x-icon` or
   `image/vnd.microsoft.icon`), and the body must equal the expected bytes.
   An HTML 200 error page where an image belongs fails as wrong-type; an old
   index or asset as mismatch; 404 as http-error.
3. Rounds repeat for files that do not match yet, until all match (exit 0) or
   the deadline (exit 1). Progress lines say how many files match and what the
   rest are waiting on.

## Tests

`python3 -m unittest discover -s tools -p 'test_*.py' -v` runs
`test_check_published.py` against a local `ThreadingHTTPServer` fixture:
healthy set, stale index, stale asset, 404, HTML instead of an image, right
bytes with a wrong MIME type, first stale then correct (passes on round 3),
an unreachable server (bounded, exit 1) and a missing source file (exit 2,
no requests). It also builds the manifest of the real page from git HEAD.
No internet access is needed.
