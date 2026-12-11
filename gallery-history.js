// Enhance real image links; no source is attached to the viewer until opened.
(() => {
  const gallery = document.querySelector('#gallery');
  if (typeof gallery.showModal !== 'function') return;
  const links = [...document.querySelectorAll('.shots a')];
  const stage = gallery.querySelector('.gallery-stage');
  let picture = stage.querySelector('img');
  const status = gallery.querySelector('.gallery-status');
  const count = gallery.querySelector('.gallery-count');
  const caption = gallery.querySelector('.gallery-description');
  const close = gallery.querySelector('.gallery-close');
  const zoom = gallery.querySelector('.gallery-zoom');
  const retry = gallery.querySelector('.gallery-retry');
  const copy = gallery.querySelector('.gallery-copy');
  const manualLink = gallery.querySelector('.gallery-link');
  const linkValue = gallery.querySelector('#gallery-link-value');
  const stateKey = 'noatunGallery';
  const loadTimeout = 15000;
  let pendingLoad;
  let retryCount = 0;
  let current = 0;
  let opener;
  let scrollPosition;
  let oldOverflow;
  let baseHash;
  let closing = false;
  let copyAttempt = 0;
  let lastHash = location.hash;
  gallery.hidden = false;

  function imageURL(index) {
    const url = new URL(location.href);
    url.hash = `image-${links[index].dataset.galleryId}`;
    return url;
  }
  function selectedIndex() {
    return links.findIndex(link => location.hash === `#image-${link.dataset.galleryId}`);
  }
  function ownedEntry() {
    const entry = history.state?.[stateKey];
    if (entry?.version !== 1 || typeof entry.base !== 'string' ||
        !links.some(link => link.dataset.galleryId === entry.opener) ||
        !Array.isArray(entry.scroll) || entry.scroll.length !== 2 || !entry.scroll.every(Number.isFinite)) return null;
    const base = new URL(entry.base, location.href);
    return base.origin === location.origin && base.pathname === location.pathname && base.search === location.search ? entry : null;
  }
  function resetCopy() {
    copyAttempt++;
    if (document.activeElement === linkValue) copy.focus({preventScroll: true});
    manualLink.hidden = true;
    linkValue.value = '';
    copy.textContent = 'Copy image link';
  }
  copy.addEventListener('click', async () => {
    const attempt = ++copyAttempt;
    const url = imageURL(current).href;
    copy.textContent = 'Copy image link';
    try {
      await navigator.clipboard.writeText(url);
      if (attempt !== copyAttempt || !gallery.open) return;
      manualLink.hidden = true;
      copy.textContent = 'Link copied';
    } catch {
      if (attempt !== copyAttempt || !gallery.open) return;
      manualLink.hidden = false;
      linkValue.value = url;
      linkValue.focus({preventScroll: true});
      linkValue.select();
      linkValue.scrollIntoView({block: 'nearest'});
    }
  });

  function fitImage() {
    stage.classList.remove('is-zoomed');
    stage.style.removeProperty('--zoom-width');
    stage.scrollTo(0, 0);
    zoom.setAttribute('aria-pressed', 'false');
    zoom.textContent = 'Zoom in';
  }
  function cancelLoad() {
    if (!pendingLoad) return;
    clearTimeout(pendingLoad.timer);
    pendingLoad.image.onload = pendingLoad.image.onerror = null;
    pendingLoad.image.removeAttribute('src');
    pendingLoad = null;
  }
  function showImage(index, retrying = false) {
    cancelLoad();
    resetCopy();
    current = (index + links.length) % links.length;
    const link = links[current];
    const thumbnail = link.querySelector('img');
    fitImage();
    // Do not leave keyboard focus on a control we are about to hide or disable.
    if (document.activeElement === retry || document.activeElement === zoom) stage.focus({preventScroll: true});
    retry.hidden = true;
    zoom.hidden = false;
    zoom.disabled = true;
    status.textContent = 'Loading image…';
    status.hidden = false;
    stage.setAttribute('aria-busy', 'true');
    count.textContent = `${current + 1} / ${links.length} ·`;
    caption.textContent = link.querySelector('span').textContent;
    // A fresh element binds load/error events to this attempt, even after Close/Next.
    const image = new Image(1280, 720);
    image.decoding = 'async';
    image.hidden = true;
    image.alt = thumbnail.alt;
    picture.replaceWith(image);
    picture = image;
    const attempt = { image, timer: null };
    pendingLoad = attempt;
    function finish(error) {
      if (pendingLoad !== attempt || !gallery.open) return;
      clearTimeout(attempt.timer);
      image.onload = image.onerror = null;
      pendingLoad = null;
      stage.setAttribute('aria-busy', 'false');
      if (error) {
        image.removeAttribute('src');
        status.textContent = error;
        zoom.hidden = true;
        retry.hidden = false;
      } else {
        image.hidden = false;
        status.textContent = '';
        status.hidden = true;
        zoom.disabled = false;
      }
    }
    image.onload = () => finish();
    image.onerror = () => finish('This image could not load. Try again or choose another picture.');
    attempt.timer = setTimeout(() => finish('This image is taking too long. Try again or choose another picture.'), loadTimeout);
    // Only this selected delivery image: no preload of neighbours or originals.
    const url = new URL(link.href);
    // An explicit retry must not reuse a cached error or join the stalled request.
    if (retrying) url.searchParams.set('gallery-retry', `${Date.now()}-${++retryCount}`);
    image.src = url.href;
  }
  function openImage(index) {
    if (!gallery.open) {
      const entry = ownedEntry();
      opener = entry ? links.find(link => link.dataset.galleryId === entry.opener) : links[index];
      scrollPosition = entry?.scroll || [window.scrollX, window.scrollY];
      baseHash = entry ? new URL(entry.base, location.href).hash : '';
      oldOverflow = document.documentElement.style.overflow;
      gallery.showModal();
      document.documentElement.style.overflow = 'hidden';
      showImage(index);
    } else if (index !== current) showImage(index);
  }
  function closeImage() {
    if (!gallery.open) return;
    gallery.close();
    cancelLoad();
    resetCopy();
    document.documentElement.style.overflow = oldOverflow;
    picture.removeAttribute('src');
    picture.hidden = true;
    status.hidden = true;
    status.textContent = '';
    retry.hidden = true;
    stage.setAttribute('aria-busy', 'false');
    fitImage();
    // Let unrelated fragment navigation keep its native anchor scrolling.
    if (!location.hash || location.hash === baseHash) {
      opener.focus({preventScroll: true});
      window.scrollTo(...scrollPosition);
    }
  }
  function syncLocation() {
    closing = false;
    lastHash = location.hash;
    const index = selectedIndex();
    if (index >= 0) openImage(index);
    else closeImage();
  }
  function requestClose() {
    if (closing || !gallery.open) return;
    if (ownedEntry()) {
      // Only a step created by opening a card has a known on-site predecessor.
      closing = true;
      history.back();
    } else {
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(history.state, '', url);
      lastHash = location.hash;
      closeImage();
    }
  }
  function navigate(index) {
    if (closing) return;
    index = (index + links.length) % links.length;
    history.replaceState(history.state, '', imageURL(index));
    lastHash = location.hash;
    showImage(index);
  }
  retry.addEventListener('click', () => showImage(current, true));
  links.forEach((link, index) => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.setAttribute('aria-controls', 'gallery');
    link.addEventListener('click', event => {
      // Modified clicks retain the normal open-in-new-tab behaviour.
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (closing) return;
      history.pushState({...history.state, [stateKey]: {
        version: 1, base: location.href, opener: link.dataset.galleryId,
        scroll: [window.scrollX, window.scrollY],
      }}, '', imageURL(index));
      lastHash = location.hash;
      openImage(index);
    });
  });
  close.addEventListener('click', requestClose);
  gallery.addEventListener('cancel', event => { event.preventDefault(); requestClose(); });
  gallery.querySelector('.gallery-prev').addEventListener('click', () => navigate(current - 1));
  gallery.querySelector('.gallery-next').addEventListener('click', () => navigate(current + 1));
  zoom.addEventListener('click', () => {
    if (stage.classList.contains('is-zoomed')) {
      fitImage();
    } else {
      const fitWidth = Math.min(stage.clientWidth, stage.clientHeight * picture.naturalWidth / picture.naturalHeight);
      stage.style.setProperty('--zoom-width', `${Math.max(picture.naturalWidth, fitWidth * 2)}px`);
      stage.classList.add('is-zoomed');
      stage.scrollTo((stage.scrollWidth - stage.clientWidth) / 2, (stage.scrollHeight - stage.clientHeight) / 2);
      zoom.setAttribute('aria-pressed', 'true');
      zoom.textContent = 'Fit image';
      stage.focus({preventScroll: true});
    }
  });
  gallery.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Tab') {
      const controls = [...gallery.querySelectorAll('button:not(:disabled), input, [tabindex="0"]')]
        .filter(control => control.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
      return;
    }
    if (event.target === linkValue) return;
    // Leave arrow keys to native scrolling when inspecting a zoomed image.
    if (stage.classList.contains('is-zoomed') && document.activeElement === stage) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      navigate(current + (event.key === 'ArrowRight' ? 1 : -1));
    }
  });
  gallery.addEventListener('click', event => {
    const rect = gallery.getBoundingClientRect();
    if (event.target === gallery && (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom)) requestClose();
  });
  // Fragment traversal applies native scroll/focus after popstate, before hashchange.
  // Finish there, so closing never schedules a scroll that could override the user.
  window.addEventListener('popstate', () => {
    if (location.hash === lastHash) syncLocation();
  });
  window.addEventListener('hashchange', syncLocation);
  syncLocation();
})();
