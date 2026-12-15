import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { routeLog } from './route_log.mjs';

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
      const { requests, record, requested } = routeLog('Only explicit Play/Reload may request YouTube');
      const fixture = '<!doctype html><title>Player fixture</title><button>Play fixture</button>' +
        '<script>setInterval(() => parent.postMessage("fixture-tick", "*"), 100)</script>';
      await context.route(/https:\/\/(?:[^/]+\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be|ytimg\.com|googlevideo\.com)\//, route => {
        record(route);
        if (mode === 'loaded') return route.fulfill({ contentType: 'text/html', body: fixture });
        if (mode === 'blocked') return route.abort('blockedbyclient');
        // A held request stays pending until the scenario answers it.
      });
      await page.goto(origin);
      if (!options.reducedMotion && options.javaScriptEnabled !== false) {
        await page.getByRole('button', { name: 'Pause background video' }).press('Enter');
      }
      const play = page.locator('.film-preview');
      const reload = page.getByRole('button', { name: 'Reload player', exact: true });
      const status = page.locator('.film-status');
      const external = page.locator('.filmlink a');
      async function activate(button) { if (touch) await button.tap(); else await button.press('Enter'); }
      async function count(expected) {
        await requested(expected);
        assert.equal(await external.getAttribute('href'), 'https://youtu.be/LKpfEWuEbvA');
        assert(await external.isVisible());
      }
      // Loading/neutral messages are for assistive technology only; nothing visible but the player.
      async function quiet() {
        assert(await reload.isHidden());
        assert.equal(await status.evaluate(el => el.classList.contains('is-shown')), false);
        assert(await status.evaluate(el => el.getBoundingClientRect().width <= 1));
        assert.equal(await page.locator('.film-meta button:visible').count(), 0);
      }
      async function trouble() {
        assert.match(await status.textContent(), /taking a while/);
        assert(await status.isVisible());
        assert(await reload.isVisible());
        const box = await reload.boundingBox();
        assert(box.height >= 44 && box.x >= 0 && box.x + box.width <= viewport.width);
        assert.doesNotMatch(await status.textContent(), /ready|playing/i);
      }
      async function framed() {
        assert.equal(await page.locator('.film iframe').count(), 1);
        assert(await play.isHidden());
        assert(await page.locator('.film iframe').evaluate(el => document.activeElement === el), 'Play moves focus into the player');
      }
      async function finish(checkExternal = false) {
        // Only the manual pause case needs to return to the hero. Scrolling
        // away from a blocked iframe and straight back can swallow the click.
        if (!options.reducedMotion) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForFunction(() => window.scrollY === 0);
          assert.equal(await page.locator('.hero').getAttribute('data-playback'), 'paused');
          assert(await page.locator('#hero-video').evaluate(video => video.paused));
        }
        assert.deepEqual(errors.filter(error => !/ERR_BLOCKED_BY_CLIENT/.test(error)), []);
        if (checkExternal) {
          await context.route('https://youtu.be/LKpfEWuEbvA', route => route.fulfill({ contentType: 'text/html', body: 'External film destination' }));
          await external.scrollIntoViewIfNeeded();
          await external.click();
          await page.waitForURL('https://youtu.be/LKpfEWuEbvA');
          assert.equal(await page.locator('body').textContent(), 'External film destination');
        }
        await context.close();
      }
      return { context, page, requests, fixture, play, reload, status, external, activate, count, quiet, trouble, framed, finish };
    }

    {
      const t = await prepare();
      await t.play.scrollIntoViewIfNeeded(); await t.count(0);
      assert.equal(await t.page.locator('.film iframe').count(), 0);
      assert.equal(await t.page.locator('.film-preview img').getAttribute('src'), await t.page.locator('#hero-video').getAttribute('poster'));
      await t.quiet();
      await t.activate(t.play); await t.count(1);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.framed();
      // No related videos from other channels, inline on iOS, no annotations.
      const src = new URL(await t.page.locator('.film iframe').getAttribute('src'));
      for (const [key, value] of [['autoplay', '1'], ['rel', '0'], ['playsinline', '1'], ['iv_load_policy', '3']]) assert.equal(src.searchParams.get(key), value);
      assert.equal(await t.status.textContent(), '');
      await t.quiet();
      await t.page.clock.runFor(300);
      await t.page.waitForFunction(() => window.playerTicks > 0);
      await t.page.clock.runFor(16000);
      await t.quiet(); await t.count(1); // A loaded player never grows recovery controls or retries.
      await t.page.screenshot({ path: resolve(output, `${name}-film-playing.png`) });
      await t.finish();
      passed(`${name}: film Play creates one iframe, focuses it, keeps recovery hidden, hero pause preserved`);
    }

    {
      const t = await prepare('held', { reducedMotion: 'reduce' });
      await t.count(0);
      await t.activate(t.play); await t.count(1);
      await t.framed();
      assert.match(await t.status.textContent(), /Loading/);
      await t.quiet();
      await t.page.evaluate(() => { window.oldFrame = document.querySelector('.film iframe'); });
      await t.page.clock.runFor(12001);
      await t.trouble(); await t.count(1); // The deadline offers Reload but never retries.
      await t.page.screenshot({ path: resolve(output, `${name}-film-slow.png`) });
      await t.activate(t.reload); await t.count(2);
      assert.equal(await t.page.evaluate(() => window.oldFrame.isConnected), false);
      await t.framed();
      await t.quiet();
      await t.requests[1].fulfill({ contentType: 'text/html', body: t.fixture });
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.page.clock.runFor(300);
      await t.page.waitForFunction(() => window.playerTicks > 0);
      // The replaced frame's late load or response cannot change the active player.
      await t.page.evaluate(() => window.oldFrame.dispatchEvent(new Event('load')));
      await t.requests[0].fulfill({ contentType: 'text/html', body: t.fixture }).catch(() => {});
      await t.page.clock.runFor(13000);
      assert.equal(await t.page.locator('.film iframe').count(), 1);
      assert.equal(await t.status.textContent(), '');
      await t.quiet(); await t.count(2);
      await t.finish();
      passed(`${name}: slow embed shows Reload only after the deadline, one replacement iframe, late events ignored`);
    }

    {
      const t = await prepare('blocked', { reducedMotion: 'reduce' });
      await t.activate(t.play); await t.count(1);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.page.clock.runFor(13000);
      // A blocked frame still fires load; claim nothing and leave the YouTube link as the way out.
      assert.equal(await t.status.textContent(), '');
      await t.quiet(); await t.count(1);
      await t.finish(true);
      passed(`${name}: blocked embed makes no playback claim; external film link remains`);
    }

    {
      const t = await prepare('loaded', { javaScriptEnabled: false });
      await t.play.scrollIntoViewIfNeeded(); await t.count(0);
      assert.equal(await t.page.locator('.film iframe').count(), 0);
      assert.equal(await t.play.getAttribute('href'), 'https://youtu.be/LKpfEWuEbvA');
      assert(await t.reload.isHidden());
      await t.play.click();
      await t.page.waitForURL('https://youtu.be/LKpfEWuEbvA');
      assert.equal(t.requests.length, 1);
      await t.context.close();
      passed(`${name}: no-JavaScript preview remains a working external film link with no prefetch`);
    }
  }
}
