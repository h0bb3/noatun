// axe-core in the browser run (t283, t755): normal and recovery states at both widths.
// serious/critical violations fail unless tools/a11y-baseline.json lists the
// rule and target with a reason (visible changes that are proposals, not fixes).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { denyClipboard, missingImage, routePlayer } from './recovery_fixtures.mjs';

const require = createRequire(import.meta.url);
const STATES = ['rest', 'gallery', 'player', 'gallery-error', 'player-slow', 'clipboard-denied'];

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
    // This small tile loads the 640w thumbnail at both DPRs. Only the viewer gets a 404.
    const tile = page.locator('[data-gallery-id="hammerheads"]');
    await tile.scrollIntoViewIfNeeded();
    const url = await tile.evaluate(link => link.href);
    await page.route(url, route => route.fulfill(missingImage), { times: 1 });
    const [response] = await Promise.all([page.waitForResponse(url), tile.press('Enter')]);
    assert.equal(response.status(), 404);
    await page.locator('.gallery-retry').waitFor();
    assert.match(await page.locator('.gallery-status').textContent(), /could not load/);
    // Close -> Previous -> image region -> Retry.
    return checkControl(page, '.gallery-retry', 'button', 'Try again', 3);
  }
  if (state === 'gallery' || state === 'clipboard-denied') {
    const tile = page.locator('.shots a').first();
    await tile.scrollIntoViewIfNeeded();
    await tile.click();
    await loaded(page);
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
    for (const [width, height, touch] of [[390, 844, true], [1440, 1000, false]]) {
      for (const state of STATES) {
        const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
        const control = await showState({ context, page, origin, state, loaded });
        await page.evaluate(axeSource);
        // The player's iframe is YouTube's document; its element on our page is still checked.
        const result = await page.evaluate(() => window.axe.run(document, { iframes: false, resultTypes: ['violations'] }));
        const run = { width, state, url: page.url(), control, violations: [] };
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
    // Let axe report unnamed controls at both widths before failing a control check.
    for (const { width, state, control } of report.runs) {
      if (!control) continue;
      assert(control.visible && control.named && control.keyboard,
        `${width} ${state}: expected a visible, named, keyboard-reachable control: ${JSON.stringify(control)}`);
    }
    passed(`axe-core ${axeVersion}: ${STATES.join(', ')} at 390/1440, no serious/critical outside the baseline (${report.baselined.length} baselined)`);
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally {
    await writeFile(resolve(output, 'a11y.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
