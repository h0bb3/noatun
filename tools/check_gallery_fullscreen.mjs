import assert from 'node:assert/strict';
import { resolve } from 'node:path';

// A headless window keeps its size in fullscreen. Resize the viewport by
// hand where the test needs what a real window does.
const fullscreen = page => page.evaluate(() => document.fullscreenElement === document.querySelector('.gallery-shell'));
async function settled(page, on) {
  await page.waitForFunction(on => !!document.fullscreenElement === on &&
    document.querySelector('.gallery-fullscreen').getAttribute('aria-pressed') === String(on), on);
  assert.equal(await page.locator('.gallery-fullscreen').getAttribute('title'), on ? 'Exit fullscreen (F)' : 'Fullscreen (F)');
  assert.equal(await page.locator('.gallery-fullscreen').getAttribute('aria-label'), 'Fullscreen');
  if (!await page.locator('.gallery-fullscreen').isVisible()) return;
  // Exactly one of the two icons shows.
  assert.deepEqual(await page.locator('.gallery-fullscreen svg').evaluateAll(icons => icons.map(el => getComputedStyle(el).display !== 'none')), [!on, on]);
}

export async function checkFullscreen({ setup, origin, output, passed, loaded }) {
  await checkToolbar({ setup, origin, output, passed, loaded });
  await checkToggle({ setup, origin, output, passed, loaded });
  await checkClose({ setup, origin, passed, loaded });
  await checkRefusal({ setup, origin, passed, loaded });
}

async function checkToolbar({ setup, origin, output, passed, loaded }) {
  const { context, page, errors } = await setup({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await page.goto(new URL('#image-orca', origin).href);
  await loaded(page);
  const button = page.locator('.gallery-fullscreen');
  const layout = () => page.locator('.gallery-toolbar').evaluate(el => ({ overflow: el.scrollWidth - el.clientWidth,
    boxes: [...el.querySelectorAll('.gallery-picker, button')].filter(c => c.getClientRects().length)
      .map(c => { const b = c.getBoundingClientRect(); return [c.className, b.x, b.y, b.width, b.height]; }) }));
  for (const text of [100, 200]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, text);
    const first = text === 100 ? 644 : 932;
    for (const width of [320, 360, 390, 414, 480, 600, first - 1, first, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const label = `${width}px, ${text}% text`;
      const now = await layout();
      assert.equal(await button.isVisible(), width >= first, label);
      assert.equal(now.overflow, 0, label);
      let right = 0;
      for (const [name, x, , w, h] of now.boxes) {
        assert(w >= 44 && h >= 44 && x >= right && x + w <= width, label + ' ' + name);
        right = x + w;
      }
      if (width < first) {
        // The same boxes as without the button in the document at all.
        await button.evaluate(el => { el.hidden = true; });
        assert.deepEqual(await layout(), now, label + ' must keep its toolbar');
        await button.evaluate(el => { el.hidden = false; });
      }
      if (width === first) await page.screenshot({ path: resolve(output, `fullscreen-toolbar-${width}-${text}.png`), scale: 'css' });
    }
  }
  assert.deepEqual(errors, []);
  await context.close();
  passed('Fullscreen: button from 644px (932px at 200% text), unchanged narrower toolbars');
}

async function checkToggle({ setup, origin, output, passed, loaded }) {
  const { context, page, errors } = await setup({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const key = name => page.keyboard.press(name);
  await page.goto(new URL('#image-orca', origin).href);
  await loaded(page);
  const url = page.url();
  const button = page.getByRole('button', { name: 'Fullscreen', exact: true });
  const help = page.locator('.gallery-help');
  const panel = page.locator('#gallery-shortcuts');
  assert.equal(await button.getAttribute('aria-keyshortcuts'), 'F');
  await settled(page, false);
  await button.click();
  await settled(page, true);
  // The viewer, not the page behind it, is what fills the screen.
  assert(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2) === document.querySelector('.gallery-stage img')));
  await page.screenshot({ path: resolve(output, 'fullscreen-on.png'), scale: 'css' });
  // Leaving without our button, as a browser's own control does.
  await page.evaluate(() => document.exitFullscreen());
  await settled(page, false);
  await key('f');
  await settled(page, true);
  await key('Shift+F');
  await settled(page, false);

  for (const extra of [{ isComposing: true }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    await help.dispatchEvent('keydown', { key: 'f', ...extra });
  }
  await page.locator('.gallery-picker select').dispatchEvent('keydown', { key: 'f' });
  await key('?');
  assert.deepEqual(await panel.locator('.shortcuts-fullscreen').allTextContents(), ['F', 'Fullscreen']);
  assert(await panel.locator('dd.shortcuts-fullscreen').isVisible());
  await key('f');
  await page.waitForTimeout(100);
  assert.equal(await fullscreen(page), false, 'Guards and open help must stop F');
  await key('Escape');

  // The slideshow goes on through both changes. Help opens above fullscreen.
  await key('p');
  await key('f');
  await settled(page, true);
  await key('f');
  await settled(page, false);
  assert.equal(await page.locator('.gallery-play').getAttribute('aria-pressed'), 'true');
  await key('p');
  await key('f');
  await settled(page, true);
  await key('?');
  assert(await panel.locator('kbd').first().evaluate(el => {
    const box = el.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el;
  }));
  await key('?'); // A real browser spends Escape on fullscreen, with help still open.
  assert(await panel.isHidden());
  assert.equal(await fullscreen(page), true);

  // One press of Escape leaves fullscreen, however long it is held.
  await page.keyboard.down('Escape');
  await settled(page, false);
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  assert(await page.locator('#gallery').isVisible());
  assert.equal(page.url(), url);

  // Larger text or a smaller window can hide the button that has focus.
  await page.setViewportSize({ width: 800, height: 900 });
  await button.focus();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.waitForFunction(() => document.activeElement === document.querySelector('.gallery-stage'));
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await page.setViewportSize({ width: 1440, height: 900 });
  await button.focus();
  await key('Enter');
  await settled(page, true);
  await page.setViewportSize({ width: 500, height: 800 });
  await page.waitForFunction(() => document.activeElement === document.querySelector('.gallery-stage'));
  await key('f');
  await settled(page, false);
  await key('Escape');
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await key('f');
  await page.waitForTimeout(100);
  assert.equal(await fullscreen(page), false, 'F belongs to the open viewer');
  assert.deepEqual(errors, []);
  await context.close();
  passed('Fullscreen: button, F, change events, guards, slideshow, help, held Escape and focus');
}

// Hold the next request until grant(), then wait for the viewer to undo it.
function holdGrant(page) {
  return page.evaluate(() => {
    const real = Element.prototype.requestFullscreen;
    window.changes = [];
    document.addEventListener('fullscreenchange', () => window.changes.push(!!document.fullscreenElement));
    Element.prototype.requestFullscreen = function () {
      Element.prototype.requestFullscreen = real;
      return new Promise(done => { window.grant = () => done(real.call(this)); });
    };
  });
}
async function grant(page) {
  await page.evaluate(() => window.grant());
  await page.waitForFunction(() => window.changes.length > 1 && !window.changes.at(-1));
}

async function checkClose({ setup, origin, passed, loaded }) {
  const small = { width: 1000, height: 700 }, large = { width: 1440, height: 1100 };
  const { context, page, errors } = await setup({ viewport: small, reducedMotion: 'reduce' });
  const base = new URL('#pictures', origin).href;
  await page.goto(base);
  const tile = page.locator('.shots a[data-gallery-id="night"]');
  await tile.scrollIntoViewIfNeeded();
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.shots img')].map(img => img.decode().catch(() => {}))));
  const state = () => page.evaluate(() => ({ scroll: scrollY, open: document.querySelector('#gallery').open,
    overflow: document.documentElement.style.overflow, focus: document.activeElement.dataset.galleryId }));
  const before = { scroll: await page.evaluate(() => scrollY), open: false, overflow: '', focus: 'night' };
  const ways = {
    'Close': () => page.locator('.gallery-close').click(),
    'Escape twice': async () => {
      await page.keyboard.press('Escape');
      await settled(page, false);
      await page.setViewportSize(small);
      await page.keyboard.press('Escape');
    },
    'browser Back': () => page.evaluate(() => history.back()),
    'Close before fullscreen is granted': async () => {
      await holdGrant(page);
      await page.keyboard.press('f');
      await page.locator('.gallery-close').click();
      await page.waitForURL(base);
      await page.locator('#gallery').waitFor({ state: 'hidden' });
      await grant(page);
    },
  };
  for (const [name, close] of Object.entries(ways)) {
    await tile.click();
    await loaded(page);
    if (!name.includes('before')) {
      await page.keyboard.press('f');
      await settled(page, true);
      await page.setViewportSize(large);
    }
    await close();
    await page.waitForURL(base);
    await settled(page, false);
    await page.setViewportSize(small); // The window shrinks after the change event.
    // WebKit drops focus while it leaves. The change event brings it back.
    await page.waitForFunction(y => scrollY === y && document.activeElement.dataset.galleryId === 'night', before.scroll).catch(() => {});
    assert.deepEqual(await state(), before, name);
    // Nothing pulls the page back once the visitor scrolls.
    await page.mouse.move(500, 300); // Close was outside the smaller window.
    await page.mouse.wheel(0, -200);
    await page.waitForFunction(y => scrollY === y - 200, before.scroll);
    await page.setViewportSize({ width: small.width, height: small.height + 10 });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    // Scroll anchoring may follow the taller opening by those 10px.
    assert(await page.evaluate(() => scrollY) < before.scroll - 150, name + ': later scrolling is the visitor’s');
    await page.setViewportSize(small);
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(y => scrollY === y, before.scroll);
  }
  // A late grant belongs to the opening that asked for it.
  await tile.click();
  await loaded(page);
  await holdGrant(page);
  await page.keyboard.press('f');
  await page.locator('.gallery-close').click();
  await page.waitForURL(base);
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await page.goForward();
  await loaded(page);
  await grant(page);
  await settled(page, false);
  assert(await page.locator('#gallery').isVisible());

  // Its refusal must not cancel a newer request either.
  await page.evaluate(() => {
    const real = Element.prototype.requestFullscreen;
    window.held = [];
    Element.prototype.requestFullscreen = function () {
      return new Promise((done, refuse) => window.held.push({ grant: () => done(real.call(this)), refuse }));
    };
  });
  await page.keyboard.press('f');
  await page.locator('.gallery-close').click();
  await page.waitForURL(base);
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await page.goForward();
  await loaded(page);
  await page.keyboard.press('f');
  await page.evaluate(async () => {
    window.held[0].refuse(new TypeError('No'));
    await new Promise(done => setTimeout(done));
    window.held[1].grant();
  });
  await settled(page, true);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settled(page, true);

  // Going further back must win over the delayed return to the tile.
  await page.goto(new URL('#film', origin).href);
  await page.reload(); // Drop the held requests.
  await page.locator('.site-nav a[href="#pictures"]').click();
  await tile.click();
  await loaded(page);
  await page.keyboard.press('f');
  await settled(page, true);
  await page.evaluate(() => history.back());
  await page.waitForURL(base);
  await page.locator('#gallery').waitFor({ state: 'hidden' });
  await settled(page, false);
  await page.evaluate(() => {
    // The window can also shrink between popstate and hashchange.
    window.scrollTo = () => { window.pulled = true; };
    addEventListener('popstate', () => dispatchEvent(new Event('resize')), { once: true });
    history.back();
  });
  await page.waitForURL(new URL('#film', origin).href);
  await settled(page, false);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.setViewportSize({ width: small.width, height: small.height + 10 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert(await page.evaluate(y => scrollY < y - 500, before.scroll), 'The film stays in view');
  assert.equal(await page.evaluate(() => window.pulled), undefined, 'Nothing may scroll for the old opening');
  assert.deepEqual(errors, []);
  await context.close();
  passed('Fullscreen: Close, Escape, Back and an early Close leave it and restore scroll and focus');
}

async function checkRefusal({ setup, origin, passed, loaded }) {
  for (const supported of [true, false]) {
    const { context, page, errors } = await setup({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await page.addInitScript(supported => {
      window.requests = 0;
      Element.prototype.requestFullscreen = () => { window.requests++; return Promise.reject(new TypeError('No')); };
      if (!supported) for (const name of ['fullscreenEnabled', 'webkitFullscreenEnabled']) {
        Object.defineProperty(Document.prototype, name, { get: () => false });
      }
    }, supported);
    await page.goto(new URL('#image-orca', origin).href);
    await loaded(page);
    await page.keyboard.press('f');
    if (supported) await page.locator('.gallery-fullscreen').click();
    else assert(await page.locator('.gallery-fullscreen').isHidden());
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.requests), supported ? 2 : 0);
    assert.equal(await page.locator('.gallery-fullscreen').getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('?');
    assert.equal(await page.locator('dd.shortcuts-fullscreen').isVisible(), supported);
    assert.deepEqual(errors, []);
    await context.close();
  }
  passed('Fullscreen: refused requests stay quiet; without support there is no button, key or help row');
}
