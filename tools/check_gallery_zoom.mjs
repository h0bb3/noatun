import assert from 'node:assert/strict';
import { resolve } from 'node:path';

// Use the rendered bitmap, independent of the viewer's scroll and scale state.
export async function checkZoomSteps({ setup, origin, output, passed, loaded }) {
  for (const [width, height, text] of [[390, 844, 100], [1440, 1000, 100], [844, 390, 100], [320, 390, 200]]) {
    const touch = width < 1000;
    const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
      deviceScaleFactor: touch ? 2 : 1, reducedMotion: 'reduce' });
    await page.goto(new URL('#image-hammerheads', origin).href);
    if (text !== 100) await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, text);
    await loaded(page);
    const stage = page.locator('.gallery-stage');
    const picture = stage.locator('img');
    const plus = page.getByRole('button', { name: 'Zoom in', exact: true });
    const minus = page.getByRole('button', { name: 'Zoom out', exact: true });
    const press = button => touch ? button.tap() : button.click();
    const entry = () => page.evaluate(() => [location.href, history.length, history.state]);
    const original = await entry();
    const requests = [];
    page.on('request', r => { if (r.resourceType() === 'image') requests.push(r.url()); });
    const view = await stage.boundingBox();
    const fit = await picture.boundingBox();
    const toolbar = () => page.locator('.gallery-toolbar :is(select, button)').evaluateAll(controls =>
      controls.map(el => el.getBoundingClientRect().toJSON()));
    const buttons = await toolbar();
    let right = 0;
    for (const box of buttons) {
      assert(box.width >= 44 && box.height >= 44 && box.top >= 0 && box.bottom <= view.y &&
        box.left >= right && box.right <= width, `Toolbar at ${width}px, ${text}%: ${JSON.stringify(box)}`);
      right = box.right;
    }
    const near = (a, b) => assert(Math.abs(a - b) <= 2, `${width}px: expected ${b}, got ${a}`);
    const centre = (img, x, y, viewport = view) => {
      near(img.x + img.width * x, viewport.x + viewport.width / 2);
      near(img.y + img.height * y, viewport.y + viewport.height / 2);
    };
    const widths = [fit.width];
    async function check(level) {
      const img = await picture.boundingBox();
      assert.equal(await minus.isDisabled(), level === 0);
      assert.equal(await plus.isDisabled(), level === 4);
      assert.equal(await stage.evaluate(el => el.classList.contains('is-zoomed')), level > 0);
      assert.equal(await page.locator('.gallery-zoom output').textContent(), `${Math.round(img.width / fit.width * 10) / 10}×`);
      assert.deepEqual(await toolbar(), buttons);
      if (level === 0) assert.deepEqual(img, fit);
      if (widths[level]) near(img.width, widths[level]);
      else {
        assert(img.width > widths[level - 1]);
        widths.push(img.width);
      }
      return img;
    }
    await check(0);
    for (let level = 1; level <= 4; level++) {
      await press(plus);
      centre(await check(level), .5, .5);
    }
    assert(widths[4] >= 1279 && widths[4] >= 2 * fit.width - 1);
    await page.keyboard.press('+');
    await check(4);
    for (let level = 3; level >= 0; level--) {
      await press(minus);
      await check(level);
    }

    // Pick an off-centre shark. Further steps keep that point under the
    // original press on each scrollable axis, up to the nearest edge.
    const x = Math.round(fit.x + fit.width * .25), y = Math.round(fit.y + fit.height * .45);
    const fx = (x - fit.x) / fit.width, fy = (y - fit.y) / fit.height;
    if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    for (const level of [2, 3, 4]) {
      if (level > 2) await press(plus);
      const img = await check(level);
      const offset = (target, size, available) => size <= available ? (available - size) / 2
        : Math.min(0, Math.max(available - size, target));
      near(img.x - view.x, offset(x - view.x - fx * img.width, img.width, view.width));
      near(img.y - view.y, offset(y - view.y - fy * img.height, img.height, view.height));
      if (level === 2) await page.screenshot({ path: resolve(output, `zoom-${width}-detail.png`), scale: 'css' });
    }

    // Pan at the third level. One axis can still be completely visible.
    // Step again in the very same task, before scroll events are delivered.
    await page.keyboard.press('-');
    const third = await check(3);
    const targetX = third.width > view.width * 1.15 ? .55 : .5;
    const targetY = third.height > view.height * 1.15 ? .55 : .5;
    assert(targetX !== .5 || targetY !== .5);
    const panned = await stage.evaluate((el, [x, y]) => {
      const img = el.querySelector('img').getBoundingClientRect();
      el.scrollTo(x * img.width - el.clientWidth / 2, y * img.height - el.clientHeight / 2);
      // WebKit can round the pan down before the next magnification.
      const box = el.querySelector('img').getBoundingClientRect().toJSON();
      document.querySelector('.gallery-zoom-in').click();
      return box;
    }, [targetX, targetY]);
    centre(panned, targetX, targetY);
    const cx = (view.x + view.width / 2 - panned.x) / panned.width;
    const cy = (view.y + view.height / 2 - panned.y) / panned.height;
    centre(await check(4), cx, cy);
    await press(minus);
    centre(await check(3), cx, cy);
    if (width === 390) {
      // The short axis becomes scrollable in landscape. The chosen level
      // and the panned subject should survive both changes of stage size.
      const rotate = async size => {
        await page.setViewportSize(size);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      };
      await rotate({ width: height, height: width });
      const rotated = await picture.boundingBox(), landscape = await stage.boundingBox();
      assert(third.height < view.height && rotated.height > landscape.height);
      centre(rotated, cx, cy, landscape);
      await rotate({ width, height });
      centre(await check(3), cx, cy);
    }
    await page.keyboard.press('0');
    await check(0);
    await page.keyboard.press('=');
    await check(1);
    await page.keyboard.press('Space');
    await check(0);
    assert.deepEqual(await entry(), original);
    assert.deepEqual(requests, [], 'Zooming must reuse the selected delivery image');
    await plus.press('Enter');
    await check(1);
    assert(await plus.evaluate(el => el === document.activeElement));
    await page.keyboard.press('ArrowRight');
    await page.waitForURL(new URL('#image-longship', origin).href);
    await loaded(page);
    await check(0);
    assert(await stage.evaluate(el => el === document.activeElement));
    assert.deepEqual(errors, []);
    await context.close();
    passed(`Zoom ${width}×${height}, ${text}%: ${widths.map(Math.round).join(' → ')}px, point, pan, fit, focus and reset`);
  }
}
