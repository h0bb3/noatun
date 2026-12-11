// axe-core in the browser run (t283): the page at rest, with the enlarged
// gallery open and with the film player running, at 390 and 1440 px.
// serious/critical violations fail unless tools/a11y-baseline.json lists the
// rule and target with a reason (visible changes that are proposals, not fixes).
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const FIXTURE = '<!doctype html><html lang="en"><title>Player fixture</title><button>Play fixture</button>';
const YOUTUBE = /https:\/\/(?:[^/]+\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be|ytimg\.com|googlevideo\.com)\//;

export async function checkAccessibility({ setup, origin, root, output, passed, loaded }) {
  const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
  const axeVersion = JSON.parse(await readFile(require.resolve('axe-core/package.json'), 'utf8')).version;
  const baseline = JSON.parse(await readFile(resolve(root, 'tools/a11y-baseline.json'), 'utf8'));
  const known = new Map(baseline.accepted.map(entry => [`${entry.rule} ${entry.target}`, entry]));
  const report = { axe: axeVersion, runs: [], failures: [], baselined: [] };
  const used = new Set();
  try {
    for (const [width, height, touch] of [[390, 844, true], [1440, 1000, false]]) {
      for (const state of ['rest', 'gallery', 'player']) {
        const { context, page, errors } = await setup({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
        await context.route(YOUTUBE, route => route.fulfill({ contentType: 'text/html', body: FIXTURE }));
        await page.goto(origin);
        await page.evaluate(() => document.fonts.ready);
        if (state === 'gallery') {
          await page.locator('.shots a').first().scrollIntoViewIfNeeded();
          await page.locator('.shots a').first().click();
          await loaded(page);
        } else if (state === 'player') {
          const play = page.locator('.film-preview');
          await play.scrollIntoViewIfNeeded();
          await play.click();
          await page.waitForFunction(() => document.querySelector('.film')?.getAttribute('aria-busy') === 'false');
        }
        await page.evaluate(axeSource);
        // The player's iframe is YouTube's document; its element on our page is still checked.
        const result = await page.evaluate(() => window.axe.run(document, { iframes: false, resultTypes: ['violations'] }));
        const run = { width, state, url: page.url(), violations: [] };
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
        assert.deepEqual(errors.filter(error => !/ERR_BLOCKED_BY_CLIENT/.test(error)), []);
        await context.close();
      }
    }
    report.unusedBaseline = baseline.accepted.filter(entry => !used.has(`${entry.rule} ${entry.target}`));
    assert.deepEqual(report.failures, [], 'serious or critical axe violations outside tools/a11y-baseline.json');
    // A fixed finding must leave the baseline, so the list stays a list of open proposals.
    assert.deepEqual(report.unusedBaseline, [], 'baseline entries that no longer occur: remove them');
    passed(`axe-core ${axeVersion}: rest, open gallery and running player at 390/1440, no serious/critical outside the baseline (${report.baselined.length} baselined)`);
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally {
    await writeFile(resolve(output, 'a11y.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
