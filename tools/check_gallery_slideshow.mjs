import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { missingImage } from './recovery_fixtures.mjs';

// The slideshow with a paused browser clock. Image requests stay real.
export async function checkSlideshow({ setup, origin, output, passed, loaded }) {
  for (const [width, height, text] of [[1440, 900, 100], [390, 844, 100], [844, 390, 100], [360, 640, 200], [320, 568, 100], [320, 390, 200]]) {
    const touch = width < 1000;
    const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
      deviceScaleFactor: touch ? 2 : 1 });
    await page.clock.install();
    await page.goto(new URL('#image-night', origin).href);
    if (text !== 100) await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, text);
    await loaded(page);
    await page.clock.pauseAt(new Date(Date.now() + 60000));
    const play = page.getByRole('button', { name: 'Slideshow', exact: true });
    const live = page.locator('.gallery-caption');
    const count = page.locator('.gallery-count');
    const press = locator => touch ? locator.tap() : locator.click();
    async function at(number) {
      await page.waitForFunction(value => document.querySelector('.gallery-count').textContent === value, `${number} / 12`);
    }
    async function playing(expected) {
      assert.equal(await play.getAttribute('aria-pressed'), String(expected));
      assert.equal(await play.getAttribute('title'), expected ? 'Pause slideshow (P)' : 'Play slideshow (P)');
      assert.equal(await live.getAttribute('aria-live'), expected ? 'off' : 'polite');
    }
    // A picture stays for five seconds on screen, then the next one.
    async function next(number) {
      await page.clock.runFor(5000);
      await at(number);
      await loaded(page);
    }
    async function still() {
      const before = await count.textContent();
      await page.clock.runFor(30000);
      assert.equal(await count.textContent(), before);
      await playing(false);
    }
    assert.equal(await play.getAttribute('aria-keyshortcuts'), 'P');
    await still(); // Never starts by itself.

    const toolbar = await page.locator('.gallery-toolbar').evaluate(el => ({
      scroll: el.scrollWidth, width: el.clientWidth,
      boxes: [...el.querySelectorAll('select, button')].filter(item => item.getClientRects().length)
        .map(item => item.getBoundingClientRect().toJSON()),
    }));
    assert(toolbar.scroll <= toolbar.width, `No sideways scroll at ${width}px, ${text}%`);
    for (const [index, box] of toolbar.boxes.entries()) {
      assert(box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= width, JSON.stringify(box));
      for (const other of toolbar.boxes.slice(index + 1)) {
        assert(box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top,
          `Controls overlap at ${width}px, ${text}%: ${JSON.stringify([box, other])}`);
      }
    }
    const boxes = () => page.locator('.gallery-nav, .gallery-play').evaluateAll(items =>
      items.map(item => item.getBoundingClientRect().toJSON()));
    const controls = await boxes();
    const history = await page.evaluate(() => window.history.length);
    // WebKit does not focus a button on a mouse click.
    if (touch) await press(play); else await play.press('Space');
    await playing(true);
    await page.screenshot({ path: resolve(output, `slideshow-${width}-${text}.png`), scale: 'css' });
    await page.clock.runFor(4999);
    assert.equal(await count.textContent(), '12 / 12');
    await page.clock.runFor(1);
    await at(1); // Wraps from the last picture to the first.
    await loaded(page);
    await page.waitForURL(new URL('#image-great-white', origin).href);
    await playing(true);
    assert.deepEqual(await boxes(), controls, 'The arrows and the button stay put');
    assert.equal(await page.evaluate(() => window.history.length), history);
    assert(await play.evaluate(el => el === document.activeElement) || touch);

    // A slow picture is waited for and then gets its full five seconds.
    let arrived, release;
    const request = new Promise(done => { arrived = done; });
    const held = new Promise(done => { release = done; });
    await page.route('**/img/hammerheads.webp', async route => {
      arrived();
      await held;
      await route.continue();
    }, { times: 1 });
    await page.clock.runFor(5000);
    await request;
    await at(2);
    await page.clock.runFor(10000);
    assert.equal(await count.textContent(), '2 / 12', 'Never skip a picture that is still loading');
    release();
    await loaded(page);
    await page.clock.runFor(4999);
    assert.equal(await count.textContent(), '2 / 12');
    await page.clock.runFor(1);
    await at(3);
    await loaded(page);

    // Keyboard toggle, without repeats, modifiers or IME composition.
    await page.keyboard.press('p');
    await playing(false);
    await still();
    for (const extra of [{ isComposing: true }, { repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      await page.locator('.gallery-close').dispatchEvent('keydown', { key: 'p', ...extra });
      await playing(false);
    }
    await page.keyboard.press('Shift+P');
    await playing(true);
    await press(play);
    await playing(false);

    const start = async () => { await press(play); await playing(true); };
    const interruptions = {
      'Next button': () => press(page.locator('.gallery-next')),
      'Previous button': () => press(page.locator('.gallery-prev')),
      'arrow key': () => page.keyboard.press('ArrowRight'),
      'picker choice': () => page.locator('.gallery-picker select').selectOption('orca'),
      'opening the picker': () => page.locator('.gallery-picker select').dispatchEvent('pointerdown', { pointerType: 'mouse' }),
      'zoom key': () => page.keyboard.press('+'),
      'picture press': () => press(page.locator('.gallery-stage img')),
      'copy link': () => page.keyboard.press('c'),
      'hidden tab': () => page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      }),
      'browser pinch': () => page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'scale', { configurable: true, get: () => 2 });
        window.visualViewport.dispatchEvent(new Event('resize'));
        delete window.visualViewport.scale;
      }),
    };
    if (height > 520) interruptions.thumbnail = () => press(page.locator('.gallery-strip button:not([aria-current])').first());
    for (const [name, interrupt] of Object.entries(interruptions)) {
      await loaded(page);
      await start();
      await interrupt();
      assert.equal(await play.getAttribute('aria-pressed'), 'false', `${name} must pause at ${width}px`);
      await loaded(page);
      await still();
    }

    // An automatic change leaves keyboard focus where the visitor put it.
    await loaded(page);
    await start();
    const zoomIn = page.locator('.gallery-zoom-in');
    await zoomIn.focus();
    const number = Number((await count.textContent()).split(' ')[0]);
    await next(number % 12 + 1);
    assert(await zoomIn.evaluate(el => el === document.activeElement), 'Focus must stay on Zoom in');
    await playing(true);
    await press(play);
    if (height > 520) {
      // The thumbnail row moves focus along with the picture, so it pauses.
      await start();
      await page.locator('.gallery-strip [aria-current]').focus();
      await playing(false);
      await still();
    }

    // Starting from a zoomed picture shows the whole of it first.
    await page.keyboard.press('0');
    await page.keyboard.press('+');
    await start();
    assert.equal(await page.locator('.gallery-stage.is-zoomed').count(), 0);
    await playing(true);

    // Closing stops it, and the next opening starts paused.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#gallery').open);
    await page.clock.runFor(30000);
    assert.equal(await page.evaluate(() => document.querySelector('#gallery').open), false);
    const tile = page.locator('.shots a').first();
    await press(tile);
    await loaded(page);
    await still();

    assert.deepEqual(errors, []);
    await context.close();
    passed(`Slideshow ${width}×${height}, ${text}%: play, five seconds, wrap, slow and failed pictures, pauses and layout`);
  }
  await checkFailedSlide({ setup, origin, passed, loaded });
  await checkSameEntrySlide({ setup, origin, passed, loaded });
}

// Back between two entries that show the same picture pauses too.
async function checkSameEntrySlide({ setup, origin, passed, loaded }) {
  const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 } });
  await page.clock.install();
  await page.goto(origin);
  await page.locator('.shots a[data-gallery-id="hammerheads"]').click();
  await loaded(page);
  await page.evaluate(() => { location.hash = 'image-great-white'; });
  await page.waitForFunction(() => document.querySelector('.gallery-count').textContent === '1 / 12');
  await loaded(page);
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  const play = page.locator('.gallery-play');
  await play.click();
  await page.clock.runFor(5000);
  await page.waitForURL(new URL('#image-hammerheads', origin).href);
  await loaded(page);
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('.gallery-play').getAttribute('aria-pressed') === 'false');
  await page.clock.runFor(30000);
  assert.equal(await page.locator('.gallery-count').textContent(), '2 / 12');
  assert.equal(new URL(page.url()).hash, '#image-hammerheads');
  assert.deepEqual(errors, []);
  await context.close();
  passed('Slideshow: Back between entries with the same picture pauses');
}

// A failed picture pauses. Play asks for it again before moving on. A fresh
// document, so that the failing picture is in no image cache.
async function checkFailedSlide({ setup, origin, passed, loaded }) {
  const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 } });
  await page.clock.install();
  let failed = 0;
  await page.route('**/img/hammerheads.webp*', route => failed++ ? route.continue() : route.fulfill(missingImage));
  await page.goto(new URL('#image-great-white', origin).href);
  await loaded(page);
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  const play = page.locator('.gallery-play');
  await play.click();
  await page.clock.runFor(5000);
  await page.locator('.gallery-retry').waitFor();
  assert.equal(await play.getAttribute('aria-pressed'), 'false');
  await page.clock.runFor(30000);
  assert.equal(await page.locator('.gallery-count').textContent(), '2 / 12');
  await play.click();
  await loaded(page);
  assert.equal(await play.getAttribute('aria-pressed'), 'true');
  await page.clock.runFor(5000);
  await page.waitForFunction(() => document.querySelector('.gallery-count').textContent === '3 / 12');
  assert.deepEqual(errors.filter(error => !/Failed to load resource:.*404/.test(error)), []);
  await context.close();
  passed('Slideshow: a failed picture pauses, and Play retries it');
}
