# Noatun: Sunken Gardens

The landing page at https://h0bb3.github.io/noatun/.

A diving garden in VR, native on Meta Quest 3. Based on
[Abyssal Garden](https://github.com/Noniv/abyssal-garden) by Maksymilian Dendura / Noniv.

The twelve game images open in an accessible gallery with captions,
keyboard navigation and zoom/pan. Image links also work without JavaScript.
If an image fails or takes longer than 15 seconds, **Try again** retries the
selected image; navigation and Close remain available.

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
