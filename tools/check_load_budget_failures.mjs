// Isolate delivery failures in the same no-input browser check. Each run
// keeps the real poster and has its own report, separate from the live case.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkLoadBudget } from './check_load_budget.mjs';

export async function checkLoadBudgetFailures({ setup, origin, root, output, passed }) {
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  const mobile = html.match(/data-src="(img\/hero-540\.mp4\?v=[0-9a-f]{12})"/)[1];
  const desktop = html.match(/data-src="(img\/hero\.mp4\?v=[0-9a-f]{12})"/)[1];
  const film = await readFile(resolve(root, 'img/hero-540.mp4'));
  const short = await readFile(resolve(root, 'tools/fixtures/hero.mp4'));
  const changed = Buffer.from(film);
  changed[changed.length - 1] ^= 1;
  const movie = body => route => route.fulfill({ contentType: 'video/mp4', body });
  for (const { name, url = mobile, reply, status = null, bytes = 0, reason } of [
    { name: 'not-requested', url: null, reason: /no video request/ },
    { name: 'no-response', reply: () => {}, reason: /no HTTP response/ },
    { name: 'aborted', reply: r => r.abort('aborted'), reason: /request failed/ },
    { name: 'missing', reply: r => r.fulfill({ status: 404, body: '' }), status: 404, reason: /HTTP 404/ },
    { name: 'short', reply: movie(short), status: 200, bytes: short.length, reason: /expected bytes/ },
    { name: 'truncated', reply: movie(film.subarray(0, -1)), status: 200, bytes: film.length - 1, reason: /expected bytes/ },
    // Serve the correct bytes under the wrong URLs so only the URL can fail.
    { name: 'desktop', url: desktop, reply: movie(film), status: 200, bytes: film.length, reason: /unexpected URL/ },
    { name: 'unversioned', url: mobile.split('?')[0], reply: movie(film), status: 200, bytes: film.length, reason: /unexpected URL/ },
    { name: 'changed', reply: movie(changed), status: 200, bytes: film.length, reason: /SHA-256 differs/ },
  ]) {
    const directory = resolve(output, 'load-failures', name);
    await mkdir(directory, { recursive: true });
    const fixture = async options => {
      const session = await setup(options);
      if (!url) {
        // Suppress the idle start without changing the user's motion or data preferences.
        await session.page.addInitScript(() => { window.requestIdleCallback = () => 0; });
      } else if (url !== mobile) {
        await session.page.route(origin + '/', r => r.fulfill({ contentType: 'text/html', body: html.replace(mobile, url) }));
      }
      if (reply) await session.page.route(/\.mp4(?:\?.*)?$/, reply);
      return session;
    };
    await assert.rejects(checkLoadBudget({ setup: fixture, origin, root, output: directory, passed: () => {} }), reason);
    const report = JSON.parse(await readFile(resolve(directory, 'load-budget.json'), 'utf8'));
    assert.deepEqual(report.over, [], `${name} must stay within the network and LCP limits`);
    assert.equal(report.lcp.url.split('?')[0], '/img/hero.jpg');
    const { video } = report;
    assert.equal(video.complete, false);
    assert.equal(video.requested, url !== null);
    assert.equal(video.expectedUrl, '/' + mobile);
    assert.equal(video.size, film.length);
    assert.equal(video.actualUrl, url && '/' + url);
    assert.equal(video.status, status);
    assert.equal(video.receivedBytes, bytes);
    assert.match(video.reason, reason);
    passed(`load budget rejects ${name} within all limits (${video.reason})`);
  }
}
