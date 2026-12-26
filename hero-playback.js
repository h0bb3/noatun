(() => {
  const hero = document.querySelector('.hero');
  const gallery = document.querySelector('#gallery');
  const filmPlayer = document.querySelector('#film-player');
  let video = document.querySelector('#hero-video');
  const template = video.cloneNode(true);
  const toggle = document.querySelector('.motion-toggle');
  const status = document.querySelector('.hero-status');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const poster = document.createElement('img');
  poster.src = video.getAttribute('poster');
  poster.alt = '';
  poster.setAttribute('aria-hidden', 'true');
  video.before(poster);
  // Only an explicit, guarded play() may start an attached source.
  video.autoplay = template.autoplay = false;
  let state = 'poster';
  let message = '';
  let userPaused = false;
  let inView = false;
  let active = null;
  let resumeTime = 0;
  let retry = 0;
  let retryToken = '';
  // t287: sources are listed phone-first, each behind its media query; the
  // first match wins and the last one is the fallback. Only that one gets a src.
  const sources = [...template.querySelectorAll('source')];
  // Save-Data or a 2G-class connection keeps the poster until the visitor asks.
  const connection = navigator.connection;
  // t291: keep the 5 Mbit/s threshold across re-encodes. When the poster, before the
  // film, arrived at under 5 Mbit/s, the smallest film (listed first) is used at
  // any window size. navigator.connection.downlink is not used: headed Chromium
  // reports about 1.5 Mbit/s on any network until it has measured one itself.
  // A cached poster gives no estimate, and the media queries decide.
  const LOW_MBPS = 5;
  function posterMbps() {
    const entry = performance.getEntriesByName(poster.src).find(e => e.transferSize > 0 && e.encodedBodySize > 0);
    if (!entry) return NaN;
    const ms = entry.responseEnd - entry.responseStart;
    return ms > 0 ? entry.encodedBodySize * 8 / ms / 1000 : Infinity;
  }
  const choose = () => {
    if (posterMbps() < LOW_MBPS) return 0;
    return Math.max(0, sources.findIndex(s => !s.media || matchMedia(s.media).matches));
  };
  let held = !!connection && (connection.saveData === true || /2g$/.test(connection.effectiveType || ''));
  // The poster is the page's LCP: let it load and paint before the film competes for bandwidth.
  let posterReady = false;
  let posterWaiting = false;
  let initialTarget;
  try { initialTarget = document.getElementById(decodeURIComponent(location.hash.slice(1))); } catch { /* Invalid fragments remain ordinary URLs. */ }
  // Native fragment scrolling can follow the observer's first intersection.
  // Hold autoplay until that initial jump, without fetching a movie en route.
  let awaitingAnchor = !!initialTarget && !hero.contains(initialTarget) &&
    hero.getBoundingClientRect().bottom > 0 && initialTarget.getBoundingClientRect().top >= innerHeight;
  const playerOpen = () => !!filmPlayer && filmPlayer.hasAttribute('data-open');
  // Autoplay is pending only on the poster: the button already offers Pause, as during loading.
  const awaitingPoster = () => state === 'poster' && !posterReady && !held && !awaitingAnchor && !userPaused && !motion.matches && !playerOpen();
  const allowed = () => posterReady && !held && !awaitingAnchor && inView && !gallery.open &&
    !playerOpen() && !document.hidden && !motion.matches && !userPaused;

  function render() {
    hero.dataset.playback = state;
    // t291: a long rebuffer keeps the frozen film frame under the loading line;
    // the poster returns only before the first frame, on pause and on failure.
    video.hidden = !(state === 'playing' || (state === 'loading' && active && active.shown));
    const player = playerOpen();
    toggle.hidden = motion.matches || player;
    // The icon and the accessible name must describe the same action, even while waiting.
    const action = state === 'error' ? 'Retry' :
      state === 'loading' && message ? 'Cancel' :
      state === 'loading' || state === 'playing' || awaitingPoster() ? 'Pause' : 'Play';
    const label = action + ' background video';
    toggle.dataset.action = action.toLowerCase();
    toggle.textContent = label;
    if (toggle.hidden) toggle.removeAttribute('title');
    else toggle.title = label;
    status.textContent = message;
    status.hidden = !message || motion.matches || player;
  }
  function setState(next, text = '') { state = next; message = text; render(); }
  function stop() {
    const attempt = active;
    active = null; // Invalidate promises and media events before aborting the load.
    if (!attempt) return;
    clearTimeout(attempt.deadline);
    clearTimeout(attempt.slow);
    // A second interruption before metadata arrives must keep the previous position.
    if (attempt.video.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(attempt.video.currentTime)) {
      resumeTime = attempt.video.currentTime;
    }
    attempt.video.pause();
    attempt.video.querySelector('source').removeAttribute('src');
    attempt.video.load();
  }
  function fail(attempt, text, next = 'error') {
    if (active !== attempt) return;
    stop();
    setState(next, text);
  }
  function loading(attempt) {
    if (active !== attempt || !allowed()) return;
    // Repeated waiting/stalled events must not extend the deadline.
    if (!attempt.deadline) attempt.deadline = setTimeout(() => {
      fail(attempt, 'Background video took too long to load. Try again.');
    }, 15000);
    // t290: a short wait stays quiet. A rebuffer keeps the last frame on screen
    // (state stays playing), and the loading line appears only after 3 s of
    // continuous waiting; playing() cancels it.
    if (state !== 'playing' && state !== 'loading') setState('loading');
    if (!attempt.slow && !(state === 'loading' && message)) attempt.slow = setTimeout(() => {
      attempt.slow = null;
      if (active === attempt && allowed()) setState('loading', 'Loading background video…');
    }, 3000);
  }
  function playing(attempt) {
    if (active !== attempt || !allowed()) { attempt.video.pause(); return; }
    if (attempt.video.paused || attempt.video.readyState < 3 || attempt.video.error) return;
    clearTimeout(attempt.deadline);
    clearTimeout(attempt.slow);
    attempt.deadline = attempt.slow = null;
    attempt.shown = true;
    setState('playing');
  }
  function start() {
    if (active || !allowed()) return;
    // A new element isolates queued media events from every previous play attempt.
    const next = template.cloneNode(true);
    const chosen = choose();
    next.querySelectorAll('source').forEach((source, index) => { if (index !== chosen) source.remove(); });
    // The browser also evaluates media on <source>: the choice is already made (t291).
    next.querySelector('source').removeAttribute('media');
    next.muted = true;
    video.replaceWith(next);
    video = next;
    const attempt = { video, deadline: null, slow: null };
    active = attempt;
    const source = video.querySelector('source');
    const mediaError = () => fail(attempt, 'Background video could not load. Try again.');
    video.addEventListener('error', mediaError);
    source.addEventListener('error', mediaError);
    video.addEventListener('play', () => {
      if (active !== attempt || !allowed()) attempt.video.pause();
    });
    video.addEventListener('playing', () => playing(attempt));
    video.addEventListener('waiting', () => loading(attempt));
    video.addEventListener('stalled', () => {
      // A stalled download can still have playable buffered frames.
      if (attempt.video.readyState < 3) loading(attempt);
    });
    video.addEventListener('loadedmetadata', () => {
      if (active === attempt && resumeTime > 0 && resumeTime < video.duration) video.currentTime = resumeTime;
    }, { once: true });
    loading(attempt);
    const url = new URL(source.dataset.src, document.baseURI);
    if (retryToken) url.searchParams.set('hero-retry', retryToken);
    source.src = url.href;
    video.load();
    try {
      Promise.resolve(video.play()).then(() => playing(attempt), error => {
        if (error.name === 'NotAllowedError') {
          fail(attempt, 'Select Play to start the background video.', 'blocked');
        } else {
          mediaError();
        }
      });
    } catch (error) {
      if (error.name === 'NotAllowedError') fail(attempt, 'Select Play to start the background video.', 'blocked');
      else mediaError();
    }
  }
  function sync() {
    if (motion.matches && document.activeElement === toggle) document.querySelector('.title').focus({ preventScroll: true });
    if (!allowed()) {
      stop();
      if (state === 'loading' || state === 'playing') setState(userPaused ? 'paused' : 'poster');
    } else if (state !== 'error' && state !== 'blocked') {
      start();
    }
    render();
  }
  function releaseAnchor() {
    awaitingAnchor = false;
    window.removeEventListener('scroll', anchorSettled);
    window.removeEventListener('hashchange', anchorSettled);
  }
  function anchorSettled() {
    if (!awaitingAnchor) return;
    releaseAnchor();
    syncViewport();
  }
  function syncViewport(intersecting = true) {
    const rect = hero.getBoundingClientRect();
    inView = intersecting && rect.bottom > 0 && rect.top < innerHeight;
    sync();
  }
  if (awaitingAnchor) {
    window.addEventListener('scroll', anchorSettled, { passive: true });
    window.addEventListener('hashchange', anchorSettled);
  }
  toggle.addEventListener('click', () => {
    // Pause before the film started keeps it from being fetched at all.
    const pausing = state === 'loading' || state === 'playing' || awaitingPoster();
    // An explicit Play overrides the initial navigation, poster and data-saving holds.
    releaseAnchor();
    posterReady = true;
    held = false;
    if (pausing) {
      userPaused = true;
      stop();
      setState('paused');
    } else {
      userPaused = false;
      if (state === 'error') {
        resumeTime = 0;
        retryToken = `${Date.now()}-${++retry}`;
      }
      setState('poster');
      start();
    }
  });
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  // The dialog or embedded player can hold the hero off while the viewport moves.
  // Unobserve while either is open and start a fresh observation on close so a
  // scroll back to the hero in one frame cannot leave playback stuck with an
  // offscreen measurement.
  // Both the exit and return can arrive together. Only the last one applies.
  const heldByOverlay = () => gallery.open || playerOpen();
  const viewport = new IntersectionObserver(entries => syncViewport(entries[entries.length - 1].isIntersecting));
  function syncOverlay() {
    viewport.unobserve(hero);
    if (!heldByOverlay()) viewport.observe(hero);
    syncViewport();
  }
  if (!heldByOverlay()) viewport.observe(hero);
  new MutationObserver(syncOverlay).observe(gallery, { attributes: true, attributeFilter: ['open'] });
  if (filmPlayer) {
    new MutationObserver(syncOverlay).observe(filmPlayer, {
      attributes: true,
      attributeFilter: ['data-open'],
    });
  }
  function posterSettled() {
    if (posterReady || posterWaiting) return;
    posterWaiting = true;
    const go = () => { posterReady = true; sync(); };
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 1000 });
    else setTimeout(go, 200);
  }
  if (poster.complete) posterSettled();
  else {
    poster.addEventListener('load', posterSettled, { once: true });
    poster.addEventListener('error', posterSettled, { once: true });
    // A poster request that never settles must not hold the film for ever.
    setTimeout(posterSettled, 10000);
  }
  sync();
})();
