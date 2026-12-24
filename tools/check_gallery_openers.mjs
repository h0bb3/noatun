import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { routeLog } from './route_log.mjs';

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
  for (const [section, id] of [['about', 'longship'], ['about', 'whale'], ['pictures', 'longship']]) {
    const { context, page, errors } = await setup({ viewport: phone, hasTouch: true, isMobile: true,
      deviceScaleFactor: 2, reducedMotion: 'reduce' });
    const base = `${origin}/#${section}`;
    await page.goto(base);
    const link = page.locator(`[data-gallery-${section === 'about' ? 'open' : 'id'}="${id}"]`);
    if (id === 'whale') await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
    // Keep part of the tile behind the nav. An unconditional scroll into
    // view would lose this exact position when we rotate back to portrait.
    if (section === 'pictures') await link.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 48));
    const saved = await page.evaluate(() => scrollY);
    await page.touchscreen.tap(...await link.evaluate(centre));
    await loaded(page);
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
    for (const id of ['longship', 'whale']) {
      const link = page.locator(`[data-gallery-open="${id}"]`);
      const before = await link.evaluate(fragments);
      await page.keyboard.press('Tab');
      assert(await link.evaluate(el => el.matches(':focus-visible')));
      await link.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await page.keyboard.press('Enter'); await loaded(page);
      await page.keyboard.press('Escape'); await returned(page, link);
      assert.deepEqual(await link.evaluate(fragments), before, 'Focus must not reflow the text or resize the target');
      if (id === 'whale' && scale === 200) assert(before.length > 1, 'Exercise a wrapped link');
      assert(before.every(([, , , height]) => height >= 24));
      assert(await link.evaluate(el => {
        const s = getComputedStyle(el);
        return el.matches(':focus-visible') && s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2 &&
          parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset) <= 0;
      }), 'Visible keyboard ring inside the padded link, including in forced colours');
      await page.screenshot({ path: resolve(output, `focus-${viewport.width}-${scale}-${id}.png`), scale: 'css' });
    }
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
}
