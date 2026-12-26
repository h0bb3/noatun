// Print stylesheet regression checks (t1231): light colour scheme, dark ink on
// white paper, hidden interactive chrome (even when overlays/players are open),
// compact hero poster with dark wordmark, plain-text YouTube URL and clean
// card/section page-break rules.
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routePlayer } from './recovery_fixtures.mjs';

function rgbChannels(color) {
  const match = color?.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : Number(match[4])];
}

function luminance([r, g, b]) {
  const linear = [r, g, b].map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(fg, bg) {
  const l1 = luminance(fg), l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export async function checkPrint({ setup, origin, root, output, passed, scrollGallery }) {
  for (const [label, viewport] of [
    ['print-desktop', { width: 816, height: 1056 }],
    ['print-narrow', { width: 390, height: 844 }],
  ]) {
    const { context, page, errors } = await setup({ viewport });
    await context.route(/\/img\/hero(?:-540)?\.mp4(?:\?.*)?$/, route =>
      route.fulfill({ path: resolve(root, 'tools/fixtures/hero.mp4'), contentType: 'video/mp4' }));
    await routePlayer(context, 'held');
    await page.goto(origin);
    await page.evaluate(() => document.fonts.ready);
    await scrollGallery(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => {
      const p = document.querySelector('.hero > img');
      return p && p.complete && p.naturalWidth === 1600;
    });

    // Open the embedded YouTube player so its iframe, reload and close buttons exist,
    // and open the gallery dialog separately to verify print hides both overlays.
    await page.clock.install();
    const play = page.locator('.film-preview');
    await play.scrollIntoViewIfNeeded();
    await play.click();
    await page.waitForFunction(() => document.querySelector('#film-player').hasAttribute('data-open'));
    await page.clock.runFor(12001);
    assert(await page.locator('.film-reload').isVisible());
    assert(await page.locator('.film-close').isVisible());

    await page.emulateMedia({ media: 'print' });

    const data = await page.evaluate(width => {
      const probe = document.createElement('div');
      probe.style.background = 'Canvas';
      document.body.append(probe);
      const canvas = getComputedStyle(probe).backgroundColor;
      probe.remove();

      const hiddenSelectors = [
        '.skip-link', '.site-nav', '.dive', '.hero-controls', '.motion-toggle',
        '.film', '.film iframe', '.film-preview', '.film-play', '.film-label',
        '.film-status', '.film-reload', '.film-close', '.gallery-hint', '#gallery',
        '#hero-video',
      ];
      const hidden = Object.fromEntries(hiddenSelectors.map(sel => {
        const el = document.querySelector(sel);
        return [sel, el ? {
          display: getComputedStyle(el).display,
          visible: el.checkVisibility({ visibilityProperty: true }),
        } : null];
      }));

      const colors = {};
      for (const [key, sel] of [
        ['htmlBg', 'html'],
        ['bodyBg', 'body'],
        ['bodyText', 'body'],
        ['heading', 'h2'],
        ['headingEm', 'h2 em'],
        ['chapter', '.chapter'],
        ['storyText', '.story p'],
        ['filmLink', '.filmlink a'],
        ['filmSpan', '.filmlink span'],
        ['shotCaption', '.shots span'],
        ['footerText', 'footer'],
        ['wordmark', '.wordmark'],
      ]) {
        const el = document.querySelector(sel);
        const style = getComputedStyle(el);
        colors[key] = key.endsWith('Bg') ? style.backgroundColor : style.color;
      }

      const hero = document.querySelector('.hero');
      const heroImg = document.querySelector('.hero > img');
      const wordmark = document.querySelector('.wordmark');
      const title = document.querySelector('.title');
      const filmLinkA = document.querySelector('.filmlink a');
      const filmLinkSpan = document.querySelector('.filmlink span');
      const heroAfter = getComputedStyle(hero, '::after').content;
      const chapterBefore = getComputedStyle(document.querySelector('.chapter'), '::before');
      const triedDot = getComputedStyle(document.querySelector('.status-head.is-tried'), '::before');

      const breakAvoid = ['.hero', '.feature', '.story', '.status', 'footer', '.notes > div'].map(sel => ({
        sel,
        breakInside: getComputedStyle(document.querySelector(sel)).breakInside,
      }));
      const shotCards = [...document.querySelectorAll('.shots li')].map((li, i) => {
        const rect = li.getBoundingClientRect();
        const imgRect = li.querySelector('img').getBoundingClientRect();
        const spanRect = li.querySelector('span').getBoundingClientRect();
        return {
          index: i + 1,
          breakInside: getComputedStyle(li).breakInside,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          captionBelowImg: spanRect.top >= imgRect.bottom - 1,
          right: Math.round(rect.right),
        };
      });

      const overflow = [];
      for (const el of document.querySelectorAll('header, main, main *, footer, footer *')) {
        if (el.closest('.visually-hidden') || !el.checkVisibility({ visibilityProperty: true })) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && (rect.left < -1 || rect.right > width + 1)) {
          overflow.push({ tag: el.localName, cls: el.className, left: rect.left, right: rect.right });
        }
      }

      return {
        canvas,
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        scrollWidth: document.documentElement.scrollWidth,
        hidden,
        colors,
        heroAfter,
        chapterRuleBorder: parseFloat(chapterBefore.borderTopWidth),
        triedDotBorder: parseFloat(triedDot.borderTopWidth),
        triedDotBox: triedDot.boxSizing,
        heroRect: hero.getBoundingClientRect().toJSON(),
        heroImgRect: heroImg.getBoundingClientRect().toJSON(),
        heroImgVisible: heroImg.checkVisibility({ visibilityProperty: true }),
        wordmarkFilter: getComputedStyle(wordmark).filter,
        titleShadow: getComputedStyle(title).textShadow,
        filmLinkAfter: getComputedStyle(filmLinkA, '::after').content,
        filmLinkVisible: filmLinkA.checkVisibility({ visibilityProperty: true }),
        filmSpanVisible: filmLinkSpan.checkVisibility({ visibilityProperty: true }),
        breakAvoid,
        shotCards,
        overflow,
      };
    }, viewport.width);

    // Light colour scheme and dark ink on white paper.
    assert.equal(data.colorScheme, 'light', `${label}: expected light color-scheme`);
    const canvasRgb = rgbChannels(data.canvas);
    assert(canvasRgb && canvasRgb[0] >= 240 && canvasRgb[1] >= 240 && canvasRgb[2] >= 240,
      `${label}: expected light Canvas, got ${data.canvas}`);
    const white = [255, 255, 255];
    for (const bgKey of ['htmlBg', 'bodyBg']) {
      const rgb = rgbChannels(data.colors[bgKey]);
      assert(rgb && rgb[0] === 255 && rgb[1] === 255 && rgb[2] === 255,
        `${label}: expected white ${bgKey}, got ${data.colors[bgKey]}`);
    }
    for (const fgKey of ['bodyText', 'heading', 'headingEm', 'chapter', 'storyText', 'filmLink', 'filmSpan', 'shotCaption', 'footerText', 'wordmark']) {
      const rgb = rgbChannels(data.colors[fgKey]);
      assert(rgb, `${label}: unparseable colour for ${fgKey}: ${data.colors[fgKey]}`);
      const ratio = contrastRatio(rgb, white);
      assert(ratio >= 7, `${label}: ${fgKey} contrast ${ratio.toFixed(2)}:1 on white is below 7:1 (${data.colors[fgKey]})`);
    }

    // Interactive chrome and active player controls must stay hidden in print.
    for (const [sel, info] of Object.entries(data.hidden)) {
      assert(info !== null, `${label}: expected ${sel} in DOM`);
      assert.equal(info.display, 'none', `${label}: ${sel} display should be none, got ${info.display}`);
      assert.equal(info.visible, false, `${label}: ${sel} must not be visible in print`);
    }

    // Compact hero poster and clean dark wordmark without drop-shadow or dark gradient scrim.
    assert.equal(data.heroAfter, 'none', `${label}: hero gradient overlay must be removed in print`);
    assert(data.chapterRuleBorder >= 1, `${label}: chapter rule must use border so it prints without background graphics`);
    assert(data.triedDotBorder >= 4 && data.triedDotBox === 'border-box',
      `${label}: tried status dot must use border-box border fill so it prints solid without background graphics`);
    assert(data.heroImgVisible, `${label}: hero poster image must be visible in print`);
    assert(data.heroImgRect.width > 100 && data.heroImgRect.height > 60 && data.heroImgRect.height <= 300,
      `${label}: hero poster should render compactly, got ${data.heroImgRect.width}x${data.heroImgRect.height}`);
    assert(data.heroRect.height < 520, `${label}: hero header should stay compact, got ${data.heroRect.height}px`);
    assert.equal(data.wordmarkFilter, 'none', `${label}: wordmark drop-shadow must be removed in print`);
    assert.equal(data.titleShadow, 'none', `${label}: title text-shadow must be removed in print`);

    // Plain-text YouTube URL.
    assert(data.filmLinkVisible && data.filmSpanVisible, `${label}: YouTube link and duration must stay visible in print`);
    assert.match(data.filmLinkAfter, /https:\/\/youtu\.be\/LKpfEWuEbvA/,
      `${label}: expected plain-text YouTube URL in ::after, got ${data.filmLinkAfter}`);

    // Pagination & gallery grid integrity.
    assert.equal(data.scrollWidth, viewport.width, `${label}: horizontal overflow in print (${data.scrollWidth} > ${viewport.width})`);
    assert.deepEqual(data.overflow, [], `${label}: visible elements overflow print width`);
    for (const item of data.breakAvoid) {
      assert.equal(item.breakInside, 'avoid', `${label}: ${item.sel} must set break-inside: avoid`);
    }
    assert.equal(data.shotCards.length, 12, `${label}: expected 12 gallery cards`);
    for (const card of data.shotCards) {
      assert.equal(card.breakInside, 'avoid', `${label}: gallery card ${card.index} must set break-inside: avoid`);
      assert(card.width > 120 && card.height > 80, `${label}: gallery card ${card.index} has collapsed box`);
      assert(card.captionBelowImg, `${label}: gallery card ${card.index} caption overlaps image`);
    }
    // Uniform 2-column grid: all cards should have equal column widths (within 2px rounding).
    const widths = data.shotCards.map(c => c.width);
    assert(Math.max(...widths) - Math.min(...widths) <= 2,
      `${label}: expected uniform gallery card widths in print, got ${widths.join(', ')}`);

    await page.screenshot({ path: resolve(output, `${label}.png`), fullPage: true });
    if (label === 'print-desktop') {
      const pdfPath = resolve(output, 'print.pdf');
      await page.pdf({ path: pdfPath, format: 'A4', printBackground: false });
      const info = await stat(pdfPath);
      assert(info.size > 10000, `Expected non-empty A4 PDF, got ${info.size} bytes`);
    }

    // Verify open gallery dialog is also hidden in print.
    await page.emulateMedia({ media: 'screen' });
    await page.locator('.shots a').first().click();
    await page.locator('#gallery[open]').waitFor();
    await page.emulateMedia({ media: 'print' });
    const galleryHidden = await page.locator('#gallery').evaluate(el => ({
      display: getComputedStyle(el).display,
      visible: el.checkVisibility({ visibilityProperty: true }),
    }));
    assert.equal(galleryHidden.display, 'none', `${label}: open #gallery must be display: none in print`);
    assert.equal(galleryHidden.visible, false, `${label}: open #gallery must not be visible in print`);

    assert.deepEqual(errors, []);
    await context.close();
    passed(`${label}: light ink/paper, hidden controls & overlays, compact hero poster, plain-text YouTube URL, break-inside: avoid`);
  }

  // No-JavaScript print fallback: video poster stays visible when hero-playback.js did not inject <img>.
  {
    const { context, page, errors } = await setup({ viewport: { width: 816, height: 1056 }, javaScriptEnabled: false });
    await page.goto(origin);
    await page.emulateMedia({ media: 'print' });
    const noJs = await page.evaluate(() => {
      const video = document.querySelector('#hero-video');
      const link = document.querySelector('.filmlink a');
      return {
        hasHeroImg: !!document.querySelector('.hero > img'),
        videoDisplay: getComputedStyle(video).display,
        videoVisible: video.checkVisibility({ visibilityProperty: true }),
        videoPoster: video.getAttribute('poster'),
        navDisplay: getComputedStyle(document.querySelector('.site-nav')).display,
        filmLinkAfter: getComputedStyle(link, '::after').content,
      };
    });
    assert.equal(noJs.hasHeroImg, false);
    assert.equal(noJs.videoDisplay, 'block');
    assert.equal(noJs.videoVisible, true);
    assert.match(noJs.videoPoster, /^img\/hero\.jpg\?v=/);
    assert.equal(noJs.navDisplay, 'none');
    assert.match(noJs.filmLinkAfter, /https:\/\/youtu\.be\/LKpfEWuEbvA/);
    assert.deepEqual(errors, []);
    await context.close();
    passed('print-no-js: hero video poster and plain-text YouTube URL work without JavaScript');
  }
}
