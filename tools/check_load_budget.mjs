// Load budget on a phone (t283): 390 px, DPR 2, mobile network and CPU
// throttled through CDP. Records bytes and requests before any interaction,
// LCP time and element, and how much of the background film arrives.
// Limits live in tools/load-budget.json; AGENTS.md says how they were set.
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Lighthouse's mobile profile ("Slow 4G"): 150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up, 4x CPU.
const NETWORK = { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 };
const CPU = 4;

export async function measureLoad({ setup, origin, root, window: windowMs, quietMs = 2000 }) {
  const { context, page, errors } = await setup({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', NETWORK);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await page.addInitScript(() => {
    window.__lcp = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const el = entry.element;
        window.__lcp.push({ time: entry.startTime, size: entry.size, url: entry.url,
          element: el ? el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '') : null,
          inside: el ? (el.closest('[id], section, header')?.id || el.closest('section, header')?.className || el.closest('section, header')?.tagName.toLowerCase() || null) : null });
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  const requests = new Map();
  let last = Date.now();
  cdp.on('Network.requestWillBeSent', e => { requests.set(e.requestId, { url: e.request.url, type: e.type, bytes: 0, done: false }); last = Date.now(); });
  cdp.on('Network.dataReceived', e => { const r = requests.get(e.requestId); if (r) r.bytes += e.encodedDataLength; last = Date.now(); });
  cdp.on('Network.loadingFinished', e => { const r = requests.get(e.requestId); if (r) { r.bytes = Math.max(r.bytes, e.encodedDataLength); r.done = true; } last = Date.now(); });
  cdp.on('Network.loadingFailed', e => { const r = requests.get(e.requestId); if (r) { r.done = true; r.failed = e.errorText; } last = Date.now(); });
  const start = Date.now();
  await page.goto(origin, { waitUntil: 'load', timeout: windowMs });
  // No input of any kind: wait for the network to rest, or the window to end.
  while (Date.now() - start < windowMs && Date.now() - last < quietMs) await page.waitForTimeout(100);
  const elapsed = Date.now() - start;
  const lcp = (await page.evaluate(() => window.__lcp)).at(-1) || null;
  const rows = [...requests.values()].map(r => ({ ...r, path: r.url.startsWith(origin) ? new URL(r.url).pathname : r.url.split('?')[0] }));
  const video = rows.filter(r => /\.mp4$/.test(r.path));
  const videoSize = video.length ? (await stat(resolve(root, video[0].path.slice(1)))).size : 0;
  const result = {
    profile: { viewport: '390x844', dpr: 2, network: NETWORK, cpuSlowdown: CPU, windowMs, quietMs },
    elapsedMs: elapsed,
    requests: rows.length,
    bytes: rows.reduce((a, r) => a + r.bytes, 0),
    bytesWithoutVideo: rows.filter(r => !video.includes(r)).reduce((a, r) => a + r.bytes, 0),
    video: { requested: video.length > 0, bytes: video.reduce((a, r) => a + r.bytes, 0), size: videoSize,
      complete: video.some(r => r.done && !r.failed && r.bytes >= videoSize * .99) },
    lcp: lcp && { ms: Math.round(lcp.time), element: lcp.element, url: lcp.url && lcp.url.replace(origin, ''), inside: lcp.inside },
    rows: rows.map(({ path, type, bytes, done, failed }) => ({ path, type, bytes, done, ...(failed ? { failed } : {}) })),
    errors,
  };
  await context.close();
  return result;
}

export async function checkLoadBudget({ setup, origin, root, output, passed }) {
  const budget = JSON.parse(await readFile(resolve(root, 'tools/load-budget.json'), 'utf8'));
  let result;
  try {
    result = await measureLoad({ setup, origin, root, window: budget.windowMs });
    result.budget = budget;
    const over = [];
    if (result.bytesWithoutVideo > budget.maxBytesWithoutVideo) over.push(`bytes without video ${result.bytesWithoutVideo} > ${budget.maxBytesWithoutVideo}`);
    if (result.bytes > budget.maxBytes) over.push(`bytes ${result.bytes} > ${budget.maxBytes}`);
    if (result.requests > budget.maxRequests) over.push(`requests ${result.requests} > ${budget.maxRequests}`);
    if (!result.lcp) over.push('no LCP entry');
    else {
      if (result.lcp.ms > budget.maxLcpMs) over.push(`LCP ${result.lcp.ms} ms > ${budget.maxLcpMs}`);
      const lcpPath = result.lcp.url ? result.lcp.url.split('?')[0] : null;
      if (result.lcp.element !== budget.lcpElement || lcpPath !== budget.lcpUrl) over.push(`LCP element ${result.lcp.element} ${lcpPath}, expected ${budget.lcpElement} ${budget.lcpUrl}`);
    }
    if (result.video.complete && !budget.videoCompleteBeforeInteraction) over.push('the background film downloaded in full before any interaction');
    result.over = over;
    assert.deepEqual(result.errors.filter(error => !/ERR_BLOCKED_BY_CLIENT/.test(error)), []);
    assert.deepEqual(over, [], 'load budget exceeded');
    passed(`load budget 390px/Slow 4G/4x CPU: ${result.requests} requests, ${Math.round(result.bytes / 1024)} KiB (${Math.round(result.bytesWithoutVideo / 1024)} KiB without film), LCP ${result.lcp.ms} ms on ${result.lcp.element} ${result.lcp.url.split('?')[0]}, film ${result.video.complete ? 'complete' : 'partial'} before interaction`);
  } catch (error) {
    result = { ...(result || {}), error: error.message };
    throw error;
  } finally {
    await writeFile(resolve(output, 'load-budget.json'), JSON.stringify(result, null, 2) + '\n');
  }
}
