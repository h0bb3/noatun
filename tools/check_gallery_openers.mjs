import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { routeLog } from './route_log.mjs';
import { tapSequence } from './double_tap.mjs';

const phone = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const desktop = { width: 1440, height: 1000 };

async function returned(page, link) {
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert(await link.evaluate(el => document.activeElement === el), 'Focus returns to the original link');
}

export async function checkGalleryOpeners({ setup, origin, output, passed, loaded }) {
  // A wrapped link's bounding rectangle can have empty space in the middle.
  const centre = el => {
    const box = el.getClientRects()[0];
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const color = locator => locator.evaluate(el => getComputedStyle(el).color);
  const tileStyle = locator => locator.evaluate(el => ({
    caption: getComputedStyle(el.querySelector('span')).color,
    outline: getComputedStyle(el.querySelector('img')).outlineStyle,
  }));
  const aboutIds = ['tholos', 'longship', 'manta', 'whale', 'orca', 'great-white', 'hammerheads'];
  for (const [section, id] of [...aboutIds.map(id => ['about', id]), ['pictures', 'longship']]) {
    const { context, page, errors } = await setup({ viewport: phone, hasTouch: true, isMobile: true,
      deviceScaleFactor: 2, reducedMotion: 'reduce' });
    const base = `${origin}/#${section}`;
    await page.goto(base);
    const link = page.locator(`[data-gallery-${section === 'about' ? 'open' : 'id'}="${id}"]`);
    if (section === 'about' && id !== 'longship') await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    // Keep part of the tile behind the nav. An unconditional scroll into
    // view would lose this exact position when we rotate back to portrait.
    if (section === 'pictures') await link.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 48));
    const saved = await page.evaluate(() => scrollY);
    await page.touchscreen.tap(...await link.evaluate(centre));
    await loaded(page);
    assert.equal(await page.evaluate(() => history.state?.noatunGallery?.opener),
      section === 'about' ? `about:${id}` : id);
    await page.locator('.gallery-next').tap();
    await loaded(page);
    const next = page.url();
    assert.notEqual(next, `${origin}/#image-${id}`);
    await page.setViewportSize(landscape);
    async function visible() {
      await returned(page, link);
      assert.equal(page.url(), base);
      const box = await link.boundingBox();
      const nav = await page.locator('.site-nav').boundingBox();
      assert(box.y >= nav.y + nav.height && box.y + box.height <= landscape.height,
        `${section} ${id} below the sticky nav after rotation: ${JSON.stringify(box)}`);
      return page.evaluate(() => scrollY);
    }
    await page.goBack();
    const adjusted = await visible();
    await page.goForward(); await loaded(page);
    await page.reload(); await loaded(page);
    assert.equal(page.url(), next);
    await page.locator('.gallery-close').tap();
    assert.equal(await visible(), adjusted, 'Reload keeps the original opener and layout');
    await page.goForward(); await loaded(page);
    await page.setViewportSize(phone);
    await page.keyboard.press('Escape');
    await returned(page, link);
    assert.equal(await page.evaluate(() => scrollY), saved, 'Rotating back restores the exact reading position');
    assert.deepEqual(errors, []);
    await context.close();
    passed(`${section}: ${id} visible after rotation, Next, Back, Forward and reloaded Close, exact scroll on return`);
  }

  for (const [viewport, scale, forcedColors] of [[desktop, 100, 'none'], [phone, 100, 'none'], [phone, 200, 'active']]) {
    const { context, page, errors } = await setup({ viewport, forcedColors, reducedMotion: 'reduce' });
    await page.goto(origin + '/#about');
    await page.evaluate(scale => { document.documentElement.style.fontSize = scale + '%'; }, scale);
    const fragments = el => [...el.getClientRects()].map(r => [r.x, r.y + scrollY, r.width, r.height]);
    assert.deepEqual(
      await page.locator('.story a[data-gallery-open]').evaluateAll(els => els.map(el => el.dataset.galleryOpen)),
      aboutIds, 'Expected all seven About gallery links in reading order');
    let wrappedCount = 0;
    for (const id of aboutIds) {
      const link = page.locator(`[data-gallery-open="${id}"]`);
      const before = await link.evaluate(fragments);
      await page.keyboard.press('Tab');
      assert(await link.evaluate(el => el.matches(':focus-visible')));
      await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await page.keyboard.press('Enter'); await loaded(page);
      assert.equal(page.url(), `${origin}/#image-${id}`);
      await page.keyboard.press('Escape'); await returned(page, link);
      assert.deepEqual(await link.evaluate(fragments), before, 'Focus must not reflow the text or resize the target');
      if (before.length > 1) wrappedCount++;
      assert(before.every(([, , width, height]) => width >= 24 && height >= 24),
        `About ${id} fragments must be >= 24x24px (no stranded single-letter article): ${JSON.stringify(before)}`);
      const gaps = await link.evaluate(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getClientRects();
        return [...el.getClientRects()].map((box, i) => ({
          left: text[i].left - box.left, right: box.right - text[i].right,
        }));
      });
      for (const { left, right } of gaps) {
        assert(left >= 2 && right >= 2, `About ${id} needs >= 2px padding per fragment: ${JSON.stringify(gaps)}`);
      }
      assert(await link.evaluate(el => {
        const s = getComputedStyle(el);
        return el.matches(':focus-visible') && s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2 &&
          parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset) <= 0;
      }), 'Visible keyboard ring inside the padded link, including in forced colours');
      if (['longship', 'whale', 'great-white'].includes(id)) {
        await page.screenshot({ path: resolve(output, `focus-${viewport.width}-${scale}-${id}.png`), scale: 'css' });
      }
    }
    if (scale === 200) assert(wrappedCount > 0, 'Exercise wrapped About links');
    assert.deepEqual(errors, []);
    await context.close();
    passed(`About: keyboard focus without moving the text at ${viewport.width}px, ${scale}%, forced colours ${forcedColors}`);
  }

  for (const [section, attr] of [['about', 'open'], ['pictures', 'id']]) {
    const { context, page, errors } = await setup({ viewport: desktop, reducedMotion: 'reduce', deviceScaleFactor: .7 });
    await page.goto(`${origin}/#${section}`);
    const link = page.locator(`[data-gallery-${attr}="longship"]`);
    await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const point = await link.evaluate(centre);
    const stage = page.locator('.gallery-stage');
    const zoomed = () => stage.evaluate(el => el.classList.contains('is-zoomed'));
    // Keep the stage empty for the second click, independent of decode speed.
    const { requests, record, requested } = routeLog('One viewer request on double-click');
    await page.route(origin + '/img/longship.webp', record, { times: 1 });
    await page.mouse.dblclick(...point);
    await requested(1);
    await requests[0].continue();
    await loaded(page);
    assert.equal(page.url(), origin + '/#image-longship');
    assert(!await zoomed());
    await page.mouse.click(10, 110); // First intentional click on the empty margin.
    await returned(page, link);

    // Now deliver the second press of the same sequence after decode.
    await page.mouse.click(...point); await loaded(page);
    assert(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).matches('.gallery-stage img'), point));
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    assert(!await zoomed());
    await page.mouse.click(...point);
    assert(await zoomed());
    await page.locator('.gallery-close').click(); await returned(page, link);

    // No blanket delay or skipped first click after a single opening press.
    await page.mouse.click(...point); await loaded(page);
    await page.mouse.click(...point);
    assert(await zoomed());
    await page.locator('.gallery-close').click(); await returned(page, link);
    await page.mouse.click(...point);
    await page.mouse.click(10, 110);
    await returned(page, link);
    await page.mouse.click(...point); await loaded(page);
    await page.locator('.gallery-next').click(); await loaded(page);
    assert.equal(page.url(), origin + '/#image-orca');
    assert.deepEqual(errors, []);
    await context.close();
    passed(`${section}: opener double-click over empty and loaded stage, first backdrop, zoom and Next clicks`);
  }

  {
    const { context, page, errors } = await setup({ viewport: desktop, reducedMotion: 'reduce' });
    const base = origin + '/#pictures';
    await page.goto(base);
    const status = page.locator('.site-nav a[href="#status"]');
    const inactive = await color(status);
    await status.hover();
    assert.notEqual(await color(status), inactive, 'Mouse hover still highlights menu links');
    const link = page.locator('[data-gallery-id="longship"]');
    await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const normal = await tileStyle(link);
    await link.hover();
    const hovered = await tileStyle(link);
    assert.notEqual(hovered.caption, normal.caption);
    assert.equal(hovered.outline, 'solid');
    const saved = await page.evaluate(() => scrollY);
    const margin = [720, 992];
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('a')?.dataset.galleryId,
      margin), 'shark', 'Reef shark underneath the empty bottom margin');
    await link.click(); await loaded(page);
    await page.mouse.click(...margin);
    await returned(page, link); // Finish the asynchronous Back before the second press.
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    assert.equal(page.url(), base);
    await returned(page, link);
    assert.equal(await page.evaluate(() => scrollY), saved);
    await page.goForward(); await loaded(page);
    assert.equal(page.url(), origin + '/#image-longship');
    await page.mouse.click(...margin); await returned(page, link);
    await page.mouse.click(...margin); // A new single click at the very same point.
    await loaded(page);
    assert.equal(page.url(), origin + '/#image-shark');
    assert.deepEqual(errors, []);
    await context.close();
    passed('Double-click closes without opening the tile underneath, Forward and immediate single click still work');
  }

  const mobile = { viewport: phone, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce' };
  {
    const { context, page, errors } = await setup(mobile);
    const base = origin + '/#pictures';
    await page.goto(base);
    const tile = page.locator('[data-gallery-id="hammerheads"]');
    await tile.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const saved = await page.evaluate(() => scrollY);
    // Both actions deliver a native cancel. Release Escape after focus has
    // left the dialog. Tap a different tile next so Chromium cannot reuse
    // the keyboard ring it just restored to the already focused link.
    for (const [link, escape] of [[tile, false], [tile, true], [page.locator('[data-gallery-id="longship"]'), false]]) {
      await link.tap(); await loaded(page);
      if (escape) await page.keyboard.down('Escape');
      else await page.locator('#gallery').evaluate(dialog => dialog.requestClose());
      await returned(page, link);
      if (escape) await page.keyboard.up('Escape');
      assert.equal(page.url(), base);
      assert.equal(await page.evaluate(() => scrollY), saved);
      assert.equal(await link.evaluate(el => el.matches(':focus-visible')), escape);
      assert.equal(await link.evaluate(el => getComputedStyle(el).outlineStyle), escape ? 'solid' : 'none');
    }
    assert.deepEqual(errors, []);
    await context.close();
    passed('Touch opening: Escape restores a ring, a later native cancel without a key does not');
  }

  for (const interval of [120, 250]) {
    const { context, page, errors } = await setup(mobile);
    const base = origin + '/#about';
    await page.goto(base);
    const link = page.locator('[data-gallery-open="whale"]');
    await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const saved = await page.evaluate(() => scrollY);
    const point = [360, 30];
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('a')?.hash, point), '#status');
    const status = page.locator('.site-nav a[href="#status"]');
    const inactive = await color(status);
    await page.touchscreen.tap(...await link.evaluate(centre)); await loaded(page);
    await tapSequence(page, point, interval, () => returned(page, link));
    assert.equal(page.url(), base);
    await returned(page, link);
    assert.equal(await page.evaluate(() => scrollY), saved);
    const current = page.locator('.site-nav a[aria-current="location"]');
    assert.equal(await current.getAttribute('href'), '#about');
    assert.notEqual(await color(current), inactive);
    assert.equal(await color(status), inactive, 'The second tap must not highlight Status underneath Close');
    await page.keyboard.press('Enter'); await loaded(page);
    await page.locator('.gallery-close').tap(); await returned(page, link);
    await page.locator('.site-nav a[href="#pictures"]').tap();
    assert.equal(page.url(), origin + '/#pictures');
    assert.deepEqual(errors, []);
    await context.close();
    passed(`Double-tap Close at ${interval}ms highlights only About, preserves focus and scroll, first new menu tap works`);
  }

  {
    const { context, page, errors } = await setup(mobile);
    await page.goto(origin + '/#pictures');
    const link = page.locator('[data-gallery-id="longship"]');
    await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const tile = page.locator('[data-gallery-id="great-white"]');
    const point = await tile.locator('img').evaluate(centre);
    const normal = await tileStyle(tile);
    await link.tap(); await loaded(page);
    assert(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).matches('.gallery-stage'), point));
    await tapSequence(page, point, 120, () => returned(page, link));
    await returned(page, link);
    assert.deepEqual(await tileStyle(tile), normal, 'No sticky caption or outline on the tile underneath');
    assert.deepEqual(errors, []);
    await context.close();
    passed('Double-tapping the gallery margin leaves the underlying tile unhighlighted');
  }

  for (const [attr, id, y, interval, target] of [
    ['open', 'whale', 200, 120, '.gallery-stage'],
    ['id', 'longship', 700, 250, '.gallery-stage'],
    ['open', 'longship', 380, 250, '.gallery-stage img'],
    ['id', 'longship', 544, 120, '.gallery-next'],
    ['id', 'longship', 798, 120, '.gallery-strip button'],
  ]) {
    const { context, page, errors } = await setup(mobile);
    await page.goto(origin + (attr === 'open' ? '/#about' : '/#pictures'));
    const link = page.locator(`[data-gallery-${attr}="${id}"]`);
    const [middle, top] = await link.evaluate(centre);
    const x = target === '.gallery-next' ? 350 : middle;
    await page.evaluate(dy => scrollBy(0, dy), top - y);
    await tapSequence(page, [x, y], interval, async () => {
      await loaded(page);
      assert(await page.evaluate(([x, y, target]) => {
        const hit = document.elementFromPoint(x, y);
        return (hit.closest('button') || hit).matches(target);
      }, [x, y, target]));
    });
    assert.equal(page.url(), origin + '/#image-' + id);
    assert(await page.locator('.gallery-close').evaluate(el => el === document.activeElement));
    assert.equal(await page.locator('.gallery-stage.is-zoomed').count(), 0);
    await page.touchscreen.tap(190, 180); await returned(page, link);
    await page.touchscreen.tap(x, y); await loaded(page);
    await page.touchscreen.tap(190, 420);
    assert.equal(await page.locator('.gallery-stage.is-zoomed').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
    passed(`Double-tap ${attr === 'open' ? 'About' : 'tile'} ${id} at ${interval}ms over ${target} keeps the picture fitted, single taps close and zoom`);
  }

  {
    const { context, page, errors } = await setup(mobile);
    await page.goto(origin + '/#pictures');
    const link = page.locator('[data-gallery-id="great-white"]');
    await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await tapSequence(page, await link.evaluate(centre), 250, async () => {
      await loaded(page);
      await page.locator('.gallery-picker select').selectOption('orca');
      await loaded(page);
    });
    assert.equal(page.url(), origin + '/#image-orca');
    assert.equal(await page.locator('.gallery-stage.is-zoomed').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
    passed('Choosing another picture ends the opening gesture even when the browser counts a second tap');
  }
}
