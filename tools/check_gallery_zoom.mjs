import assert from 'node:assert/strict';
import { resolve } from 'node:path';

// Use the rendered bitmap, independent of the viewer's scroll and scale state.
export async function checkZoomSteps({ setup, origin, output, passed, loaded }) {
  for (const [width, height, text] of [[390, 844, 100], [1440, 1000, 100], [844, 390, 100], [320, 568, 100], [320, 390, 200]]) {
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
    const reset = page.locator('.gallery-zoom-fit');
    for (const [selector, title, shortcut] of [
      ['.gallery-prev', 'Previous image (←)', 'ArrowLeft'],
      ['.gallery-next', 'Next image (→)', 'ArrowRight'],
      ['.gallery-close', 'Close (Esc)', 'Escape'],
      ['.gallery-zoom-out', 'Zoom out (−)', '-'],
      ['.gallery-zoom-fit', 'Show the whole picture (0)', '0'],
      ['.gallery-zoom-in', 'Zoom in (+)', 'Plus ='],
      ['.gallery-copy', 'Copy image link (C)', 'C'],
      ['.gallery-help', 'Shortcuts (?)', '?'],
      ['.gallery-fullscreen', 'Fullscreen (F)', 'F'],
      ['.shortcuts-close', 'Close shortcuts (Esc)', 'Escape'],
    ]) {
      const button = page.locator(selector);
      assert.equal(await button.getAttribute('title'), title);
      assert.equal(await button.getAttribute('aria-keyshortcuts'), shortcut);
    }
    const press = button => touch ? button.tap() : button.click();
    const entry = () => page.evaluate(() => [location.href, history.length, history.state]);
    const original = await entry();
    const fitView = await stage.boundingBox();
    const strip = page.locator('.gallery-strip');
    const hasStrip = await strip.isVisible();
    // WebKit can start the strip's initial lazy requests after the main image
    // loads. Let the visible thumbnails settle before measuring zoom traffic.
    if (hasStrip) await strip.locator('img').evaluateAll(images => Promise.all(images.filter(img => {
      const box = img.getBoundingClientRect();
      return box.right > 0 && box.left < innerWidth;
    }).map(img => img.decode())));
    const requests = [];
    page.on('request', r => { if (r.resourceType() === 'image') requests.push(r.url()); });
    const fit = await picture.boundingBox();
    const toolbar = () => page.locator('.gallery-toolbar :is(select, button)').evaluateAll(controls =>
      controls.filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().toJSON()));
    const buttons = await toolbar();
    let right = 0;
    for (const box of buttons) {
      assert(box.width >= 44 && box.height >= 44 && box.top >= 0 && box.bottom <= fitView.y &&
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
      assert.equal(await strip.isVisible(), level === 0 && hasStrip);
      assert.equal(await page.locator('.gallery-zoom output').textContent(), `${Math.round(img.width / fit.width * 10) / 10}×`);
      const label = await page.locator('.gallery-zoom output').textContent();
      assert.equal(await reset.textContent(), label);
      assert.equal(await reset.getAttribute('aria-label'), `Reset zoom from ${label}`);
      assert.equal(await reset.isDisabled(), level === 0);
      // A 320px viewer, or 200% text, has no room for the scale.
      assert.equal(await reset.isVisible(), text === 100 && width > 320);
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
    await press(plus);
    const view = await stage.boundingBox();
    assert.equal(view.y, fitView.y);
    assert(hasStrip ? view.height >= fitView.height + 44 : view.height === fitView.height);
    centre(await check(1), .5, .5);
    for (let level = 2; level <= 4; level++) {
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
    if (text === 100 && width > 320) {
      for (const level of [1, 4]) {
        for (let step = 0; step < level; step++) await press(plus);
        await check(level);
        await press(reset);
        await check(0);
        assert(await stage.evaluate(el => el === document.activeElement));
      }
      await press(plus);
      await reset.press('Enter');
      await check(0);
      assert(await stage.evaluate(el => el === document.activeElement));
    }
    if (width === 390) {
      // Doubling the text hides the scale. Focus must stay in the viewer.
      const resize = size => page.evaluate(async size => {
        document.documentElement.style.fontSize = size;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, size);
      await press(plus);
      await reset.focus();
      await resize('200%');
      assert(await reset.isHidden());
      assert(await stage.evaluate(el => el === document.activeElement));
      await page.keyboard.press('0');
      await resize('');
      await check(0);
    }
    if (!touch) await checkWheel({ page, stage, picture, view, check });
    await page.keyboard.press('=');
    await check(1);
    // Unicode minus (U+2212) steps zoom out just like ASCII hyphen-minus and focuses the stage.
    await page.locator('.gallery-close').focus();
    const unicodeMinusPrevented = await page.locator('.gallery-close').evaluate(el => {
      const event = new KeyboardEvent('keydown', { key: '−', bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(unicodeMinusPrevented, true);
    await check(0);
    assert(await stage.evaluate(el => el === document.activeElement));
    // IME composition must not trigger zoom, navigation, copy or Enter/Space shortcuts.
    const composing = keys => stage.evaluate((el, keys) => keys.map(key => {
      const event = new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }), keys);
    assert.deepEqual(await composing(['+', '=', '-', '−', '0', 'Enter', ' ', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'c', 'C']),
      Array(13).fill(false));
    await page.locator('.gallery-next').focus();
    const composingTabPrevented = await page.locator('.gallery-next').evaluate(el => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', isComposing: true, bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(composingTabPrevented, false);
    assert(await page.locator('.gallery-next').evaluate(el => el === document.activeElement));
    await stage.focus();
    await check(0);
    assert.equal(page.url(), new URL('#image-hammerheads', origin).href);
    assert(await page.locator('#gallery-link-value').isHidden());
    assert.equal(await page.locator('.gallery-copy-status').textContent(), '');
    await page.keyboard.press('=');
    await check(1);
    assert.deepEqual(await composing(['+', '=', '-', '−', '0', 'Enter', ' ']), Array(7).fill(false));
    await check(1);
    assert.equal(page.url(), new URL('#image-hammerheads', origin).href);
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

// Ctrl+wheel is also how browsers report a trackpad pinch.
async function checkWheel({ page, stage, picture, view, check }) {
  await page.evaluate(() => {
    window.wheels = [];
    window.addEventListener('wheel', event => wheels.push(event.defaultPrevented));
  });
  let sent = 0;
  const wheel = async delta => {
    await page.mouse.wheel(0, delta);
    await page.waitForFunction(count => wheels.length >= count, ++sent);
    return page.evaluate(() => wheels.at(-1));
  };
  const size = () => page.evaluate(() => [innerWidth, devicePixelRatio, visualViewport.scale]);
  const before = await size();
  const fit = await picture.boundingBox();
  const x = Math.round(fit.x + fit.width * .3), y = Math.round(fit.y + fit.height * .4);
  // The picture point under the pointer stays there on each step, except
  // where an edge or a centred short axis decides the position.
  const under = async level => {
    const old = await picture.boundingBox();
    return async () => {
      const img = await check(level);
      const place = (at, start, length, next, origin, room) => next <= room ? origin + (room - next) / 2
        : Math.min(origin, Math.max(origin + room - next, at - (at - start) / length * next));
      for (const [got, want] of [
        [img.x, place(x, old.x, old.width, img.width, view.x, view.width)],
        [img.y, place(y, old.y, old.height, img.height, view.y, view.height)],
      ]) assert(Math.abs(got - want) <= 2, `Wheel step ${level}: expected ${want}, got ${got}`);
    };
  };
  await page.mouse.move(x, y);
  await page.keyboard.down('Control');
  for (const level of [1, 2, 3, 4]) {
    const verify = await under(level);
    assert.equal(await wheel(-120), true);
    await verify();
  }
  assert.equal(await wheel(-120), true, 'The page must not zoom at the largest step');
  await check(4);
  await page.keyboard.up('Control');
  assert.equal(await wheel(60), false, 'An ordinary wheel keeps its native pan');
  await check(4);
  await page.keyboard.down('Control');
  for (const level of [3, 2, 1, 0]) {
    assert.equal(await wheel(120), true);
    await check(level);
  }
  assert.equal(await wheel(120), true, 'The page must not zoom out from the whole picture');
  await check(0);
  // Pinch deltas are small. A pause or a change of direction starts over.
  // The events share a task so a busy machine cannot stretch the gaps.
  const pinch = deltas => stage.evaluate((el, deltas) => {
    for (const deltaY of deltas) el.dispatchEvent(new WheelEvent('wheel',
      { deltaY, ctrlKey: true, bubbles: true, cancelable: true, clientX: 700, clientY: 400 }));
  }, deltas);
  await pinch([-10, -10, 10, -10, -10]);
  await check(0);
  await page.waitForTimeout(350);
  await pinch([-10, -10]);
  await check(0);
  await page.waitForTimeout(350);
  await pinch([-10, -10, -10]);
  await check(1);
  await page.waitForTimeout(350);
  await pinch([10, 10, 10]);
  await check(0);
  // Half a step must not carry over when another control changes the scale.
  await page.locator('.gallery-zoom-in').click();
  await stage.evaluate(el => {
    const half = () => el.dispatchEvent(new WheelEvent('wheel',
      { deltaY: -15, ctrlKey: true, bubbles: true, cancelable: true, clientX: 700, clientY: 400 }));
    half();
    document.querySelector('.gallery-zoom-fit').click();
    half();
  });
  await check(0);
  sent = await page.evaluate(() => wheels.length);
  // The arrows cover the edges of the picture. Beside it, use its edge.
  const next = await page.locator('.gallery-next').boundingBox();
  await page.mouse.move(next.x + next.width / 2, next.y + next.height / 2);
  assert.equal(await wheel(-120), true);
  await check(1);
  assert.equal(await wheel(120), true);
  await check(0);
  // Outside the picture area the browser's own zoom is left alone.
  await page.mouse.move(view.x + view.width / 2, view.y / 2);
  assert.equal(await wheel(-120), false);
  await check(0);
  await page.keyboard.up('Control');
  assert.deepEqual(await size(), before);
}
