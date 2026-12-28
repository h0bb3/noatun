import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { tapSequence } from './double_tap.mjs';

const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

async function focused(control, ring) {
  const state = await control.evaluate(el => [el === document.activeElement, el.matches(':focus-visible'),
    getComputedStyle(el).outlineStyle]);
  assert.deepEqual(state, [true, ring, ring ? 'solid' : 'none'], String(control));
}

export async function checkShortcuts({ setup, origin, output, passed, loaded }) {
  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [844, 390], [1440, 900]]) {
    const touch = width < 1000;
    const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
      reducedMotion: 'reduce', deviceScaleFactor: touch ? 2 : 1 });
    const activate = button => touch ? button.tap() : button.click();
    const key = name => page.keyboard.press(name);
    const gallery = page.locator('#gallery');
    const help = gallery.locator('.gallery-help');
    const panel = page.getByRole('dialog', { name: 'Shortcuts', exact: true });
    const dismiss = panel.getByRole('button', { name: 'Close shortcuts', exact: true });
    const body = panel.locator('.shortcuts-body');
    const url = new URL('#image-orca', origin).href;
    await page.goto(url);
    await loaded(page);
    assert(await help.and(page.getByRole('button', { name: 'Shortcuts', exact: true })).isVisible());
    assert.equal(await help.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(await help.getAttribute('aria-controls'), 'gallery-shortcuts');
    const history = await page.evaluate(() => window.history.length);
    async function checkClosed(ring) {
      assert(await panel.isHidden());
      assert.equal(await help.getAttribute('aria-expanded'), 'false');
      assert(await gallery.isVisible());
      assert.equal(page.url(), url);
      assert.equal(await page.evaluate(() => window.history.length), history);
      await focused(help, ring);
    }
    for (const text of [100, 200]) {
      await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, text);
      const label = `shortcuts-${width}-${text}`;
      const toolbar = await gallery.locator('.gallery-toolbar').evaluate(el => ({
        width: el.scrollWidth, bottom: el.getBoundingClientRect().bottom,
        controls: [...el.querySelectorAll('select, button')].filter(c => c.getClientRects().length)
          .map(c => c.getBoundingClientRect().toJSON()),
      }));
      const scale = width >= (text === 100 ? 360 : 404);
      const full = await page.evaluate(() => Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled)) && width >= (text === 100 ? 644 : 932);
      assert.equal(await gallery.locator('.gallery-zoom-fit').isVisible(), scale, label);
      assert.equal(await gallery.locator('.gallery-count span').isVisible(), width >= (text === 100 ? 390 : 478), label);
      assert(toolbar.width <= width && toolbar.controls.length === (scale ? 8 : 7) + full, label);
      let right = 0;
      for (const box of toolbar.controls) {
        assert(box.width >= 44 && box.height >= 44 && box.left >= right && box.right <= width &&
          box.top >= 0 && box.bottom <= toolbar.bottom, label + ' ' + JSON.stringify(box));
        right = box.right;
      }
      assert(toolbar.bottom <= (await gallery.locator('.gallery-stage').boundingBox()).y);
      await page.screenshot({ path: resolve(output, label + '-toolbar.png'), scale: 'css' });
      await key('?');
      await focused(dismiss, true);
      assert.equal(await help.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(await panel.locator('kbd').allTextContents(), ['←', '→', 'Home', 'End', '+', '−', '0', 'P', 'C', 'F', '?', 'Esc']);
      assert.equal(await panel.locator('.shortcuts-touch').isVisible(), touch);
      const box = await panel.boundingBox();
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, label);
      const size = await body.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight, el.scrollTop]);
      assert.equal(size[0], 0, label + ' must not scroll sideways');
      assert.equal(size[2], 0, 'Reopen at the first shortcut');
      if (text === 100 && width >= 360) assert.equal(size[1], 0, label + ' should fit');
      await page.screenshot({ path: resolve(output, label + '.png'), scale: 'css' });
      if (text === 100 && [390, 1440].includes(width)) {
        await page.addScriptTag({ path: axe });
        const issues = await page.evaluate(async () => (await window.axe.run(document, { iframes: false }))
          .violations.map(rule => [rule.id, rule.nodes.map(n => n.target)]));
        assert.deepEqual(issues, [], label + ' axe');
      }
      await key('Tab');
      if (size[1] > 0) {
        await focused(body, true);
        await key('End');
        await page.waitForFunction(() => document.querySelector('.shortcuts-body').scrollTop > 0);
        const close = await dismiss.boundingBox();
        assert(close.y >= 0 && close.y + close.height <= height);
      } else await focused(dismiss, true);
      await key('Shift+Tab');
      await focused(dismiss, true);
      await key('Escape');
      await checkClosed(true);
      await key('?');
      await key('?');
      await checkClosed(true);
      await activate(help);
      await focused(dismiss, false);
      await activate(dismiss);
      await checkClosed(false);
    }
    if (width === 390) {
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      if (context.browser().browserType().name() === 'chromium') {
        await page.emulateMedia({ forcedColors: 'active' });
        await key('?');
        assert(await panel.locator('kbd').first().evaluate(el => {
          const s = getComputedStyle(el);
          return matchMedia('(forced-colors: active)').matches && s.borderStyle === 'solid' && s.borderColor !== s.backgroundColor;
        }));
        await page.screenshot({ path: resolve(output, 'shortcuts-contrast.png'), scale: 'css' });
        await key('Escape');
        await page.emulateMedia({ forcedColors: 'none' });
      }
      await checkDoubleTaps(page, help, dismiss, checkClosed);
    }
    await key('Escape');
    await gallery.waitFor({ state: 'hidden' });
    await key('?');
    assert(await panel.isHidden());
    assert.deepEqual(errors, []);
    await context.close();
    passed(`Shortcuts ${width}×${height}: toolbar, keyboard, pointer, gestures and focus at 100% and 200%`);
  }
  await checkModal({ setup, origin, passed, loaded });
  await checkEscapeFromTile({ setup, origin, passed });
}

// Unlike a direct link, a tile closes via an asynchronous Back. A script
// evaluation between presses can grant a fresh user activation in Chromium
// and hide the browser's non-cancelable second Escape.
async function checkEscapeFromTile({ setup, origin, passed }) {
  const { context, page, errors } = await setup({ reducedMotion: 'reduce' });
  const base = new URL('#pictures', origin).href;
  const tile = page.locator('[data-gallery-id="orca"]');
  await page.goto(base);
  for (const reload of [false, true]) {
    await tile.click();
    await page.locator('.gallery-stage img:not([hidden])').waitFor();
    if (reload) await page.reload();
    await page.keyboard.press('?');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForURL(base);
    await page.waitForFunction(() => !document.querySelector('#gallery').open && !document.documentElement.style.overflow);
    await focused(tile, true);
    assert.equal(await page.locator('.gallery-stage img').getAttribute('src'), null);
  }
  assert.deepEqual(errors, []);
  await context.close();
  passed('Shortcuts: two Escapes from a tile unlock the page and restore focus, also after reload');
}

async function checkDoubleTaps(page, help, dismiss, checkClosed) {
  const twice = async (target, between) => {
    const box = await target.boundingBox();
    const point = [box.x + box.width / 2, box.y + box.height / 2];
    if (page.context().browser().browserType().name() === 'chromium') {
      await tapSequence(page, point, 250, between);
    } else {
      await page.touchscreen.tap(...point);
      await between();
      await page.touchscreen.tap(...point);
    }
  };
  await twice(help, () => dismiss.waitFor());
  await focused(dismiss, false);
  await twice(dismiss, () => dismiss.waitFor({ state: 'hidden' }));
  await checkClosed(false);
  assert.equal(await page.locator('.gallery-stage.is-zoomed').count(), 0);
}

async function checkModal({ setup, origin, passed, loaded }) {
  const { context, page, errors } = await setup({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.goto(new URL('#pictures', origin).href);
  await page.locator('[data-gallery-id="great-white"]').press('Enter');
  await loaded(page);
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  const key = name => page.keyboard.press(name);
  const panel = page.locator('#gallery-shortcuts');
  const play = page.locator('.gallery-play');
  const help = page.locator('.gallery-help');
  const stage = page.locator('.gallery-stage');
  const url = page.url();
  for (const extra of [{ isComposing: true }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    await help.dispatchEvent('keydown', { key: '?', ...extra });
    assert(await panel.isHidden());
  }
  await key('p');
  assert.equal(await play.getAttribute('aria-pressed'), 'true');
  await page.clock.runFor(4999);
  await key('?');
  assert.equal(await play.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('.gallery-caption').getAttribute('aria-live'), 'polite');
  for (const k of ['p', 'c', '+', 'ArrowRight', 'End']) await key(k);
  await page.clock.runFor(10000);
  assert(await panel.isVisible());
  assert.equal(await play.getAttribute('aria-pressed'), 'false');
  assert.equal(await stage.evaluate(el => el.classList.contains('is-zoomed')), false);
  assert.equal(await page.locator('.gallery-count').textContent(), '1 / 12');
  assert.equal(page.url(), url);
  await key('Escape');
  await page.clock.runFor(10000);
  assert.equal(page.url(), url, 'Closing help must not resume the slideshow');
  await key('+');
  const picture = await stage.locator('img').boundingBox();
  await key('?');
  await panel.locator('kbd').first().click();
  assert(await panel.isVisible());
  await page.mouse.click(10, 200);
  assert(await panel.isHidden());
  assert.deepEqual(await stage.locator('img').boundingBox(), picture);
  await key('?');
  await page.goBack();
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  assert.equal(await panel.evaluate(el => el.open), false);
  await page.goForward();
  await loaded(page);
  assert.equal(await help.getAttribute('aria-expanded'), 'false');
  assert(await panel.isHidden());
  assert.deepEqual(errors, []);
  await context.close();
  passed('Shortcuts: guards, pause, modal isolation, backdrop, zoom and Back/Forward');
}
