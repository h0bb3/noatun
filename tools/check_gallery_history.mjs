// Run by npm test, using the same browser and server as the original gallery suites.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { routeLog } from './route_log.mjs';
import { denyClipboard } from './recovery_fixtures.mjs';

// Measure before any interaction can scroll the focused tile into view.
export async function checkSharedTile(page, id) {
  const box = await page.locator(`[data-gallery-id="${id}"]`).evaluate(link => {
    const { top, bottom, height } = link.getBoundingClientRect();
    const nav = document.querySelector('.site-nav').getBoundingClientRect().bottom;
    return { top: top - nav, bottom: innerHeight - bottom, height, available: innerHeight - nav };
  });
  const fits = box.height + 16 <= box.available;
  assert(box.top >= 7 && (fits ? box.bottom >= 7 : box.top <= 9),
    `Show ${id} below the sticky nav with room for its focus ring: ${JSON.stringify(box)}`);
}

// Exercise the real history budget. Advancing a page clock cannot advance
// WebKit's own ten-second window.
export async function checkRapidHistory({ setup, origin, passed, loaded, closed }) {
  for (const direct of [false, true]) {
    const { context, page, errors } = await setup({ reducedMotion: 'reduce' });
    const base = new URL('?gallery-test', origin).href;
    const pictures = base + '#pictures';
    const image = id => base + '#image-' + id;
    await page.addInitScript(denyClipboard);
    if (direct) {
      await page.goto(origin + '/#about');
      await page.goto(image('great-white'));
    } else {
      await page.goto(pictures);
      await page.locator('[data-gallery-id="great-white"]').click();
    }
    await loaded(page);
    const entry = () => page.evaluate(() => [history.length, history.state]);
    const original = await entry();
    const scroll = await page.evaluate(() => scrollY);
    assert(await page.locator('.gallery-close').evaluate(el => el === document.activeElement));
    await page.evaluate(() => {
      window.choices = [];
      window.fragmentChanges = 0;
      window.addEventListener('hashchange', () => window.fragmentChanges++);
      window.addEventListener('keydown', event => {
        if (event.key === 'ArrowRight') window.choices.push(document.querySelector('.gallery-picker select').selectedIndex);
      });
    });
    for (let i = 0; i < 110; i++) {
      if (i) await page.waitForTimeout(35);
      await page.keyboard.down('ArrowRight');
    }
    await page.keyboard.up('ArrowRight');
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.choices), Array.from({ length: 110 }, (_, i) => (i + 1) % 12));
    async function longship() {
      await page.waitForURL(image('longship'));
      await loaded(page);
      assert.equal(await page.locator('.gallery-stage img').evaluate(img => img.src), new URL('img/longship.webp', base).href);
      assert.equal(await page.locator('.gallery-picker select').inputValue(), 'longship');
      assert.equal(await page.locator('.gallery-description').textContent(),
        await page.locator('[data-gallery-id="longship"] span').textContent());
      assert.deepEqual(await entry(), original);
    }
    await longship();
    assert.equal(await page.evaluate(() => window.fragmentChanges), 0, 'Ordinary repeats should stay below the history limit');
    await page.locator('.gallery-copy').click();
    await page.locator('#gallery-link-value').waitFor();
    assert.equal(await page.evaluate(() => window.deniedCopy), image('longship'));
    assert.equal(await page.locator('#gallery-link-value').inputValue(), image('longship'));
    await page.goBack();
    if (direct) await page.waitForURL(origin + '/#about');
    else {
      await closed(page, 0);
      assert.equal(page.url(), pictures);
      assert.equal(await page.evaluate(() => scrollY), scroll);
    }
    await page.goForward();
    await longship();
    if (!direct) {
      // Traverse from inside a burst, before keyup or the scheduled
      // replacement. Forward must recover the picture the visitor saw.
      const oldHash = await page.evaluate(() => {
        const next = document.querySelector('.gallery-next');
        for (let i = 0; i < 11; i++) next.click();
        const hash = location.hash;
        history.back();
        return hash;
      });
      assert.notEqual(oldHash, '#image-hammerheads');
      await closed(page, 0);
      // WebKit may collect the JS wrapper while the entry is in Forward history.
      await page.requestGC();
      await page.waitForTimeout(350);
      assert.equal(page.url(), pictures);
      await page.goForward();
      await page.waitForURL(image('hammerheads'));
      await loaded(page);
      assert.equal(await page.locator('.gallery-picker select').inputValue(), 'hammerheads');
      assert.deepEqual(await entry(), original);
    }
    await page.locator('.gallery-close').click();
    await closed(page, direct ? 2 : 0);
    assert.equal(page.url(), direct ? base : pictures);
    if (direct) await checkSharedTile(page, 'longship');
    else assert.equal(await page.evaluate(() => scrollY), scroll);
    assert.deepEqual(errors, []);
    await context.close();
    passed(`110 ArrowRight presses from ${direct ? 'direct link' : 'thumbnail'}: every choice, link, Back, Forward and Close`);
  }
}

export async function checkGalleryHistory({ setup, origin, root, output, passed, loaded, closed }) {
  const ids = ['great-white', 'hammerheads', 'longship', 'orca', 'shark', 'whale',
    'manta', 'reef', 'statue', 'tholos', 'submarine', 'night'];
  const aboutLinks = [
    ['tholos', 'sunken temples'],
    ['longship', 'Viking longship'],
    ['manta', 'mantas'],
    ['whale', 'a humpback with her calf'],
    ['orca', 'a pod of orcas'],
    ['great-white', 'a solitary great white'],
    ['hammerheads', 'a school of hammerheads'],
  ];
  const aboutLink = (page, name) => page.locator('.story').getByRole('link', { name, exact: true });
  const url = id => `${origin}/#image-${id}`;
  async function selected(page, id) {
    await page.waitForURL(url(id));
    await loaded(page);
    assert.equal(await page.locator('.gallery-picker select').inputValue(), id);
    assert.equal(await page.locator('.gallery-stage img').evaluate(img => new URL(img.src).pathname), `/img/${id}.webp`);
    assert.equal(await page.locator('.gallery-stage img').getAttribute('alt'),
      await page.locator(`[data-gallery-id="${id}"] img`).getAttribute('alt'));
    assert.equal(await page.locator('.gallery-description').textContent(),
      await page.locator(`[data-gallery-id="${id}"] span`).textContent());
  }
  for (const [name, viewport, touch] of [
    ['desktop', { width: 1440, height: 1000 }, false],
    ['phone', { width: 390, height: 844 }, true],
    ['landscape', { width: 844, height: 390 }, true],
  ]) {
    const options = { viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 };
    async function activate(locator) { if (touch) await locator.tap(); else await locator.press('Enter'); }
    // Cold visits with motion allowed. Count both encodes from before navigation,
    // including cancelled loads and requests from the document before a reload.
    async function visit(hash, noDialog = false) {
      const { context, page, errors } = await setup({ ...options, reducedMotion: 'no-preference' });
      if (noDialog) await page.addInitScript(() => { HTMLDialogElement.prototype.showModal = undefined; });
      await page.clock.install();
      const films = [];
      page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path.endsWith('.mp4')) films.push(path);
      });
      await page.goto(origin + '/' + hash);
      const film = touch ? '/img/hero-540.mp4' : '/img/hero.mp4';
      async function quiet(count = 0) {
        await page.waitForFunction(() => document.querySelector('.hero > img').naturalWidth === 1600);
        // Run past the poster fallback, idle callback and playback deadline.
        await page.clock.fastForward(11000);
        await page.clock.fastForward(16000);
        assert(await page.locator('#hero-video').evaluate(v => v.paused && !v.querySelector('source[src]')));
        assert.equal(await page.locator('.hero').getAttribute('data-playback'), 'poster');
        assert.deepEqual(films, Array(count).fill(film));
      }
      async function playing(count = 1) {
        await page.waitForFunction(() => document.querySelector('.hero').dataset.playback === 'playing');
        assert.deepEqual(films, Array(count).fill(film));
      }
      async function finish() {
        assert.deepEqual(errors, []);
        await context.close();
      }
      return { page, quiet, playing, finish };
    }
    {
      const { page, quiet, playing, finish } = await visit('#image-shark');
      await selected(page, 'shark'); await quiet();
      await page.route(origin + '/img/whale.webp',
        route => route.fulfill({ contentType: 'image/webp', body: 'Invalid image' }), { times: 1 });
      await activate(page.locator('.gallery-next'));
      await page.locator('.gallery-retry').waitFor();
      await quiet();
      await activate(page.locator('.gallery-retry'));
      await selected(page, 'whale'); await quiet();
      // Reproduce a fast poster but a late gallery script. Waiting only for
      // an open dialog in a hero script that can execute first would race.
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await page.route(origin + '/gallery-history.js', async route => {
        await gate; await route.continue();
      }, { times: 1 });
      await page.reload({ waitUntil: 'commit' });
      await page.waitForFunction(() => document.readyState === 'interactive');
      await page.clock.fastForward(11000); await page.clock.fastForward(1500);
      release();
      await selected(page, 'whale'); await quiet();
      await activate(page.locator('.gallery-close')); await closed(page, ids.indexOf('whale'));
      await checkSharedTile(page, 'whale'); await quiet();
      await page.evaluate(() => window.scrollTo(0, 0));
      await playing();
      // Open over a playing hero without scrolling to a thumbnail first.
      await page.waitForFunction(() => document.querySelector('#hero-video').currentTime > 0.5);
      const time = await page.evaluate(() => {
        const position = document.querySelector('#hero-video').currentTime;
        location.hash = 'image-shark';
        return position;
      });
      await selected(page, 'shark'); await quiet(1);
      // Pages honours Chromium's bytes=0- request. The budget server's plain
      // 200 has a zero seekable range at loadedmetadata, so emulate Pages here.
      await page.route(/\.mp4\?/, async route => {
        const response = await route.fetch();
        const size = Number(response.headers()['content-length']);
        await route.fulfill({ response, status: 206, headers: {
          ...response.headers(), 'accept-ranges': 'bytes', 'content-range': `bytes 0-${size - 1}/${size}`,
        } });
      });
      await page.goBack(); await closed(page, ids.indexOf('shark')); await playing(2);
      assert(await page.locator('#hero-video').evaluate((v, time) => v.currentTime >= time, time), 'Resume at saved time');
      await page.goForward(); await selected(page, 'shark'); await quiet(2);
      await page.keyboard.press('Escape'); await closed(page, ids.indexOf('shark'));
      await checkSharedTile(page, 'shark'); await quiet(2);
      await page.evaluate(() => window.scrollTo(0, 0));
      await playing(3);
      await finish();
      passed(`${name}: direct link, retry, reload and Close stay quiet, Back and scrolling to the hero resume playback`);
    }
    {
      const { page, quiet, playing, finish } = await visit('#pictures');
      const link = page.locator('[data-gallery-id="shark"]');
      await link.scrollIntoViewIfNeeded();
      const y = await page.evaluate(() => scrollY);
      await activate(link); await selected(page, 'shark');
      await page.reload(); await selected(page, 'shark'); await quiet();
      await activate(page.locator('.gallery-close')); await closed(page, ids.indexOf('shark'));
      assert.equal(await page.evaluate(() => scrollY), y);
      await quiet();
      await page.evaluate(() => window.scrollTo(0, 0));
      await playing(); await finish();
      passed(`${name}: closing a reloaded thumbnail restores scroll and leaves the offscreen hero idle`);
    }
    for (const [hash, noDialog] of [['', false], ['#image-missing', false], ['#image-shark', true]]) {
      const { page, playing, finish } = await visit(hash, noDialog);
      await playing();
      assert.equal(page.url(), origin + '/' + hash);
      assert(await page.locator('#gallery').isHidden());
      await finish();
      passed(`${name}: normal hero on ${hash || 'home'}${noDialog ? ' without dialog support' : ''}`);
    }
    {
      const { context, page, errors } = await setup({ ...options, reducedMotion: 'reduce' });
      await context.route(`${origin}/outside`, route => route.fulfill({contentType: 'text/html', body: '<p>Previous document</p>'}));
      await page.goto(`${origin}/outside`); // A direct link must never close back to this document.
      await page.goto(url('orca')); await selected(page, 'orca');
      const length = await page.evaluate(() => history.length);
      await page.reload(); await selected(page, 'orca');
      await activate(page.locator('.gallery-next')); await selected(page, 'shark');
      await activate(page.locator('.gallery-close')); await closed(page, ids.indexOf('shark'));
      assert.equal(page.url(), `${origin}/`);
      assert.equal(await page.evaluate(() => history.length), length);
      await checkSharedTile(page, 'shark');
      if (touch) {
        // Direct shared link closed via downward swipe keeps history length and centres the tile without a ring.
        await page.goto(url('whale')); await selected(page, 'whale');
        const swipeLength = await page.evaluate(() => history.length);
        const cdp = await context.newCDPSession(page);
        const pic = await page.locator('.gallery-stage img').boundingBox();
        const x = pic.x + pic.width / 2, y = pic.y + pic.height / 2;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
        for (let i = 1; i <= 6; i++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + i * 18, id: 0 }] });
          await page.evaluate(() => new Promise(requestAnimationFrame));
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await closed(page, ids.indexOf('whale'));
        assert.equal(page.url(), `${origin}/`);
        assert.equal(await page.evaluate(() => history.length), swipeLength);
        assert.equal(await page.locator('[data-gallery-id="whale"]').evaluate(el => el.matches(':focus-visible')), false);
        await checkSharedTile(page, 'whale');
      }
      if (!touch) {
        const scroll = await page.evaluate(() => scrollY);
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement.dataset.galleryId), 'whale');
        assert.equal(await page.evaluate(() => scrollY), scroll, 'Tab continues in the visible row');
      }
      for (const id of ids) {
        await page.goto(url(id)); await selected(page, id);
      }
      await page.keyboard.press('Escape');
      await page.waitForURL(`${origin}/`);
      await closed(page, ids.indexOf('night'));
      await checkSharedTile(page, 'night');
      assert(await page.locator('#hero-video').evaluate(video => !video.querySelector('source').hasAttribute('src')));
      for (const hash of ['#film', '#image-missing', '#image-%E0%A4%A']) {
        await page.goto(`${origin}/${hash}`);
        assert.equal(await page.locator('#gallery').evaluate(el => el.open), false);
        assert.equal(page.url(), `${origin}/${hash}`);
      }
      assert.deepEqual(errors, []);
      await context.close();
      passed(`${name}: shared Orcas link closes at Reef shark, all direct links, Escape, unknown fragments, reduced motion`);
    }
    {
      const { context, page, errors } = await setup({ ...options, reducedMotion: 'reduce' });
      const about = `${origin}/#about`;
      await page.goto(about);
      const order = await page.locator('.shots a').evaluateAll(links => links.map(link => link.dataset.galleryId));
      assert.equal(order.length, 12);
      assert.equal(await page.locator('[data-gallery-id]').count(), order.length);
      for (const [id, label] of aboutLinks) {
        const link = aboutLink(page, label);
        const next = order[(order.indexOf(id) + 1) % order.length];
        assert.equal(await link.getAttribute('aria-haspopup'), 'dialog');
        // Read partway down the text. Returning to the heading alone would lose the place.
        const scroll = await link.evaluate(el => {
          el.scrollIntoView({block: 'center'});
          return [scrollX, scrollY];
        });
        async function backInText() {
          await page.waitForURL(about);
          await page.locator('#gallery').waitFor({state: 'hidden'});
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          assert(await link.evaluate(el => document.activeElement === el), `Focus on ${label}`);
          assert.deepEqual(await page.evaluate(() => [scrollX, scrollY]), scroll, `Reading position at ${label}`);
        }
        await activate(link); await selected(page, id);
        assert.equal(await page.evaluate(() => history.state?.noatunGallery?.opener), `about:${id}`);
        assert.deepEqual(await page.locator('.gallery-picker option').evaluateAll(options =>
          options.map(option => option.value)), order);
        await activate(page.locator('.gallery-next')); await selected(page, next);
        await page.goBack(); await backInText();
        await page.goForward(); await selected(page, next);
        await page.keyboard.press('Escape'); await backInText();
        await page.goForward(); await selected(page, next);
        await page.reload(); await selected(page, next);
        await activate(page.locator('.gallery-close')); await backInText();
      }
      if (!touch) {
        const [tab] = await Promise.all([
          context.waitForEvent('page'),
          aboutLink(page, 'Viking longship').click({modifiers: ['ControlOrMeta']}),
        ]);
        await tab.waitForURL(`${origin}/img/longship.webp`);
        assert.equal(page.url(), about);
        assert(await page.locator('#gallery').isHidden());
        await tab.close();
        passed('desktop: modified About click opens the WebP in a new tab');
      }
      assert.deepEqual(errors, []);
      await context.close();
      passed(`${name}: all seven About links, twelve choices, original text focus and scroll after Back/Forward, Escape and reloaded Close`);
    }
    {
      const { context, page, errors } = await setup({ ...options, javaScriptEnabled: false });
      for (const [id, label] of aboutLinks) {
        await page.goto(`${origin}/#about`);
        await activate(aboutLink(page, label));
        await page.waitForURL(`${origin}/img/${id}.webp`);
      }
      assert.deepEqual(errors, []);
      await context.close();
      passed(`${name}: About links open the delivery WebPs without JavaScript`);
    }
    {
      const { context, page, errors } = await setup(options);
      await page.goto(origin);
      await page.waitForFunction(() => !document.querySelector('#hero-video').paused);
      await page.getByRole('button', { name: 'Pause background video' }).press('Enter');
      await page.evaluate(() => history.replaceState({other: 'preserved'}, '', '#film'));
      const opener = page.locator('.shots a').nth(2);
      await opener.scrollIntoViewIfNeeded();
      const scroll = await page.evaluate(() => window.scrollY);
      const length = await page.evaluate(() => history.length);
      await activate(opener); await selected(page, 'longship');
      const { range, ...entry } = await page.evaluate(() => history.state.noatunGallery);
      assert(range.length === 2 && range.every(Number.isFinite));
      assert.deepEqual(entry, {
        version: 1, base: `${origin}/#film`, opener: 'longship', scroll: [0, scroll],
      });
      assert.equal(await page.evaluate(() => history.length), length + 1);
      await activate(page.locator('.gallery-next')); await selected(page, 'orca');
      await activate(page.locator('.gallery-next')); await selected(page, 'shark');
      assert.equal(await page.evaluate(() => history.length), length + 1);
      await page.goBack(); await closed(page, 2);
      await page.waitForURL(`${origin}/#film`);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => window.scrollY), scroll);
      assert.deepEqual(await page.evaluate(() => history.state), {other: 'preserved'});
      await page.goForward(); await selected(page, 'shark');
      await page.keyboard.press('Escape'); await closed(page, 2);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert(await page.locator('#hero-video').evaluate(video => video.paused));
      await page.goForward(); await selected(page, 'shark');
      await page.reload(); await selected(page, 'shark');
      await activate(page.locator('.gallery-close')); await closed(page, 2);
      assert.equal(page.url(), `${origin}/#film`);
      // A new unrelated anchor while open must close without rewriting that URL.
      await activate(opener); await selected(page, 'longship');
      await page.evaluate(() => { location.hash = 'film'; });
      await page.waitForFunction(() => !document.querySelector('#gallery').open);
      assert.equal(page.url(), `${origin}/#film`);
      assert.deepEqual(errors, []);
      await context.close();
      passed(`${name}: one history step, replace on navigation, Back/Forward, Escape/Close, reload, focus/scroll and hero pause`);
    }
    {
      const { context, page, errors } = await setup({ ...options, reducedMotion: 'reduce' });
      await page.clock.install();
      await page.addInitScript(() => {
        window.copyCalls = 0;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async text => { window.copyCalls++; window.copiedText = text; },
        }});
      });
      await page.goto(url('great-white')); await selected(page, 'great-white');
      const copyButton = page.locator('.gallery-copy');
      const copyStatus = page.locator('.gallery-copy-status');
      const toolbarBoxes = () => page.locator('.gallery-toolbar :is(select, button)').evaluateAll(controls =>
        controls.filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().toJSON()));
      assert.equal(await copyButton.getAttribute('aria-label'), 'Copy image link');
      assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
      assert.equal(await copyButton.getAttribute('aria-keyshortcuts'), 'C');
      assert.equal(await copyStatus.getAttribute('role'), 'status');
      assert.equal(await copyStatus.textContent(), '');
      const beforeToolbar = await toolbarBoxes();
      const beforePicture = await page.locator('.gallery-stage img').boundingBox();
      await page.clock.pauseAt(Date.now());
      await activate(copyButton);
      await page.getByRole('button', { name: 'Link copied', exact: true }).waitFor();
      assert.equal(await copyButton.getAttribute('title'), 'Link copied');
      assert.equal(await copyButton.getAttribute('aria-keyshortcuts'), 'C');
      assert.equal(await copyStatus.textContent(), 'Link copied');
      assert(await copyStatus.isVisible());
      const badge = await copyStatus.boundingBox();
      const toolbarRect = await page.locator('.gallery-toolbar').boundingBox();
      assert(badge.width > 20 && badge.height > 16 && badge.x >= 0 && badge.y >= toolbarRect.y + toolbarRect.height &&
        badge.x + badge.width <= viewport.width && badge.y + badge.height <= viewport.height,
        `${name}: copy badge must sit below toolbar inside viewport: ${JSON.stringify({ badge, toolbarRect, viewport })}`);
      assert.deepEqual(await toolbarBoxes(), beforeToolbar, `${name}: copy feedback must not shift toolbar controls`);
      assert.deepEqual(await page.locator('.gallery-stage img').boundingBox(), beforePicture,
        `${name}: copy feedback must not move the picture`);
      assert.equal(await page.evaluate(() => window.copiedText), url('great-white'));
      // Clicking or tapping the confirmation pill must not close the viewer or fit a zoomed picture.
      if (touch) await copyStatus.tap(); else await copyStatus.click();
      assert(await page.locator('#gallery').evaluate(el => el.open), `${name}: clicking the copy pill must not close the viewer`);
      await page.screenshot({ path: resolve(output, `${name}-gallery-copied.png`), scale: 'css' });
      // Confirmation stays for ~2.5 s, restarts on repeat copy, then resets cleanly.
      await page.clock.runFor(2400);
      assert.equal(await copyButton.getAttribute('aria-label'), 'Link copied');
      assert.equal(await copyStatus.textContent(), 'Link copied');
      await activate(copyButton);
      await page.clock.runFor(2400);
      assert.equal(await copyButton.getAttribute('aria-label'), 'Link copied');
      assert.equal(await copyStatus.textContent(), 'Link copied');
      await page.clock.runFor(200);
      assert.equal(await copyButton.getAttribute('aria-label'), 'Copy image link');
      assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
      assert.equal(await copyStatus.textContent(), '');
      assert(await copyButton.evaluate(el => !el.classList.contains('is-copied')));
      assert.deepEqual(await toolbarBoxes(), beforeToolbar);
      assert.deepEqual(await page.locator('.gallery-stage img').boundingBox(), beforePicture);
      // C shortcut copies current link (ignoring modifiers, repeat and select/input focus) and works while zoomed.
      await page.locator('.gallery-stage').focus();
      const beforeShortcutCalls = await page.evaluate(() => window.copyCalls);
      await page.keyboard.press('c');
      await page.getByRole('button', { name: 'Link copied', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.copyCalls), beforeShortcutCalls + 1);
      assert.equal(await page.evaluate(() => window.copiedText), url('great-white'));
      assert.equal(await copyStatus.textContent(), 'Link copied');
      assert(await page.locator('.gallery-stage').evaluate(el => document.activeElement === el));
      assert.deepEqual(await toolbarBoxes(), beforeToolbar);
      assert.deepEqual(await page.locator('.gallery-stage img').boundingBox(), beforePicture);
      // Key repeat and modified C presses must be ignored.
      await page.locator('.gallery-stage').evaluate(el => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true, repeat: true }));
      });
      await page.keyboard.press('Control+c');
      await page.keyboard.press('Meta+c');
      await page.keyboard.press('Alt+c');
      assert.equal(await page.evaluate(() => window.copyCalls), beforeShortcutCalls + 1);
      await page.clock.runFor(2600);
      assert.equal(await copyStatus.textContent(), '');
      assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
      // Focus inside the picture picker must ignore C.
      const picker = page.getByRole('combobox', { name: 'Choose picture', exact: true });
      await picker.focus();
      await page.keyboard.press('c');
      assert.equal(await page.evaluate(() => window.copyCalls), beforeShortcutCalls + 1);
      assert.equal(await copyStatus.textContent(), '');
      // Tapping/clicking the copy pill or pressing Shift+C while zoomed must keep zoom intact.
      await page.locator('.gallery-zoom-in').click();
      assert(await page.locator('.gallery-stage').evaluate(el => el.classList.contains('is-zoomed')));
      await page.locator('.gallery-stage').focus();
      await page.keyboard.press('Shift+C');
      assert.equal(await page.evaluate(() => window.copyCalls), beforeShortcutCalls + 2);
      assert.equal(await copyStatus.textContent(), 'Link copied');
      assert(await page.locator('.gallery-stage').evaluate(el => el.classList.contains('is-zoomed')));
      assert(await page.locator('.gallery-stage').evaluate(el => document.activeElement === el));
      if (touch) await copyStatus.tap(); else await copyStatus.click();
      assert(await page.locator('#gallery').evaluate(el => el.open));
      assert(await page.locator('.gallery-stage').evaluate(el => el.classList.contains('is-zoomed')),
        `${name}: clicking the copy pill while zoomed must not fit the picture`);
      await page.keyboard.press('0');
      assert(await page.locator('.gallery-stage').evaluate(el => !el.classList.contains('is-zoomed')));
      // Navigating before the timer expires clears feedback immediately.
      await activate(copyButton);
      assert.equal(await copyStatus.textContent(), 'Link copied');
      await page.clock.resume();
      await picker.selectOption({ label: 'Night dive' }); await selected(page, 'night');
      assert.equal(await copyButton.getAttribute('aria-label'), 'Copy image link');
      assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
      assert.equal(await copyStatus.textContent(), '');
      await activate(page.getByRole('button', { name: 'Copy image link', exact: true }));
      assert.equal(await page.evaluate(() => window.copiedText), url('night'));
      await picker.selectOption('great-white'); await selected(page, 'great-white');
      await page.clock.runFor(3000);
      assert.equal(await copyStatus.textContent(), '');
      await page.evaluate(denyClipboard);
      await page.locator('.gallery-close').focus();
      await page.keyboard.press('c');
      const input = page.locator('#gallery-link-value');
      assert(await input.isVisible());
      assert.equal(await copyStatus.textContent(), '');
      assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
      assert.equal(await input.inputValue(), url('great-white'));
      assert(await input.evaluate(el => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length));
      await page.evaluate(() => { window.deniedCopy = null; });
      await page.keyboard.press('c');
      await page.keyboard.press('Control+c');
      assert.equal(await page.evaluate(() => window.deniedCopy), null, 'C in the manual link field must not re-run copy');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('End');
      await page.keyboard.press('Home');
      assert.equal(page.url(), url('great-white'), 'Arrow, Home and End in the manual link must not navigate');
      const box = await input.boundingBox();
      assert(box.y >= 0 && box.y + box.height <= viewport.height);
      for (const button of await page.locator('#gallery button:visible').all()) {
        const bounds = await button.boundingBox();
        assert(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height && bounds.height >= 44);
      }
      await page.screenshot({path: resolve(output, `${name}-gallery-copy-fallback.png`)});
      await activate(page.locator('.gallery-next')); await selected(page, 'hammerheads');
      assert(await input.isHidden());
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', {value: undefined, configurable: true}); });
      await activate(copyButton);
      assert.equal(await input.inputValue(), url('hammerheads'));
      // A delayed clipboard resolution or denial belongs only to its own selected image/opening.
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: () => new Promise((resolve, reject) => { window.resolveCopy = resolve; window.rejectCopy = reject; }),
      }, configurable: true}); });
      await activate(copyButton);
      await activate(page.locator('.gallery-next')); await selected(page, 'longship');
      await page.evaluate(() => window.rejectCopy(new Error('Late denial')));
      assert(await input.isHidden());
      assert.equal(await copyButton.getAttribute('aria-label'), 'Copy image link');
      assert.equal(await copyButton.getAttribute('title'), 'Copy image link (C)');
      assert.equal(await copyStatus.textContent(), '');
      assert(await copyButton.evaluate(el => !el.classList.contains('is-copied')));
      await activate(copyButton);
      await activate(page.locator('.gallery-next')); await selected(page, 'orca');
      await page.evaluate(() => window.resolveCopy());
      assert.equal(await copyButton.getAttribute('aria-label'), 'Copy image link');
      assert.equal(await copyStatus.textContent(), '');
      assert(await copyButton.evaluate(el => !el.classList.contains('is-copied')));
      // Pressing C after closing the gallery must not trigger clipboard write.
      await page.evaluate(() => {
        window.closedCopyCalls = 0;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async () => { window.closedCopyCalls++; },
        }});
      });
      await page.keyboard.press('Escape');
      await closed(page, ids.indexOf('orca'));
      await page.keyboard.press('c');
      assert.equal(await page.evaluate(() => window.closedCopyCalls), 0);
      assert.deepEqual(errors, []);
      await context.close();
      passed(`${name}: clipboard confirmation, C shortcut, auto-reset, stable layout, manual fallback, stale copy isolation`);
    }
    for (const choice of name === 'landscape' ? ['list'] : ['list', 'strip']) {
      // Keep every thumbnail at 640w, so even a short-lived request for
      // an intermediate picture would be visible in the request log.
      const { context, page, errors } = await setup({ ...options, reducedMotion: 'reduce', deviceScaleFactor: touch ? 1 : 0.7 });
      const large = [];
      page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path.endsWith('.webp') && !path.endsWith('-640.webp')) large.push(path);
      });
      await page.goto(origin + '/#pictures');
      const opener = page.locator('.shots a').first();
      await opener.scrollIntoViewIfNeeded();
      const scroll = await page.evaluate(() => scrollY);
      assert(scroll > 0);
      const sizes = () => page.locator('.shots img').evaluateAll(images => images.map(img => img.sizes));
      const originalSizes = await sizes();
      const length = await page.evaluate(() => history.length);
      await activate(opener); await selected(page, 'great-white');
      if (choice === 'strip') await activate(page.getByRole('button', { name: 'Night dive', exact: true }));
      else await page.getByRole('combobox', { name: 'Choose picture' }).selectOption({ label: 'Night dive' });
      await selected(page, 'night');
      assert.equal(await page.evaluate(() => scrollY), scroll);
      assert.equal(await page.locator('.gallery-description').textContent(), 'Night dive');
      assert.equal(await page.locator('.gallery-count').textContent(), '12 / 12');
      assert.equal(await page.locator('.gallery-position').textContent(), 'Image 12 of 12: ');
      assert.equal(await page.evaluate(() => history.length), length + 1);
      await page.goBack(); await closed(page, 0);
      assert.equal(page.url(), origin + '/#pictures');
      assert.equal(await page.evaluate(() => scrollY), scroll);
      assert.deepEqual(await sizes(), originalSizes);
      assert.deepEqual(large, ['/img/great-white.webp', '/img/night.webp']);
      await page.goForward(); await selected(page, 'night');
      assert.equal(await page.locator('.gallery-strip [aria-current]').getAttribute('aria-label'), 'Night dive');
      await activate(page.locator('.gallery-close')); await closed(page, 0);
      assert.equal(await page.evaluate(() => scrollY), scroll);
      assert.deepEqual(errors, []);
      await context.close();
      passed(`${name}: first to last by ${choice}, only two full-size requests, Back restores thumbnail and scroll, Forward restores choice`);
    }
    {
      // As in the recovery suite, keep even the 856px tile on the 640w
      // candidate while holding every full-size viewer request.
      const { context, page, errors } = await setup({ ...options, reducedMotion: 'reduce', deviceScaleFactor: touch ? 1 : 0.7 });
      await page.clock.install();
      const { requests, record, requested } = routeLog('No neighbour preload or duplicate popstate/hashchange request');
      await context.route(/\/img\/[^/]+\.webp(?:\?.*)?$/, route => {
        if (new URL(route.request().url()).pathname.endsWith('-640.webp')) return route.continue();
        record(route);
      });
      async function respond(n, status = 200) {
        const path = new URL(requests[n].request().url()).pathname;
        await requests[n].fulfill(status === 200 ? {path: resolve(root, path.slice(1)), contentType: 'image/webp'} : {status, body: 'Missing'});
      }
      await page.goto(origin);
      await activate(page.locator('.shots a').first()); await requested(1);
      await activate(page.locator('.gallery-next')); await requested(2);
      assert.equal(page.url(), url('hammerheads'));
      await respond(1, 404);
      await page.locator('.gallery-retry').waitFor({state: 'visible'});
      const length = await page.evaluate(() => history.length);
      await activate(page.locator('.gallery-retry')); await requested(3);
      await respond(2); await selected(page, 'hammerheads');
      assert.equal(await page.evaluate(() => history.length), length);
      await activate(page.locator('.gallery-next')); await requested(4);
      await page.clock.fastForward(16000);
      await page.locator('.gallery-retry').waitFor({state: 'visible'});
      assert.equal(page.url(), url('longship'));
      await page.goBack(); await closed(page, 0);
      await page.goForward(); await requested(5);
      await respond(4); await selected(page, 'longship');
      await respond(0); await respond(3);
      await page.clock.fastForward(16000);
      await selected(page, 'longship');
      assert.deepEqual(requests.map(r => new URL(r.request().url()).pathname), [
        '/img/great-white.webp', '/img/hammerheads.webp', '/img/hammerheads.webp', '/img/longship.webp', '/img/longship.webp',
      ]);
      assert(new URL(requests[2].request().url()).searchParams.has('gallery-retry'));
      assert.deepEqual(errors.filter(error => !/Failed to load resource:.*404/.test(error)), []);
      await context.close();
      passed(`${name}: history during pending loads, 404/retry, timeout, late replies and exact request counts`);
    }
  }
}
