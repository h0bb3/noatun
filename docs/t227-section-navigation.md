# t227: section links and keyboard entry

The page has native links to Film, Pictures, About and Status, and an initial
Skip to content link. The section fragments are `#film`, `#pictures`,
`#about`, `#status`, and the main skip target is `#content`. Film and Pictures
now have visible headings; About keeps the existing What it is heading.
The links work without JavaScript, and focus their targets on activation.

The navigation wraps at narrow widths and remains visible while scrolling.
Anchor scroll margins leave room above the target even with 200% text size.
There is no smooth scrolling, so reduced motion needs no animation override.
Normal text size remains 17px but is expressed in rem to support text zoom.

The scripts use defer. Native fragment placement can still follow the
hero observer's initial intersection, so an initial target below the viewport
holds autoplay until scrolling/hash change or explicit Play. The initial
scroll checks current hero geometry. This avoids fetching a movie en route
to a section, without changing ordinary pause/resume or gallery state.

Image fragments retain the separate `#image-<id>` history contract. Closing
a gallery still restores its opener's focus and exact scroll. Back/Forward
between ordinary section entries uses the browser's saved scroll/focus;
it need not focus a heading as a new explicit anchor activation does.

Run `npm ci`, the README's `npm test` command and Python suite. The added
browser checks cover 320x640, 390x844, 844x390 and 1440x1000, both with and
without JavaScript, initial skip focus, every direct URL, keyboard links,
200% text size, overflow and target visibility below the navigation.
Section/gallery Back/Forward tests also verify zero movie requests on fresh
deep links with reduced motion disabled. All existing media/gallery suites
still run. Screenshots are under `.local/gallery-qa/*-navigation-200-*.png`.

Validation on 2026-12-11: all 84 browser scenarios and 24 Python tests passed
with Chromium 158.0.8127.107. The 320px no-JS and landscape 200% text views
were inspected. Tests also return from an initial deep link to the hero and
verify normal playback starts there. Gallery logic, embedded player logic
and all delivery media remain unchanged.
