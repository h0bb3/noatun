import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export async function checkFilmstrip({ setup, origin, output, passed, loaded }) {
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
    const phone = width < 1000;
    const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: phone,
      isMobile: phone, deviceScaleFactor: phone ? 2 : 1 });
    const activate = button => phone ? button.tap() : button.click();
    const url = id => new URL('#image-' + id, origin).href;
    await page.goto(url('orca'));
    await loaded(page);
    const strip = page.locator('.gallery-bottom .gallery-strip');
    const buttons = strip.locator('button');
    const current = strip.locator('button[aria-current="true"]');
    const picker = page.locator('.gallery-picker select');
    const stage = page.locator('.gallery-stage');
    const shots = await page.locator('.shots a[data-gallery-id]').evaluateAll(links => links.map(link => ({
      id: link.dataset.galleryId, title: link.querySelector('span').textContent, href: link.href,
    })));
    assert.equal(shots.length, 12);
    assert.deepEqual(await buttons.evaluateAll(items => items.map(button => {
      const img = button.querySelector('img');
      return [button.getAttribute('aria-label'), img.src, img.loading, img.decoding, img.alt];
    })), shots.map(({ id, title }) => [title, new URL('img/' + id + '-640.webp', origin).href, 'lazy', 'async', '']));
    const position = () => page.evaluate(() => [scrollX, scrollY, history.length, history.state]);
    const original = await position();
    async function selected(id) {
      await page.waitForURL(url(id));
      await loaded(page);
      const shot = shots.find(item => item.id === id);
      assert.equal(await stage.locator('img').evaluate(img => img.src), shot.href);
      assert.equal(await page.locator('.gallery-description').textContent(), shot.title);
      assert.equal(await picker.inputValue(), id);
      assert.equal(await strip.locator('[aria-current]').count(), 1);
      assert.equal(await current.getAttribute('aria-label'), shot.title);
      assert.equal(await strip.locator('button[tabindex="0"]').getAttribute('aria-label'), shot.title);
      if (await strip.isVisible()) {
        await page.waitForFunction(() => {
          const row = document.querySelector('.gallery-strip');
          const button = row.querySelector('[aria-current]');
          const box = button.getBoundingClientRect(), view = row.getBoundingClientRect();
          return button.querySelector('img')?.naturalWidth === 640 && box.left >= view.left && box.right <= view.right;
        });
      }
      assert.deepEqual(await position(), original, 'Only the strip and the current fragment may move');
    }
    await selected('orca');
    const toolbar = await page.locator('.gallery-toolbar').boundingBox();
    const view = await stage.boundingBox();
    const caption = await page.locator('.gallery-captions').boundingBox();
    const photo = await stage.locator('img').boundingBox();
    assert(toolbar.y + toolbar.height <= view.y && view.y <= photo.y &&
      photo.y + photo.height <= view.y + view.height + 1 && view.y + view.height <= caption.y &&
      caption.y + caption.height <= height);
    assert.equal(await strip.isVisible(), height > 520);
    if (height > 520) {
      const box = await strip.boundingBox();
      assert(box.y >= caption.y + caption.height && box.y + box.height <= height && box.x >= 0);
      assert(Math.abs(2 * box.x + box.width - width) <= 1, 'Centre the strip');
      assert.equal(await strip.evaluate(el => el.scrollWidth > el.clientWidth), phone);
      let right = -Infinity;
      for (const button of await buttons.all()) {
        const rect = await button.boundingBox();
        assert(rect.width >= 44 && rect.height >= 44 && rect.x >= right &&
          rect.y >= box.y && rect.y + rect.height <= box.y + box.height);
        if (!phone) assert(rect.x >= box.x && rect.x + rect.width <= box.x + box.width);
        right = rect.x + rect.width;
      }
      await strip.evaluate(el => Promise.all([...el.querySelectorAll('img')].filter(img => {
        const box = img.getBoundingClientRect(), row = el.getBoundingClientRect();
        return box.right > row.left && box.left < row.right;
      }).map(img => img.decode())));
    }
    await page.screenshot({ path: resolve(output, `filmstrip-${width}.png`), scale: 'css' });
    if (height > 520) {
      await activate(buttons.nth(1));
      await selected('hammerheads');
      const picture = await stage.locator('img').elementHandle();
      await activate(current);
      assert(await picture.evaluate(img => img.isConnected), 'The current button must not restart the load');
      await activate(page.locator('.gallery-next'));
      await selected('longship');
      await activate(page.locator('.gallery-prev'));
      await selected('hammerheads');
      await picker.selectOption('night');
      await selected('night');
      await current.focus();
      for (const [key, id] of [['Home', 'great-white'], ['ArrowRight', 'hammerheads'], ['End', 'night']]) {
        await page.keyboard.press(key);
        await selected(id);
        assert(await current.evaluate(button => button === document.activeElement));
      }
      const arrows = () => page.locator('.gallery-nav').evaluateAll(items => items.map(el => el.getBoundingClientRect().y));
      const beforeZoom = await arrows();
      await page.keyboard.press('+');
      assert(await strip.isHidden());
      assert((await stage.boundingBox()).height >= view.height + 44);
      assert.deepEqual(await arrows(), beforeZoom, 'Hiding the strip must not move either arrow');
      await page.keyboard.press('0');
      await selected('night');
      assert(await strip.isVisible());
      if (phone) {
        await current.focus();
        await page.setViewportSize({ width: height, height: width });
        await strip.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement.matches('.gallery-stage'));
        await page.keyboard.press('Home');
        await selected('great-white');
        await page.setViewportSize({ width, height });
        await strip.waitFor();
        await selected('great-white');
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
    passed(`Filmstrip ${width}×${height}: ${height > 520 ? 'layout, jump, focus, history, picker, arrows and zoom' : 'hidden, full stage'}`);
  }
}
