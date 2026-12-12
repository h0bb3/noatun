# Verify published files against the delivered commit (t263, t310)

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
   At t310 that is 32 files, about 6.3 MB, including both hero films.
   Unreferenced originals (the nine gallery JPEGs) and all external
   links are excluded.
2. Each file is fetched at the exact URL the page requests. The Content-Type
   must fit the extension (`image/webp`, `image/jpeg`, `video/mp4`,
   `text/html`, JavaScript types, `image/x-icon` or
   `image/vnd.microsoft.icon`), and the size and SHA-256 must match. The
   checker preserves the page's `?v=` values and adds no cache buster.
   An HTML 200 page in place of an image gives `wrong-type`, an old file
   gives `mismatch` and a 404 gives `http-error`.

## What a passing receipt means

Every file matched the same commit in **one complete round** of sequential
GETs from this client. Each response describes the URL at the time of its
request. Files can change between requests or afterwards, and other CDN
caches can serve different bytes. Check the Pages build for the commit
separately, since different commits can publish identical files.

The first round reads the entire manifest and can pass immediately. After
a failure, the checker waits `--interval` and polls only outstanding files.
Once a partial poll clears, a fresh full round starts immediately. Any
regression goes back into polling under the original deadline.

For example, round 1 may find the correct index and an old film. If the
film matches in poll 2, round 3 checks **both** again along with every other
file. If the index has since changed, round 3 fails on the index.

## Reading the receipt

The JSON and Markdown files in `.local/published/` count all rounds,
including partial polls (`rounds`). The latest attempt to check the entire
manifest (`result_round`) supplies every file observation and deviation.
If the deadline expires while polling, the receipt still describes that
attempt. If it expires during the full check, late and unstarted GETs
appear as `timeout` and `result_round_complete` is false. Each GET uses
at most the remaining budget as its socket timeout. An in-flight operation
can return late, but its response cannot pass or trigger another request.

Exit 0 means the full round passed. Exit 1 means no full round passed
within the budget. Exit 2 indicates a usage or source error before any GET.

## Tests

`python3 -m unittest discover -s tools -p 'test_*.py' -v` runs
`test_check_published.py` against a local `ThreadingHTTPServer` fixture.
The tests cover a healthy first round, stale files, an index that regresses
as the film updates, recovery after stabilization and a deadline during a
full recheck. They check the requested URLs and both receipt formats.
Other cases cover 404, wrong MIME type, an unreachable server, a missing
source file and the real page's manifest from git HEAD. The tests run offline.
