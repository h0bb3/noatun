import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export async function checkNavigation({ setup, origin, output, passed, loaded, closed }) {
  const anchors = ['film', 'pictures', 'about', 'status'];
  for (const [name, viewport] of [
    ['narrow', { width: 320, height: 640 }],
    ['phone', { width: 390, height: 844 }],
    ['landscape', { width: 844, height: 390 }],
    ['desktop', { width: 1440, height: 1000 }],
  ]) {
    async function prepare(options = {}) {
      const { context, page, errors } = await setup({ viewport, hasTouch: true, reducedMotion: 'reduce', ...options });
      const ship = page.locator('.site-nav a.ship').and(page.getByRole('link', { name: 'Back to top', exact: true }));
      const media = [];
      let phase = 'initial load';
      page.on('request', request => {
        if (/hero(-540)?\.mp4|youtube|youtu\.be|ytimg|googlevideo/.test(request.url())) media.push({ url: request.url(), phase });
      });
      async function target(id) {
        await page.waitForFunction(id => document.activeElement.id === id, id);
        assert.equal(new URL(page.url()).hash, `#${id}`);
        // Fragment/skip targets take focus without a full-width focus ring.
        assert.equal(await page.locator(`#${id}`).evaluate(el => getComputedStyle(el).outlineStyle), 'none');
        const heading = await page.locator(`#${id}`).boundingBox();
        const nav = await page.locator('.site-nav').boundingBox();
        assert(heading.y >= nav.y + nav.height - 1, `${id} must be below the navigation`);
        // Main is the skip target; its first content must be visible, not all of main.
        assert(heading.y < viewport.height - (id === 'content' ? 20 : heading.height));
      }
      async function layout() {
        const overflow = await page.evaluate(() => ({
          width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
          elements: [...document.querySelectorAll('body *')].map(el => {
            const box = el.getBoundingClientRect();
            return { tag: el.tagName, class: el.className, text: el.textContent.slice(0, 60), left: box.left, right: box.right };
          }).filter(el => el.right > innerWidth + 1 || el.left < -1).slice(0, 15),
        }));
        assert(overflow.scrollWidth <= overflow.width, `No horizontal page overflow: ${JSON.stringify(overflow)}`);
        const nav = await page.locator('.site-nav').boundingBox();
        assert(nav.x >= 0 && nav.x + nav.width <= viewport.width && nav.y >= 0 && nav.y + nav.height <= viewport.height);
        const links = await page.locator('.site-nav a').evaluateAll(links => links.map(link => {
          const box = link.getBoundingClientRect();
          return {
            href: link.hash, width: box.width, height: box.height,
            fits: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
              link.scrollWidth <= link.clientWidth && link.scrollHeight <= link.clientHeight,
            // A wrapped neighbour must not cover any corner of the touch target.
            reachable: [box.left + 1, box.right - 1].every(x => [box.top + 1, box.bottom - 1].every(y =>
              link.contains(document.elementFromPoint(x, y)))),
          };
        }));
        assert.deepEqual(links.map(link => link.href), ['#top', ...anchors.map(id => '#' + id)]);
        for (const link of links) assert(link.fits && link.reachable && link.height >= 44, JSON.stringify(link));
        assert(links[0].width >= 44, 'Ship needs a 44px-wide touch target');
      }
      async function topAndBack(input, atTop) {
        const previous = page.url();
        const scroll = await page.evaluate(() => scrollY);
        assert(scroll > 0);
        assert.equal(await ship.getAttribute('href'), '#top');
        if (input === 'Enter') await ship.press('Enter');
        else await ship.tap();
        await page.waitForFunction(() => document.activeElement.matches('.hero#top') && scrollY === 0);
        assert.equal(new URL(page.url()).hash, '#top');
        await layout();
        if (atTop) await atTop();
        await page.goBack();
        await page.waitForURL(previous);
        await page.waitForFunction(scroll => scrollY === scroll, scroll);
        assert(await page.locator('#gallery').isHidden());
      }
      async function finish(returnedToHero = false) {
        assert.deepEqual(errors, []);
        if (returnedToHero) {
          assert.equal(media.length, 1);
          assert.match(media[0].url, /hero(-540)?\.mp4/);
        } else assert.deepEqual(media, [], 'Section navigation must not load a movie');
        await context.close();
      }
      return { page, ship, target, layout, topAndBack, finish, media, mark: value => { phase = value; } };
    }

    for (const javascript of [true, false]) {
      const t = await prepare({ javaScriptEnabled: javascript, reducedMotion: javascript ? 'reduce' : 'no-preference' });
      await t.page.goto(`${origin}/`);
      await t.page.keyboard.press('Tab');
      assert(await t.page.locator('.skip-link').evaluate(el => document.activeElement === el));
      const skip = await t.page.locator('.skip-link').boundingBox();
      assert(skip.x >= 0 && skip.y >= 0 && skip.width <= viewport.width);
      await t.page.keyboard.press('Tab');
      assert(await t.ship.isVisible(), 'The menu ship must be a link named Back to top');
      assert(await t.ship.evaluate(el => {
        const style = getComputedStyle(el);
        return el.matches(':focus-visible') && style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) > 0;
      }), 'The ship follows Skip to content with a visible focus ring');
      assert.equal(await t.ship.locator('svg #ship').count(), 1);
      assert.equal(await t.page.locator('footer svg.ship use[href="#ship"]').count(), 1);
      assert.equal(await t.page.locator('footer a .ship, footer a.ship').count(), 0);
      await t.page.keyboard.press('Shift+Tab');
      await t.page.keyboard.press('Enter'); await t.target('content');
      await t.page.keyboard.press('Tab');
      assert(await t.page.locator('.film-preview').evaluate(el => document.activeElement === el));
      // Keyboard focus on controls stays visible.
      assert(await t.page.locator('.film-preview').evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'));
      for (const id of anchors) {
        await t.page.locator(`.site-nav a[href="#${id}"]`).press('Enter');
        await t.target(id); await t.layout();
      }
      for (const id of anchors) {
        await t.page.goto(id === 'status' ? `${origin}/#status` : `${origin}/?section=${id}#${id}`);
        await t.target(id); await t.layout();
      }
      for (const input of ['Enter', 'tap']) await t.topAndBack(input);
      // Text-only 200% zoom: every font derives from rem, while viewport size stays fixed.
      await t.page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      for (const id of anchors) {
        await t.page.locator(`.site-nav a[href="#${id}"]`).press('Enter');
        await t.target(id); await t.layout();
      }
      // Wide fallback fonts must not let an unbroken technical link label overflow.
      await t.page.locator('a[href="https://github.com/awtterpip/bevy_oxr"]').evaluate(el => { el.style.fontFamily = 'monospace'; });
      await t.layout();
      await t.page.screenshot({ path: resolve(output, `${name}-navigation-200-${javascript ? 'js' : 'nojs'}.png`) });
      for (const input of ['Enter', 'tap']) await t.topAndBack(input);
      await t.finish();
      passed(`${name}: ${javascript ? 'reduced motion' : 'no-JS'} skip, sections, Status → ship → Back by Enter and tap, 100/200% text, no overflow/media`);
    }

    {
      const t = await prepare({ reducedMotion: 'no-preference' });
      await t.page.clock.install();
      await t.page.goto(`${origin}/#status`);
      await t.target('status');
      // Let even the poster timeout and the delayed autoplay callback run at Status.
      await t.page.clock.fastForward(11000);
      await t.page.clock.fastForward(1500);
      await t.layout();
      assert.deepEqual(t.media, [], 'Direct Status visit must not start a film');
      await t.topAndBack('Enter', async () => {
        await t.page.waitForFunction(() => document.querySelector('.hero').dataset.playback === 'playing');
        await t.page.getByRole('button', { name: 'Pause background video' }).click();
      });
      await t.topAndBack('tap', async () => {
        // Wait for the hero observer to see the return before testing the stored pause.
        await t.page.waitForFunction(() => new Promise(resolve => {
          const observer = new IntersectionObserver(([entry]) => {
            observer.disconnect();
            resolve(entry.isIntersecting);
          });
          observer.observe(document.querySelector('.hero'));
        }));
        assert.equal(await t.page.locator('.hero').getAttribute('data-playback'), 'paused');
        assert(await t.page.locator('#hero-video').evaluate(video => video.paused && !video.querySelector('source[src]')));
      });
      await t.finish(true);
      passed(`${name}: direct Status stays quiet, ship starts playback once and preserves an explicit pause`);
    }

    {
      // Initial deep links must avoid autoplay even when reduced motion is off.
      const t = await prepare({ reducedMotion: 'no-preference' });
      for (const id of anchors) {
        t.mark(`direct URL #${id}`);
        await t.page.goto(`${origin}/?section=${id}#${id}`); await t.target(id);
      }
      t.mark('direct URL');
      await t.page.goto(`${origin}/#pictures`); await t.target('pictures');
      t.mark('About link');
      await t.page.locator('.site-nav a[href="#about"]').click(); await t.target('about');
      t.mark('Pictures link');
      await t.page.locator('.site-nav a[href="#pictures"]').click(); await t.target('pictures');
      const link = t.page.locator('.shots a').nth(2);
      await link.scrollIntoViewIfNeeded();
      const scroll = await t.page.evaluate(() => scrollY);
      t.mark('open gallery');
      await link.press('Enter'); await loaded(t.page);
      assert.equal(new URL(t.page.url()).hash, '#image-longship');
      t.mark('close with Back');
      await t.page.goBack(); await closed(t.page, 2);
      assert.equal(new URL(t.page.url()).hash, '#pictures');
      assert.equal(await t.page.evaluate(() => scrollY), scroll);
      t.mark('reopen with Forward');
      await t.page.goForward(); await loaded(t.page);
      assert.equal(new URL(t.page.url()).hash, '#image-longship');
      t.mark('close with Escape');
      await t.page.keyboard.press('Escape'); await closed(t.page, 2);
      assert.deepEqual(t.media, [], 'Section/gallery navigation must not request movies');
      t.mark('ship after closing gallery');
      await t.topAndBack('tap', () => t.page.waitForFunction(() => document.querySelector('.hero').dataset.playback === 'playing'));
      // Native history restores saved focus/scroll, not a fresh anchor activation.
      t.mark('Back to About');
      await t.page.goBack(); await t.page.waitForURL(`${origin}/#about`);
      // The URL can change before Chromium restores the saved viewport.
      await t.page.waitForFunction(() => {
        const about = document.querySelector('#about').getBoundingClientRect();
        return about.top >= 0 && about.bottom <= innerHeight;
      });
      t.mark('Forward to Pictures');
      await t.page.goForward(); await t.page.waitForURL(`${origin}/#pictures`);
      await t.page.waitForFunction(scroll => window.scrollY === scroll, scroll);
      assert(await t.page.locator('#gallery').isHidden());
      await t.finish(true);
      passed(`${name}: section/gallery Back/Forward and ship after Close preserve links and scroll, no movie until the hero`);
    }
  }
}
