// Turns the external film link into an inline player. Nothing is requested
// from YouTube before Play; recovery controls stay hidden until needed.
(() => {
  const film = document.querySelector('.film');
  const link = film.querySelector('.film-preview');
  const status = document.querySelector('.film-status');
  const reload = document.querySelector('.film-reload');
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
    if (!current) showPlayer();
  });
  reload.addEventListener('click', () => {
    if (current) showPlayer(); // One new iframe, only in response to this action.
  });
})();
