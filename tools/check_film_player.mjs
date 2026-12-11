import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export async function checkFilmPlayer({ setup, origin, output, passed }) {
  for (const [name, viewport, touch] of [
    ['desktop', { width: 1440, height: 1000 }, false],
    ['phone', { width: 390, height: 844 }, true],
    ['landscape', { width: 844, height: 390 }, true],
  ]) {
    async function prepare(mode = 'loaded', options = {}) {
      const { context, page, errors } = await setup({ viewport, hasTouch: touch, isMobile: touch, ...options });
      await page.clock.install();
      await page.addInitScript(() => {
        window.playerTicks = 0;
        window.addEventListener('message', event => {
          if (event.origin === 'https://www.youtube-nocookie.com' && event.data === 'fixture-tick') window.playerTicks++;
        });
      });
      const requests = [];
      const fixture = '<!doctype html><title>Player fixture</title><button>Play fixture</button>' +
        '<script>setInterval(() => parent.postMessage("fixture-tick", "*"), 100)</script>';
      await context.route(/https:\/\/(?:[^/]+\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be|ytimg\.com|googlevideo\.com)\//, route => {
        requests.push(route);
        if (mode === 'loaded') return route.fulfill({ contentType: 'text/html', body: fixture });
        if (mode === 'blocked') return route.abort('blockedbyclient');
        // A held request exercises Stop/Reload while navigation is pending.
      });
      await page.goto(origin);
      if (!options.reducedMotion && options.javaScriptEnabled !== false) {
        await page.getByRole('button', { name: 'Pause background video' }).press('Enter');
      }
      const play = page.locator('.film-preview');
      const stop = page.getByRole('button', { name: 'Stop film', exact: true });
      const reload = page.getByRole('button', { name: 'Reload player', exact: true });
      const external = page.locator('.filmlink a');
      async function activate(button) { if (touch) await button.tap(); else await button.press('Enter'); }
      async function count(expected) {
        await page.waitForTimeout(100);
        assert.equal(requests.length, expected, 'Only explicit Play/Reload may request YouTube');
        assert.equal(await external.getAttribute('href'), 'https://youtu.be/LKpfEWuEbvA');
        assert(await external.isVisible());
      }
      async function stopped(total) {
        assert.equal(await page.locator('.film iframe').count(), 0);
        assert(await play.isVisible());
        assert(await play.evaluate(el => document.activeElement === el));
        assert(await page.locator('.film-controls').isHidden());
        assert.equal(await page.locator('.film-status').textContent(), '');
        assert.equal(await page.locator('.film').getAttribute('aria-busy'), 'false');
        await page.clock.runFor(250);
        const ticks = await page.evaluate(() => window.playerTicks);
        await page.clock.runFor(16000);
        assert.equal(await page.evaluate(() => window.playerTicks), ticks, 'Removing iframe stops its activity');
        await count(total);
      }
      async function finish(checkExternal = false) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.clock.runFor(100);
        assert(await page.locator('#hero-video').evaluate(video => video.paused));
        assert.deepEqual(errors.filter(error => !/ERR_BLOCKED_BY_CLIENT/.test(error)), []);
        if (checkExternal) {
          await context.route('https://youtu.be/LKpfEWuEbvA', route => route.fulfill({ contentType: 'text/html', body: 'External film destination' }));
          await external.click();
          await page.waitForURL('https://youtu.be/LKpfEWuEbvA');
        }
        await context.close();
      }
      return { context, page, requests, fixture, play, stop, reload, external, activate, count, stopped, finish };
    }

    {
      const t = await prepare();
      await t.play.scrollIntoViewIfNeeded(); await t.count(0);
      assert.equal(await t.page.locator('.film iframe').count(), 0);
      assert.equal(await t.page.locator('.film-preview img').getAttribute('src'), await t.page.locator('#hero-video').getAttribute('poster'));
      for (let cycle = 0; cycle < 2; cycle++) {
        await t.activate(t.play); await t.count(cycle * 2 + 1);
        await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
        assert.equal(await t.page.locator('.film iframe').count(), 1);
        assert(await t.stop.evaluate(el => document.activeElement === el));
        await t.page.clock.runFor(300);
        await t.page.waitForFunction(() => window.playerTicks > 0);
        const old = await t.page.locator('.film iframe').elementHandle();
        await t.activate(t.reload); await t.count(cycle * 2 + 2);
        assert.equal(await old.evaluate(el => el.isConnected), false);
        assert.equal(await t.page.locator('.film iframe').count(), 1);
        assert(await t.reload.evaluate(el => document.activeElement === el));
        for (const button of [t.stop, t.reload]) {
          const box = await button.boundingBox();
          assert(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= viewport.width);
        }
        if (!cycle) await t.page.screenshot({ path: resolve(output, `${name}-film-controls.png`) });
        await t.activate(t.stop); await t.stopped(cycle * 2 + 2);
      }
      await t.finish();
      passed(`${name}: film Play/Stop/Reload repeat, one iframe, keyboard/touch, focus, activity stops, hero pause preserved`);
    }

    for (const mode of ['held', 'blocked']) {
      const t = await prepare(mode, { reducedMotion: 'reduce' });
      await t.count(0);
      await t.activate(t.play); await t.count(1);
      await t.page.evaluate(() => { window.oldFrame = document.querySelector('.film iframe'); });
      assert.equal(await t.page.locator('.film iframe').count(), 1);
      if (mode === 'held') {
        assert.match(await t.page.locator('.film-status').textContent(), /Loading/);
        await t.activate(t.stop); await t.stopped(1); // Stop before load ever fires.
        await t.activate(t.play); await t.count(2);
        await t.page.evaluate(() => window.oldFrame.dispatchEvent(new Event('load')));
        assert.match(await t.page.locator('.film-status').textContent(), /Loading/);
        await t.page.clock.runFor(12001);
        assert.match(await t.page.locator('.film-status').textContent(), /Still waiting/);
        await t.count(2); // Timeout offers choices but never retries.
      }
      await t.page.clock.runFor(12001);
      assert.match(await t.page.locator('.film-status').textContent(), /reload|Reload/);
      assert.doesNotMatch(await t.page.locator('.film-status').textContent(), /ready|playing/i);
      const before = t.requests.length;
      await t.activate(t.reload); await t.count(before + 1);
      assert.equal(await t.page.locator('.film iframe').count(), 1);
      await t.activate(t.stop); await t.stopped(before + 1);
      await t.page.evaluate(() => window.oldFrame.dispatchEvent(new Event('load')));
      assert.equal(await t.page.locator('.film-status').textContent(), '');
      await t.finish(true);
      passed(`${name}: ${mode} embed, stop during load, bounded status, no false playback claim, late load ignored`);
    }

    {
      const t = await prepare('loaded', { javaScriptEnabled: false });
      await t.play.scrollIntoViewIfNeeded(); await t.count(0);
      assert.equal(await t.page.locator('.film iframe').count(), 0);
      assert.equal(await t.play.getAttribute('href'), 'https://youtu.be/LKpfEWuEbvA');
      assert(await t.page.locator('.film-controls').isHidden());
      await t.play.click();
      await t.page.waitForURL('https://youtu.be/LKpfEWuEbvA');
      assert.equal(t.requests.length, 1);
      await t.context.close();
      passed(`${name}: no-JavaScript preview remains a working external film link with no prefetch`);
    }
  }
}
