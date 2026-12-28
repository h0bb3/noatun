// Print stylesheet regression checks (t1231): light colour scheme, dark ink on
// white paper, hidden interactive chrome (even when overlays/players are open),
// compact hero poster with dark wordmark, plain-text YouTube URL and clean
// card/section page-break rules.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { routePlayer } from './recovery_fixtures.mjs';

function rgbSample(png) {
  return execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
    '-vf', 'scale=96:54:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1',
  ], { input: png });
}

function rgbMae(a, b, startFraction = 0) {
  assert.equal(a.length, b.length, 'Expected equal-sized RGB samples');
  const start = Math.floor(a.length * startFraction);
  let sum = 0;
  for (let i = start; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length - start);
}

function pdfImageSummary(pdf) {
  const str = pdf.toString('latin1');
  const images = [...str.matchAll(/<<[^>]*\/Subtype\s*\/Image[^>]*>>/gs)].map(match => {
    const w = match[0].match(/\/Width\s+(\d+)/)?.[1];
    const h = match[0].match(/\/Height\s+(\d+)/)?.[1];
    return `${w}x${h}`;
  });
  const streamRe = /<<([^>]*)>>\s*stream\r?\n/g;
  const pageDraws = [];
  for (let match; (match = streamRe.exec(str));) {
    if (/\/Subtype\s*\/Image/.test(match[1]) || !/\/FlateDecode/.test(match[1])) continue;
    const start = streamRe.lastIndex;
    const end = str.indexOf('\nendstream', start);
    if (end < 0) continue;
    try {
      const draws = inflateSync(pdf.subarray(start, end)).toString('latin1').match(/\/X\d+\s+Do/g);
      if (draws) pageDraws.push(draws.length);
    } catch { /* Non-content streams are ignored. */ }
  }
  return { images, page1Draws: pageDraws[0] ?? 0 };
}

function pdfPage1HeroRgb(pdf) {
  try {
    const png = execFileSync('pdftoppm', ['-png', '-r', '72', '-f', '1', '-l', '1', '-singlefile'], { input: pdf });
    // Top-right hero poster region on A4 at 72 DPI (595x842 px).
    return execFileSync('ffmpeg', [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
      '-vf', 'crop=250:120:290:35', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1',
    ], { input: png });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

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
  let refHeroRgb = null;
  let refPdf = null;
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
        ['storyLink', '.story a[data-gallery-open]'],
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

      const aboutLinksAfter = [...document.querySelectorAll('.story a[data-gallery-open]')].map(a => ({
        id: a.dataset.galleryOpen,
        after: getComputedStyle(a, '::after').content,
      }));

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
        aboutLinksAfter,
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
    for (const fgKey of ['bodyText', 'heading', 'headingEm', 'chapter', 'storyText', 'storyLink', 'filmLink', 'filmSpan', 'shotCaption', 'footerText', 'wordmark']) {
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

    // Plain-text YouTube URL, while About gallery links stay clean prose without img/*.webp URLs.
    assert(data.filmLinkVisible && data.filmSpanVisible, `${label}: YouTube link and duration must stay visible in print`);
    assert.match(data.filmLinkAfter, /https:\/\/youtu\.be\/LKpfEWuEbvA/,
      `${label}: expected plain-text YouTube URL in ::after, got ${data.filmLinkAfter}`);
    assert.equal(data.aboutLinksAfter.length, 7, `${label}: expected 7 About gallery links`);
    for (const item of data.aboutLinksAfter) {
      assert.equal(item.after, 'none', `${label}: About link ${item.id} must not print an image URL in ::after`);
    }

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
      refHeroRgb = rgbSample(await page.locator('.hero > img').screenshot());
      const pdfPath = resolve(output, 'print.pdf');
      refPdf = await page.pdf({ path: pdfPath, format: 'A4', printBackground: false });
      const info = await stat(pdfPath);
      assert(info.size > 10000, `Expected non-empty A4 PDF, got ${info.size} bytes`);
    }

    // Verify open gallery dialog is also hidden in print.
    await page.emulateMedia({ media: 'screen' });
    await page.locator('.shots a').first().click();
    await page.locator('#gallery[open]').waitFor();
    await page.keyboard.press('?');
    await page.locator('#gallery-shortcuts[open]').waitFor();
    await page.emulateMedia({ media: 'print' });
    assert(await page.locator('#gallery-shortcuts').isHidden(), 'Shortcuts must not print');
    assert.equal(await page.locator('#gallery-shortcuts').evaluate(el => getComputedStyle(el, '::backdrop').display), 'none');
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

  // No-JavaScript print fallback: video poster stays visible without media controls
  // even in printBackground: false PDFs when hero-playback.js did not inject <img>.
  {
    const { context, page, errors } = await setup({ viewport: { width: 816, height: 1056 }, javaScriptEnabled: false });
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.emulateMedia({ media: 'print' });
    const noJs = await page.evaluate(() => {
      const video = document.querySelector('#hero-video');
      const link = document.querySelector('.filmlink a');
      const aboutLinksAfter = [...document.querySelectorAll('.story a[data-gallery-open]')].map(a => ({
        id: a.dataset.galleryOpen,
        after: getComputedStyle(a, '::after').content,
      }));

      return {
        hasHeroImg: !!document.querySelector('.hero > img'),
        videoDisplay: getComputedStyle(video).display,
        videoVisible: video.checkVisibility({ visibilityProperty: true }),
        videoPoster: video.getAttribute('poster'),
        videoColorAdjust: getComputedStyle(video).printColorAdjust,
        navDisplay: getComputedStyle(document.querySelector('.site-nav')).display,
        filmLinkAfter: getComputedStyle(link, '::after').content,
        aboutLinksAfter,
      };
    });
    assert.equal(noJs.hasHeroImg, false);
    assert.equal(noJs.videoDisplay, 'block');
    assert.equal(noJs.videoVisible, true);
    assert.match(noJs.videoPoster, /^img\/hero\.jpg\?v=/);
    assert.equal(noJs.videoColorAdjust, 'exact', 'No-JS hero video must set print-color-adjust: exact');
    assert.equal(noJs.navDisplay, 'none');
    assert.match(noJs.filmLinkAfter, /https:\/\/youtu\.be\/LKpfEWuEbvA/);
    assert.equal(noJs.aboutLinksAfter.length, 7, 'print-no-js: expected 7 About gallery links');
    for (const item of noJs.aboutLinksAfter) {
      assert.equal(item.after, 'none', `print-no-js: About link ${item.id} must not print an image URL in ::after`);
    }

    // Verify rendered pixels of the no-JS video box match the clean JS hero poster
    // (catches forced Chromium media controls in the bottom bar when JS is off).
    const noJsHeroRgb = rgbSample(await page.locator('#hero-video').screenshot());
    const fullMae = rgbMae(noJsHeroRgb, refHeroRgb);
    const bottomMae = rgbMae(noJsHeroRgb, refHeroRgb, 0.65);
    assert(fullMae < 4 && bottomMae < 4,
      `No-JS hero video diverges from clean poster (full MAE ${fullMae.toFixed(2)}, bottom MAE ${bottomMae.toFixed(2)})`);

    // Verify A4 PDF with printBackground: false embeds the 1600x900 poster cleanly
    // with no extra media-controls XObject or white overlay.
    const noJsPdfPath = resolve(output, 'print-no-js.pdf');
    const noJsPdf = await page.pdf({ path: noJsPdfPath, format: 'A4', printBackground: false });
    const refSummary = pdfImageSummary(refPdf);
    const noJsSummary = pdfImageSummary(noJsPdf);
    assert(noJsSummary.images.includes('1600x900'), 'No-JS A4 PDF must embed the 1600x900 hero poster');
    assert.equal(noJsSummary.images.length, refSummary.images.length,
      `No-JS A4 PDF image count (${noJsSummary.images.length}) differs from JS PDF (${refSummary.images.length})`);
    assert.equal(noJsSummary.page1Draws, refSummary.page1Draws,
      `No-JS A4 PDF page 1 draw count (${noJsSummary.page1Draws}) differs from JS PDF (${refSummary.page1Draws})`);
    const refPdfHero = pdfPage1HeroRgb(refPdf);
    const noJsPdfHero = pdfPage1HeroRgb(noJsPdf);
    if (refPdfHero && noJsPdfHero) {
      const pdfHeroMae = rgbMae(noJsPdfHero, refPdfHero);
      assert(pdfHeroMae < 4, `No-JS A4 PDF hero region diverges from JS PDF (MAE ${pdfHeroMae.toFixed(2)})`);
    }

    assert.deepEqual(errors, []);
    await context.close();
    passed('print-no-js: hero video poster renders cleanly without controls in print and A4 PDF without JavaScript');
  }
}
