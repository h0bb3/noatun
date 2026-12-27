// Readability in CSS pixels (t338). Keep phone copy at normal reading size
// with room between lines, avoid narrow columns and long return sweeps, and
// leave extra finger room for film and gallery controls. Apply the 24px
// target test even to inline links, without claiming a WCAG violation.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const LIMITS = {
  phoneFont: 16, lineHeight: 1.4, phoneLine: 30, desktopLine: [45, 85],
  target: 24, mediaTarget: 44,
};
const DESKTOP = 1440;
const SCREENS = [[320, 640], [360, 800], [390, 844], [430, 932], [DESKTOP, 1000]];

// system-ui resolves to different fonts on Linux. Only the line breaks
// that actually differ have font-specific exceptions. Keep the page's CSS.
async function bodyFont(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.story p:not(.chapter)' });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.sort((a, b) => b.glyphCount - a.glyphCount)[0].familyName;
  } finally {
    await cdp.detach();
  }
}

// Runs in Chromium after fonts, lazy images and the enlarged picture settle.
function measure({ width, state }) {
  const scope = { gallery: '#gallery', retry: '.gallery-retry', close: '.film-meta', reload: '.film-meta' }[state];
  const root = scope ? document.querySelector(scope) : document.body;
  const scrollWidth = document.documentElement.scrollWidth;
  const overflow = [], clipped = [], copy = [], controls = [];
  const round = n => Math.round(n * 1000) / 1000;

  // Prefer IDs over ordinals so moving a gallery tile never moves an exception.
  function target(el) {
    if (el.id) return '#' + el.id;
    if (el.dataset.galleryId) return `[data-gallery-id="${el.dataset.galleryId}"]`;
    if (el.classList.length && document.getElementsByClassName(el.classList[0]).length === 1)
      return '.' + el.classList[0];
    if (el === document.body) return 'body';
    const siblings = [...el.parentElement.children].filter(other => other.localName === el.localName);
    const index = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(el) + 1})` : '';
    return `${target(el.parentElement)} > ${el.localName}${index}`;
  }

  // Count rendered characters, including spaces and nested links, across
  // text nodes. Collapsed source indentation has no width. A Range over the
  // whole paragraph gives boxes but loses each line's character offsets.
  function lineLengths(el) {
    const lines = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = new Range();
    for (let node; (node = walker.nextNode());) {
      if (node.parentElement.closest('.visually-hidden')) continue;
      let offset = 0;
      for (const char of node.data) {
        range.setStart(node, offset);
        offset += char.length;
        range.setEnd(node, offset);
        const box = range.getBoundingClientRect();
        if (!box.width) continue;
        const y = box.top + box.height / 2;
        const last = lines.at(-1);
        if (last && Math.abs(y - last.y) < box.height / 2) last.text += char;
        else lines.push({ y, text: char });
      }
    }
    return lines.map(line => [...line.text.trim().replace(/\s+/g, ' ')].length).filter(Boolean);
  }

  function lineHeight(style) {
    if (style.lineHeight !== 'normal') return parseFloat(style.lineHeight);
    // 'normal' is font-dependent and has no numeric computed style.
    const probe = document.createElement('span');
    probe.style.cssText = 'position:fixed; visibility:hidden; white-space:pre';
    probe.style.font = style.font;
    probe.textContent = 'A\nA';
    document.body.append(probe);
    const height = probe.getBoundingClientRect().height / 2;
    probe.remove();
    return height;
  }

  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('.visually-hidden') || !el.checkVisibility({ visibilityProperty: true })) continue;
    const rect = el.getBoundingClientRect();
    // Only the strip's contents can extend sideways, and only inside a
    // scrollable row. Still measure every target and the row itself.
    const strip = el.parentElement?.closest('.gallery-strip');
    const scrollable = strip && getComputedStyle(strip).overflowX === 'auto' && rect.width <= strip.clientWidth;
    if (rect.width > width || (!scrollable && (rect.left < -0.5 || rect.right > width + 0.5))) {
      overflow.push({ target: target(el), left: round(rect.left), right: round(rect.right), width: round(rect.width) });
    }
    if (el.matches('h1,h2,h3,h4,h5,h6,button,[role=button],[role=heading]') && el.scrollWidth > el.clientWidth) {
      clipped.push({ target: target(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
    }
    if (el.matches('a[href],button,select,[role=button],[role=link],.gallery-stage img')) {
      // A multi-line anchor's enclosing rectangle contains non-clickable gaps.
      const boxes = [...el.getClientRects()].map(r => ({ width: round(r.width), height: round(r.height) }));
      controls.push({ target: target(el), label: el.getAttribute('aria-label') || el.innerText?.trim(),
        media: !!el.closest('.gallery, .shots, .film, .film-meta, .hero-controls'), boxes });
    }

    const prose = el.matches('main p:not(.chapter,.byline,.filmlink,.film-status,.gallery-hint), .status-list li');
    if (!prose && !el.matches('.shots a > span, .gallery-description, .gallery-hint, .film-label, .filmlink a, .filmlink span')) continue;
    const style = getComputedStyle(el);
    const font = parseFloat(style.fontSize);
    const text = el.innerText.trim().replace(/\s+/g, ' ');
    copy.push({ target: target(el), sample: text.slice(0, 55), font, lineHeight: font ? round(lineHeight(style) / font) : 0,
      characters: [...text].length, lines: lineLengths(el), prose });
  }
  return { width, state, scrollWidth, overflow, clipped, controls, copy };
}

function findings(run) {
  const { width } = run;
  const phone = width < DESKTOP;
  const issues = [];
  function flag(rule, target, value, limit) { issues.push({ rule, target, width, value, limit }); }
  if (run.scrollWidth > width) flag('page-width', 'html', run.scrollWidth, width);
  for (const row of run.overflow) flag('outside-viewport', row.target, row, width);
  for (const row of run.clipped) flag('clipped', row.target, row.scrollWidth, row.clientWidth);
  for (const { target, boxes, media } of run.controls) {
    const min = media ? LIMITS.mediaTarget : LIMITS.target;
    const widest = Math.max(0, ...boxes.map(box => box.width));
    const height = Math.max(0, ...boxes.filter(box => box.width >= min).map(box => box.height));
    if (widest < min) flag('target-width', target, widest, min);
    else if (height < min) flag('target-height', target, height, min);
  }
  for (const { target, font, lineHeight, characters, lines, prose } of run.copy) {
    if (phone && font < LIMITS.phoneFont) flag('font-size', target, font, LIMITS.phoneFont);
    if (lineHeight < LIMITS.lineHeight) flag('line-height', target, lineHeight, LIMITS.lineHeight);
    // Use the fullest line per block. A short label or the tail of a
    // paragraph says nothing about how many characters fit in a column.
    const longest = Math.max(0, ...lines);
    const [min, max] = LIMITS.desktopLine;
    const floor = phone ? LIMITS.phoneLine : min;
    if (prose && characters >= floor && longest < floor)
      flag('short-line', target, longest, floor);
    if (!phone && longest > max) flag('long-line', target, longest, max);
  }
  return issues;
}

// Expand the explicit combinations once. No selector patterns and no
// automatic updates. A known target cannot get worse or mask a new one.
function compare(runs, accepted, font) {
  const key = ({ rule, width, target }) => `${rule} ${width} ${target}`;
  const known = new Map(), failures = [], baselined = [];
  for (const entry of accepted) {
    assert(entry.reason?.trim() && Number.isFinite(entry.worst) && entry.widths.length && entry.targets.length);
    if (entry.font && entry.font !== font) continue;
    for (const width of entry.widths) for (const target of entry.targets) {
      const id = key({ rule: entry.rule, width, target });
      assert(!known.has(id), 'Duplicate baseline entry ' + id);
      known.set(id, entry);
    }
  }
  for (const item of runs.flatMap(findings)) {
    const id = key(item);
    const entry = known.get(id);
    if (!entry || (item.rule === 'long-line' ? item.value > entry.worst : item.value < entry.worst)) {
      failures.push(item);
    } else {
      baselined.push({ ...item, reason: entry.reason });
    }
    known.delete(id);
  }
  return { failures, baselined, unusedBaseline: [...known.keys()] };
}

// About and Status (t344): fixed requirements without a baseline. Phones
// must not scroll sideways, running text stays at 16px or more at every
// width, and each Status group is a list that screen readers reach under
// its own heading: the list takes its accessible name from the heading
// directly before it, and both appear in the accessibility tree.
function measureSections(width) {
  const issues = [];
  const flag = (rule, target, value) => issues.push({ rule, target, width, value });
  const phone = width < 1440;
  if (phone && document.documentElement.scrollWidth > width) flag('section-scroll', 'html', document.documentElement.scrollWidth);
  for (const id of ['about', 'status']) {
    const section = document.querySelector(`section[aria-labelledby="${id}"]`);
    if (!section) { flag('section-missing', id, null); continue; }
    for (const el of section.querySelectorAll('*')) {
      if (!el.checkVisibility({ visibilityProperty: true }) || el.closest('.visually-hidden')) continue;
      const rect = el.getBoundingClientRect();
      if (phone && (rect.left < -0.5 || rect.right > width + 0.5)) flag('section-overflow', id, Math.round(rect.right));
      if (el.matches('p:not(.chapter), li, h3') && parseFloat(getComputedStyle(el).fontSize) < 16)
        flag('section-font', `${id} ${el.localName}`, parseFloat(getComputedStyle(el).fontSize));
    }
  }
  const status = document.querySelector('section[aria-labelledby="status"]');
  const lists = status ? [...status.querySelectorAll('ul, ol')] : [];
  if (lists.length < 2) flag('status-groups', 'status', lists.length);
  for (const [index, list] of lists.entries()) {
    const label = document.getElementById(list.getAttribute('aria-labelledby'));
    let before = list.previousElementSibling;
    while (before && !before.matches('h1,h2,h3,h4,h5,h6,[role=heading]')) before = before.previousElementSibling;
    if (!label || label !== before || label.closest('[aria-hidden="true"]') || !label.checkVisibility())
      flag('status-group-heading', `status list ${index + 1}`, label?.textContent.trim() ?? null);
  }
  return { issues, names: lists.map(list => document.getElementById(list.getAttribute('aria-labelledby'))?.textContent.trim().replace(/\s+/g, ' ') ?? '') };
}

async function sectionFindings(page, width) {
  const { issues, names } = await page.evaluate(measureSections, width);
  // The same names as the screen reader's tree: a heading and a list each.
  const tree = await page.locator('section[aria-labelledby="status"]').ariaSnapshot().catch(() => '');
  for (const [index, name] of names.entries()) {
    const quoted = JSON.stringify(name);
    const heading = tree.indexOf(`- heading ${quoted} [level=`);
    const list = tree.indexOf(`- list ${quoted}`);
    if (!name || heading < 0 || list < heading)
      issues.push({ rule: 'status-group-tree', target: `status list ${index + 1}`, width, value: name || null });
  }
  return issues;
}

// Browser chrome around the reading (t369, t370): once the page has
// scrolled, the sticky navigation must hide the text beneath it, and the
// page must declare its dark scheme so native scrollbars and controls do
// not turn white for visitors whose system is light. Contexts here use
// Playwright's default light scheme, so Canvas resolves dark only when
// the page itself asks for it.
async function chromeFindings(page, width) {
  const { nav, canvas } = await page.evaluate(async () => {
    const y = scrollY;
    document.querySelector('#about')?.scrollIntoView();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const bar = document.querySelector('.site-nav');
    const nav = bar && getComputedStyle(bar).backgroundColor;
    const probe = document.createElement('div');
    probe.style.background = 'Canvas';
    document.body.append(probe);
    const canvas = getComputedStyle(probe).backgroundColor;
    probe.remove();
    window.scrollTo(0, y);
    return { nav, canvas };
  });
  const channels = color => (color?.match(/[\d.]+/g) || []).map(Number);
  const issues = [];
  const [, , , alpha = 1] = channels(nav);
  if (!nav || alpha < 1) issues.push({ rule: 'nav-translucent', target: '.site-nav', width, value: nav ?? null });
  const [r, g, b] = channels(canvas);
  if (!(r + g + b < 3 * 64)) issues.push({ rule: 'light-color-scheme', target: 'html', width, value: canvas });
  return issues;
}

function requireClean({ failures, unusedBaseline }) {
  assert.deepEqual(failures, [], 'New or worse readability findings (see readability.json)');
  assert.deepEqual(unusedBaseline, [], 'Remove resolved entries from tools/readability-baseline.json');
}

async function checkFixtures(setup, passed) {
  const { page, context } = await setup({ viewport: { width: 320, height: 640 }, isMobile: true });
  const fixtures = [
    ['14px copy', '<main><p style="font-size:14px">Readable text</p></main>', ['font-size']],
    ['500px image', '<img width="500" height="80" alt="" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E">', ['page-width', 'outside-viewport']],
    ['18px button', '<button style="width:18px;height:18px;padding:0">x</button>', ['target-width']],
    ['clipped heading', '<h2 style="width:100px;white-space:nowrap;overflow:hidden">A clipped title</h2>', ['clipped']],
    ['clipped container', '<div style="overflow:hidden"><img width="500" height="80" alt=""></div>', ['outside-viewport']],
    ['clipped strip', '<div class="gallery-strip" style="overflow:hidden"><button style="margin-left:320px;width:60px;height:44px">1</button></div>', ['outside-viewport']],
    ['tight lines', '<main><p style="line-height:1.2">Text</p></main>', ['line-height']],
    ['long line', '<main><p>' + 'M'.repeat(86) + '</p></main>', ['long-line'], DESKTOP],
    ['short desktop lines', '<main><p style="font-family:monospace;width:44ch;overflow-wrap:anywhere">' + 'a'.repeat(90) + '</p></main>', ['short-line'], DESKTOP],
    ['narrow column', '<main><p style="width:10ch">There is room for only a few words on each line.</p></main>', ['short-line']],
    ['small media control', '<div class="film"><button style="width:44px;height:40px">Play</button></div>', ['target-height']],
    ['clipped button', '<button style="width:70px;height:44px;white-space:nowrap;overflow:hidden">A clipped button</button>', ['clipped']],
  ];
  try {
    for (const [name, html, expected, width = 320] of fixtures) {
      await page.setViewportSize({ width, height: 640 });
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;font:16px/1.5 sans-serif}</style>${html}`);
      const run = await page.evaluate(measure, { width, state: 'fixture' });
      const result = compare([run], []);
      assert.deepEqual(result.failures.map(item => item.rule), expected, name);
      assert.throws(() => requireClean(result), /New or worse/, name);
      if (name === '14px copy') {
        const accepted = [{ rule: 'font-size', widths: [320], targets: ['body > main > p'], worst: 14, reason: 'Fixture' }];
        requireClean(compare([run], accepted));
        for (const [font, expectedError] of [[13, /New or worse/], [16, /Remove resolved/]]) {
          await page.locator('p').evaluate((p, size) => { p.style.fontSize = size + 'px'; }, font);
          const changed = await page.evaluate(measure, { width, state: 'fixture' });
          assert.throws(() => requireClean(compare([changed], accepted)), expectedError);
        }
      }
    }
    passed(`readability rejects ${fixtures.map(([name]) => name).join(', ')} independently`);

    const about = '<section aria-labelledby="about"><h2 id="about">About</h2><p>Every dive is different.</p></section>';
    const status = (head1, head2, extra = '') => `<section aria-labelledby="status"><h2 id="status">Status</h2>
      ${head1}<ul aria-labelledby="g1"><li>The big animals</li></ul>${head2}<ul aria-labelledby="g2"><li>Small fish</li></ul>${extra}</section>`;
    const sections = [
      ['headed groups', about + status('<h3 id="g1">Tried</h3>', '<h3 id="g2">Not yet tried</h3>'), []],
      ['groups without headings', about + status('<p id="g1">Tried</p>', '<p id="g2">Not yet tried</p>'),
        ['status-group-heading', 'status-group-heading', 'status-group-tree', 'status-group-tree']],
      ['hidden group heading', about + status('<h3 id="g1">Tried</h3>', '<h3 id="g2" aria-hidden="true">Not yet tried</h3>'),
        ['status-group-heading', 'status-group-tree']],
      ['unlabelled lists', about + status('<h3>Tried</h3>', '<h3>Not yet tried</h3>').replaceAll(/ aria-labelledby="g\d"/g, ''),
        ['status-group-heading', 'status-group-heading', 'status-group-tree', 'status-group-tree']],
      ['14px status', about + status('<h3 id="g1">Tried</h3>', '<h3 id="g2">Not yet tried</h3>').replace('<li>Small', '<li style="font-size:14px">Small'),
        ['section-font']],
      ['wide about', about.replace('<p>', '<p style="width:400px">') + status('<h3 id="g1">Tried</h3>', '<h3 id="g2">Not yet tried</h3>'),
        ['section-scroll', 'section-overflow']],
      ['one group', about + status('<h3 id="g1">Tried</h3>', '').replace(/<ul aria-labelledby="g2">.*?<\/ul>/, ''), ['status-groups']],
    ];
    for (const [name, html, expected] of sections) {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;font:16px/1.5 sans-serif}</style>${html}`);
      assert.deepEqual((await sectionFindings(page, 320)).map(item => item.rule), expected, name);
    }
    passed(`About/Status check rejects ${sections.slice(1).map(([name]) => name).join(', ')}`);

    const page2 = (meta, nav) => `<!doctype html>${meta}<style>body{margin:0;height:3000px}.site-nav{position:sticky;top:0;height:60px;background:${nav}}</style>
      <nav class="site-nav"></nav><h2 id="about" style="margin-top:1500px">About</h2>`;
    const dark = '<meta name="color-scheme" content="dark">';
    for (const [name, html, expected] of [
      ['dark page with opaque nav', page2(dark, '#04161e'), []],
      ['translucent nav', page2(dark, '#04161ef5'), ['nav-translucent']],
      ['no color scheme', page2('', '#04161e'), ['light-color-scheme']],
    ]) {
      // setContent reuses the document, which keeps an earlier color-scheme.
      await page.goto('about:blank');
      await page.setContent(html);
      assert.deepEqual((await chromeFindings(page, 320)).map(item => item.rule), expected, name);
    }
    passed('page chrome check rejects a translucent sticky nav and a missing dark color scheme');
  } finally {
    await context.close();
  }
}

export async function checkReadability({ setup, origin, root, output, passed, loaded, scrollGallery }) {
  const { accepted } = JSON.parse(await readFile(resolve(root, 'tools/readability-baseline.json'), 'utf8'));
  const report = { origin, limits: LIMITS, runs: [], sections: [] };
  try {
    await checkFixtures(setup, passed);
    for (const [width, height] of SCREENS) {
      const phone = width < DESKTOP;
      const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1 });
      try {
        await page.goto(origin);
        await page.evaluate(() => document.fonts.ready);
        report.font ??= await bodyFont(page);
        await page.locator('.motion-toggle').click();
        await scrollGallery(page);
        await page.evaluate(() => window.scrollTo(0, 0));
        for (const state of ['page', 'gallery']) {
          if (state === 'gallery') {
            await page.locator('.shots a').first().click();
            await loaded(page);
          }
          await page.evaluate(async () => {
            await Promise.all([...document.images].filter(img => img.currentSrc).map(img => img.decode()));
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          });
          const run = await page.evaluate(measure, { width, state });
          report.runs.push(run);
          if (state === 'page') report.sections.push(...await sectionFindings(page, width), ...await chromeFindings(page, width));
          assert(run.copy.length && run.controls.length, `No ${state} copy or controls at ${width}`);
          await page.screenshot({ path: resolve(output, `readability-${width}-${state}.jpg`),
            fullPage: state === 'page', scale: 'css', quality: 90 });
        }
        // Surface both otherwise hidden controls through their real handlers.
        // Fire the image failure before even a cached picture can complete.
        await page.evaluate(() => {
          document.querySelector('.gallery-next').click();
          document.querySelector('.gallery-stage img').dispatchEvent(new Event('error'));
        });
        await page.locator('.gallery-retry').waitFor();
        report.runs.push(await page.evaluate(measure, { width, state: 'retry' }));
        await page.keyboard.press('Escape');
        await page.clock.install();
        await context.route('https://www.youtube-nocookie.com/**', () => {});
        await page.locator('.film-preview').click();
        await page.locator('.film-close').waitFor();
        report.runs.push(await page.evaluate(measure, { width, state: 'close' }));
        await page.clock.fastForward(12001);
        await page.locator('.film-reload').waitFor();
        report.runs.push(await page.evaluate(measure, { width, state: 'reload' }));
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
    Object.assign(report, compare(report.runs, accepted, report.font));
    requireClean(report);
    assert.deepEqual(report.sections, [], 'About/Status layout, Status headings, navigation or color scheme (see readability.json)');
    passed(`readability at ${SCREENS.map(([w]) => w).join('/')}: ${report.baselined.length} known findings, no new or stale entries`);
    passed('About and Status: no sideways scroll on phones, text at least 16px, each Status list named by its heading');
    passed('page chrome: opaque navigation over scrolled text and a dark color scheme at every width');
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally {
    await writeFile(resolve(output, 'readability.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
