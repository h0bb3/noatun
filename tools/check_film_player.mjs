import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { routePlayer } from './recovery_fixtures.mjs';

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
      const { requests, requested, fixture } = await routePlayer(context, mode);
      await page.goto(origin);
      if (!options.reducedMotion && options.javaScriptEnabled !== false) {
        await page.getByRole('button', { name: 'Pause background video' }).press('Enter');
      }
      const play = page.locator('.film-preview');
      const reload = page.getByRole('button', { name: 'Reload player', exact: true });
      const close = page.getByRole('button', { name: 'Close player', exact: true });
      const status = page.locator('.film-status');
      const external = page.locator('.filmlink a');
      async function activate(button) { if (touch) await button.tap(); else await button.press('Enter'); }
      async function count(expected) {
        await requested(expected);
        assert.equal(await external.getAttribute('href'), 'https://youtu.be/LKpfEWuEbvA');
        assert(await external.isVisible());
      }
      // Loading/neutral messages are for assistive technology only; Close player is shown only while open.
      async function quiet(open = false) {
        assert(await reload.isHidden());
        assert.equal(await status.evaluate(el => el.classList.contains('is-shown')), false);
        assert(await status.evaluate(el => el.getBoundingClientRect().width <= 1));
        if (open) {
          assert(await close.isVisible());
          const box = await close.boundingBox();
          assert(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= viewport.width);
          assert.equal(await page.locator('.film-meta button:visible').count(), 1);
          // Close player and Watch on YouTube share one 44px row without stair-stepping.
          const linkBox = await external.boundingBox();
          assert(Math.abs(box.y - linkBox.y) <= 1, 'Close player and Watch on YouTube should share one row');
        } else {
          assert(await close.isHidden());
          assert.equal(await page.locator('.film-meta button:visible').count(), 0);
        }
      }
      async function trouble() {
        assert.match(await status.textContent(), /taking a while/);
        assert(await status.isVisible());
        assert(await reload.isVisible());
        assert(await close.isVisible());
        for (const button of [reload, close]) {
          const box = await button.boundingBox();
          assert(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= viewport.width);
        }
        assert.doesNotMatch(await status.textContent(), /ready|playing/i);
      }
      async function framed() {
        assert.equal(await page.locator('.film iframe').count(), 1);
        assert.equal(await page.locator('#film-player').evaluate(el => el.hasAttribute('data-open')), true);
        assert(await play.isHidden());
        assert(await page.locator('.film iframe').evaluate(el => document.activeElement === el), 'Play moves focus into the player');
      }
      async function closed(expectFocus = true) {
        assert.equal(await page.locator('.film iframe').count(), 0);
        assert.equal(await page.locator('#film-player').evaluate(el => el.hasAttribute('data-open')), false);
        assert.equal(await page.locator('#film-player').getAttribute('aria-busy'), null);
        assert(await play.isVisible());
        if (expectFocus) assert(await play.evaluate(el => document.activeElement === el), 'Close returns focus to Play');
        assert.equal(await status.textContent(), '');
        await quiet(false);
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
      return { context, page, requests, fixture, play, reload, close, status, external, activate, count, quiet, trouble, framed, closed, finish };
    }

    {
      const t = await prepare();
      await t.play.scrollIntoViewIfNeeded(); await t.count(0);
      assert.equal(await t.page.locator('.film iframe').count(), 0);
      assert.equal(await t.page.locator('#film-player').evaluate(el => el.hasAttribute('data-open')), false);
      assert.equal(await t.page.locator('.film-preview img').getAttribute('src'), await t.page.locator('#hero-video').getAttribute('poster'));
      await t.quiet(false);
      await t.activate(t.play); await t.count(1);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.framed();
      // No related videos from other channels, inline on iOS, no annotations.
      const src = new URL(await t.page.locator('.film iframe').getAttribute('src'));
      for (const [key, value] of [['autoplay', '1'], ['rel', '0'], ['playsinline', '1'], ['iv_load_policy', '3']]) assert.equal(src.searchParams.get(key), value);
      assert.equal(await t.status.textContent(), '');
      await t.quiet(true);
      await t.page.clock.runFor(300);
      await t.page.waitForFunction(() => window.playerTicks > 0);
      await t.page.clock.runFor(16000);
      await t.quiet(true); await t.count(1); // A loaded player never grows recovery controls or retries.
      await t.page.screenshot({ path: resolve(output, `${name}-film-playing.png`) });
      // Close removes the iframe, stops its browsing context, restores Play with focus, and allows reopening.
      await t.activate(t.close);
      await t.closed();
      const ticksAtClose = await t.page.evaluate(() => window.playerTicks);
      await t.page.clock.runFor(1000);
      assert.equal(await t.page.evaluate(() => window.playerTicks), ticksAtClose);
      await t.activate(t.play); await t.count(2);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.framed(); await t.quiet(true);
      await t.activate(t.close); await t.closed();
      await t.finish();
      passed(`${name}: film Play opens with Close player, Close restores preview and focus, reopen works, hero pause preserved`);
    }

    {
      const t = await prepare('held', { reducedMotion: 'reduce' });
      await t.count(0);
      await t.activate(t.play); await t.count(1);
      await t.framed();
      assert.match(await t.status.textContent(), /Loading/);
      await t.quiet(true);
      await t.page.evaluate(() => { window.oldFrame = document.querySelector('.film iframe'); });
      await t.page.clock.runFor(12001);
      await t.trouble(); await t.count(1); // The deadline offers Reload but never retries.
      await t.page.screenshot({ path: resolve(output, `${name}-film-slow.png`) });
      await t.activate(t.reload); await t.count(2);
      assert.equal(await t.page.evaluate(() => window.oldFrame.isConnected), false);
      await t.framed();
      await t.quiet(true);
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
      await t.quiet(true); await t.count(2);
      await t.finish();
      passed(`${name}: slow embed shows Reload only after the deadline, one replacement iframe, late events ignored`);
    }

    {
      // Closing before or after the slow-load deadline cancels the timer and ignores late loads.
      const t = await prepare('held', { reducedMotion: 'reduce' });
      await t.activate(t.play); await t.count(1);
      await t.framed(); await t.quiet(true);
      await t.page.evaluate(() => { window.closedFrame = document.querySelector('.film iframe'); });
      await t.activate(t.close); await t.closed();
      assert.equal(await t.page.evaluate(() => window.closedFrame.isConnected), false);
      await t.page.clock.runFor(16000);
      await t.page.evaluate(() => window.closedFrame.dispatchEvent(new Event('load')));
      await t.requests[0].fulfill({ contentType: 'text/html', body: t.fixture }).catch(() => {});
      await t.closed(); await t.count(1);
      // Reopen, let the slow deadline fire, then close from recovery.
      await t.activate(t.play); await t.count(2);
      await t.page.clock.runFor(12001);
      await t.trouble();
      await t.activate(t.close); await t.closed();
      await t.page.clock.runFor(16000);
      await t.closed(); await t.count(2);
      // Escape from recovery (focused on Reload player) also closes and restores focus to Play.
      await t.activate(t.play); await t.count(3);
      await t.page.clock.runFor(12001);
      await t.trouble();
      await t.reload.focus();
      await t.page.keyboard.press('Escape');
      await t.closed();
      await t.page.clock.runFor(16000);
      await t.closed(); await t.count(3);
      await t.finish();
      passed(`${name}: closing while loading or slow stops the timer, hides Reload and ignores late loads`);
    }

    {
      // Escape closes the open player when focus is outside the iframe (Close player or page text),
      // ignores modified Escape and is a no-op once closed.
      const t = await prepare();
      await t.play.scrollIntoViewIfNeeded();
      await t.activate(t.play); await t.count(1);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.framed();
      await t.page.clock.runFor(300);
      await t.page.waitForFunction(() => window.playerTicks > 0);
      await t.close.focus();
      await t.page.keyboard.press('Escape');
      await t.closed();
      const ticksAtClose = await t.page.evaluate(() => window.playerTicks);
      await t.page.clock.runFor(1000);
      assert.equal(await t.page.evaluate(() => window.playerTicks), ticksAtClose);
      // Reopen and focus page text / external link: Shift+Escape leaves it open, plain Escape closes.
      await t.activate(t.play); await t.count(2);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.framed();
      await t.external.focus();
      await t.page.keyboard.press('Shift+Escape');
      assert.equal(await t.page.locator('.film iframe').count(), 1);
      assert.equal(await t.page.locator('#film-player').evaluate(el => el.hasAttribute('data-open')), true);
      assert(await t.external.evaluate(el => document.activeElement === el));
      await t.page.locator('.feature .lead').click();
      await t.page.keyboard.press('Escape');
      await t.closed();
      // With the player closed, Escape does not hijack focus back to Play.
      await t.external.focus();
      await t.page.keyboard.press('Escape');
      assert(await t.external.evaluate(el => document.activeElement === el));
      await t.count(2);
      await t.finish();
      passed(`${name}: Escape closes open film player from Close or page text and returns focus to Play`);
    }

    {
      // Opening the gallery closes an active film player (both loaded and slow) without stealing focus from the dialog.
      const t = await prepare();
      await t.play.scrollIntoViewIfNeeded();
      await t.activate(t.play); await t.count(1);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.framed();
      await t.page.clock.runFor(300);
      await t.page.waitForFunction(() => window.playerTicks > 0);
      const thumb = t.page.locator('.shots a[data-gallery-id="hammerheads"]');
      await thumb.evaluate(el => el.scrollIntoView({ block: 'center' }));
      const before = await thumb.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
      await t.activate(thumb);
      await t.page.waitForFunction(() => document.querySelector('#gallery').open);
      await t.page.waitForFunction(() => !document.querySelector('#film-player').hasAttribute('data-open'));
      await t.closed(false);
      assert(await t.page.locator('.gallery-close').evaluate(el => document.activeElement === el), 'Opening gallery keeps focus inside dialog');
      const ticksAtGalleryOpen = await t.page.evaluate(() => window.playerTicks);
      await t.page.clock.runFor(1000);
      assert.equal(await t.page.evaluate(() => window.playerTicks), ticksAtGalleryOpen);
      // Closing the gallery returns focus and reading position to the thumbnail and leaves the film player closed.
      await t.page.keyboard.press('Escape');
      await t.page.waitForFunction(() => !document.querySelector('#gallery').open);
      assert(await thumb.evaluate(el => document.activeElement === el), 'Closing gallery restores opener focus');
      const after = await thumb.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
      assert(Math.abs(after.top - before.top) <= 1, `Normal open should preserve reading position: ${JSON.stringify({ before, after })}`);
      assert.equal(after.scrollY, before.scrollY);
      await t.closed(false);
      await t.count(1);
      await t.finish();
      passed(`${name}: opening gallery closes active film player and keeps focus and scroll position`);
    }

    {
      // Opening the gallery during slow-load recovery cancels the player timer, hides Reload
      // without stealing focus, and preserves the visual reading position even when .film-meta shrinks.
      const t = await prepare('held', { reducedMotion: 'reduce' });
      const feature = t.page.locator('.feature');
      const sectionClosed = await feature.evaluate(el => el.getBoundingClientRect().height);
      const openers = [
        ['thumbnail', t.page.locator('.shots a[data-gallery-id="hammerheads"]')],
        ['about', t.page.locator('a[data-gallery-open="longship"]')],
      ];
      let plays = 0;
      for (const [kind, opener] of openers) {
        await t.play.scrollIntoViewIfNeeded();
        await t.activate(t.play); await t.count(++plays);
        await t.framed();
        await t.page.evaluate(() => { window.closedFrame = document.querySelector('.film iframe'); });
        await t.page.clock.runFor(12001);
        await t.trouble();
        const sectionSlow = await feature.evaluate(el => el.getBoundingClientRect().height);
        const sectionDelta = sectionSlow - sectionClosed;
        if (name === 'phone') {
          assert(sectionDelta > 30, `Expected wrapped slow-load .film-meta on ${name}, got delta=${sectionDelta}`);
        }
        await opener.evaluate(el => el.scrollIntoView({ block: 'center' }));
        const before = await opener.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
        await t.activate(opener);
        await t.page.waitForFunction(() => document.querySelector('#gallery').open);
        await t.page.waitForFunction(() => !document.querySelector('#film-player').hasAttribute('data-open'));
        await t.closed(false);
        assert.equal(await t.page.evaluate(() => window.closedFrame.isConnected), false);
        assert(await t.page.locator('.gallery-close').evaluate(el => document.activeElement === el));
        await t.page.clock.runFor(16000);
        await t.page.evaluate(() => window.closedFrame.dispatchEvent(new Event('load')));
        await t.requests[plays - 1].fulfill({ contentType: 'text/html', body: t.fixture }).catch(() => {});
        await t.closed(false);
        await t.activate(t.page.locator('.gallery-close'));
        await t.page.waitForFunction(() => !document.querySelector('#gallery').open);
        assert(await opener.evaluate(el => document.activeElement === el), `Closing gallery restores ${kind} focus`);
        const after = await opener.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
        assert(Math.abs(after.top - before.top) <= 1,
          `${name} ${kind}: closing gallery after slow-load drifted visually: ${JSON.stringify({ sectionDelta, before, after })}`);
        assert(Math.abs((before.scrollY - after.scrollY) - sectionDelta) <= 1,
          `${name} ${kind}: scrollY should compensate for section shrink: ${JSON.stringify({ sectionDelta, before, after })}`);
        // Forward + reload + Close proves history.state itself recorded the adjusted scroll and range.
        if (kind === 'thumbnail') {
          await t.page.goForward();
          await t.page.waitForFunction(() => document.querySelector('#gallery').open);
          await t.page.reload();
          await t.page.waitForFunction(() => document.querySelector('#gallery').open);
          await t.activate(t.page.locator('.gallery-close'));
          await t.page.waitForFunction(() => !document.querySelector('#gallery').open);
          assert(await opener.evaluate(el => document.activeElement === el));
          const afterReload = await opener.evaluate(el => ({ scrollY: window.scrollY, top: el.getBoundingClientRect().top }));
          assert(Math.abs(afterReload.top - before.top) <= 1,
            `${name} reload: reading position drifted: ${JSON.stringify({ sectionDelta, before, afterReload })}`);
        }
        await t.closed(false);
      }
      await t.count(plays);
      await t.finish();
      passed(`${name}: opening gallery during slow embed cancels timer, hides Reload and preserves reading position`);
    }

    {
      const t = await prepare('blocked', { reducedMotion: 'reduce' });
      await t.activate(t.play); await t.count(1);
      await t.page.waitForFunction(() => document.querySelector('.film').getAttribute('aria-busy') === 'false');
      await t.page.clock.runFor(13000);
      // A blocked frame still fires load; claim nothing and leave the YouTube link as the way out.
      assert.equal(await t.status.textContent(), '');
      await t.quiet(true); await t.count(1);
      await t.finish(true);
      passed(`${name}: blocked embed makes no playback claim; external film link remains`);
    }

    {
      const t = await prepare('loaded', { javaScriptEnabled: false });
      await t.play.scrollIntoViewIfNeeded(); await t.count(0);
      assert.equal(await t.page.locator('.film iframe').count(), 0);
      assert.equal(await t.play.getAttribute('href'), 'https://youtu.be/LKpfEWuEbvA');
      assert(await t.reload.isHidden());
      assert(await t.close.isHidden());
      await t.play.click();
      await t.page.waitForURL('https://youtu.be/LKpfEWuEbvA');
      assert.equal(t.requests.length, 1);
      await t.context.close();
      passed(`${name}: no-JavaScript preview remains a working external film link with no prefetch`);
    }
  }
}
