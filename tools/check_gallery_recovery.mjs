// Network failures and late replies use real image requests with a controlled browser clock.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routeLog } from './route_log.mjs';
import { missingImage } from './recovery_fixtures.mjs';
import { tapSequence } from './double_tap.mjs';

export async function checkGalleryRecovery({ setup, origin, root, output, passed, loaded, closed }) {
  for (const [name, viewport, touch] of [
    ['desktop', { width: 1440, height: 1000 }, false],
    ['phone', { width: 390, height: 844 }, true],
    ['landscape', { width: 844, height: 390 }, true],
  ]) {
    async function prepare({ missingThumbnail, hasTouch = touch } = {}) {
      // Isolate viewer requests. A featured tile is 856 CSS px at desktop,
      // so DPR 1 there would request the same file before the dialog opens.
      const { context, page, errors } = await setup({ viewport, hasTouch, isMobile: touch, deviceScaleFactor: touch ? 1 : 0.7 });
      await page.clock.install();
      const { requests, record, requested } = routeLog('Only the requested delivery images may be fetched');
      const thumbnails = [];
      await context.route(/\/img\/[^/]+\.webp(?:\?.*)?$/, route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('-640.webp')) {
          thumbnails.push(path);
          return path === missingThumbnail ? route.fulfill(missingImage) : route.continue();
        }
        record(route); // Deliberately pending until the scenario supplies a response.
      });
      await page.goto(origin);
      await page.waitForFunction(() => !document.querySelector('#hero-video').paused);
      await page.getByRole('button', { name: 'Pause background video' }).press('Enter');
      const shots = await page.locator('.shots a').evaluateAll(links => links.map(link => ({
        path: new URL(link.href).pathname, alt: link.querySelector('img').alt,
        caption: link.querySelector('span').textContent, small: `/img/${link.dataset.galleryId}-640.webp`,
      })));
      // Settle lazy loads first so that even one extra thumbnail request is observable.
      for (const img of await page.locator('.shots img').all()) await img.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.querySelectorAll('.shots img')].every(img => img.complete));
      const expectedThumbnails = shots.map(shot => shot.small).sort();
      assert.deepEqual(thumbnails.slice().sort(), expectedThumbnails);
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      const picker = page.getByRole('combobox', { name: 'Choose picture', exact: true });
      const stage = page.locator('.gallery-stage');
      const preview = stage.locator('canvas');
      async function activate(locator) { if (hasTouch) await locator.tap(); else await locator.press('Enter'); }
      // The picture shortcut still works as soon as the full image is ready.
      async function zoom() {
        if (hasTouch) await page.locator('.gallery-stage img').tap(); else await stage.press('Enter');
        assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
      }
      async function respond(request, failure) {
        if (failure) return requests[request].fulfill(failure);
        const path = new URL(requests[request].request().url()).pathname;
        await requests[request].fulfill({ path: resolve(root, path.slice(1)), contentType: 'image/webp' });
      }
      async function metadata(index) {
        assert.equal(await page.locator('.gallery-stage img').getAttribute('alt'), shots[index].alt);
        assert.equal(await page.locator('.gallery-description').textContent(), shots[index].caption);
        assert.equal(await page.locator('.gallery-strip [aria-current]').getAttribute('aria-label'), shots[index].caption);
        assert.equal(await page.locator('.gallery-count').textContent(), `${index + 1} / 12`);
        assert.equal(await picker.evaluate(el => el.selectedIndex), index);
        assert.equal(await page.locator('.gallery-position').textContent(), `Image ${index + 1} of 12: `);
      }
      async function visible(index, zoomed = false) {
        await loaded(page);
        await metadata(index);
        assert.equal(await preview.count(), 0);
        const img = page.locator('.gallery-stage img');
        assert(await img.isVisible());
        assert.equal(new URL(await img.getAttribute('src')).pathname, shots[index].path);
        assert.equal(await stage.getAttribute('aria-busy'), 'false');
        assert(await page.locator('.gallery-status').isHidden());
        assert.equal(await page.locator('.gallery-status').textContent(), '');
        assert(await retry.isHidden());
        assert(await page.locator('.gallery-zoom').isVisible());
        assert.equal(await stage.evaluate(el => el.classList.contains('is-zoomed')), zoomed);
        // Check decoded pixels, not just src/alt: a stale visible bitmap must fail too.
        const base64 = (await readFile(resolve(root, shots[index].path.slice(1)))).toString('base64');
        assert(await img.evaluate(async (image, base64) => {
          const expected = new Image();
          expected.src = `data:image/webp;base64,${base64}`;
          await expected.decode();
          const pixels = source => {
            const canvas = document.createElement('canvas');
            canvas.width = 64; canvas.height = 36;
            canvas.getContext('2d').drawImage(source, 0, 0, 64, 36);
            return canvas.toDataURL();
          };
          return pixels(image) === pixels(expected);
        }, base64), 'The visible bitmap must match the selected delivery image');
      }
      async function failed(index, message) {
        await page.waitForFunction(() => !document.querySelector('.gallery-retry').hidden);
        await metadata(index);
        const status = await page.locator('.gallery-status').textContent();
        assert.match(status, message);
        assert(await page.locator('.gallery-status').isVisible());
        assert(await page.locator('.gallery-stage img').isHidden());
        assert.equal(await page.locator('.gallery-stage img').getAttribute('src'), null);
        assert.equal(await stage.getAttribute('aria-busy'), 'false');
        assert.equal(await stage.evaluate(el => el.classList.contains('is-zoomed')), false);
        assert(await retry.isVisible());
        assert(await page.locator('.gallery-zoom').isHidden());
        for (const button of await page.locator('#gallery button:visible').all()) {
          const box = await button.boundingBox();
          assert(box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y + box.height <= viewport.height + 1);
        }
        if (shots[index].small === missingThumbnail) {
          assert.equal(await page.locator('.gallery-strip [aria-current]').textContent(), String(index + 1).padStart(2, '0'));
          assert.equal(await preview.count(), 0);
          assert.equal(status, 'This image could not load. Try again or choose another picture.');
          return;
        }
        assert.match(status, /Showing a preview/);
        assert.doesNotMatch(await stage.getAttribute('aria-label'), /zoom/i);
        assert(await preview.and(page.getByRole('img', { name: shots[index].alt, exact: true })).isVisible());
        assert(await preview.evaluate((canvas, index) => {
          const thumbnail = document.querySelectorAll('.shots img')[index];
          const expected = document.createElement('canvas');
          expected.width = 640; expected.height = 360;
          expected.getContext('2d').drawImage(thumbnail, 0, 0, 640, 360);
          return canvas.width === 640 && canvas.height === 360 && canvas.toDataURL() === expected.toDataURL();
        }, index), 'The preview must match all pixels of the selected thumbnail');
      }
      async function loading() {
        assert(await page.locator('.gallery-zoom').isHidden());
        assert.equal(await preview.count(), 0);
        assert.equal(await page.locator('.gallery-status').textContent(), 'Loading image…');
        assert.equal(await stage.getAttribute('aria-busy'), 'true');
        assert(await retry.isHidden());
      }
      async function open(index = 0) {
        const link = page.locator('.shots a').nth(index);
        await link.scrollIntoViewIfNeeded();
        const scroll = await page.evaluate(() => window.scrollY);
        await activate(link);
        return scroll;
      }
      async function finish(index, scroll, expected404 = false) {
        await page.keyboard.press('Escape');
        await closed(page, index);
        assert.equal(await preview.count(), 0);
        assert.equal(await page.evaluate(() => window.scrollY), scroll);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.clock.fastForward(16000);
        assert(await page.locator('#hero-video').evaluate(video => video.paused));
        assert(await page.getByRole('button', { name: 'Play background video' }).isVisible());
        assert.deepEqual(thumbnails.slice().sort(), expectedThumbnails, 'No thumbnail may be fetched again');
        assert.deepEqual(errors.filter(error => !expected404 || !/Failed to load resource:.*404/.test(error)), []);
        await context.close();
      }
      return { context, page, requests, retry, picker, stage, preview, activate, zoom, requested, respond, visible, failed, loading, open, finish };
    }

    {
      const t = await prepare();
      const scroll = await t.open(); await t.requested(1);
      await t.page.clock.fastForward(12000);
      await t.loading();
      await t.page.clock.fastForward(4000);
      await t.failed(0, /taking too long/);
      await t.page.clock.fastForward(30000);
      assert.equal(t.requests.length, 1, 'Timeout must not cause automatic retries');
      await t.page.screenshot({ path: resolve(output, `${name}-gallery-timeout.png`) });
      await t.activate(t.retry); await t.requested(2);
      await t.loading();
      assert(await t.stage.evaluate(el => document.activeElement === el));
      assert(new URL(t.requests[1].request().url()).searchParams.has('gallery-retry'));
      await t.respond(1); await t.visible(0);
      await t.zoom();
      await t.respond(0); // Old timed-out reply arrives after retry success and zoom.
      await t.page.clock.fastForward(16000);
      await t.visible(0, true);
      assert.equal(t.requests.length, 2);
      await t.finish(0, scroll);
      passed(`${name}: stalled request times out, explicit retry succeeds, late reply preserves zoom and hero pause`);
    }

    {
      const t = await prepare();
      const scroll = await t.open(1); await t.requested(1);
      await t.respond(0, missingImage); await t.failed(1, /could not load/);
      await t.page.clock.fastForward(30000);
      assert.equal(t.requests.length, 1, '404 must not cause automatic retries');
      const box = await t.preview.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (touch) await t.page.touchscreen.tap(x, y); else await t.page.mouse.click(x, y);
      assert(await t.preview.isVisible());
      await t.stage.press('Enter');
      await t.failed(1, /could not load/);
      // Keyboard can reach retry, and the modal still wraps in both directions.
      await t.page.locator('.gallery-copy').focus();
      await t.page.keyboard.press('Shift+Tab');
      assert(await t.page.locator('.gallery-play').evaluate(el => document.activeElement === el));
      await t.page.keyboard.press('Shift+Tab');
      assert(await t.picker.evaluate(el => document.activeElement === el));
      await t.page.keyboard.press('Shift+Tab');
      const current = t.page.locator('.gallery-strip [aria-current]');
      if (await current.isVisible()) {
        assert(await current.evaluate(el => document.activeElement === el));
        await t.page.keyboard.press('Shift+Tab');
      }
      assert(await t.page.locator('.gallery-next').evaluate(el => document.activeElement === el));
      await t.page.keyboard.press('Tab');
      if (await current.isVisible()) await t.page.keyboard.press('Tab');
      assert(await t.picker.evaluate(el => document.activeElement === el));
      await t.page.keyboard.press('Tab');
      await t.page.keyboard.press('Tab');
      assert(await t.page.locator('.gallery-copy').evaluate(el => document.activeElement === el));
      await t.page.keyboard.press('Tab');
      assert(await t.page.locator('.gallery-help').evaluate(el => document.activeElement === el));
      await t.page.keyboard.press('Tab');
      if (await t.page.locator('.gallery-fullscreen').isVisible()) {
        assert(await t.page.locator('.gallery-fullscreen').evaluate(el => document.activeElement === el));
        await t.page.keyboard.press('Tab');
      }
      assert(await t.page.locator('.gallery-close').evaluate(el => document.activeElement === el));
      for (let i = 0; i < 3; i++) await t.page.keyboard.press('Tab');
      assert(await t.retry.evaluate(el => document.activeElement === el));
      await t.activate(t.retry); await t.requested(2);
      await t.loading();
      assert.notEqual(t.requests[0].request().url(), t.requests[1].request().url());
      await t.respond(1); await t.visible(1);
      await t.zoom(); await t.visible(1, true);
      assert.equal(t.requests.length, 2);
      await t.finish(1, scroll, true);
      passed(`${name}: 404 shows the selected preview without zoom, Retry restores full pixels, zoom and focus`);
    }

    for (const hasTouch of [false, true]) for (const decoded of [false, true]) {
      const t = await prepare({ hasTouch });
      const scroll = await t.open(1); await t.requested(1);
      await t.respond(0, missingImage); await t.failed(1, /could not load/);
      const box = await t.retry.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      async function between() {
        await t.requested(2);
        const url = new URL(t.requests[1].request().url());
        assert.equal(url.pathname, '/img/hammerheads.webp');
        assert(url.searchParams.has('gallery-retry'));
        if (decoded) { await t.respond(1); await t.visible(1); }
        else await t.loading();
      }
      // While loading, even a third press at the old button can hit the backdrop.
      const presses = decoded ? 2 : 3;
      if (hasTouch) await tapSequence(t.page, [x, y], 250, between, presses);
      else {
        await t.page.mouse.click(x, y);
        await between();
        for (let clickCount = 2; clickCount <= presses; clickCount++) {
          await t.page.mouse.down({ clickCount });
          await t.page.mouse.up({ clickCount });
        }
      }
      // A stray backdrop click starts an asynchronous history traversal.
      await t.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(t.page.url(), origin + '/#image-hammerheads');
      assert(await t.page.locator('#gallery').isVisible());
      if (!decoded) { await t.loading(); await t.respond(1); }
      await t.visible(1);
      // The next ordinary press is already usable, without advancing the clock.
      const image = t.stage.locator('img');
      if (hasTouch) await image.tap(); else await image.click();
      await t.visible(1, true);
      assert.equal(t.requests.length, 2);
      await t.finish(1, scroll, true);
      passed(`${name}: ${presses} Retry ${hasTouch ? 'taps' : 'clicks'} while ${decoded ? 'decoded' : 'loading'} keep fit, one request and immediate zoom`);
    }

    if (name === 'desktop') {
      const t = await prepare();
      const scroll = await t.open(1); await t.requested(1);
      await t.respond(0, missingImage); await t.failed(1, /could not load/);
      await t.retry.click(); await t.requested(2);
      await t.respond(1, missingImage); await t.failed(1, /could not load/);
      // Retry itself may already be back under the pointer.
      await t.page.mouse.down({ clickCount: 2 });
      await t.page.mouse.up({ clickCount: 2 });
      assert(await t.retry.isVisible());
      assert.equal(t.requests.length, 2);
      await t.retry.click(); await t.requested(3);
      await t.respond(2); await t.visible(1);
      await t.finish(1, scroll, true);
      passed('Retry after another immediate 404 ignores the second click and accepts a new one at the same point');
    }

    {
      const t = await prepare({ missingThumbnail: '/img/hammerheads-640.webp' });
      const scroll = await t.open(1); await t.requested(1);
      await t.respond(0, missingImage); await t.failed(1, /could not load/);
      await t.page.clock.fastForward(30000);
      assert.equal(t.requests.length, 1);
      await t.finish(1, scroll, true);
      passed(`${name}: missing thumbnail keeps the original error without refetching either size`);
    }

    {
      const t = await prepare();
      const scroll = await t.open(); await t.requested(1);
      await t.page.clock.fastForward(15001);
      await t.failed(0, /taking too long/);
      await t.page.keyboard.press('ArrowRight'); await t.requested(2);
      await t.loading();
      await t.respond(1, missingImage); await t.failed(1, /could not load/);
      await t.respond(0); // The late great white must not replace the hammerhead preview.
      await t.page.clock.fastForward(16000);
      await t.failed(1, /could not load/);
      assert.deepEqual(t.requests.map(r => new URL(r.request().url()).pathname), [
        '/img/great-white.webp', '/img/hammerheads.webp',
      ]);
      await t.finish(0, scroll, true);
      passed(`${name}: late reply leaves the next preview intact, Escape clears it and restores the opener`);
    }

    {
      const t = await prepare();
      const scroll = await t.open(); await t.requested(1);
      await t.page.clock.fastForward(10000);
      assert.equal(await t.stage.getAttribute('aria-busy'), 'true');
      await t.picker.selectOption({ label: 'Night dive' }); await t.requested(2);
      assert.equal(t.page.url(), origin + '/#image-night');
      await t.respond(1, missingImage); await t.failed(11, /could not load/);
      await t.picker.selectOption({ label: 'Orcas' }); await t.requested(3);
      assert(await t.retry.isHidden());
      await t.respond(2); await t.visible(3);
      await t.zoom();
      await t.respond(0); // The original great white cannot replace the zoomed orcas.
      await t.page.clock.fastForward(16000); await t.visible(3, true);
      await t.picker.selectOption({ label: 'Reef fish' }); await t.requested(4);
      await t.respond(3); await t.visible(7);
      assert.deepEqual(t.requests.map(r => new URL(r.request().url()).pathname), [
        '/img/great-white.webp', '/img/night.webp', '/img/orca.webp', '/img/reef.webp',
      ]);
      await t.finish(0, scroll, true);
      passed(`${name}: choose during a slow load, after a 404 and while zoomed, ignore stale reply`);
    }

    {
      const t = await prepare();
      const scroll = await t.open(); await t.requested(1);
      await t.activate(t.page.locator('.gallery-next')); await t.requested(2);
      await t.activate(t.page.locator('.gallery-next')); await t.requested(3);
      await t.respond(2); await t.visible(2);
      await t.zoom();
      await t.respond(1, missingImage); await t.respond(0);
      await t.page.clock.fastForward(16000); await t.visible(2, true);
      await t.activate(t.page.locator('.gallery-next')); await t.requested(4);
      assert.equal(await t.stage.evaluate(el => el.classList.contains('is-zoomed')), false);
      await t.page.keyboard.press('Escape'); await closed(t.page, 0);
      assert.equal(await t.page.evaluate(() => window.scrollY), scroll);
      assert.equal(await t.page.locator('.gallery-stage img').getAttribute('src'), null);
      assert.equal(await t.stage.getAttribute('aria-busy'), 'false');
      const reopenedScroll = await t.open(1); await t.requested(5);
      await t.respond(4); await t.visible(1);
      await t.zoom();
      await t.respond(3); // Response from the previous opening must not touch this one.
      await t.page.clock.fastForward(16000); await t.visible(1, true);
      assert.deepEqual(t.requests.map(route => new URL(route.request().url()).pathname), [
        '/img/great-white.webp', '/img/hammerheads.webp', '/img/longship.webp', '/img/orca.webp', '/img/hammerheads.webp',
      ]);
      await t.finish(1, reopenedScroll, true);
      passed(`${name}: rapid selections, late success/error, close/reopen, visible pixels and request counts`);
    }

    {
      const t = await prepare();
      const scroll = await t.open(); await t.requested(1);
      await t.page.clock.fastForward(10000);
      assert.equal(await t.page.locator('.gallery-status').textContent(), 'Loading image…');
      await t.respond(0); await t.visible(0);
      await t.page.clock.fastForward(16000); await t.visible(0);
      assert.equal(t.requests.length, 1);
      await t.finish(0, scroll);
      passed(`${name}: valid slow response before deadline succeeds and cancels timeout`);
    }
  }
}
