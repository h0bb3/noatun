// Load budget on a phone (t283): 390 px, DPR 2, mobile network and CPU
// throttled through CDP. Records bytes and requests before any interaction,
// LCP time and element, and how much of the background film arrives.
// Limits live in tools/load-budget.json; AGENTS.md says how they were set.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Lighthouse's mobile profile ("Slow 4G"): 150 ms RTT, 1.6 Mbit/s down, 750 kbit/s up, 4x CPU.
const NETWORK = { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 };
const CPU = 4;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const isVideo = row => row.type === 'Media' || /\.mp4$/i.test(row.path);

// The local server ignores Range. Expect one HTTP 200 carrying the whole
// mobile encode. Derive the version the same way as render_hero.versioned_html.
async function checkVideo(cdp, rows, root, expectedPath) {
  const [first] = rows;
  const video = {
    expectedUrl: expectedPath, size: null, requested: rows.length > 0,
    actualUrl: first?.url ?? null, status: first?.status ?? null,
    receivedBytes: first?.bodyBytes ?? 0, bytes: rows.reduce((sum, r) => sum + r.bytes, 0),
    complete: false, reason: null,
  };
  try {
    const file = await readFile(resolve(root, expectedPath.slice(1)));
    video.size = file.length;
    video.expectedSha256 = sha256(file);
    video.expectedUrl = `${expectedPath}?v=${video.expectedSha256.slice(0, 12)}`;
    if (!first) video.reason = 'no video request';
    else if (rows.length !== 1) video.reason = `expected one video request, got ${rows.map(r => r.url).join(', ')}`;
    else if (first.url !== video.expectedUrl) video.reason = `unexpected URL ${first.url}`;
    else if (first.type !== 'Media') video.reason = `expected a media request, got ${first.type}`;
    else if (first.status !== null && first.status !== 200) video.reason = `HTTP ${first.status}, expected 200`;
    else if (first.failed) video.reason = `request failed (${first.failed})`;
    else if (first.status === null) video.reason = 'no HTTP response';
    else if (!first.done) video.reason = 'response did not finish during measurement';
    else if (first.bodyBytes !== video.size) video.reason = `received ${first.bodyBytes} of ${video.size} expected bytes`;
    else {
      // Read the captured response after timing, without another network request.
      const { body, base64Encoded } = await cdp.send('Network.getResponseBody', { requestId: first.id });
      video.sha256 = sha256(Buffer.from(body, base64Encoded ? 'base64' : 'utf8'));
      if (video.sha256 !== video.expectedSha256) video.reason = 'response SHA-256 differs from the local file';
    }
  } catch (error) {
    video.reason = error.message || String(error);
  }
  video.complete = video.reason === null;
  return video;
}

export async function measureLoad({ setup, ...options }) {
  const session = await setup({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  try {
    return await observeLoad(session, options);
  } finally {
    await session.context.close();
  }
}

async function observeLoad({ context, page, errors }, { origin, root, expectedVideo, window: windowMs, quietMs = 2000 }) {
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
  const transfers = [];
  let last = Date.now();
  cdp.on('Network.requestWillBeSent', e => {
    const url = new URL(e.request.url);
    const row = { id: e.requestId, path: url.pathname, url: url.origin === origin ? url.pathname + url.search : url.href,
      type: e.type, status: null, bytes: 0, bodyBytes: 0, done: false };
    requests.set(e.requestId, row);
    transfers.push(row); // Redirects reuse a request ID. Keep the original URL too.
    last = Date.now();
  });
  cdp.on('Network.responseReceived', e => {
    const r = requests.get(e.requestId);
    if (r) r.status = e.response.status;
    last = Date.now();
  });
  cdp.on('Network.dataReceived', e => {
    const r = requests.get(e.requestId);
    // loadingFinished includes HTTP headers. Count body bytes separately.
    if (r) { r.bytes += e.encodedDataLength; r.bodyBytes += e.dataLength; }
    last = Date.now();
  });
  cdp.on('Network.loadingFinished', e => {
    const r = requests.get(e.requestId);
    if (r) { r.bytes = Math.max(r.bytes, e.encodedDataLength); r.done = true; }
    last = Date.now();
  });
  cdp.on('Network.loadingFailed', e => {
    const r = requests.get(e.requestId);
    if (r) r.failed = e.errorText || 'unknown network error';
    last = Date.now();
  });
  const start = Date.now();
  let lcp = null;
  try {
    await page.goto(origin, { waitUntil: 'load', timeout: windowMs });
    // No input of any kind: wait for the network to rest, or the window to end.
    while (Date.now() - start < windowMs && Date.now() - last < quietMs) await page.waitForTimeout(100);
    lcp = (await page.evaluate(() => window.__lcp)).at(-1) || null;
  } catch (error) {
    // Preserve the request evidence even if navigation itself times out.
    errors.push(error.message);
  }
  const rows = transfers.map(r => ({ ...r }));
  return {
    profile: { viewport: '390x844', dpr: 2, network: NETWORK, cpuSlowdown: CPU, windowMs, quietMs },
    elapsedMs: Date.now() - start,
    requests: rows.length,
    bytes: rows.reduce((a, r) => a + r.bytes, 0),
    bytesWithoutVideo: rows.filter(r => !isVideo(r)).reduce((a, r) => a + r.bytes, 0),
    video: await checkVideo(cdp, rows.filter(isVideo), root, expectedVideo),
    lcp: lcp && { ms: Math.round(lcp.time), element: lcp.element, url: lcp.url && lcp.url.replace(origin, ''), inside: lcp.inside },
    rows,
    errors,
  };
}

export async function checkLoadBudget({ setup, origin, root, output, passed }) {
  const budget = JSON.parse(await readFile(resolve(root, 'tools/load-budget.json'), 'utf8'));
  let result;
  try {
    result = await measureLoad({ setup, origin, root, expectedVideo: budget.expectedVideoBeforeInteraction, window: budget.windowMs });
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
    result.over = over;
    const failures = [...over, ...result.errors.filter(error => !/ERR_BLOCKED_BY_CLIENT/.test(error))];
    if (!result.video.complete) failures.unshift(`Expected ${result.video.expectedUrl} before interaction, ${result.video.reason}`);
    if (failures.length) throw new Error(failures.join('\n'));
    passed(`load budget 390px/Slow 4G/4x CPU: ${result.requests} requests, ${Math.round(result.bytes / 1024)} KiB ` +
      `(${Math.round(result.bytesWithoutVideo / 1024)} KiB without film), LCP ${result.lcp.ms} ms on ${result.lcp.element} ` +
      `${result.lcp.url.split('?')[0]}, ${result.video.actualUrl} complete (${result.video.receivedBytes} bytes) before interaction`);
  } catch (error) {
    result = { ...(result || {}), error: error.message };
    throw error;
  } finally {
    await writeFile(resolve(output, 'load-budget.json'), JSON.stringify(result, null, 2) + '\n');
  }
}
