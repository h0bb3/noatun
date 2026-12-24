import assert from 'node:assert/strict';

// Chromium counts actual touch input. Keep the two timestamps independent
// of how long decoding or history traversal takes on the test machine.
export async function doubleTap(page, [x, y], interval, between) {
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => {
    window.taps = [];
    window.addEventListener('click', event => window.taps.push([event.pointerType, event.detail]), true);
  });
  async function tap(timestamp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: timestamp + .025 });
  }
  const start = Date.now() / 1000;
  await tap(start);
  await between();
  await tap(start + interval / 1000);
  assert.deepEqual(await page.evaluate(() => window.taps), [['touch', 1], ['touch', 2]]);
  await cdp.detach();
}
