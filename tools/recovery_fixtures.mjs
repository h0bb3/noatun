// Local responses shared by the functional and accessibility checks.
import { routeLog } from './route_log.mjs';

export const missingImage = { status: 404, body: 'Missing image', headers: { 'Cache-Control': 'max-age=3600' } };

// Run in the page so even a browser with no Clipboard API exercises rejection.
export function denyClipboard() {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async text => {
      window.deniedCopy = text;
      throw new Error('Permission denied');
    },
  }});
}

export async function routePlayer(context, mode) {
  const log = routeLog('Only explicit Play/Reload may request YouTube');
  const fixture = '<!doctype html><html lang="en"><title>Player fixture</title><button>Play fixture</button>' +
    '<script>setInterval(() => parent.postMessage("fixture-tick", "*"), 100)</script>';
  await context.route(/https:\/\/(?:[^/]+\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be|ytimg\.com|googlevideo\.com)\//, route => {
    log.record(route);
    if (mode === 'loaded') return route.fulfill({ contentType: 'text/html', body: fixture });
    if (mode === 'blocked') return route.abort('blockedbyclient');
    // A held request stays pending until the scenario answers it or closes the context.
  });
  return { ...log, fixture };
}
