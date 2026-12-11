# Noatun: Sunken Gardens

The landing page at https://h0bb3.github.io/noatun/.

A diving garden in VR, native on Meta Quest 3. Based on
[Abyssal Garden](https://github.com/Noniv/abyssal-garden) by Maksymilian Dendura / Noniv.

The twelve game images open in an accessible gallery with captions,
keyboard navigation and zoom/pan. Image links also work without JavaScript.

Browser checks use Node, Playwright and Chromium:

```sh
node tools/check_gallery.mjs
```

Use `PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core/index.mjs` for an
existing Playwright installation, and `CHROMIUM=/path/to/chromium` to use
a system browser. Screenshots/results go to `.local/gallery-qa/`.
See [the gallery verification record](docs/t139-gallery.md) for the exact
test conditions and resource measurements.
