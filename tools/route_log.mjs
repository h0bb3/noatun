import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';

// A held request has no response to wait for. Record the route itself, even
// when it arrives before the action that triggered it returns to Playwright.
export function routeLog(message) {
  const requests = [];
  const events = new EventEmitter();
  function record(route) {
    requests.push(route);
    events.emit('arrival');
  }
  async function requested(total) {
    if (requests.length < total) {
      const signal = AbortSignal.timeout(10000);
      try {
        while (requests.length < total) await once(events, 'arrival', { signal });
      } catch (error) {
        if (error.name !== 'AbortError') throw error;
      }
    }
    assert.equal(requests.length, total, message);
  }
  return { requests, record, requested };
}
