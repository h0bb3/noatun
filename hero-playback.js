(() => {
  const hero = document.querySelector('.hero');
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
  let sourceURL = template.querySelector('source').dataset.src;
  const allowed = () => inView && !document.hidden && !motion.matches && !userPaused;

  function render() {
    hero.dataset.playback = state;
    video.hidden = state !== 'playing';
    toggle.hidden = motion.matches;
    toggle.textContent = state === 'error' ? 'Retry background video' :
      state === 'loading' ? 'Cancel background video' :
      state === 'playing' ? 'Pause background video' : 'Play background video';
    status.textContent = message;
    status.hidden = !message || motion.matches;
  }
  function setState(next, text = '') { state = next; message = text; render(); }
  function stop() {
    const attempt = active;
    active = null; // Invalidate promises and media events before aborting the load.
    if (!attempt) return;
    clearTimeout(attempt.deadline);
    if (Number.isFinite(attempt.video.currentTime)) resumeTime = attempt.video.currentTime;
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
    setState('loading', 'Loading background video…');
    // Repeated waiting/stalled events must not extend the deadline.
    if (!attempt.deadline) attempt.deadline = setTimeout(() => {
      fail(attempt, 'Background video took too long to load. Try again.');
    }, 15000);
  }
  function playing(attempt) {
    if (active !== attempt || !allowed()) { attempt.video.pause(); return; }
    if (attempt.video.paused || attempt.video.readyState < 3 || attempt.video.error) return;
    clearTimeout(attempt.deadline);
    attempt.deadline = null;
    setState('playing');
  }
  function start() {
    if (active || !allowed()) return;
    // A new element isolates queued media events from every previous play attempt.
    const next = template.cloneNode(true);
    next.muted = true;
    video.replaceWith(next);
    video = next;
    const attempt = { video, deadline: null };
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
    source.src = sourceURL;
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
  toggle.addEventListener('click', () => {
    if (state === 'loading' || state === 'playing') {
      userPaused = true;
      stop();
      setState('paused');
    } else {
      userPaused = false;
      if (state === 'error') {
        resumeTime = 0;
        const url = new URL(template.querySelector('source').dataset.src, document.baseURI);
        url.searchParams.set('hero-retry', `${Date.now()}-${++retry}`);
        sourceURL = url.href;
      }
      setState('poster');
      start();
    }
  });
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); }).observe(hero);
  sync();
})();
