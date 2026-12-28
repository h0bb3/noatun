import assert from 'node:assert/strict';

// Chromium counts actual touch input. Keep the timestamps independent
// of how long decoding or history traversal takes on the test machine.
export async function tapSequence(page, [x, y], interval, between, count = 2) {
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(count => {
    window.taps = [];
    function record(event) {
      window.taps.push([event.pointerType, event.detail]);
      if (window.taps.length === count) window.removeEventListener('click', record, true);
    }
    window.addEventListener('click', record, true);
  }, count);
  async function tap(timestamp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: timestamp + .025 });
  }
  const start = Date.now() / 1000;
  await tap(start);
  await between();
  for (let i = 1; i < count; i++) await tap(start + i * interval / 1000);
  assert.deepEqual(await page.evaluate(() => window.taps), Array.from({ length: count }, (_, i) => ['touch', i + 1]));
  await cdp.detach();
}
