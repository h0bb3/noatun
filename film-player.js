(() => {
  const film = document.querySelector('.film');
  const link = film.querySelector('.film-preview');
  const controls = document.querySelector('.film-controls');
  const status = document.querySelector('.film-status');
  const stop = document.querySelector('.film-stop');
  const reload = document.querySelector('.film-reload');
  const play = document.createElement('button');
  play.type = 'button';
  play.className = link.className;
  play.append(...link.childNodes);
  link.replaceWith(play);
  let current = null;

  function removePlayer() {
    const old = current;
    current = null;
    if (!old) return;
    clearTimeout(old.timer);
    old.frame.remove(); // Destroy the browsing context, including audio and timers.
  }
  function showPlayer() {
    removePlayer();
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
      // Cross-origin load also fires for blocked/error pages. It proves no playback.
      status.textContent = 'If the film does not play, reload the player or watch on YouTube.';
    });
    play.hidden = true;
    controls.hidden = false;
    film.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading YouTube player…';
    attempt.timer = setTimeout(() => {
      if (current !== attempt) return;
      film.setAttribute('aria-busy', 'false');
      status.textContent = 'Still waiting for the film? Reload the player or watch on YouTube.';
    }, 12000);
    frame.src = 'https://www.youtube-nocookie.com/embed/LKpfEWuEbvA?autoplay=1';
    film.append(frame);
  }
  play.addEventListener('click', () => {
    if (current) return;
    showPlayer();
    stop.focus();
  });
  stop.addEventListener('click', () => {
    removePlayer();
    play.hidden = false;
    film.setAttribute('aria-busy', 'false');
    controls.hidden = true;
    status.textContent = '';
    play.focus();
  });
  reload.addEventListener('click', () => {
    if (current) showPlayer(); // One new iframe, only in response to this action.
  });
})();
