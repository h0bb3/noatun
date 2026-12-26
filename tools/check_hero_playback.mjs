import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { routeLog } from './route_log.mjs';
import { routePlayer } from './recovery_fixtures.mjs';

// A real 160x90 H.264 fixture, independent of the site's large delivery film.
export async function checkHeroPlayback({ setup, origin, root, output, passed }) {
  for (const [name, viewport, touch] of [
    ['desktop', { width: 1440, height: 1000 }, false],
    ['phone', { width: 390, height: 844 }, true],
    ['landscape', { width: 844, height: 390 }, true],
  ]) {
    // t287: windows up to 1000 x 1000 px (phones, either way round) get the 960x540 encode.
    let film = viewport.width <= 1000 && viewport.height <= 1000 ? '/img/hero-540.mp4' : '/img/hero.mp4';
    async function prepare(mode = 'success', { holdPoster = false, slowPoster = false, clock = true, ...options } = {}, connection = null) {
      const view = options.viewport || viewport;
      const { context, page, errors } = await setup({ viewport: view, hasTouch: touch, isMobile: touch, ...options });
      if (slowPoster) {
        // Throttles real server responses (the poster); routed MP4 fixtures are fulfilled directly.
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
      }
      // Playwright's fake clock also replaces performance entry lookups with empty lists.
      if (clock) await page.clock.install();
      connection = { effectiveType: '4g', ...connection };
      await page.addInitScript(value => {
        Object.defineProperty(Navigator.prototype, 'connection', { configurable: true, get: () => value });
      }, connection);
      await page.addInitScript(mode => {
        window.testHidden = false;
        Object.defineProperty(document, 'hidden', { get: () => window.testHidden });
        const nativePlay = HTMLMediaElement.prototype.play;
        let count = 0;
        HTMLMediaElement.prototype.play = function () {
          if (this.id !== 'hero-video') return nativePlay.call(this);
          count++;
          if (mode === 'denied' && count === 1) return Promise.reject(new DOMException('Denied by browser policy', 'NotAllowedError'));
          if (mode === 'late' && count === 1) {
            window.oldVideo = this;
            nativePlay.call(this).catch(() => {});
            return new Promise((resolve, reject) => { window.finishOldPlay = resolve; window.rejectOldPlay = reject; });
          }
          return nativePlay.call(this);
        };
      }, mode);
      const { requests, record, requested } = routeLog('Expected exactly one request per explicit load attempt');
      let releasePoster;
      if (holdPoster) {
        const gate = new Promise(resolve => { releasePoster = resolve; });
        await context.route(/\/img\/hero\.jpg(?:\?.*)?$/, async route => {
          await gate;
          await route.continue();
        });
      }
      await context.route(/\/img\/hero(?:-540)?\.mp4(?:\?.*)?$/, async route => {
        record(route);
        if (requests.length > 1 || ['success', 'denied'].includes(mode)) {
          await route.fulfill({ path: resolve(root, 'tools/fixtures/hero.mp4'), contentType: 'video/mp4' });
        } else if (mode === '404') {
          await route.fulfill({ status: 404, body: 'Missing video' });
        } else if (mode === 'decode') {
          await route.fulfill({ contentType: 'video/mp4', body: 'This is not a decodable movie.' });
        }
      });
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      const toggle = page.locator('.motion-toggle');
      async function state(value) {
        await page.waitForFunction(value => document.querySelector('.hero').dataset.playback === value, value);
      }
      async function requestCount(value) {
        await requested(value);
        if (value === 0) assert.equal(await page.locator('#hero-video source[src]').count(), 0);
        for (const route of requests) assert.equal(new URL(route.request().url()).pathname, film, 'Expected the film for this viewport width');
      }
      async function poster() {
        await page.waitForFunction(() => { const p = document.querySelector('.hero > img'); return p.complete && p.naturalWidth === 1600; });
        assert(await page.locator('.hero > img').isVisible());
        assert(await page.locator('#hero-video').isHidden());
      }
      async function play() {
        await state('playing');
        await page.waitForFunction(() => {
          const video = document.querySelector('#hero-video');
          return !video.paused && video.videoWidth === 160 && video.currentTime > 0;
        });
        assert(await page.locator('#hero-video').isVisible());
        assert.equal(await toggle.textContent(), 'Pause background video');
        assert.equal(await toggle.getAttribute('title'), 'Pause background video');
        assert.equal(await toggle.getAttribute('data-action'), 'pause');
        const box = await toggle.boundingBox();
        assert(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= view.width);
        assert(box.y >= 0 && box.y + box.height <= view.height, 'Pause must fit in the initial viewport');
      }
      async function activate() { if (touch) await toggle.tap(); else await toggle.press('Enter'); }
      async function hidden(value) {
        await page.evaluate(value => { window.testHidden = value; document.dispatchEvent(new Event('visibilitychange')); }, value);
      }
      async function gallery(expected) {
        const before = requests.length;
        await page.evaluate(() => { location.hash = 'image-shark'; });
        await page.locator('#gallery[open]').waitFor();
        await page.keyboard.press('Escape');
        await page.waitForURL(origin + '/');
        // Check the playback policy with the hero back in view.
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.clock.fastForward(16000);
        await state(expected); await requestCount(before);
      }
      async function finish() {
        assert.deepEqual(errors.filter(error => /Failed to load resource|ERR_ABORTED/.test(error) === false), []);
        await context.close();
      }
      return { context, page, toggle, requests, releasePoster, state, requestCount, poster, play, activate, hidden, gallery, finish };
    }

    for (const mode of ['404', 'decode', 'hold']) {
      const t = await prepare(mode);
      if (mode === 'hold') {
        await t.state('loading'); await t.requestCount(1); await t.poster();
        // t290: the first 3 s of waiting are quiet; then the loading line and Cancel appear.
        assert(await t.page.locator('.hero-status').isHidden());
        assert.equal(await t.toggle.textContent(), 'Pause background video');
        assert.equal(await t.toggle.getAttribute('title'), 'Pause background video');
        await t.page.clock.fastForward(3000);
        assert.equal(await t.page.locator('.hero-status').textContent(), 'Loading background video…');
        assert(await t.page.locator('.hero-status').isVisible());
        assert.equal(await t.toggle.textContent(), 'Cancel background video');
        assert.equal(await t.toggle.getAttribute('title'), 'Cancel background video');
        assert.equal(await t.toggle.getAttribute('data-action'), 'cancel');
        await t.page.clock.fastForward(11000);
        await t.page.locator('#hero-video').evaluate(v => v.dispatchEvent(new Event('stalled')));
        await t.page.clock.fastForward(1001); // stalled must not reset the deadline.
      }
      await t.state('error'); await t.poster(); await t.requestCount(1);
      await t.gallery('error');
      assert.equal(await t.toggle.textContent(), 'Retry background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Retry background video');
      const box = await t.toggle.boundingBox();
      assert(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= viewport.width);
      await t.page.clock.fastForward(60000);
      await t.hidden(true); await t.hidden(false);
      await t.page.locator('.shots').scrollIntoViewIfNeeded();
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.emulateMedia({ reducedMotion: 'reduce' });
      await t.toggle.waitFor({ state: 'hidden' });
      assert.equal(await t.toggle.getAttribute('title'), null);
      await t.page.emulateMedia({ reducedMotion: 'no-preference' });
      await t.toggle.waitFor();
      assert.equal(await t.toggle.getAttribute('title'), 'Retry background video');
      await t.state('error'); await t.requestCount(1);
      await t.page.evaluate(() => { window.staleVideo = document.querySelector('#hero-video'); });
      if (mode === 'hold') await t.page.screenshot({ path: resolve(output, `${name}-hero-timeout.png`) });
      await t.activate(); await t.play(); await t.requestCount(2);
      assert(new URL(t.requests[1].request().url()).searchParams.has('hero-retry'));
      assert(await t.toggle.evaluate(el => document.activeElement === el));
      await t.page.evaluate(() => {
        for (const event of ['error', 'playing', 'waiting', 'stalled', 'pause']) window.staleVideo.dispatchEvent(new Event(event));
      });
      await t.state('playing'); await t.requestCount(2);
      await t.finish();
      passed(`${name}: hero ${mode}, visible poster, bounded wait, explicit retry, stale media events`);
    }

    {
      const t = await prepare('denied');
      await t.state('blocked'); await t.poster();
      await t.gallery('blocked');
      assert.equal(await t.toggle.textContent(), 'Play background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Play background video');
      assert.match(await t.page.locator('.hero-status').textContent(), /Select Play/);
      await t.hidden(true); await t.hidden(false);
      await t.page.clock.fastForward(60000); await t.state('blocked');
      const before = t.requests.length;
      await t.activate(); await t.play(); await t.requestCount(before + 1);
      assert(!new URL(t.requests.at(-1).request().url()).searchParams.has('hero-retry'));
      await t.activate(); await t.state('paused'); await t.poster();
      assert.equal(await t.toggle.textContent(), 'Play background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Play background video');
      await t.gallery('paused');
      await t.hidden(true); await t.hidden(false);
      await t.page.locator('.shots').scrollIntoViewIfNeeded();
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.clock.fastForward(16000); await t.state('paused');
      await t.requestCount(before + 1);
      await t.activate(); await t.play();
      await t.hidden(true); await t.state('poster'); await t.poster();
      await t.hidden(false); await t.play();
      await t.finish();
      passed(`${name}: autoplay denial differs from file failure; user pause survives scroll and visibility`);
    }

    for (const cancel of ['pause', 'motion', 'visibility', 'gallery']) {
      const t = await prepare('late');
      await t.state('loading'); await t.requestCount(1);
      if (cancel === 'pause') await t.activate();
      if (cancel === 'motion') {
        await t.toggle.focus();
        await t.page.emulateMedia({ reducedMotion: 'reduce' });
        await t.page.waitForFunction(() => document.activeElement.className === 'title');
        assert(await t.toggle.isHidden());
        assert.equal(await t.toggle.getAttribute('title'), null);
      }
      if (cancel === 'visibility') await t.hidden(true);
      if (cancel === 'gallery') {
        await t.page.evaluate(() => { location.hash = 'image-shark'; });
        await t.page.locator('#gallery[open]').waitFor();
      }
      await t.poster();
      await t.page.evaluate(cancel => {
        if (cancel !== 'visibility') window.finishOldPlay();
        for (const event of ['play', 'playing', 'error', 'waiting']) window.oldVideo.dispatchEvent(new Event(event));
      }, cancel);
      await t.page.clock.fastForward(16000); await t.requestCount(1);
      assert(await t.page.locator('#hero-video').evaluate(v => v.paused && !v.querySelector('source').hasAttribute('src')));
      if (cancel === 'pause') await t.activate();
      if (cancel === 'motion') await t.page.emulateMedia({ reducedMotion: 'no-preference' });
      if (cancel === 'visibility') await t.hidden(false);
      if (cancel === 'gallery') {
        // Return after the dialog observer runs but before the next frame.
        const bottom = await t.page.evaluate(async () => {
          document.querySelector('.gallery-close').click();
          await Promise.resolve();
          const bottom = document.querySelector('.hero').getBoundingClientRect().bottom;
          window.scrollTo(0, 0);
          return bottom;
        });
        assert(bottom <= 0, 'Close first lands in Pictures');
      }
      await t.play(); await t.requestCount(2);
      await t.requests[0].fulfill({ path: resolve(root, 'tools/fixtures/hero.mp4'), contentType: 'video/mp4' });
      await t.page.evaluate(() => {
        window.rejectOldPlay(new DOMException('Late rejection', 'NotSupportedError'));
        window.oldVideo.dispatchEvent(new Event('error'));
      });
      await t.state('playing'); await t.requestCount(2);
      await t.finish();
      passed(`${name}: ${cancel} cancels pending play; late resolution, media events and response are inert`);
    }

    {
      // While the poster loads, autoplay is pending: the button offers Pause, which stops the film before any request.
      const t = await prepare('success', { holdPoster: true });
      await t.page.waitForFunction(() => document.querySelector('.hero').dataset.playback === 'poster');
      assert.equal(await t.toggle.textContent(), 'Pause background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Pause background video');
      await t.page.clock.fastForward(5000); await t.requestCount(0);
      await t.activate(); await t.state('paused'); await t.requestCount(0);
      assert.equal(await t.toggle.textContent(), 'Play background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Play background video');
      t.releasePoster();
      await t.poster(); await t.page.clock.fastForward(5000); await t.requestCount(0);
      await t.activate(); await t.play(); await t.requestCount(1);
      await t.finish();
      passed(`${name}: Pause while the poster loads prevents the film request; Play then starts it`);
    }

    {
      // t290: a rebuffer during playback keeps the film frame and the Pause button;
      // only 3 s of continuous waiting shows the loading line, and 15 s still fails.
      const t = await prepare('success', {}, { saveData: true, effectiveType: '4g' });
      await t.poster(); await t.activate(); await t.play();
      // An installed clock still advances between commands. Freeze it after
      // real playback starts so a busy runner cannot cross the 3 s boundary.
      await t.page.clock.pauseAt(new Date(Date.now() + 60000));
      const quiet = async () => {
        assert.equal(await t.page.locator('.hero').getAttribute('data-playback'), 'playing');
        assert(await t.page.locator('.hero-status').isHidden());
        assert(await t.page.locator('#hero-video').isVisible());
        assert.equal(await t.toggle.textContent(), 'Pause background video');
        assert.equal(await t.toggle.getAttribute('title'), 'Pause background video');
      };
      const media = event => t.page.locator('#hero-video').evaluate((v, event) => v.dispatchEvent(new Event(event)), event);
      for (let i = 0; i < 5; i++) { await media('waiting'); await t.page.clock.fastForward(800); await quiet(); await media('playing'); await quiet(); }
      await media('waiting'); await t.page.clock.fastForward(2999); await quiet();
      await t.page.clock.fastForward(1);
      await t.state('loading');
      assert(await t.page.locator('.hero-status').isVisible());
      assert.equal(await t.toggle.textContent(), 'Cancel background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Cancel background video');
      // t291: the frozen film frame stays under the loading line instead of the poster.
      assert(await t.page.locator('#hero-video').isVisible());
      await media('playing'); await t.state('playing'); await quiet();
      await media('waiting'); await t.page.clock.fastForward(15001);
      await t.state('error'); await t.poster(); await t.requestCount(1);
      assert(await t.page.locator('#hero-video').isHidden());
      await t.finish();
      passed(`${name}: short rebuffers stay quiet on the film frame; 3 s shows loading, 15 s still fails`);
    }

    for (const cancel of ['pause', 'visibility', 'motion']) {
      // A pending 3-second loading line must never appear after the film was stopped.
      const t = await prepare('success', {}, { saveData: true, effectiveType: '4g' });
      await t.poster(); await t.activate(); await t.play();
      await t.page.locator('#hero-video').evaluate(v => v.dispatchEvent(new Event('waiting')));
      await t.page.clock.fastForward(1000);
      if (cancel === 'pause') await t.activate();
      if (cancel === 'visibility') await t.hidden(true);
      if (cancel === 'motion') await t.page.emulateMedia({ reducedMotion: 'reduce' });
      // The media-query change event is asynchronous: wait for it before moving the clock.
      await t.state(cancel === 'pause' ? 'paused' : 'poster');
      await t.page.clock.fastForward(20000);
      assert.equal(await t.page.locator('.hero').getAttribute('data-playback'), cancel === 'pause' ? 'paused' : 'poster');
      assert(await t.page.locator('.hero-status').isHidden());
      await t.requestCount(1);
      await t.finish();
      passed(`${name}: ${cancel} during a short rebuffer leaves no late loading line or error`);
    }

    {
      // t291: a poster that arrived at Slow 4G speed selects the smallest film at any
      // window size; navigator.connection.downlink must not matter.
      const wanted = film;
      film = '/img/hero-540.mp4';
      const t = await prepare('success', { slowPoster: true, clock: false }, { downlink: 10 });
      // Real time: the film may already be playing, so wait for that rather than the poster.
      await t.state('playing'); await t.requestCount(1);
      const mbps = await t.page.evaluate(() => {
        const e = performance.getEntriesByName(document.querySelector('.hero > img').src).find(e => e.transferSize > 0);
        return e ? e.encodedBodySize * 8 / Math.max(e.responseEnd - e.responseStart, 0.001) / 1000 : null;
      });
      assert(Number.isFinite(mbps), 'The poster must give a bandwidth estimate');
      await t.finish();
      film = wanted;
      assert(mbps < 5, `Throttled poster measured ${mbps} Mbit/s`);
      passed(`${name}: a poster measured at ${mbps.toFixed(1)} Mbit/s plays /img/hero-540.mp4`);
    }

    {
      const t = await prepare('success', { clock: false }, { downlink: 1.5 });
      // Real time: the film may already be playing, so wait for that rather than the poster.
      await t.state('playing'); await t.requestCount(1);
      const mbps = await t.page.evaluate(() => {
        const e = performance.getEntriesByName(document.querySelector('.hero > img').src).find(e => e.transferSize > 0);
        return e ? e.encodedBodySize * 8 / Math.max(e.responseEnd - e.responseStart, 0.001) / 1000 : null;
      });
      assert(Number.isFinite(mbps), 'The poster must give a bandwidth estimate');
      await t.finish();
      assert(mbps >= 5, `Unthrottled poster measured ${mbps} Mbit/s`);
      passed(`${name}: a fast poster (${Math.round(mbps)} Mbit/s) keeps ${film} even when downlink claims 1.5 Mbit/s`);
    }

    for (const connection of [{ saveData: true, effectiveType: '4g' }, { saveData: false, effectiveType: '2g' }]) {
      const t = await prepare('success', {}, connection);
      await t.poster();
      await t.gallery('poster');
      await t.page.clock.fastForward(60000); await t.requestCount(0);
      assert.equal(await t.page.locator('.hero').getAttribute('data-playback'), 'poster');
      assert.equal(await t.toggle.textContent(), 'Play background video');
      assert.equal(await t.toggle.getAttribute('title'), 'Play background video');
      assert(await t.page.locator('.hero-status').isHidden());
      await t.activate(); await t.play(); await t.requestCount(1);
      await t.finish();
      passed(`${name}: ${connection.saveData ? 'Save-Data' : '2G'} keeps the poster until Play, then plays ${film}`);
    }

    {
      // t1143: opening the embedded YouTube player pauses the hero video even when
      // scrolled back into view; closing it restores normal hero playback (unless user-paused).
      const t = await prepare();
      await routePlayer(t.context, 'loaded');
      await t.play(); await t.requestCount(1);
      const filmPlay = t.page.locator('.film-preview');
      const filmClose = t.page.getByRole('button', { name: 'Close player', exact: true });
      await filmPlay.scrollIntoViewIfNeeded();
      if (touch) await filmPlay.tap(); else await filmPlay.press('Enter');
      await t.page.waitForFunction(() => document.querySelector('#film-player').hasAttribute('data-open'));
      await t.state('poster'); await t.poster();
      // Scrolling back to the hero while the YouTube player is open must not resume or fetch hero.mp4,
      // and the hero toggle stays hidden so it cannot present a dead control or clear userPaused.
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.waitForFunction(() => window.scrollY === 0);
      await t.page.clock.fastForward(16000);
      await t.state('poster'); await t.poster(); await t.requestCount(1);
      assert(await t.toggle.isHidden());
      assert.equal(await t.toggle.getAttribute('title'), null);
      assert(await t.page.locator('#hero-video').evaluate(v => v.paused && !v.querySelector('source').hasAttribute('src')));
      await filmClose.scrollIntoViewIfNeeded();
      if (touch) await filmClose.tap(); else await filmClose.press('Enter');
      await t.page.waitForFunction(() => !document.querySelector('#film-player').hasAttribute('data-open'));
      await t.page.evaluate(() => window.scrollTo(0, 0));
      assert(await t.toggle.isVisible());
      await t.play(); await t.requestCount(2);
      // Same-frame close from an offscreen hero followed by immediate scroll back must still resume.
      await filmPlay.scrollIntoViewIfNeeded();
      if (touch) await filmPlay.tap(); else await filmPlay.press('Enter');
      await t.page.waitForFunction(() => document.querySelector('#film-player').hasAttribute('data-open'));
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.waitForFunction(() => window.scrollY === 0);
      await t.page.evaluate(async () => {
        const y = document.querySelector('.film-meta').getBoundingClientRect().bottom + window.scrollY;
        window.scrollTo(0, y);
        document.querySelector('.film-close').click();
        await Promise.resolve();
        window.scrollTo(0, 0);
      });
      await t.play(); await t.requestCount(3);
      // Opening the gallery while the YouTube player is open closes the player, keeps the hero paused
      // while the dialog is open, and lets the hero resume once the dialog closes.
      await filmPlay.scrollIntoViewIfNeeded();
      if (touch) await filmPlay.tap(); else await filmPlay.press('Enter');
      await t.page.waitForFunction(() => document.querySelector('#film-player').hasAttribute('data-open'));
      const thumb = t.page.locator('.shots a[data-gallery-id="hammerheads"]');
      await thumb.scrollIntoViewIfNeeded();
      if (touch) await thumb.tap(); else await thumb.press('Enter');
      await t.page.waitForFunction(() => document.querySelector('#gallery').open);
      await t.page.waitForFunction(() => !document.querySelector('#film-player').hasAttribute('data-open'));
      await t.state('poster'); await t.poster(); await t.requestCount(3);
      await t.page.clock.fastForward(16000);
      await t.state('poster'); await t.requestCount(3);
      const galleryClose = t.page.locator('.gallery-close');
      if (touch) await galleryClose.tap(); else await galleryClose.press('Enter');
      await t.page.waitForFunction(() => !document.querySelector('#gallery').open);
      await t.page.evaluate(() => window.scrollTo(0, 0));
      assert(await t.toggle.isVisible());
      await t.play(); await t.requestCount(4);
      // User-paused hero stays paused across opening and closing the YouTube player.
      await t.activate(); await t.state('paused');
      await filmPlay.scrollIntoViewIfNeeded();
      if (touch) await filmPlay.tap(); else await filmPlay.press('Enter');
      await t.page.waitForFunction(() => document.querySelector('#film-player').hasAttribute('data-open'));
      assert(await t.toggle.isHidden());
      await filmClose.scrollIntoViewIfNeeded();
      if (touch) await filmClose.tap(); else await filmClose.press('Enter');
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.clock.fastForward(16000);
      await t.state('paused'); await t.requestCount(4);
      assert(await t.toggle.isVisible());
      assert.equal(await t.toggle.getAttribute('title'), 'Play background video');
      await t.finish();
      passed(`${name}: open YouTube player hides hero toggle and keeps scrolled-in hero paused; Close or gallery transition resumes unless user-paused`);
    }

    if (name === 'desktop') {
      // Tall desktop: hero and #film-player are simultaneously visible when Play/Close are clicked.
      const t = await prepare('success', { viewport: { width: 1440, height: 1200 } });
      await routePlayer(t.context, 'loaded');
      await t.play(); await t.requestCount(1);
      const filmPlay = t.page.locator('.film-preview');
      const filmClose = t.page.getByRole('button', { name: 'Close player', exact: true });
      await t.page.evaluate(() => {
        const bottom = document.querySelector('.film-meta').getBoundingClientRect().bottom;
        window.scrollTo(0, Math.max(0, bottom - innerHeight + 40));
      });
      const heroBottom = await t.page.evaluate(() => document.querySelector('.hero').getBoundingClientRect().bottom);
      assert(heroBottom > 0, `Expected hero still visible alongside #film-player at 1440x1200, got bottom=${heroBottom}`);
      await t.state('playing');
      await filmPlay.click();
      await t.page.waitForFunction(() => document.querySelector('#film-player').hasAttribute('data-open'));
      await t.state('poster'); await t.poster(); await t.requestCount(1);
      assert(await t.toggle.isHidden());
      assert.equal(await t.toggle.getAttribute('title'), null);
      assert(await t.page.locator('#hero-video').evaluate(v => v.paused && !v.querySelector('source').hasAttribute('src')));
      await t.page.clock.fastForward(16000);
      await t.state('poster'); await t.requestCount(1);
      await filmClose.click();
      await t.page.waitForFunction(() => !document.querySelector('#film-player').hasAttribute('data-open'));
      assert(await t.toggle.isVisible());
      await t.play(); await t.requestCount(2);
      await t.finish();
      passed('desktop 1440x1200: Play pauses visible hero and hides toggle immediately; Close restores both without scrolling');
    }

    {
      const t = await prepare('success', { reducedMotion: 'reduce' });
      await t.poster(); await t.requestCount(0);
      await t.gallery('poster');
      assert(await t.toggle.isHidden());
      assert.equal(await t.toggle.getAttribute('title'), null);
      await t.page.locator('.shots').scrollIntoViewIfNeeded();
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.clock.fastForward(60000); await t.requestCount(0);
      await t.finish();
      passed(`${name}: reduced motion never requests an MP4`);
    }
  }
}
