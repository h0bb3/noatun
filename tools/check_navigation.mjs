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
      const { context, page, errors } = await setup({ viewport, reducedMotion: 'reduce', ...options });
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
        for (const link of await page.locator('.site-nav a').all()) {
          const box = await link.boundingBox();
          assert(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height);
          assert(box.height >= 44);
        }
      }
      async function finish(returnedToHero = false) {
        assert.deepEqual(errors, []);
        if (returnedToHero) {
          assert.equal(media.length, 1);
          assert.match(media[0].url, /hero(-540)?\.mp4/);
        } else assert.deepEqual(media, [], 'Section navigation must not load a movie');
        await context.close();
      }
      return { context, page, target, layout, finish, media, mark: value => { phase = value; } };
    }

    for (const javascript of [true, false]) {
      const t = await prepare({ javaScriptEnabled: javascript });
      await t.page.goto(origin);
      await t.page.keyboard.press('Tab');
      assert(await t.page.locator('.skip-link').evaluate(el => document.activeElement === el));
      const skip = await t.page.locator('.skip-link').boundingBox();
      assert(skip.x >= 0 && skip.y >= 0 && skip.width <= viewport.width);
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
        await t.page.goto(`${origin}/?section=${id}#${id}`); await t.target(id); await t.layout();
      }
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
      await t.finish();
      passed(`${name}: ${javascript ? 'JS' : 'no-JS'} skip focus, keyboard section links, direct URLs, 200% text and no overflow/media`);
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
      assert.deepEqual(t.media, [], 'Section/gallery navigation must not request movies');
      t.mark('return to hero');
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.page.waitForFunction(() => document.querySelector('.hero').dataset.playback === 'playing');
      await t.finish(true);
      passed(`${name}: section/gallery Back/Forward retain stable image links, focus and scroll with no media startup`);
    }
  }
}
