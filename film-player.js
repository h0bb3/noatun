// Turns the external film link into an inline player. Nothing is requested
// from YouTube before Play; recovery controls stay hidden until needed.
(() => {
  const film = document.querySelector('.film');
  const gallery = document.querySelector('#gallery');
  const link = film.querySelector('.film-preview');
  const status = document.querySelector('.film-status');
  const reload = document.querySelector('.film-reload');
  const close = document.querySelector('.film-close');
  const play = document.createElement('button');
  play.type = 'button';
  play.className = link.className;
  play.append(...link.childNodes);
  link.replaceWith(play);
  let current = null;

  function say(text, shown = false) {
    status.textContent = text;
    status.classList.toggle('is-shown', shown);
    reload.hidden = !shown;
  }
  function closePlayer(restoreFocus = true) {
    if (!current) return;
    clearTimeout(current.timer);
    current.frame.remove(); // Destroy the browsing context, including audio and timers.
    current = null;
    film.removeAttribute('data-open');
    film.removeAttribute('aria-busy');
    close.hidden = true;
    say('');
    play.hidden = false;
    if (restoreFocus) play.focus();
  }
  function showPlayer() {
    if (current) {
      clearTimeout(current.timer);
      current.frame.remove(); // Destroy the old browsing context, including audio and timers.
    }
    const frame = document.createElement('iframe');
    const attempt = { frame, timer: null };
    current = attempt;
    frame.title = 'Noatun: Sunken Gardens, the film';
    frame.allow = 'autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.addEventListener('load', () => {
      if (current !== attempt) return;
      clearTimeout(attempt.timer);
      film.setAttribute('aria-busy', 'false');
      // Cross-origin load also fires for blocked/error pages: it proves no playback,
      // so claim nothing. The YouTube link below the film stays available.
      say('');
    });
    play.hidden = true;
    close.hidden = false;
    film.setAttribute('data-open', '');
    film.setAttribute('aria-busy', 'true');
    say('Loading YouTube player…');
    attempt.timer = setTimeout(() => {
      if (current !== attempt) return;
      film.setAttribute('aria-busy', 'false');
      say('The player is taking a while to load.', true);
    }, 12000);
    frame.src = 'https://www.youtube-nocookie.com/embed/LKpfEWuEbvA?autoplay=1&rel=0&playsinline=1&iv_load_policy=3';
    film.append(frame);
    frame.focus();
  }
  play.addEventListener('click', () => {
    if (!current && !gallery?.open) showPlayer();
  });
  reload.addEventListener('click', () => {
    if (current && !gallery?.open) showPlayer(); // One new iframe, only in response to this action.
  });
  close.addEventListener('click', () => closePlayer());
  // Opening the modal gallery silences the player without stealing focus from it.
  // Listen to gallery:beforeopen so layout settles before gallery-history.js
  // records scrollY and openerRange; keep the MutationObserver as a fallback.
  if (gallery) {
    gallery.addEventListener('gallery:beforeopen', () => closePlayer(false));
    new MutationObserver(() => {
      if (gallery.open) closePlayer(false);
    }).observe(gallery, { attributes: true, attributeFilter: ['open'] });
  }
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !current || gallery?.open) return;
    event.preventDefault();
    closePlayer();
  });
})();
