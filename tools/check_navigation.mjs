import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export async function checkNavigation({ setup, origin, output, passed, loaded, closed }) {
  const anchors = ['film', 'pictures', 'about'];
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
      async function navMetrics() {
        return page.evaluate(() => {
          const round = n => Math.round(n * 10) / 10;
          const nav = document.querySelector('.site-nav').getBoundingClientRect();
          const links = [...document.querySelectorAll('.site-nav a')].map(link => {
            const box = link.getBoundingClientRect();
            return { href: link.getAttribute('href'), x: round(box.x), y: round(box.y), width: round(box.width), height: round(box.height) };
          });
          return { width: round(nav.width), height: round(nav.height), links };
        });
      }
      async function expectCurrent(expected) {
        await page.waitForFunction(expected => {
          const marked = [...document.querySelectorAll('.site-nav a[aria-current]')];
          if (expected === null) return marked.length === 0;
          return marked.length === 1 && marked[0].getAttribute('href') === `#${expected}` &&
            marked[0].getAttribute('aria-current') === 'location';
        }, expected);
        const state = await page.evaluate(() => {
          const links = [...document.querySelectorAll('.site-nav a')];
          const marked = links.filter(link => link.hasAttribute('aria-current')).map(link => ({
            href: link.getAttribute('href'),
            value: link.getAttribute('aria-current'),
            ship: link.classList.contains('ship'),
            after: {
              content: getComputedStyle(link, '::after').content,
              width: parseFloat(getComputedStyle(link, '::after').width),
              height: parseFloat(getComputedStyle(link, '::after').height),
            },
          }));
          const unmarkedWithAfter = links.filter(link => !link.hasAttribute('aria-current') && getComputedStyle(link, '::after').content !== 'none')
            .map(link => link.getAttribute('href'));
          return { marked, unmarkedWithAfter };
        });
        assert(state.marked.length <= 1, `At most one active nav link: ${JSON.stringify(state.marked)}`);
        assert.deepEqual(state.unmarkedWithAfter, [], 'Only the active nav link may draw the underline');
        if (expected === null) {
          assert.deepEqual(state.marked, []);
        } else {
          assert.equal(state.marked.length, 1);
          assert.equal(state.marked[0].href, `#${expected}`);
          assert.equal(state.marked[0].value, 'location');
          assert.equal(state.marked[0].ship, false);
          assert.notEqual(state.marked[0].after.content, 'none');
          assert(state.marked[0].after.width > 0 && state.marked[0].after.height > 0, JSON.stringify(state.marked[0].after));
        }
      }
      async function sectionUnderNav() {
        return page.evaluate(() => {
          const navBottom = Math.max(0, document.querySelector('.site-nav').getBoundingClientRect().bottom);
          const line = navBottom + 2;
          const doc = document.documentElement;
          const maxScroll = Math.max(0, doc.scrollHeight - innerHeight);
          const sections = [...document.querySelectorAll('section[aria-labelledby]')];
          const last = sections.at(-1);
          if (maxScroll > 0 && scrollY >= maxScroll - 2 && last.getBoundingClientRect().top < innerHeight) {
            return last.getAttribute('aria-labelledby');
          }
          let active = null;
          for (const section of sections) {
            if (section.getBoundingClientRect().top <= line) active = section.getAttribute('aria-labelledby');
            else break;
          }
          return active;
        });
      }
      async function topAndBack(input, atTop, javascript = true) {
        const previous = page.url();
        const scroll = await page.evaluate(() => scrollY);
        assert(scroll > 0);
        assert.equal(await ship.getAttribute('href'), '#top');
        if (input === 'Enter') await ship.press('Enter');
        else await ship.tap();
        await page.waitForFunction(() => document.activeElement.matches('.hero#top') && scrollY === 0);
        assert.equal(new URL(page.url()).hash, '#top');
        await expectCurrent(null);
        await layout();
        if (atTop) await atTop();
        await page.goBack();
        await page.waitForURL(previous);
        await page.waitForFunction(scroll => scrollY === scroll, scroll);
        assert(await page.locator('#gallery').isHidden());
        if (javascript) await expectCurrent(await sectionUnderNav());
        else await expectCurrent(null);
      }
      async function finish(returnedToHero = false) {
        assert.deepEqual(errors, []);
        if (returnedToHero) {
          assert.equal(media.length, 1);
          assert.match(media[0].url, /hero(-540)?\.mp4/);
        } else assert.deepEqual(media, [], 'Section navigation must not load a movie');
        await context.close();
      }
      return { page, ship, target, layout, navMetrics, expectCurrent, sectionUnderNav, topAndBack, finish, media, mark: value => { phase = value; } };
    }

    for (const javascript of [true, false]) {
      const t = await prepare({ javaScriptEnabled: javascript, reducedMotion: javascript ? 'reduce' : 'no-preference' });
      await t.page.goto(`${origin}/`);
      const baseMetrics = await t.navMetrics();
      assert.deepEqual(await t.page.locator('main > section').evaluateAll(sections =>
        sections.map(section => section.getAttribute('aria-labelledby'))), anchors);
      await t.expectCurrent(null);
      await t.page.keyboard.press('Tab');
      assert(await t.page.locator('.skip-link').evaluate(el => document.activeElement === el));
      const skip = await t.page.locator('.skip-link').boundingBox();
      assert(skip.x >= 0 && skip.y >= 0 && skip.width <= viewport.width);
      await t.page.keyboard.press('Tab');
      assert(await t.ship.isVisible(), 'The menu ship must be a link named Back to top');
      assert.equal(await t.ship.getAttribute('title'), 'Back to top');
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
        await t.expectCurrent(javascript ? id : null);
        assert.deepEqual(await t.navMetrics(), baseMetrics, `Marking #${id} must not change nav dimensions`);
      }
      for (const id of anchors) {
        await t.page.goto(`${origin}/?section=${id}#${id}`);
        await t.target(id); await t.layout();
        await t.expectCurrent(javascript ? id : null);
        assert.deepEqual(await t.navMetrics(), baseMetrics, `Direct #${id} must not change nav dimensions`);
      }
      for (const input of ['Enter', 'tap']) await t.topAndBack(input, null, javascript);
      // Text-only 200% zoom: every font derives from rem, while viewport size stays fixed.
      await t.page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      if (javascript) await t.expectCurrent(await t.sectionUnderNav());
      const zoomMetrics = await t.navMetrics();
      for (const id of anchors) {
        await t.page.locator(`.site-nav a[href="#${id}"]`).press('Enter');
        await t.target(id); await t.layout();
        await t.expectCurrent(javascript ? id : null);
        assert.deepEqual(await t.navMetrics(), zoomMetrics, `Marking #${id} at 200% text must not change nav dimensions`);
      }
      if (javascript && zoomMetrics.height > 80) {
        // Wrapped nav at 200% text: follow the live nav bottom, not the single-row 76px height.
        await t.page.evaluate(navHeight => {
          const about = document.querySelector('section[aria-labelledby="about"]');
          const top = about.getBoundingClientRect().top + scrollY;
          window.scrollTo(0, Math.round(top - (navHeight - 10)));
        }, zoomMetrics.height);
        await t.expectCurrent('about');
        await t.page.evaluate(navHeight => {
          const about = document.querySelector('section[aria-labelledby="about"]');
          const top = about.getBoundingClientRect().top + scrollY;
          window.scrollTo(0, Math.round(top - (navHeight + 20)));
        }, zoomMetrics.height);
        await t.expectCurrent('pictures');
        await t.page.locator('.site-nav a[href="#about"]').press('Enter');
        await t.target('about');
        await t.expectCurrent('about');
      }
      // Wide fallback fonts must not let an unbroken technical link label overflow.
      await t.page.locator('a[href="https://github.com/awtterpip/bevy_oxr"]').evaluate(el => { el.style.fontFamily = 'monospace'; });
      await t.layout();
      await t.page.screenshot({ path: resolve(output, `${name}-navigation-200-${javascript ? 'js' : 'nojs'}.png`) });
      for (const input of ['Enter', 'tap']) await t.topAndBack(input, null, javascript);
      await t.finish();
      passed(`${name}: ${javascript ? 'reduced motion' : 'no-JS'} skip, sections, active nav, About → ship → Back by Enter and tap, 100/200% text, no overflow/media`);
    }

    {
      // Scroll both directions, end-of-page last section, and direct #about link.
      const t = await prepare({ reducedMotion: 'reduce' });
      await t.page.goto(`${origin}/`);
      const baseMetrics = await t.navMetrics();
      const initialUrl = t.page.url();
      const initialHistory = await t.page.evaluate(() => ({ length: history.length, state: history.state }));
      await t.expectCurrent(null);
      await t.page.evaluate(y => window.scrollTo(0, y), Math.round(viewport.height * 0.3));
      await t.expectCurrent(null);
      const stops = await t.page.evaluate(() => {
        const navBottom = Math.max(0, document.querySelector('.site-nav').getBoundingClientRect().bottom);
        const sections = [...document.querySelectorAll('section[aria-labelledby]')].map(section => ({
          id: section.getAttribute('aria-labelledby'),
          y: Math.round(section.getBoundingClientRect().top + scrollY - navBottom + 24),
        }));
        const bottom = Math.max(0, document.documentElement.scrollHeight - innerHeight);
        return { sections, bottom };
      });
      for (const stop of stops.sections) {
        await t.page.evaluate(y => window.scrollTo(0, y), stop.y);
        await t.expectCurrent(stop.id);
        assert.deepEqual(await t.navMetrics(), baseMetrics);
        if (stop.id === 'about' && (name === 'phone' || name === 'desktop')) {
          await t.page.screenshot({ path: resolve(output, `nav-active-${name}-about.png`) });
        }
      }
      await t.page.evaluate(y => window.scrollTo(0, y), stops.bottom);
      await t.expectCurrent('about');
      for (const stop of [...stops.sections].reverse()) {
        await t.page.evaluate(y => window.scrollTo(0, y), stop.y);
        await t.expectCurrent(stop.id);
        assert.deepEqual(await t.navMetrics(), baseMetrics);
      }
      await t.page.evaluate(() => window.scrollTo(0, 0));
      await t.expectCurrent(null);
      assert.equal(t.page.url(), initialUrl, 'Scrolling must not rewrite the URL');
      assert.deepEqual(await t.page.evaluate(() => ({ length: history.length, state: history.state })), initialHistory,
        'Scrolling must not alter history');
      await t.page.goto(`${origin}/#about`);
      await t.target('about');
      await t.expectCurrent('about');
      assert.deepEqual(await t.navMetrics(), baseMetrics);
      await t.finish();
      passed(`${name}: active section tracks scrolling both ways, page bottom and direct #about without changing URL, history or nav size`);
    }

    {
      const t = await prepare({ reducedMotion: 'no-preference' });
      await t.page.clock.install();
      await t.page.goto(`${origin}/#about`);
      await t.target('about');
      await t.expectCurrent('about');
      // Let even the poster timeout and the delayed autoplay callback run at About.
      await t.page.clock.fastForward(11000);
      await t.page.clock.fastForward(1500);
      await t.layout();
      await t.expectCurrent('about');
      assert.deepEqual(t.media, [], 'Direct About visit must not start a film');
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
      passed(`${name}: direct About stays quiet, marks About, ship starts playback once and preserves an explicit pause`);
    }

    {
      // Initial deep links must avoid autoplay even when reduced motion is off.
      const t = await prepare({ reducedMotion: 'no-preference' });
      for (const id of anchors) {
        t.mark(`direct URL #${id}`);
        await t.page.goto(`${origin}/?section=${id}#${id}`); await t.target(id);
        await t.expectCurrent(id);
      }
      t.mark('direct URL');
      await t.page.goto(`${origin}/#pictures`); await t.target('pictures');
      await t.expectCurrent('pictures');
      t.mark('About link');
      await t.page.locator('.site-nav a[href="#about"]').click(); await t.target('about');
      await t.expectCurrent('about');
      t.mark('Pictures link');
      await t.page.locator('.site-nav a[href="#pictures"]').click(); await t.target('pictures');
      await t.expectCurrent('pictures');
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
      await t.expectCurrent('pictures');
      t.mark('reopen with Forward');
      await t.page.goForward(); await loaded(t.page);
      assert.equal(new URL(t.page.url()).hash, '#image-longship');
      t.mark('close with Escape');
      await t.page.keyboard.press('Escape'); await closed(t.page, 2);
      await t.expectCurrent('pictures');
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
      await t.expectCurrent('about');
      t.mark('Forward to Pictures');
      await t.page.goForward(); await t.page.waitForURL(`${origin}/#pictures`);
      await t.page.waitForFunction(scroll => window.scrollY === scroll, scroll);
      assert(await t.page.locator('#gallery').isHidden());
      await t.expectCurrent('pictures');
      await t.finish(true);
      passed(`${name}: section/gallery Back/Forward and ship after Close preserve links, active nav and scroll, no movie until the hero`);
    }
  }

  // Tall viewport where About and the footer stay shorter than the window below the nav:
  // reaching the bottom of the page must still mark About, and scrolling back up restores Pictures.
  {
    const { context, page, errors } = await setup({ viewport: { width: 1440, height: 2200 }, reducedMotion: 'reduce' });
    await page.goto(`${origin}/`);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const atEnd = await page.evaluate(() => {
      const navBottom = document.querySelector('.site-nav').getBoundingClientRect().bottom;
      const aboutTop = document.querySelector('section[aria-labelledby="about"]').getBoundingClientRect().top;
      return { navBottom, aboutTop, scrollY, maxScroll: document.documentElement.scrollHeight - innerHeight };
    });
    assert(atEnd.aboutTop > atEnd.navBottom + 2, `Expected tall viewport where About stays below nav: ${JSON.stringify(atEnd)}`);
    await page.waitForFunction(() => {
      const marked = [...document.querySelectorAll('.site-nav a[aria-current]')];
      return marked.length === 1 && marked[0].getAttribute('href') === '#about' &&
        marked[0].getAttribute('aria-current') === 'location';
    });
    await page.evaluate(y => window.scrollTo(0, y), Math.max(0, atEnd.maxScroll - 120));
    await page.waitForFunction(() => {
      const marked = [...document.querySelectorAll('.site-nav a[aria-current]')];
      return marked.length === 1 && marked[0].getAttribute('href') === '#pictures' &&
        marked[0].getAttribute('aria-current') === 'location';
    });
    assert.deepEqual(errors, []);
    await context.close();
    passed('tall desktop: page end marks About even when About starts below the nav, scrolling up restores Pictures');
  }

  // Screen rotation (portrait <-> landscape) keeps the marker synced with the live layout and wrapped nav.
  {
    const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    async function expectMatchesGeometry() {
      await page.waitForFunction(() => {
        const navBottom = Math.max(0, document.querySelector('.site-nav').getBoundingClientRect().bottom);
        const line = navBottom + 2;
        const doc = document.documentElement;
        const maxScroll = Math.max(0, doc.scrollHeight - innerHeight);
        const sections = [...document.querySelectorAll('section[aria-labelledby]')];
        const last = sections.at(-1);
        let expected = null;
        if (maxScroll > 0 && scrollY >= maxScroll - 2 && last.getBoundingClientRect().top < innerHeight) {
          expected = last.getAttribute('aria-labelledby');
        } else {
          for (const section of sections) {
            if (section.getBoundingClientRect().top <= line) expected = section.getAttribute('aria-labelledby');
            else break;
          }
        }
        const marked = [...document.querySelectorAll('.site-nav a[aria-current]')];
        if (expected === null) return marked.length === 0;
        return marked.length === 1 && marked[0].getAttribute('href') === `#${expected}` &&
          marked[0].getAttribute('aria-current') === 'location';
      });
    }
    await page.goto(`${origin}/#about`);
    await page.waitForFunction(() => document.querySelector('.site-nav a[aria-current="location"]')?.getAttribute('href') === '#about');
    await page.setViewportSize({ width: 844, height: 390 });
    await expectMatchesGeometry();
    await page.locator('.site-nav a[href="#about"]').tap();
    await page.waitForFunction(() => document.querySelector('.site-nav a[aria-current="location"]')?.getAttribute('href') === '#about');
    await page.setViewportSize({ width: 390, height: 844 });
    await expectMatchesGeometry();
    // Three links can fit on one row at 390px even at 200%. Use the
    // narrower phone to exercise a wrapped navigation before rotation.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await expectMatchesGeometry();
    const wrappedHeight = await page.locator('.site-nav').evaluate(el => el.getBoundingClientRect().height);
    assert(wrappedHeight > 80, `Expected wrapped nav at 320px 200% text, got ${wrappedHeight}`);
    await page.setViewportSize({ width: 844, height: 390 });
    await expectMatchesGeometry();
    const unwrappedHeight = await page.locator('.site-nav').evaluate(el => el.getBoundingClientRect().height);
    assert(unwrappedHeight < wrappedHeight, `Expected single-row nav after rotating to 844px (${unwrappedHeight} < ${wrappedHeight})`);
    await page.setViewportSize({ width: 320, height: 640 });
    await expectMatchesGeometry();
    await page.locator('.site-nav a.ship').tap();
    await page.waitForFunction(() => scrollY === 0 && document.querySelectorAll('.site-nav a[aria-current]').length === 0);
    assert.deepEqual(errors, []);
    await context.close();
    passed('rotation: active section follows 390x844 and 320x640 <-> 844x390 at 100% and 200% text without stale nav height');
  }

  // Forced colours (Windows high contrast) replaces backgrounds, so the line must stay visible as a border.
  {
    const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 }, forcedColors: 'active', reducedMotion: 'reduce' });
    await page.goto(`${origin}/#about`);
    await page.waitForFunction(() => document.querySelector('.site-nav a[aria-current="location"]')?.getAttribute('href') === '#about');
    const line = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('.site-nav a[aria-current="location"]'), '::after');
      return { forced: matchMedia('(forced-colors: active)').matches, width: parseFloat(style.borderBottomWidth),
        style: style.borderBottomStyle, color: style.borderBottomColor,
        page: getComputedStyle(document.querySelector('.site-nav')).backgroundColor };
    });
    assert(line.forced && line.width >= 2 && line.style === 'solid' && line.color !== line.page, JSON.stringify(line));
    assert.deepEqual(errors, []);
    await context.close();
    passed('forced colours: the active section line stays visible against the navigation');
  }
}
