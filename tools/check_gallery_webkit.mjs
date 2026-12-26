// WebKit coverage for gallery history, layout, tap handling and keyboard focus.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { checkSharedTile } from './check_gallery_history.mjs';
import { denyClipboard, missingImage, routePlayer } from './recovery_fixtures.mjs';

async function checkHistoryLimit({ setup, origin, loaded, passed }) {
  for (const direct of [false, true]) {
    const { context, page, errors } = await setup({ reducedMotion: 'reduce' });
    await page.addInitScript(denyClipboard);
    await page.goto(origin + (direct ? '/#image-great-white' : '/#pictures'));
    if (!direct) await page.locator('[data-gallery-id="great-white"]').click();
    await loaded(page);
    const original = await page.evaluate(() => [history.length, history.state]);
    // Spend the rest of the real WebKit quota outside the gallery. Issue
    // the clicks in one task so a hashchange cannot arrive between them.
    const pending = await page.evaluate(() => {
      for (let i = 0; i < 101; i++) {
        try { history.replaceState(history.state, ''); }
        catch (error) {
          if (error.name !== 'SecurityError') throw error;
          break;
        }
        if (i === 100) throw new Error('Expected the WebKit history limit');
      }
      const next = document.querySelector('.gallery-next');
      for (let i = 0; i < 11; i++) next.click();
      document.querySelector('.gallery-copy').click();
      return location.hash;
    });
    assert.notEqual(pending, '#image-night', 'Copy while the address is still catching up');
    const night = origin + '/#image-night';
    await page.waitForURL(night);
    await loaded(page);
    assert.equal(await page.locator('.gallery-picker select').inputValue(), 'night');
    assert.equal(await page.locator('#gallery-link-value').inputValue(), night);
    assert.deepEqual(await page.evaluate(() => [history.length, history.state]), original);
    // Close with another write pending. It must not reopen the dialog or
    // overwrite the previous page. Forward should recover the final choice.
    await page.evaluate(() => {
      const prev = document.querySelector('.gallery-prev');
      for (let i = 0; i < 10; i++) prev.click();
      document.querySelector('.gallery-close').click();
    });
    await page.locator('#gallery').waitFor({ state: 'hidden' });
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => location.hash), direct ? '' : '#pictures');
    const focused = direct ? 'hammerheads' : 'great-white';
    assert(await page.locator(`[data-gallery-id="${focused}"]`).evaluate(el => el === document.activeElement));
    if (direct) {
      // The bare # fallback can jump to the top after restoring focus.
      await checkSharedTile(page, focused);
      assert.deepEqual(await page.evaluate(() => [history.length, history.state]), original);
      // The quota is shared with pushState. Without a new history entry
      // an ordinary link must still take the visitor to its full picture.
      await page.locator('[data-gallery-id="great-white"]').click();
      await page.waitForURL(origin + '/img/great-white.webp');
    } else {
      await page.goForward();
      await page.waitForURL(origin + '/#image-hammerheads');
      await loaded(page);
      assert.deepEqual(await page.evaluate(() => [history.length, history.state]), original);
    }
    assert.deepEqual(errors, []);
    await context.close();
    passed(`WebKit with full history quota: copy and close during rapid changes from ${direct ? 'direct link' : 'thumbnail'}`);
  }
}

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

async function checkFocus(target, ring, ringWidth = '3px') {
  const focus = await target.evaluate(el => {
    const style = getComputedStyle(el);
    return { focused: el === document.activeElement, visible: el.matches(':focus-visible'),
      outline: style.outlineStyle, width: style.outlineWidth };
  });
  assert(focus.focused, `${target} should have focus`);
  assert.equal(focus.visible, ring, `${target} focus-visible`);
  assert.equal(focus.outline, ring ? 'solid' : 'none', `${target} outline`);
  if (ring) assert.equal(focus.width, ringWidth);
}

function checkCloseFocus(page, ring) {
  return checkFocus(page.locator('.gallery-close'), ring);
}

async function checkWrappedLink(page, link, loaded, name = 'About link') {
  // WebKit on Windows wraps Viking longship at 844px. Other system
  // fonts may need a narrower paragraph to exercise the same break.
  const originalMaxWidth = await link.evaluate(el => {
    const prev = el.parentElement.style.maxWidth;
    if (el.getClientRects().length === 1) el.parentElement.style.maxWidth = el.offsetWidth - 10 + 'px';
    el.scrollIntoView({ block: 'center' });
    return prev;
  });
  try {
    const fragments = () => link.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getClientRects();
      return [...el.getClientRects()].map((box, i) => ({
        x: box.x, y: box.y + scrollY, width: box.width, height: box.height,
        left: text[i].left - box.left, right: box.right - text[i].right,
      }));
    });
    await link.evaluate(el => el.focus({ preventScroll: true }));
    const before = await fragments();
    assert(before.length >= 2, `Exercise wrapped fragments of ${name}`);
    await page.keyboard.press('Enter');
    await loaded(page);
    await page.keyboard.press('Escape');
    await page.locator('#gallery').waitFor({ state: 'hidden' });
    await checkFocus(link, true, '2px');
    const focused = await fragments();
    assert.deepEqual(focused, before, 'Keyboard focus must preserve the line breaks and link geometry');
    for (const { left, right } of focused) {
      assert(left >= 2 && right >= 2, `No room for the inset focus ring on ${name}: ${JSON.stringify(focused)}`);
    }
  } finally {
    await link.evaluate((el, prev) => { el.parentElement.style.maxWidth = prev; }, originalMaxWidth);
  }
}

async function checkReturnFocus({ setup, origin, output, passed, loaded }, width, height) {
  const touch = width !== 1440;
  const { context, page, errors } = await setup({ viewport: { width, height }, reducedMotion: 'reduce',
    isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
  const press = (target, options) => touch ? target.tap(options) : target.click(options);
  for (const [section, selector, ringWidth] of [
    ['pictures', '[data-gallery-id="hammerheads"]', '3px'],
    ['about', '[data-gallery-open="longship"]', '2px'],
  ]) {
    const base = new URL('#' + section, origin).href;
    await page.goto(base);
    const link = page.locator(selector);
    await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const scroll = await page.evaluate(() => [scrollX, scrollY]);
    async function returned(ring) {
      await page.locator('#gallery').waitFor({ state: 'hidden' });
      assert.equal(page.url(), base);
      await checkFocus(link, ring, ringWidth);
      assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), scroll);
    }
    for (const action of ['close', 'margin', 'Escape', 'Enter']) {
      await press(link);
      await loaded(page);
      if (action === 'close') await press(page.locator('.gallery-close'));
      else if (action === 'margin') await press(page.locator('.gallery-stage'), { position: { x: 12, y: 36 } });
      else await page.keyboard.press(action);
      await returned(action === 'Escape' || action === 'Enter');
      if (action === 'close' || action === 'Escape') {
        await page.screenshot({ path: resolve(output, `${width}-return-${section}-${action}.png`), scale: 'css' });
      }
    }
    // WebKit's Tab skips links. Reopen with Enter on the restored link,
    // then close by pointer even though the dialog will restore keyboard focus.
    await page.keyboard.press('Enter');
    await loaded(page);
    await press(page.locator('.gallery-close'));
    await returned(false);
    if (section === 'about' && width === 844) {
      for (const [id, name] of [
        ['longship', 'Viking longship'],
        ['tholos', 'sunken temples'],
        ['orca', 'a pod of orcas'],
        ['great-white', 'a solitary great white'],
        ['hammerheads', 'a school of hammerheads'],
      ]) {
        await checkWrappedLink(page, page.locator(`[data-gallery-open="${id}"]`), loaded, name);
      }
      passed('WebKit: wrapped About links leave room for the focus ring without reflow');
    }
  }
  assert.deepEqual(errors, []);
  await context.close();
  passed(`WebKit ${width}x${height}: tile and About regain focus and scroll, ring only after Escape or Enter`);
}

async function checkDoubleTaps({ setup, origin, passed, loaded }, width, height) {
  const { context, page, errors } = await setup({ viewport: { width, height }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const base = new URL('#pictures', origin).href;
  await page.goto(base);
  // WebKit's tap command has no timestamp argument. Keep the real touch,
  // click count and hit testing, but give each primary contact a 250 ms
  // interval even if decoding or Back takes longer than the double-tap.
  await page.evaluate(() => {
    let time;
    window.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.pointerType !== 'touch') return;
      time = time === undefined ? event.timeStamp : time + 250;
      Object.defineProperty(event, 'timeStamp', { value: time });
    }, true);
  });
  const tile = page.locator('[data-gallery-id="hammerheads"]');
  // Place the second contact over the margin in portrait and a decoded
  // picture in landscape. Stay well inside the picture's right edge.
  const [x, y] = await tile.evaluate(el => {
    const box = el.getBoundingClientRect();
    const y = innerWidth < innerHeight ? 210 : 195;
    scrollBy(0, box.top + box.height / 2 - y);
    return [Math.round(box.left + box.width / 4), y];
  });
  const scroll = await page.evaluate(() => scrollY);
  const status = await page.locator('.site-nav a[href="#status"]').boundingBox();
  await page.touchscreen.tap(x, y);
  await loaded(page);
  const nextX = width === 390 ? x + 16 : x;
  assert(await page.evaluate(([x, y, target]) => document.elementFromPoint(x, y).matches(target),
    [nextX, y, width === 390 ? '.gallery-stage' : '.gallery-stage img']));
  await page.touchscreen.tap(nextX, y);
  await checkCloseFocus(page, false);
  assert.equal(page.url(), new URL('#image-hammerheads', origin).href);
  assert.equal(await page.locator('.gallery-stage.is-zoomed').count(), 0);
  await page.locator('.gallery-next').tap();
  await loaded(page);
  assert.equal(page.url(), new URL('#image-longship', origin).href);

  // Aim inside the overlap with Status. Wait for the asynchronous Back
  // so the second tap really does hit the navigation underneath Close.
  const close = await page.locator('.gallery-close').boundingBox();
  const point = [Math.min(close.x + close.width / 2, status.x + status.width - 4), 30];
  assert(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('.gallery-close'), point));
  await page.touchscreen.tap(...point);
  await page.waitForFunction(() => !document.querySelector('#gallery').open);
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('a')?.hash, point), '#status');
  await page.touchscreen.tap(...point);
  assert.equal(page.url(), base);
  await checkFocus(tile, false);
  assert.equal(await page.evaluate(() => scrollY), scroll);
  await page.locator('.site-nav a[href="#about"]').tap();
  assert.equal(page.url(), new URL('#about', origin).href);
  assert.deepEqual(errors, []);
  await context.close();
  passed(`WebKit ${width}x${height}: double-tap opens fitted, Close preserves focus and position, new taps act immediately`);
}

async function checkDesktopFocus({ setup, origin, output, passed, loaded }) {
  const { context, page, errors } = await setup({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  await page.goto(origin + '#pictures');
  const tile = page.locator('[data-gallery-id="hammerheads"]');
  await tile.click();
  await loaded(page);
  await checkCloseFocus(page, false);
  await page.screenshot({ path: resolve(output, '1440-mouse.png') });
  await page.keyboard.press('Tab');
  assert(await page.locator('.gallery-prev').evaluate(el => el === document.activeElement));
  await page.keyboard.press('Shift+Tab');
  await checkCloseFocus(page, true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#gallery').open);
  await page.keyboard.press('Enter');
  await loaded(page);
  await checkCloseFocus(page, true);
  await page.screenshot({ path: resolve(output, '1440-keyboard.png') });
  await page.reload();
  await loaded(page);
  await checkCloseFocus(page, true);
  // Firefox can send a count of 1 even for keyboard activation of a link.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#gallery').open);
  await tile.evaluate(el => el.dispatchEvent(new PointerEvent('click', {
    bubbles: true, cancelable: true, detail: 1, pointerType: '',
  })));
  await loaded(page);
  await checkCloseFocus(page, true);
  await page.goto('about:blank');
  await page.goto(origin + '#image-hammerheads');
  await loaded(page);
  await checkCloseFocus(page, true);
  await page.locator('.gallery-close').click();
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await checkFocus(tile, false);
  assert.deepEqual(errors, []);
  await context.close();
  passed('WebKit desktop: Close has a ring after Tab, keyboard opening, reload and direct link, none after mouse opening');
}

async function checkSlowPlayerReturn({ setup, origin, passed, loaded }, width, height) {
  const { context, page, errors } = await setup({ viewport: { width, height }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await page.clock.install();
  await routePlayer(context, 'held');
  await page.goto(origin);
  const feature = page.locator('.feature');
  const sectionClosed = await feature.evaluate(el => el.getBoundingClientRect().height);
  const play = page.locator('.film-preview');
  await play.scrollIntoViewIfNeeded();
  await play.tap();
  await page.clock.runFor(12001);
  assert(await page.getByRole('button', { name: 'Reload player', exact: true }).isVisible());
  const sectionSlow = await feature.evaluate(el => el.getBoundingClientRect().height);
  const sectionDelta = sectionSlow - sectionClosed;
  if (width < 500) {
    assert(sectionDelta > 30, `Expected wrapped slow-load .film-meta on WebKit ${width}x${height}, got delta=${sectionDelta}`);
  }
  const tile = page.locator('[data-gallery-id="hammerheads"]');
  await tile.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const before = await tile.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
  await tile.tap();
  await loaded(page);
  assert.equal(await page.locator('#film-player').evaluate(el => el.hasAttribute('data-open')), false);
  await checkCloseFocus(page, false);
  await page.locator('.gallery-close').tap();
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await checkFocus(tile, false);
  const after = await tile.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
  assert(Math.abs(after.top - before.top) <= 1,
    `WebKit ${width}x${height}: closing gallery after slow-load drifted visually: ${JSON.stringify({ sectionDelta, before, after })}`);
  assert(Math.abs((before.scrollY - after.scrollY) - sectionDelta) <= 1,
    `WebKit ${width}x${height}: scrollY should compensate for section shrink: ${JSON.stringify({ sectionDelta, before, after })}`);
  await page.goForward();
  await loaded(page);
  await page.reload();
  await loaded(page);
  await page.locator('.gallery-close').tap();
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await checkFocus(tile, false);
  const afterReload = await tile.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
  assert(Math.abs(afterReload.top - before.top) <= 1,
    `WebKit ${width}x${height}: reload after slow-load drifted visually: ${JSON.stringify({ sectionDelta, before, afterReload })}`);
  assert.deepEqual(errors, []);
  await context.close();
  passed(`WebKit ${width}x${height}: opening gallery from slow-load film player preserves reading position`);
}

async function checkSwipeCloseAndCopyKey({ setup, origin, passed, loaded }) {
  const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    window.copyCalls = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.copyCalls++; window.copiedText = text; },
    }});
  });
  const base = new URL('#pictures', origin).href;
  await page.goto(base);
  const tile = page.locator('[data-gallery-id="hammerheads"]');
  await tile.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const scroll = await page.evaluate(() => [scrollX, scrollY]);
  await tile.tap();
  await loaded(page);
  const stage = page.locator('.gallery-stage');
  const copyButton = page.locator('.gallery-copy');
  assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
  assert.equal(await copyButton.getAttribute('aria-keyshortcuts'), 'C');
  await page.keyboard.press('c');
  await page.getByRole('button', { name: 'Link copied', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.copyCalls), 1);
  assert.equal(await page.evaluate(() => window.copiedText), new URL('#image-hammerheads', origin).href);
  assert.equal(await page.locator('.gallery-copy-status').textContent(), 'Link copied');
  // Downward touch swipe while zoomed must not close.
  await page.locator('.gallery-zoom-in').tap();
  assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
  const swipeDown = () => stage.evaluate(el => {
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 21, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y }));
    el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 21, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y + 100 }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 21, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y + 100 }));
  });
  await swipeDown();
  assert(await page.locator('#gallery').evaluate(el => el.open));
  assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
  // Fit again, then downward swipe closes and restores opener focus without a keyboard ring.
  await page.keyboard.press('0');
  assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
  await swipeDown();
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  assert.equal(page.url(), base);
  await checkFocus(tile, false);
  assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), scroll);
  assert.deepEqual(errors, []);
  await context.close();
  passed('WebKit 390x844: C shortcut copies link and downward touch swipe closes only at 1x without focus ring');
}

export async function checkGalleryWebKit(options) {
  const { setup, origin, output, passed, loaded } = options;
  await checkHistoryLimit(options);
  await checkDoubleTaps(options, 390, 844);
  await checkDoubleTaps(options, 844, 390);
  await checkSlowPlayerReturn(options, 390, 844);
  await checkSlowPlayerReturn(options, 844, 390);
  await checkSwipeCloseAndCopyKey(options);
  await checkDesktopFocus(options);
  for (const [width, height] of [[390, 844], [844, 390], [1440, 1000]]) {
    await checkReturnFocus(options, width, height);
  }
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
      await checkCloseFocus(page, false);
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
          if (width === 390) await page.touchscreen.tap(x, y);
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
