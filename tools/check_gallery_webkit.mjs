// Focused WebKit coverage for the gallery's fitted picture and both error layouts.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { missingImage } from './recovery_fixtures.mjs';

async function checkLayout(page, state) {
  const viewport = { x: 0, y: 0, ...page.viewportSize() };
  async function inside(selector, parent) {
    const box = await page.locator(selector).boundingBox();
    assert(box && box.width > 0 && box.height > 0, `${selector} is missing or empty`);
    assert(box.x >= parent.x - 1 && box.y >= parent.y - 1 &&
      box.x + box.width <= parent.x + parent.width + 1 && box.y + box.height <= parent.y + parent.height + 1,
      `${selector} overflows: ${JSON.stringify({ box, parent })}`);
    return box;
  }
  const gallery = await inside('#gallery[open]', viewport);
  const toolbar = await inside('.gallery-toolbar', gallery);
  const stage = await inside('.gallery-stage', gallery);
  const caption = await inside('.gallery-description', gallery);
  assert(toolbar.y + toolbar.height <= stage.y, 'Toolbar overlaps the stage');
  assert(stage.y + stage.height <= caption.y, 'Stage overlaps the caption');
  if (state === 'normal') return inside('.gallery-stage img', stage);
  const status = await inside('.gallery-status', stage);
  const retry = await inside('.gallery-retry', stage);
  assert(status.y + status.height <= retry.y, 'Status overlaps Try again');
  if (state === 'preview') {
    const preview = await inside('.gallery-notice canvas', stage);
    assert(preview.y + preview.height <= status.y,
      `Preview overlaps the error text: ${JSON.stringify({ preview, status, retry })}`);
  } else assert.equal(await page.locator('.gallery-notice canvas').count(), 0);
  return retry;
}

export async function checkGalleryWebKit({ setup, origin, output, passed, loaded }) {
  for (const [width, height, text] of [[390, 844, 100], [844, 390, 100], [844, 390, 200]]) {
    for (const state of ['normal', 'preview', 'text-only']) {
      const name = `${width}x${height}-${text}-${state}`;
      const { context, page, errors } = await setup({ viewport: { width, height }, deviceScaleFactor: 2,
        isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      if (state === 'text-only') await page.route('**/img/hammerheads-640.webp', route => route.fulfill(missingImage));
      await page.goto(origin);
      if (text === 200) await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const tile = page.locator('[data-gallery-id="hammerheads"]');
      await tile.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await page.waitForFunction(() => document.querySelector('[data-gallery-id="hammerheads"] img').complete);
      assert.equal(await tile.locator('img').evaluate(img => img.naturalWidth > 0), state !== 'text-only');
      const url = await tile.evaluate(link => link.href);
      const requests = [];
      page.on('request', request => {
        if (request.url().split('?')[0] === url) requests.push(request.url());
      });
      if (state !== 'normal') await page.route(url, route => route.fulfill(missingImage), { times: 1 });
      await tile.tap();
      const image = page.locator('.gallery-stage img');
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      if (state !== 'normal') {
        await retry.waitFor();
        assert(await image.isHidden());
        assert.match(await page.locator('.gallery-status').textContent(), /could not load/);
        await page.screenshot({ path: resolve(output, name + '.png') });
        const box = await checkLayout(page, state);
        if (state === 'preview') {
          // WebKit can deliver two clicks with detail 1. In portrait let
          // the second finger contact land slightly off centre.
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          await page.touchscreen.tap(x, y);
          await page.touchscreen.tap(width === 390 ? x + 16 : x, y);
        } else await retry.tap();
      }
      await loaded(page);
      const delivered = new URL(await image.getAttribute('src'));
      assert.equal(delivered.pathname, new URL(url).pathname);
      assert.equal(delivered.searchParams.has('gallery-retry'), state !== 'normal');
      assert.deepEqual(requests, state === 'normal' ? [url] : [url, delivered.href]);
      assert(await retry.isHidden());
      assert(await page.locator('.gallery-status').isHidden());
      assert.equal(await page.locator('.gallery-notice canvas').count(), 0);
      const fitted = await checkLayout(page, 'normal');
      if (state === 'normal') await page.screenshot({ path: resolve(output, name + '.png') });
      await image.tap();
      const zoomed = await page.locator('.gallery-stage.is-zoomed img').boundingBox();
      assert(zoomed && zoomed.width > fitted.width && zoomed.height > fitted.height, 'Tap must enlarge the image');
      assert.deepEqual(errors.filter(error => state === 'normal' || !/Failed to load resource:.*404/.test(error)), []);
      passed(`WebKit ${name}: content fits without overlap and the full picture zooms`);
      await context.close();
    }
  }
}
