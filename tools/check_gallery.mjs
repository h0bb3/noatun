// Browser regression checks: npm ci, then CHROMIUM=/path/to/chromium npm test.
// playwright-core never downloads a browser during dependency installation.
// PLAYWRIGHT_MODULE may name an existing installation's index.mjs.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { access, mkdir, writeFile, stat } from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkGalleryRecovery } from './check_gallery_recovery.mjs';
import { checkGalleryHistory, checkRapidHistory } from './check_gallery_history.mjs';
import { checkGalleryOpeners } from './check_gallery_openers.mjs';
import { checkZoomSteps } from './check_gallery_zoom.mjs';
import { checkFilmstrip } from './check_gallery_strip.mjs';
import { checkSlideshow } from './check_gallery_slideshow.mjs';
import { checkShortcuts } from './check_gallery_shortcuts.mjs';
import { checkFullscreen } from './check_gallery_fullscreen.mjs';
import { checkHeroPlayback } from './check_hero_playback.mjs';
import { checkPrint } from './check_print.mjs';
import { checkFilmPlayer } from './check_film_player.mjs';
import { checkNavigation } from './check_navigation.mjs';
import { checkAccessibility } from './check_accessibility.mjs';
import { checkLoadBudget } from './check_load_budget.mjs';
import { checkReadability } from './check_readability.mjs';
import { checkLoadBudgetFailures } from './check_load_budget_failures.mjs';
import { denyClipboard, missingImage } from './recovery_fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webkitOnly = process.argv.includes('--webkit');
const shortcutsOnly = process.argv.includes('--shortcuts') || process.argv.includes('--shortcuts-live');
const fullscreenOnly = process.argv.includes('--fullscreen') || process.argv.includes('--fullscreen-live');
const live = ['--readability-live', '--filmstrip-live'].includes(process.argv[2]) || process.argv.includes('--shortcuts-live') || process.argv.includes('--fullscreen-live');
const readabilityOnly = ['--readability', '--readability-live'].includes(process.argv[2]);
const stripOnly = ['--filmstrip', '--filmstrip-live'].includes(process.argv[2]);
const output = resolve(root, '.local/gallery-qa', live ? 'live' : '', webkitOnly ? 'webkit' : '');
await mkdir(output, { recursive: true });
const baseline = process.env.BASELINE_HTML;
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  try {
    let path = new URL(req.url, 'http://localhost').pathname;
    const before = path.startsWith('/before/');
    if (before) path = path.slice('/before'.length);
    if (path === '/') path = '/index.html';
    if (!['/index.html', '/favicon.ico', '/gallery-history.js', '/hero-playback.js', '/film-player.js', '/section-nav.js'].includes(path) && !/^\/img\/[\w.-]+$/.test(path)) {
      res.writeHead(404).end(); return;
    }
    const file = before && path === '/index.html' && baseline ? resolve(baseline) : resolve(root, path.slice(1));
    const info = await stat(file);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Content-Length': info.size });
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end(); }
});
let browser, origin;
const results = { checks: [], network: [], zoomResize: [] };

async function setup(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...options });
  context.setDefaultTimeout(10000);
  context.setDefaultNavigationTimeout(20000);
  // More specific player fixtures registered later take precedence. No
  // unexpected third-party request should reach the network, even on failure.
  const errors = [];
  const site = new URL(origin).origin;
  await context.route(url => url.origin !== site, route => {
    errors.push('Unexpected external request: ' + route.request().url());
    return route.abort('blockedbyclient');
  });
  // Avoid recording synthetic test visits in the owner's analytics.
  await context.route('https://gc.zgo.at/**', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
  const page = await context.newPage();
  page.on('pageerror', error => { errors.push(error.message); console.error(error); });
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return { context, page, errors };
}
async function loaded(page) {
  await page.waitForFunction(() => {
    const img = document.querySelector('.gallery-stage img');
    return img && !img.hidden && img.complete && img.naturalWidth === 1280;
  });
}
async function count(page, value) {
  await page.waitForFunction(value => document.querySelector('.gallery-count').textContent === `${value} / 12`, value);
  await loaded(page);
  assert.equal(await page.locator('.gallery-picker select').evaluate(el => el.selectedIndex), value - 1);
}
async function closed(page, index) {
  await page.waitForFunction(() => !document.querySelector('#gallery').open && document.documentElement.style.overflow === '');
  await page.waitForFunction(index => [...document.querySelectorAll('.shots a')].indexOf(document.activeElement) === index, index);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.shots a')].indexOf(document.activeElement)), index);
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow), '');
}
async function scrollGallery(page) {
  for (const image of await page.locator('.shots img').all()) await image.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('.shots img')].every(img => img.complete && img.naturalWidth));
}
function passed(name) { results.checks.push(name); console.log(`PASS ${name}`); }

async function launchBrowser() {
  if (webkitOnly) {
    const { webkit } = await import('playwright-core');
    return webkit.launch();
  }
  if (!process.env.GITHUB_ACTIONS) {
    console.log('SKIP optional WebKit gallery checks. Run separately with npm run test:webkit.');
  }
  let chromium;
  try {
    ({ chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core'));
  } catch (cause) {
    throw new Error('Cannot load Playwright. Run npm ci in the repository root, or check PLAYWRIGHT_MODULE.', { cause });
  }
  const executablePath = process.env.CHROMIUM || chromium.executablePath();
  try {
    await access(executablePath, constants.X_OK);
  } catch (cause) {
    throw new Error(`Chromium is missing or not executable: ${executablePath}\n` +
      'Set CHROMIUM=/absolute/path/to/chromium to an installed browser, or explicitly download one with:\n' +
      '  npm exec -- playwright-core install chromium\nNo browser is downloaded by npm ci or npm test.', { cause });
  }
  return chromium.launch({ executablePath, headless: true });
}

try {
  // Start the server only after the browser is ready; all later failures share cleanup.
  browser = await launchBrowser();
  results.browser = browser.version();
  if (live) {
    origin = 'https://h0bb3.github.io/noatun/';
  } else {
    await new Promise((ready, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', ready);
    });
    origin = `http://127.0.0.1:${server.address().port}`;
    console.log(`Gallery test server: ${origin}`);
  }
  if (shortcutsOnly) await checkShortcuts({ setup, origin, output, passed, loaded });
  else if (fullscreenOnly) await checkFullscreen({ setup, origin, output, passed, loaded });
  else if (stripOnly) await checkFilmstrip({ setup, origin, output, passed, loaded });
  else if (webkitOnly) {
    const { checkGalleryWebKit } = await import('./check_gallery_webkit.mjs');
    await checkFilmstrip({ setup, origin, output, passed, loaded });
    await checkSlideshow({ setup, origin, output, passed, loaded });
    await checkShortcuts({ setup, origin, output, passed, loaded });
    await checkFullscreen({ setup, origin, output, passed, loaded });
    await checkZoomSteps({ setup, origin, output, passed, loaded });
    await checkRapidHistory({ setup, origin, passed, loaded, closed });
    await checkPortraitArrows();
    await checkGalleryWebKit({ setup, origin, output, passed, loaded });
  } else if (readabilityOnly) await readability();
  else await checkAll();
} catch (error) {
  results.error = error.stack;
  for (const context of browser?.contexts() || []) for (const page of context.pages()) {
    console.error(await page.evaluate(() => ({ hero: document.querySelector('.hero')?.dataset.playback,
      source: document.querySelector('#hero-video source')?.getAttribute('src'),
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      focus: document.activeElement?.className })).catch(() => null));
    await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
  }
  throw error;
} finally {
  // Even a browser-close or report-write failure must not leave the server alive.
  try {
    await browser?.close();
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(done => server.close(done));
  }
  console.log('Closed browser and local server');
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2) + '\n');
}
console.log('PASS browser and local server cleanup');

function readability() {
  return checkReadability({ setup, origin, root, output, passed, loaded, scrollGallery });
}

async function checkReports() {
  // Run all reports before any playback assertions can fail on a missing film.
  // Sequential (the budget is timed), with independent results even on failure.
  const failed = [];
  for (const check of [
    () => checkLoadBudget({ setup, origin, root, output, passed }),
    readability,
    () => checkAccessibility({ setup, origin, root, output, passed, loaded }),
  ]) await check().catch(error => { console.error(error); failed.push(error); });
  if (failed.length) throw failed.length === 1 ? failed[0] : new AggregateError(failed, failed.map(error => error.message).join('; '));
  await checkLoadBudgetFailures({ setup, origin, root, output, passed });
}

async function checkPortraitArrows() {
  const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const url = new URL('#image-great-white', origin).href;
  await page.goto(new URL('#pictures', origin).href);
  const thumbnail = page.locator('[data-gallery-id="hammerheads"] img');
  await thumbnail.scrollIntoViewIfNeeded();
  await thumbnail.evaluate(img => img.decode());
  await page.locator('[data-gallery-id="great-white"]').tap();
  await count(page, 1);
  const stage = page.locator('.gallery-stage');
  const prev = page.locator('.gallery-prev'), next = page.locator('.gallery-next');
  const arrows = () => Promise.all([prev.boundingBox(), next.boundingBox()]);
  const tap = box => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  async function checkButtons() {
    const photo = await stage.locator('img').boundingBox();
    const view = await stage.boundingBox();
    assert(photo.height > 0 && photo.y >= view.y - .1 && photo.x >= view.x && photo.x + photo.width <= view.x + view.width &&
      Math.abs(photo.height - photo.width * 9 / 16) < 1, 'The whole fitted photo stays inside the stage');
    for (const box of await arrows()) {
      assert(box.width >= 44 && box.height >= 44 && box.y >= photo.y + photo.height &&
        box.y + box.height <= view.y + view.height, `Arrow must fit below the photo: ${JSON.stringify({ box, photo, view })}`);
    }
  }
  await checkButtons();
  // The old Previous button intercepted the great white's tail here.
  await page.touchscreen.tap(46, 428);
  assert.equal(page.url(), url);
  assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
  await page.touchscreen.tap(46, 428);
  assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
  await prev.tap(); await count(page, 12);
  await next.tap(); await count(page, 1);
  assert.equal(page.url(), url);
  // Only 52px remain below the photo when the caption wraps in DejaVu Sans.
  await page.setViewportSize({ width: 320, height: 390 });
  await checkButtons();
  assert.deepEqual(errors, []);
  passed('Portrait arrows clear the fitted picture, tail taps zoom and fit, both arrows wrap');

  // Two distinct presses at the same point must still browse if the
  // intervening image fails. A locator tap would follow a moving arrow.
  const picker = page.getByRole('combobox', { name: 'Choose picture', exact: true });
  for (const [width, height, size] of [[390, 844, '100%'], [320, 568, '200%']]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => { document.documentElement.style.fontSize = value; }, size);
    await picker.selectOption('great-white');
    await count(page, 1);
    await checkButtons();
    const start = await arrows();
    await page.route('**/img/hammerheads.webp', route => route.fulfill(missingImage), { times: 1 });
    await tap(start[1]);
    await page.locator('.gallery-retry').waitFor();
    assert(await stage.locator('canvas').isVisible());
    assert.deepEqual(await arrows(), start, 'A failed image must not move either arrow');
    await page.waitForTimeout(400); // Beyond the 300ms double-tap window.
    await tap(start[1]);
    await count(page, 3);
    assert.equal(page.url(), new URL('#image-longship', origin).href);
    passed(`Portrait Next stays under the finger through a failed image and preview at ${width}px, ${size}`);
  }

  // Start on a short caption. Reserving extra space only after the first
  // long caption appears would still lose the second press on Previous.
  const start = await arrows();
  for (const n of [2, 1, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]) {
    await tap(start[0]);
    await count(page, n);
    await checkButtons();
    assert.deepEqual(await arrows(), start, `Caption ${n} moved the arrows`);
    const caption = await page.locator('.gallery-description').boundingBox();
    assert(caption.y >= start[0].y + start[0].height && caption.y + caption.height <= 568,
      `Caption ${n} must fit below the controls`);
  }
  assert.doesNotMatch(await page.locator('.gallery-captions').ariaSnapshot(), /Hammerheads/,
    'Only the current caption belongs in the accessibility tree');
  await tap(start[1]);
  await count(page, 2);
  await page.waitForTimeout(1200);
  await tap(start[1]);
  await count(page, 3);
  passed('At 200% text both arrows stay under the finger across all twelve captions');

  await page.evaluate(denyClipboard);
  await picker.selectOption('great-white');
  await count(page, 1);
  await page.locator('.gallery-copy').tap();
  const field = page.getByRole('textbox', { name: 'Copy this link' });
  await field.waitFor();
  await checkButtons();
  await page.setViewportSize({ width: 568, height: 320 });
  const landscape = await stage.locator('img').boundingBox();
  assert(landscape.height > 0 && landscape.x >= (await prev.boundingBox()).x + 48 &&
    landscape.x + landscape.width <= (await next.boundingBox()).x, 'Rotated picture fits between the arrows');
  await page.setViewportSize({ width: 320, height: 390 });
  await checkButtons();
  assert(await field.evaluate(el => el === document.activeElement));
  const input = await field.boundingBox();
  assert(input.y >= 7 && input.y + input.height + 7 <= 390, 'Manual copy focus ring must fit');
  await next.tap();
  await count(page, 2);
  assert(await field.isHidden());
  await checkButtons();
  await page.setViewportSize({ width: 320, height: 568 });
  assert.deepEqual(await arrows(), start, 'Restore the original arrow positions after rotation and copy');
  assert.deepEqual(errors.filter(error => !/Failed to load resource:.*404/.test(error)), []);
  await context.close();
  passed('Large text, rotation and manual copy keep the fitted photo and navigation accessible');
}

async function checkZoomResize(phone) {
  const start = phone ? { width: 390, height: 844 } : { width: 1000, height: 760 };
  const large = phone ? { width: 844, height: 390 } : { width: 1920, height: 1060 };
  const name = phone ? 'phone' : 'desktop';
  const { context, page, errors } = await setup({ viewport: start, isMobile: phone, hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1, reducedMotion: 'reduce' });
  await page.addInitScript(denyClipboard);
  await page.goto(origin + '/#image-orca');
  await loaded(page);
  const stage = page.locator('.gallery-stage');
  const picture = stage.locator('img');
  const entry = () => page.evaluate(() => [location.href, history.length, history.state]);
  const original = await entry();
  if (phone) await picture.tap(); else await stage.press('Enter');
  // Use the largest level for the two-axis edge and in-progress drag checks.
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  assert(await page.getByRole('button', { name: 'Zoom in' }).isDisabled());

  // Measure the rendered image, independently of the viewer's zoom/scroll math.
  async function measure(step) {
    const sample = await stage.evaluate(async el => {
      // Allow layout, ResizeObserver and any resulting scroll event to run.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const view = el.getBoundingClientRect(), img = el.querySelector('img').getBoundingClientRect();
      return { x: (view.left + view.width / 2 - img.left) / img.width,
        y: (view.top + view.height / 2 - img.top) / img.height,
        width: img.width, height: img.height, viewWidth: view.width, viewHeight: view.height,
        zoomed: el.classList.contains('is-zoomed'), focused: document.activeElement === el };
    });
    results.zoomResize.push({ name, step, ...sample });
    assert(sample.zoomed);
    return sample;
  }
  function centred(before, after) {
    const dx = (after.x - before.x) * after.width, dy = (after.y - before.y) * after.height;
    assert(Math.hypot(dx, dy) <= 2, `${name}: centre moved by (${dx}, ${dy}) CSS px`);
  }
  if (phone) {
    await stage.evaluate(el => el.scrollBy(el.scrollWidth * .09, -el.scrollHeight * .05));
  } else {
    await page.mouse.move(640, 350);
    await page.mouse.down();
    await page.mouse.move(460, 405, { steps: 5 });
  }
  const panned = await measure('panned');
  assert(panned.x > .55, 'Start away from the image centre');
  const requests = [];
  if (phone) page.on('request', request => { if (request.resourceType() === 'image') requests.push(request.url()); });
  await page.setViewportSize(large);
  const resized = await measure('resized');
  centred(panned, resized);
  assert(resized.width > resized.viewWidth && resized.height > resized.viewHeight);
  await page.screenshot({ path: resolve(output, `${name}-zoom-resized.png`), scale: 'css' });
  if (!phone) {
    // Continue the same drag in the new window, then undo just this movement.
    const scroll = () => stage.evaluate(el => [el.scrollLeft, el.scrollTop]);
    const [left, top] = await scroll();
    await page.mouse.move(435, 420);
    assert.deepEqual(await scroll(), [left + 25, top - 15]);
    await page.mouse.move(460, 405);
    await page.mouse.up();
  }
  await page.setViewportSize(start);
  const back = await measure('back');
  centred(resized, back);
  centred(panned, back);
  assert(resized.focused && back.focused);
  assert.deepEqual(await entry(), original);

  if (phone) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
    assert.equal(await page.evaluate(() => visualViewport.scale), 2);
    assert.deepEqual(await measure('browser zoom'), back);
    await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await stage.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    const edge = await measure('right edge');
    await page.setViewportSize(large);
    const clamped = await measure('edge rotated');
    const limit = clamped.width - clamped.viewWidth / 2;
    assert(edge.x * clamped.width > limit, 'Rotation must make exact centring impossible');
    assert(Math.abs(clamped.x * clamped.width - limit) <= 1, 'Stop at the right edge');
    assert(Math.abs((clamped.y - edge.y) * clamped.height) <= 2);
    await page.setViewportSize(start);
    centred(edge, await measure('edge back'));
    assert.deepEqual(requests, [], 'Rotating must not fetch any more images');
  } else {
    // The manual copy field resizes only the stage. Do not steal its focus.
    await page.locator('.gallery-copy').click();
    const field = page.locator('#gallery-link-value');
    await field.waitFor();
    const shorter = await measure('manual link');
    assert(shorter.viewHeight < back.viewHeight);
    centred(back, shorter);
    assert(await field.evaluate(el => el === document.activeElement));
    assert.equal(await field.inputValue(), original[0]);
  }
  assert.deepEqual(await entry(), original);
  await page.locator('.gallery-next').click();
  await count(page, 5);
  assert.equal(page.url(), origin + '/#image-shark');
  await page.setViewportSize(start);
  assert(await stage.evaluate(el => !el.classList.contains('is-zoomed') && !el.scrollLeft && !el.scrollTop));
  await stage.press('Enter');
  const fresh = await measure('next');
  centred({ x: .5, y: .5 }, fresh);
  if (!phone) {
    // Releasing over the toolbar, caption or outside the window must end the
    // drag without fitting. Moving back without a button must not pan again.
    for (const y of [25, start.height - 20, -20]) {
      await page.mouse.move(500, 380);
      await page.mouse.down();
      await page.mouse.move(320, y, { steps: 5 });
      await page.mouse.up();
      const released = await measure(`released at y=${y}`);
      assert(await stage.evaluate(el => !el.classList.contains('is-dragging')));
      await page.mouse.move(650, 400);
      assert.deepEqual(await measure('pointer returned'), released);
    }
  }
  await page.keyboard.press('Escape');
  await closed(page, 4); // Direct Orcas link, then Next to Reef shark.
  assert.equal(page.url(), origin + '/');
  assert.equal(await picture.getAttribute('src'), null);
  assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
  assert.deepEqual(errors, []);
  await context.close();
  passed(`${name}: zoom centre through resize and back, focus, history, Next and Escape`);
}

async function checkAll() {
  if (process.argv[2] !== '--functional') await checkReports();
  if (process.argv[2] === '--reports') return;
  await checkFilmstrip({ setup, origin, output, passed, loaded });
  await checkSlideshow({ setup, origin, output, passed, loaded });
  await checkShortcuts({ setup, origin, output, passed, loaded });
  await checkFullscreen({ setup, origin, output, passed, loaded });
  await checkPortraitArrows();
  await checkZoomSteps({ setup, origin, output, passed, loaded });
  await checkZoomResize(true);
  await checkZoomResize(false);
  await checkGalleryOpeners({ setup, origin, output, passed, loaded });

  for (const [name, viewport, touch] of [
    ['desktop', { width: 1440, height: 1000 }, false],
    ['narrow', { width: 320, height: 568 }, true],
    ['phone', { width: 390, height: 844 }, true],
    ['landscape', { width: 844, height: 390 }, true],
  ]) {
    const { context, page, errors } = await setup({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
    await page.goto(origin);
    assert.equal(await page.locator('.shots a').count(), 12);
    assert.equal(await page.locator('.shots img[loading="lazy"][srcset]').count(), 12);
    assert.equal(await page.locator('.gallery-stage img').getAttribute('src'), null);
    assert.equal(await page.locator('.gallery-strip img').count(), 0, 'No strip downloads before opening');
    const link = page.locator('.shots a').first();
    await link.scrollIntoViewIfNeeded();
    // At 320px even the featured tile fits the 640w candidate at DPR 2.
    await page.waitForFunction(() => [...document.querySelectorAll('.shots img')].slice(0, 3)
      .every(img => img.complete && img.naturalWidth));
    assert.deepEqual(await page.locator('.shots img').evaluateAll(images =>
      images.slice(0, 3).map(img => new URL(img.currentSrc).pathname)),
      [name === 'narrow' ? '/img/great-white-640.webp' : '/img/great-white.webp',
        '/img/hammerheads-640.webp', '/img/longship-640.webp']);
    const initialScroll = await page.evaluate(() => window.scrollY);
    if (touch) await link.tap(); else await link.press('Enter');
    await count(page, 1);
    assert.equal(await page.evaluate(() => document.activeElement.className), 'gallery-close');
    const picker = page.getByRole('combobox', { name: 'Choose picture', exact: true });
    assert.deepEqual(await picker.locator('option').allTextContents(), await page.locator('.shots a span').allTextContents());
    // Native modal focus containment, including backward wrapping.
    if (await page.locator('.gallery-fullscreen').isVisible()) {
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(() => document.activeElement.className), 'gallery-fullscreen');
    }
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'gallery-help');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'gallery-copy');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'gallery-play');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'gallery-zoom-in');
    await page.keyboard.press('Shift+Tab');
    assert(await picker.evaluate(el => document.activeElement === el));
    await page.keyboard.press('Shift+Tab');
    const strip = page.locator('.gallery-strip');
    if (name !== 'landscape') {
      assert(await strip.locator('[aria-current]').evaluate(el => document.activeElement === el));
      await page.keyboard.press('Shift+Tab');
    }
    assert(await page.evaluate(() => document.activeElement.classList.contains('gallery-next')));
    await page.keyboard.press('Tab');
    if (name !== 'landscape') {
      assert(await strip.locator('[aria-current]').evaluate(el => document.activeElement === el));
      await page.keyboard.press('Tab');
    }
    assert(await picker.evaluate(el => document.activeElement === el && el.matches(':focus-visible')));
    // The closed select owns its arrows, including the ends where it must not wrap.
    await page.keyboard.press('ArrowLeft'); await count(page, 1);
    await page.keyboard.press('ArrowRight'); await count(page, 2);
    await page.keyboard.press('Home'); await count(page, 1);
    // Open the real popup. Escape dismisses just the list. Only a committed
    // choice changes the picture, even when the popup receives arrow keys.
    if (touch) await picker.tap(); else await picker.click();
    await page.keyboard.press('Escape');
    await count(page, 1);
    assert(await picker.evaluate(el => document.activeElement === el));
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('End');
    assert.equal(page.url(), origin + '/#image-great-white');
    await page.keyboard.press('Enter');
    await count(page, 12);
    assert.equal(page.url(), origin + '/#image-night');
    assert.equal(await page.locator('.gallery-description').textContent(), 'Night dive');
    const choice = await picker.boundingBox();
    assert(choice.x >= 0 && choice.y >= 0 && choice.width >= 44 && choice.height >= 44);
    assert(choice.x + choice.width <= (await page.locator('.gallery-copy').boundingBox()).x);
    await page.screenshot({ path: resolve(output, `${name}-gallery-night.png`), scale: 'css' });
    await page.keyboard.press('Home'); await count(page, 1);
    for (const key of ['gallery-zoom-in', 'gallery-play', 'gallery-copy', 'gallery-help', 'gallery-fullscreen', 'gallery-close', 'gallery-prev', 'gallery-stage', 'gallery-next']) {
      if (key === 'gallery-fullscreen' && !await page.locator('.gallery-fullscreen').isVisible()) continue;
      await page.keyboard.press('Tab');
      assert(await page.locator('.' + key).evaluate(el => document.activeElement === el));
    }
    passed(`${name}: choose by caption, tap/click, Escape, keyboard selection, counter and Tab order`);
    await page.keyboard.press('ArrowRight'); await count(page, 2);
    await page.keyboard.press('ArrowLeft'); await count(page, 1);
    await page.keyboard.press('ArrowLeft'); await count(page, 12);
    if (touch) await page.getByRole('button', { name: 'Next image', exact: true }).tap();
    else await page.getByRole('button', { name: 'Next image', exact: true }).click();
    await count(page, 1);
    // Home and End jump directly to the first and last pictures, without reloading when already there.
    const jumpLength = await page.evaluate(() => history.length);
    const noopRequests = [];
    const recordNoop = request => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith('.webp')) noopRequests.push(path);
    };
    page.on('request', recordNoop);
    await page.keyboard.press('Home'); await count(page, 1);
    assert.deepEqual(noopRequests, [], 'Home on the first picture must not reload');
    page.off('request', recordNoop);
    await page.keyboard.press('End'); await count(page, 12);
    assert.equal(page.url(), origin + '/#image-night');
    assert.equal(await page.evaluate(() => history.length), jumpLength);
    page.on('request', recordNoop);
    await page.keyboard.press('End'); await count(page, 12);
    assert.deepEqual(noopRequests, [], 'End on the last picture must not reload');
    page.off('request', recordNoop);
    await page.keyboard.press('Home'); await count(page, 1);
    assert.equal(page.url(), origin + '/#image-great-white');
    await page.locator('.gallery-stage').focus();
    await page.keyboard.press('End'); await count(page, 12);
    await page.keyboard.press('Home'); await count(page, 1);
    assert.equal(await page.locator('.gallery-description').textContent(), 'A great white beyond the drop-off');
    for (const button of await page.locator('#gallery button:visible').all()) {
      const box = await button.boundingBox();
      assert(box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y + box.height <= viewport.height + 1);
      if (!await button.evaluate(el => el.closest('.gallery-strip') !== null)) {
        assert(box.x >= 0 && box.x + box.width <= viewport.width);
      }
    }
    await page.screenshot({ path: resolve(output, `${name}-gallery.png`) });
    // Icon buttons only, apart from the scale between minus and plus.
    assert.equal(await page.locator('#gallery button:visible:not(.gallery-strip button)').count(),
      8 + (viewport.width >= 360) + await page.locator('.gallery-fullscreen').isVisible());
    assert.deepEqual(await page.locator('#gallery button:visible').evaluateAll(buttons =>
      buttons.map(b => b.textContent.trim()).filter(Boolean)), viewport.width >= 360 ? ['1×'] : []);
    const stage = page.locator('.gallery-stage');
    const picture = page.locator('.gallery-stage img');
    // The fitted picture is the clickable target; its box keeps the 16:9 delivery ratio.
    const fitted = await picture.boundingBox();
    assert(Math.abs(fitted.width / fitted.height - 16 / 9) < .02 && fitted.width <= viewport.width);
    if (touch) await picture.tap();
    else { await stage.focus(); await page.keyboard.press('Enter'); }
    assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
    assert.match(await stage.getAttribute('aria-label'), /Zoomed/);
    // In landscape the middle level can still fit horizontally.
    if (name === 'landscape') await page.getByRole('button', { name: 'Zoom in' }).tap();
    // Panning without browser scrollbars over the picture.
    assert(await stage.evaluate(el => getComputedStyle(el).scrollbarWidth === 'none' && el.offsetWidth === el.clientWidth && el.offsetHeight === el.clientHeight));
    assert(await stage.evaluate(el => document.activeElement === el));
    const zoomed = await stage.evaluate(el => ({ width: el.scrollWidth, viewport: el.clientWidth, left: el.scrollLeft }));
    assert(zoomed.width > zoomed.viewport && zoomed.left > 0);
    if (touch) {
      const cdp = await context.newCDPSession(page);
      const box = await stage.boundingBox();
      const x = box.x + box.width * .65, y = box.y + box.height * .5;
      // A tap during inertial scrolling can just stop the pan instead of fitting.
      await stage.evaluate(el => {
        el.addEventListener('scrollend', () => { el.dataset.panEnded = 'true'; }, { once: true });
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 12, y, id: 0 }] });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForFunction(left => {
        const stage = document.querySelector('.gallery-stage');
        return stage.dataset.panEnded && stage.scrollLeft > left;
      }, zoomed.left);
      // Downward swipe while zoomed must pan vertically (or stay open at the top edge), never close.
      const zoomIn = page.getByRole('button', { name: 'Zoom in' });
      while (await zoomIn.isEnabled()) await zoomIn.tap();
      const startTop = await stage.evaluate(el => {
        el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, Math.max(80, Math.round(el.scrollHeight * .2)));
        delete el.dataset.panEnded;
        el.addEventListener('scrollend', () => { el.dataset.panEnded = 'true'; }, { once: true });
        return el.scrollTop;
      });
      assert(startTop > 0, `${name}: zoomed stage should have vertical pan room`);
      const panX = box.x + box.width * .5, panY = box.y + box.height * .35;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: panX, y: panY, id: 0 }] });
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: panX, y: panY + i * 16, id: 0 }] });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForFunction(top => {
        const el = document.querySelector('.gallery-stage');
        return el.dataset.panEnded && el.scrollTop < top;
      }, startTop);
      assert(await page.locator('#gallery').evaluate(el => el.open));
      assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
      // Even at scrollTop === 0, swiping down while zoomed must not close the viewer.
      await stage.evaluate(el => { el.scrollTop = 0; });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: panX, y: panY, id: 0 }] });
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: panX, y: panY + i * 18, id: 0 }] });
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert(await page.locator('#gallery').evaluate(el => el.open));
      assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
    } else {
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(left => document.querySelector('.gallery-stage').scrollLeft > left, zoomed.left);
    }
    // Home and End must stay with the focused zoomed stage instead of navigating.
    await page.keyboard.press('End');
    await page.keyboard.press('Home');
    assert.equal(page.url(), origin + '/#image-great-white');
    assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
    assert.equal(await page.evaluate(() => window.scrollY), initialScroll);
    await page.screenshot({ path: resolve(output, `${name}-zoom.png`) });
    if (touch) await picture.tap(); else await page.keyboard.press('Enter');
    assert.equal(await stage.evaluate(el => el.scrollLeft), 0);
    assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
    if (touch) {
      // Horizontal swipes on the fitted picture browse; a downward swipe closes;
      // short, upward, diagonal or multi-touch gestures stay open without zooming.
      const cdp = await context.newCDPSession(page);
      const box = await picture.boundingBox();
      async function swipe(fromX, fromY, toX, toY, settle = false) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y: fromY, id: 0 }] });
        for (let i = 1; i <= 6; i++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
            x: fromX + (toX - fromX) * i / 6, y: fromY + (toY - fromY) * i / 6, id: 0,
          }] });
          await page.evaluate(() => new Promise(requestAnimationFrame));
        }
        if (settle) await page.waitForTimeout(80);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
      const midY = box.y + box.height / 2, midX = box.x + box.width / 2;
      if (await strip.isVisible()) {
        const row = await strip.boundingBox();
        const y = row.y + row.height / 2;
        await swipe(row.x + row.width * .8, y, row.x + row.width * .2, y, true);
        assert(await strip.evaluate(el => el.scrollLeft > 0), 'A swipe on the strip scrolls just that row');
        await count(page, 1);
      }
      await swipe(box.x + box.width * .8, midY, box.x + box.width * .2, midY + 6); await count(page, 2);
      await swipe(box.x + box.width * .2, midY, box.x + box.width * .8, midY + 6); await count(page, 1);
      assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
      // Short downward, upward and diagonal swipes must neither close nor zoom nor browse.
      await swipe(midX, midY, midX, midY + 35);
      await swipe(midX, midY + 40, midX, midY - 60);
      await swipe(midX - 40, midY - 40, midX + 35, midY + 35);
      assert(await page.locator('#gallery').evaluate(el => el.open));
      assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
      await count(page, 1);
      // A second finger joining a drag (pinch start) must cancel the swipe gesture.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: midX, y: midY, id: 0 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
        { x: midX, y: midY, id: 0 }, { x: midX + 30, y: midY, id: 1 },
      ] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [
        { x: midX, y: midY + 90, id: 0 }, { x: midX + 30, y: midY, id: 1 },
      ] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      // A single-finger drag while the browser is pinch-zoomed must neither close nor browse.
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2.5 });
      assert(await page.evaluate(() => visualViewport.scale > 2));
      await swipe(midX, midY - 20, midX, midY + 100);
      await swipe(box.x + box.width * .8, midY, box.x + box.width * .2, midY);
      assert(await page.locator('#gallery').evaluate(el => el.open));
      await count(page, 1);
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      // Also exercise the JS multi-touch guard directly when no pointercancel is delivered.
      await stage.evaluate((el, [x, y]) => {
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 10, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y }));
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 11, pointerType: 'touch', isPrimary: false, button: 0, clientX: x + 30, clientY: y }));
        el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 10, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y + 100 }));
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 10, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y + 100 }));
      }, [midX, midY]);
      assert(await page.locator('#gallery').evaluate(el => el.open));
      assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
      // Clear downward swipe on fitted 1x closes via the same path as Close, restoring opener without ring.
      // Pause briefly before lift so Chromium does not keep a fling active over the immediate tile tap.
      await swipe(midX, midY - 20, midX + 12, midY + 90, true);
      await closed(page, 0);
      assert.equal(await page.evaluate(() => window.scrollY), initialScroll);
      assert.equal(await link.evaluate(el => el.matches(':focus-visible')), false);
      passed(`${name}: downward swipe closes at 1x, ignores zoomed/short/upward/diagonal/pinch gestures`);
      await link.tap(); await count(page, 1);
    } else {
      // Mouse: click zooms at the pointer, drag pans without fitting, click fits again.
      const box = await picture.boundingBox();
      await page.mouse.click(box.x + box.width * .7, box.y + box.height * .4);
      assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
      const before = await stage.evaluate(el => [el.scrollLeft, el.scrollTop]);
      await page.mouse.move(700, 500); await page.mouse.down();
      await page.mouse.move(640, 460, { steps: 5 }); await page.mouse.up();
      const after = await stage.evaluate(el => [el.scrollLeft, el.scrollTop]);
      assert(after[0] > before[0] && after[1] > before[1], 'Mouse drag pans the zoomed picture');
      assert(await stage.evaluate(el => el.classList.contains('is-zoomed')), 'A drag is not a click');
      await page.mouse.click(700, 500);
      assert(await stage.evaluate(el => !el.classList.contains('is-zoomed') && el.scrollLeft === 0));
      // A downward mouse drag on a fitted picture must not close or zoom.
      await page.mouse.move(box.x + box.width * .5, box.y + box.height * .3); await page.mouse.down();
      await page.mouse.move(box.x + box.width * .5, box.y + box.height * .3 + 120, { steps: 5 }); await page.mouse.up();
      assert(await page.locator('#gallery').evaluate(el => el.open));
      assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
    }
    await page.keyboard.press('Escape'); await closed(page, 0);
    assert.equal(await page.evaluate(() => window.scrollY), initialScroll);
    await page.locator('.shots a').nth(2).click(); await count(page, 3);
    await page.getByRole('button', { name: 'Next image', exact: true }).click(); await count(page, 4);
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await closed(page, 2);
    // Dismissing the native popup cannot also activate the viewer underneath.
    await link.click(); await count(page, 1);
    const press = (x, y) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
    const view = await stage.boundingBox();
    const centre = [viewport.width / 2, view.y + view.height / 2];
    const backdrop = [2, view.y + view.height - 44];
    for (const point of [[2, 2], backdrop, centre]) {
      if (point === centre) {
        await picker.press('Space');
        await page.evaluate(() => new Promise(requestAnimationFrame));
      } else if (touch) await picker.tap();
      else await picker.click();
      assert(await picker.evaluate(el => el.matches(':open')));
      await press(...point);
      assert(await picker.evaluate(el => !el.matches(':open')));
      assert.equal(page.url(), origin + '/#image-great-white');
      assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
    }
    // X11 can deliver only the release outside and then a click on the
    // common ancestor. Headless Chromium sends the full press above.
    await picker.dispatchEvent('pointerdown');
    await picture.dispatchEvent('pointerup');
    await page.locator('.gallery-shell').dispatchEvent('click', { detail: 1 });
    await count(page, 1);
    if (touch) await press(...backdrop); else await page.mouse.click(2, 2);
    await closed(page, 0);
    passed(`${name}: an outside click dismisses just the list, the next backdrop click closes the viewer`);

    if (!touch) {
      // Reproduce X11 after Space: only the release reaches the page.
      // Keep the pointer on one target so pointerover cannot mask stale state.
      for (const point of [centre, backdrop]) {
        await link.click(); await count(page, 1);
        await page.mouse.move(...point);
        await picker.press('Space');
        await page.evaluate(() => new Promise(requestAnimationFrame));
        assert(await picker.evaluate(el => el.matches(':open')));
        await page.evaluate(() => {
          function consume(event) { event.preventDefault(); event.stopPropagation(); }
          for (const type of ['pointerdown', 'click']) {
            window.addEventListener(type, consume, { once: true, capture: true });
          }
        });
        await page.mouse.click(...point);
        assert(await picker.evaluate(el => !el.matches(':open') && document.activeElement === el));
        assert(await stage.evaluate(el => !el.classList.contains('is-zoomed')));
        await page.mouse.click(...point);
        if (point === centre) {
          assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
          await page.keyboard.press('Escape');
        }
        await closed(page, 0);
      }
      passed('desktop: after Space and a lone outside release, the next click on the same spot zooms or closes');

      const zoomed = () => stage.evaluate(el => el.classList.contains('is-zoomed'));
      const open = () => picker.evaluate(el => el.matches(':open'));
      for (const dismissal of ['drag', 'space', 'escape']) {
        await link.click(); await count(page, 1);
        const box = await picker.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        if (dismissal === 'drag') {
          // Releasing over the picture leaves the list open here.
          await page.mouse.down();
          await page.mouse.move(...centre);
          await page.mouse.up();
          assert(await open());
        } else {
          await picker.focus();
          await page.evaluate(() => new Promise(requestAnimationFrame));
          await page.keyboard.press('Space');
        }
        if (dismissal === 'escape') {
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          assert(await open());
          await page.keyboard.down('Escape'); // Already closed: this click belongs to the picture.
        } else {
          await page.mouse.click(...centre);
          assert(!await open());
          assert(!await zoomed(), `${dismissal}: the first outside click only dismisses the list`);
        }
        await page.mouse.click(...centre);
        if (dismissal === 'escape') await page.keyboard.up('Escape');
        assert(await zoomed(), `${dismissal}: the next click zooms`);
        await page.keyboard.press('Escape'); await closed(page, 0);
      }
      passed('desktop: a click right after Space, Escape or a drag from the picker dismisses or zooms, never both');
    }

    // Neither a loss of focus nor a cancelled press will produce a dismissal click.
    // The very next action must still zoom, browse or close on the first attempt.
    await link.click(); await count(page, 1);
    async function dismissWithoutClick() {
      if (touch) await picker.tap(); else await picker.click();
      assert(await picker.evaluate(el => el.matches(':open')));
      await picker.blur();
      assert(await picker.evaluate(el => !el.matches(':open')));
    }
    await dismissWithoutClick();
    await press(...centre);
    assert(await stage.evaluate(el => el.classList.contains('is-zoomed')));
    if (touch) {
      const session = await context.newCDPSession(page);
      const { x, y } = await picker.boundingBox();
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 24, y: y + 22 }] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    } else await dismissWithoutClick();
    const next = page.locator('.gallery-next');
    if (touch) await next.tap(); else await next.click();
    await count(page, 2);
    await dismissWithoutClick();
    const close = page.locator('.gallery-close');
    if (touch) await close.tap(); else await close.click();
    await closed(page, 0);
    passed(`${name}: first action after picker blur or cancellation, including zoom, Next and Close`);
    assert.deepEqual(errors, []);
    passed(`${name}: opening, navigation/wrap, touch or keyboard pan, buttons, focus, Escape/close, scroll`);
    await context.close();
  }

  {
    const { context, page, errors } = await setup();
    await page.goto(origin);
    await page.waitForFunction(() => { const video = document.querySelector('#hero-video'); return !video.paused && video.readyState >= 3; });
    await page.getByRole('button', { name: 'Pause background video' }).focus();
    await page.keyboard.press('Enter');
    assert(await page.locator('#hero-video').evaluate(video => video.paused));
    await page.locator('.shots a').first().click(); await loaded(page);
    await page.keyboard.press('Escape'); await closed(page, 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    // Wait for the hero to intersect again before testing persistent pause.
    await page.waitForFunction(() => new Promise(resolve => {
      const observer = new IntersectionObserver(([entry]) => {
        observer.disconnect();
        resolve(entry.isIntersecting);
      });
      observer.observe(document.querySelector('.hero'));
    }));
    assert.equal(await page.locator('.hero').getAttribute('data-playback'), 'paused');
    assert(await page.locator('#hero-video').evaluate(video => video.paused));
    await page.getByRole('button', { name: 'Play background video' }).click();
    await page.waitForFunction(() => { const video = document.querySelector('#hero-video'); return !video.paused && video.readyState >= 3; });
    await page.locator('.shots a').first().scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('#hero-video').paused);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => { const video = document.querySelector('#hero-video'); return !video.paused && video.readyState >= 3; });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => !document.querySelector('#hero-video source').hasAttribute('src'));
    assert(await page.locator('.motion-toggle').isHidden());
    await page.locator('.shots a').first().click(); await loaded(page);
    const moving = await page.locator('#gallery, #gallery *').evaluateAll(elements => elements.some(el => {
      const style = getComputedStyle(el);
      return style.animationName !== 'none' || style.transitionDuration.split(',').some(t => parseFloat(t) > 0);
    }));
    assert.equal(moving, false);
    await page.keyboard.press('Escape'); await closed(page, 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => { const video = document.querySelector('#hero-video'); return !video.paused && video.readyState >= 3; });
    // Equivalent CSS space to a 200% zoom of a 1440 x 1000 window.
    await page.setViewportSize({ width: 720, height: 500 });
    await page.locator('.shots a').first().click(); await loaded(page);
    await page.screenshot({ path: resolve(output, 'desktop-200-percent-layout.png') });
    assert(await page.getByRole('button', { name: 'Close', exact: true }).isVisible());
    assert.deepEqual(errors, []);
    passed('hero keyboard/persistent/viewport pause, live reduced motion, no gallery animation, 200% layout');
    await context.close();
  }

  for (const javascript of [false, true]) {
    const { context, page, errors } = await setup({ javaScriptEnabled: javascript });
    if (javascript) await page.addInitScript(() => { HTMLDialogElement.prototype.showModal = undefined; });
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto(origin);
    assert(await page.locator('#gallery').isHidden());
    if (!javascript) assert.equal(requests.some(url => /hero(-540)?\.mp4/.test(url)), false);
    const target = await page.locator('.shots a').first().getAttribute('href');
    await page.locator('.shots a').first().click();
    await page.waitForURL(`${origin}/${target}`);
    assert.deepEqual(errors, []);
    passed(javascript ? 'unsupported dialog uses real image links' : 'no-JavaScript image links and hero poster');
    await context.close();
  }

  // Fresh caches, same full-page scroll. Resource bodies exclude third-party analytics.
  // DPR 1 also proves that opening fetches only the selected 1280px image.
  for (const dpr of [1, 2]) for (const motion of ['reduce', 'no-preference']) {
    const cases = baseline ? ['before', 'after'] : ['after'];
    const measurements = [];
    for (const version of cases) {
      const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr,
        isMobile: true, hasTouch: true, reducedMotion: motion });
      const requested = new Map();
      page.on('response', response => {
        if (!response.url().startsWith(origin)) return;
        const path = new URL(response.url()).pathname.replace('/before/', '/');
        requested.set(path, Number(response.headers()['content-length'] || 0));
      });
      await page.goto(version === 'before' ? `${origin}/before/` : origin);
      // Scrolling can cancel the idle start before the first film request.
      // Measure the same visit even when the poster or idle callback is late.
      if (motion !== 'reduce') await page.waitForFunction(() => {
        const video = document.querySelector('#hero-video');
        return !video.paused && video.readyState >= 3;
      });
      await scrollGallery(page);
      assert.equal([...requested.keys()].some(path => path.endsWith('.mp4')), motion !== 'reduce');
      const row = { version, dpr, motion, bodies: Object.fromEntries([...requested].sort()),
        requestedBodyBytes: [...requested.values()].reduce((a, b) => a + b, 0) };
      results.network.push(row); measurements.push(row);
      if (version === 'after' && dpr === 1) {
        assert(![...requested.keys()].some(path => path.endsWith('.webp') && !path.includes('-640')));
        const beforeOpen = new Set(requested.keys());
        await page.locator('.shots a').first().click(); await loaded(page);
        assert.deepEqual([...requested.keys()].filter(path => !beforeOpen.has(path)), ['/img/great-white.webp']);
        await page.getByRole('button', { name: 'Next image', exact: true }).click(); await loaded(page);
        assert.deepEqual([...requested.keys()].filter(path => !beforeOpen.has(path)), ['/img/great-white.webp', '/img/hammerheads.webp']);
        passed(`${motion}: only selected full-size image requested on demand`);
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    if (baseline) assert.deepEqual(Object.keys(measurements[0].bodies).filter(p => p !== '/gallery-history.js'),
      Object.keys(measurements[1].bodies).filter(p => p !== '/gallery-history.js'));
    passed(`network DPR ${dpr}, motion ${motion}: ${baseline ? 'same pre-gallery resources' : 'current resource costs recorded'}`);
  }
  await checkNavigation({ setup, origin, output, passed, loaded, closed });
  await checkFilmPlayer({ setup, origin, output, passed });
  await checkHeroPlayback({ setup, origin, root, output, passed });
  await checkPrint({ setup, origin, root, output, passed, scrollGallery });
  await checkGalleryRecovery({ setup, origin, root, output, passed, loaded, closed });
  await checkGalleryHistory({ setup, origin, root, output, passed, loaded, closed });
  await checkRapidHistory({ setup, origin, passed, loaded, closed });
  console.log(JSON.stringify(results, null, 2));
}
