// axe-core in the browser run (t283, t755, t1018): include the preview on a short screen.
// serious/critical violations fail unless tools/a11y-baseline.json lists the
// rule and target with a reason (visible changes that are proposals, not fixes).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { denyClipboard, missingImage, routePlayer } from './recovery_fixtures.mjs';

const require = createRequire(import.meta.url);
const STATES = ['rest', 'gallery', 'player', 'gallery-error', 'player-slow', 'clipboard-denied', 'clipboard-copied'];

async function checkControl(page, selector, role, name, tabs = 1) {
  const control = page.locator(selector);
  await control.waitFor({ state: 'visible' });
  for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab');
  // Match the actual control. Another button with the same name cannot stand in for it.
  return {
    selector, role, name, visible: await control.isVisible(),
    named: await control.and(page.getByRole(role, { name, exact: true })).isVisible(),
    keyboard: await control.evaluate(el => document.activeElement === el),
  };
}

async function showState({ context, page, origin, state, loaded }) {
  const slow = state === 'player-slow';
  if (slow) await page.clock.install();
  const player = await routePlayer(context, slow ? 'held' : 'loaded');
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  if (state === 'gallery-error') {
    // Let the responsive thumbnail finish before failing only the viewer request.
    const tile = page.locator('[data-gallery-id="hammerheads"]');
    await tile.scrollIntoViewIfNeeded();
    const thumbnail = tile.locator('img');
    await thumbnail.evaluate(img => img.decode());
    assert.match(await thumbnail.evaluate(img => img.currentSrc), /\/hammerheads-640\.webp$/);
    const url = await tile.evaluate(link => link.href);
    await page.route(url, route => route.fulfill(missingImage), { times: 1 });
    const [response] = await Promise.all([page.waitForResponse(url), tile.press('Enter')]);
    assert.equal(response.status(), 404);
    await page.locator('.gallery-retry').waitFor();
    assert.match(await page.locator('.gallery-status').textContent(), /could not load.*preview/);
    const alt = await thumbnail.getAttribute('alt');
    assert(await page.locator('.gallery-notice canvas').and(page.getByRole('img', { name: alt, exact: true })).isVisible());
    // Close -> Previous -> image region -> Retry.
    assert(await page.locator('.gallery-close').evaluate(el => el === document.activeElement));
    const control = await checkControl(page, '.gallery-retry', 'button', 'Try again', 3);
    const layout = await page.locator('.gallery-retry').evaluate(button => {
      const stage = document.querySelector('.gallery-stage').getBoundingClientRect();
      const preview = document.querySelector('.gallery-notice canvas').getBoundingClientRect();
      const status = document.querySelector('.gallery-status').getBoundingClientRect();
      const box = button.getBoundingClientRect(), style = getComputedStyle(button);
      const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return {
        previewFits: preview.top >= stage.top && preview.bottom <= status.top &&
          preview.left >= stage.left && preview.right <= stage.right && Math.abs(preview.width - preview.height * 16 / 9) < 1,
        focusVisible: button.matches(':focus-visible') && style.outlineStyle === 'solid' && outline > 0 &&
          box.top - outline >= status.bottom && box.bottom + outline <= stage.bottom,
      };
    });
    return { ...control, ...layout };
  }
  if (state === 'gallery' || state === 'clipboard-denied' || state === 'clipboard-copied') {
    const tile = page.locator('.shots a').first();
    await tile.scrollIntoViewIfNeeded();
    await tile.click();
    await loaded(page);
    if (state === 'clipboard-copied') {
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
      });
      await page.getByRole('button', { name: 'Copy image link', exact: true }).press('Enter');
      await page.locator('.gallery-copy-status').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.gallery-copy-status').textContent(), 'Link copied');
    }
    if (state === 'clipboard-denied') {
      await page.evaluate(denyClipboard);
      await page.getByRole('button', { name: 'Copy image link', exact: true }).press('Enter');
      const input = page.locator('#gallery-link-value');
      await input.waitFor();
      assert.equal(await page.evaluate(() => window.deniedCopy), page.url());
      assert.equal(await input.inputValue(), page.url());
      // The page selects the field on rejection. Leave and re-enter it by keyboard.
      await page.keyboard.press('Shift+Tab');
      assert(await input.evaluate(el => document.activeElement !== el), 'Shift+Tab must leave the link field');
      return checkControl(page, '#gallery-link-value', 'textbox', 'Copy this link');
    }
  }
  if (state === 'player' || slow) {
    const play = page.locator('.film-preview');
    await play.scrollIntoViewIfNeeded();
    await player.requested(0);
    await play.press('Enter');
    await player.requested(1);
    if (slow) {
      assert(await page.locator('.film-reload').isHidden());
      await page.clock.runFor(12001);
      assert.match(await page.locator('.film-status').textContent(), /taking a while/);
      return checkControl(page, '.film-reload', 'button', 'Reload player');
    }
    await page.waitForFunction(() => document.querySelector('.film')?.getAttribute('aria-busy') === 'false');
    assert.equal(await page.locator('.film-status').textContent(), '');
    return checkControl(page, '.film-close', 'button', 'Close player');
  }
}

export async function checkAccessibility({ setup, origin, root, output, passed, loaded }) {
  const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
  const axeVersion = JSON.parse(await readFile(require.resolve('axe-core/package.json'), 'utf8')).version;
  const baseline = JSON.parse(await readFile(resolve(root, 'tools/a11y-baseline.json'), 'utf8'));
  const known = new Map(baseline.accepted.map(entry => [`${entry.rule} ${entry.target}`, entry]));
  const report = { axe: axeVersion, runs: [], failures: [], baselined: [] };
  const used = new Set();
  try {
    for (const [width, height, touch, states] of [
      [390, 844, true, STATES], [1440, 1000, false, STATES], [844, 390, true, ['gallery-error']],
    ]) {
      for (const state of states) {
        const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
        const control = await showState({ context, page, origin, state, loaded });
        await page.evaluate(axeSource);
        // The player's iframe is YouTube's document; its element on our page is still checked.
        const result = await page.evaluate(contrast => window.axe.run(document, {
          iframes: false, resultTypes: contrast ? ['violations', 'passes'] : ['violations'],
        }), state === 'gallery-error' || state === 'clipboard-copied' || state === 'player');
        const run = { width, state, url: page.url(), control, violations: [] };
        if (state === 'gallery-error' || state === 'clipboard-copied' || state === 'player') {
          // A skipped or inconclusive contrast check over an image is not a pass.
          const nodes = result.passes.find(rule => rule.id === 'color-contrast')?.nodes || [];
          run.contrast = {};
          const selectors = state === 'gallery-error' ? ['.gallery-status', '.gallery-retry'] :
            state === 'clipboard-copied' ? ['.gallery-copy-status'] : ['.film-close'];
          for (const selector of selectors) {
            const node = nodes.find(node => node.target.includes(selector));
            run.contrast[selector] = node?.any.find(check => check.id === 'color-contrast')?.data?.contrastRatio ?? null;
          }
        }
        for (const violation of result.violations) {
          for (const node of violation.nodes) {
            const target = node.target.join(' ');
            const row = { rule: violation.id, impact: node.impact || violation.impact, target, summary: node.failureSummary, help: violation.helpUrl };
            run.violations.push(row);
            if (!['serious', 'critical'].includes(row.impact)) continue;
            const entry = known.get(`${row.rule} ${target}`);
            if (entry) { used.add(`${row.rule} ${target}`); report.baselined.push({ ...row, width, state, reason: entry.reason }); }
            else report.failures.push({ ...row, width, state });
          }
        }
        report.runs.push(run);
        await page.screenshot({ path: resolve(output, `a11y-${width}-${state}.png`) });
        if (state === 'gallery-error' && errors.length === 1) {
          assert.match(errors[0], /Failed to load resource:.*404/);
        } else assert.deepEqual(errors, []);
        await context.close();
      }
    }
    report.unusedBaseline = baseline.accepted.filter(entry => !used.has(`${entry.rule} ${entry.target}`));
    assert.deepEqual(report.failures, [], 'serious or critical axe violations outside tools/a11y-baseline.json');
    // A fixed finding must leave the baseline, so the list stays a list of open proposals.
    assert.deepEqual(report.unusedBaseline, [], 'baseline entries that no longer occur: remove them');
    // Let axe report unnamed controls at all widths before failing a control check.
    for (const { width, state, control, contrast } of report.runs) {
      if (contrast) {
        for (const [selector, ratio] of Object.entries(contrast)) {
          assert(ratio >= 4.5, `${width} ${selector}: expected at least 4.5:1 text contrast, got ${ratio}`);
        }
      }
      if (!control) continue;
      assert(control.visible && control.named && control.keyboard,
        `${width} ${state}: expected a visible, named, keyboard-reachable control: ${JSON.stringify(control)}`);
      if (state === 'gallery-error') {
        assert(control.previewFits && control.focusVisible, `${width}: clipped preview or Retry focus ring`);
      }
    }
    passed(`axe-core ${axeVersion}: ${STATES.join(', ')} at 390/1440 and gallery-error at 844, no serious/critical outside the baseline (${report.baselined.length} baselined)`);
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally {
    await writeFile(resolve(output, 'a11y.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
