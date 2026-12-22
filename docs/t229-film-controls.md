# t229: embedded film controls

This record describes the original t229 tests. Since t234, Play focuses
the iframe, the player handles pausing and **Reload player** appears only
if the frame is still loading after 12 seconds. See the
[current film checks](../tools/check_film_player.mjs) and
[accessibility checks](t230-site-checks.md#accessibility-t283-t755).

## Original behaviour and validation

Play loads the existing YouTube-nocookie film and moves focus to Stop film.
Stop removes the iframe, restores the unchanged preview and focuses Play.
Reload replaces only the active iframe, retaining focus on Reload player.
The ordinary Watch the film on YouTube link is always available, including
with a blocked embed or without JavaScript.

The preview remains in the document while hidden, retaining its exact hero
poster URL and avoiding another poster download. No YouTube resources load
until Play; there is no iframe preload or automatic retry. A 12-second timer
changes the loading hint to recovery options. An iframe load event also
shows recovery options, and is never presented as proof of video playback.
Old iframe events and timers are scoped to their discarded attempt.

Run the README's `npm ci`, browser suite and Python suite. Browser tests use
controlled cross-origin documents, blocked responses and pending requests.
A periodic message from the fixture verifies that Stop destroys the frame's
activity. The tests count requests and iframes, exercise repeated Play/Stop/
Reload, cancellation during loading, late load events, keyboard/touch,
focus restoration, reduced motion, no-JavaScript links and unchanged user
pause of the hero. The external link is also followed through a controlled
navigation, independently of embed success.

Screenshots/results are written under `.local/gallery-qa/`, at 1440x1000,
390x844 and 844x390. These deterministic Chromium checks verify our lifecycle
and fallbacks, not the availability or internal behavior of YouTube.

Validation on 2026-12-11: all 72 browser scenarios and 24 Python tests passed
with Chromium 158.0.8127.107. Phone and landscape control screenshots were
inspected. Hero playback, gallery logic, film ID and media files are unchanged.
