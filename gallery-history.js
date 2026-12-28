// Enhance real image links; no source is attached to the viewer until opened.
(() => {
  const gallery = document.querySelector('#gallery');
  if (typeof gallery.showModal !== 'function') return;
  const links = [...document.querySelectorAll('.shots a[data-gallery-id]')];
  const openers = new Map();
  const tileSizes = new Map();
  const stage = gallery.querySelector('.gallery-stage');
  let picture = stage.querySelector('img');
  const status = gallery.querySelector('.gallery-status');
  const count = gallery.querySelector('.gallery-count');
  const total = document.createElement('span');
  total.textContent = ` / ${links.length}`;
  const picker = gallery.querySelector('.gallery-picker select');
  const zoomControls = gallery.querySelector('.gallery-zoom');
  const smaller = zoomControls.querySelector('.gallery-zoom-out');
  const larger = zoomControls.querySelector('.gallery-zoom-in');
  const reset = zoomControls.querySelector('.gallery-zoom-fit');
  const magnification = zoomControls.querySelector('output');
  const maxLevel = 4;
  const captions = gallery.querySelector('.gallery-captions');
  const position = gallery.querySelector('.gallery-position');
  const caption = gallery.querySelector('.gallery-description');
  const close = gallery.querySelector('.gallery-close');
  const retry = gallery.querySelector('.gallery-retry');
  const copy = gallery.querySelector('.gallery-copy');
  const copyStatus = gallery.querySelector('.gallery-copy-status');
  const play = gallery.querySelector('.gallery-play');
  const fullscreen = gallery.querySelector('.gallery-fullscreen');
  const help = gallery.querySelector('.gallery-help');
  const shortcuts = gallery.querySelector('.gallery-shortcuts');
  const dismiss = shortcuts.querySelector('.shortcuts-close');
  const instructions = shortcuts.querySelector('.shortcuts-body');
  const captionRegion = gallery.querySelector('.gallery-caption');
  const manualLink = gallery.querySelector('.gallery-link');
  const linkValue = gallery.querySelector('#gallery-link-value');
  const strip = document.createElement('div');
  strip.className = 'gallery-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Picture thumbnails');
  const stateKey = 'noatunGallery';
  const loadTimeout = 15000;
  const copyResetDelay = 2500;
  const historyInterval = 150;
  const slideDelay = 5000;
  let slideshow = false;
  let slideTimer;
  // WebKit can recreate the JS wrapper for the same entry after Back.
  const pendingSelections = new Map();
  let nextWrite = -Infinity;
  let writeTimer;
  let pendingLoad;
  let retryCount = 0;
  let current = 0;
  let returnPoint;
  let oldOverflow;
  let baseHash;
  let closing = null;
  let escapeDown = false;
  let copyAttempt = 0;
  let copyTimer = null;
  let lastHash = location.hash;
  let gesture = null;
  let touchStart = null;
  let zoom = null;
  let wheelTravel = 0;
  let wheelTime = -Infinity;
  let suppressClick = false;
  let pickerPressed = false;
  let pickerFrame = null;
  let onFullscreen = false;
  let wantsFullscreen = false;
  let leaving = null;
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
        !openers.has(entry.opener) ||
        !Array.isArray(entry.scroll) || entry.scroll.length !== 2 || !entry.scroll.every(Number.isFinite)) return null;
    const base = new URL(entry.base, location.href);
    return base.origin === location.origin && base.pathname === location.pathname && base.search === location.search ? entry : null;
  }
  // The slideshow only starts when asked. Anything the visitor does with the
  // picture pauses it, and it never resumes by itself.
  function setSlideshow(playing) {
    slideshow = playing;
    clearTimeout(slideTimer);
    play.setAttribute('aria-pressed', String(playing));
    play.title = playing ? 'Pause slideshow (P)' : 'Play slideshow (P)';
    // Do not read every caption aloud while the pictures change by themselves.
    captionRegion.setAttribute('aria-live', playing ? 'off' : 'polite');
  }
  function pauseSlideshow() {
    if (slideshow) setSlideshow(false);
  }
  // Count only the time a picture is on screen, so a slow one is never skipped.
  function queueSlide() {
    clearTimeout(slideTimer);
    if (!slideshow || pendingLoad) return;
    slideTimer = setTimeout(() => {
      if (!closing && gallery.open) navigate(current + 1, true);
    }, slideDelay);
  }
  function toggleSlideshow() {
    if (closing || !gallery.open) return;
    if (slideshow) return pauseSlideshow();
    if (zoom) fitImage();
    resetCopy();
    setSlideshow(true);
    if (!retry.hidden) showImage(current, true);
    else queueSlide();
  }
  play.addEventListener('click', toggleSlideshow);
  // Browsers refuse fullscreen on a dialog, and WebKit draws a fullscreen page
  // over an open one. The shell holds the whole viewer. Help opens above it.
  const shell = gallery.querySelector('.gallery-shell');
  const canFullscreen = Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  function isFullscreen() {
    return (document.fullscreenElement ?? document.webkitFullscreenElement) === shell;
  }
  async function setFullscreen(on) {
    wantsFullscreen = on;
    try {
      if (on) await (shell.requestFullscreen ?? shell.webkitRequestFullscreen).call(shell);
      else await (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
    } catch { // Refused. The button follows the change events, so it still tells the truth.
      if (on) wantsFullscreen = false;
    }
  }
  function toggleFullscreen(event) {
    if (closing || !gallery.open) return;
    setFullscreen(!isFullscreen());
    guardDoubleClick(event, true); // The toolbar moves away under the pointer.
  }
  function syncFullscreen() {
    const on = isFullscreen();
    // Close can beat a request that is still being granted, even if the
    // viewer is open again by then.
    if (on && !wantsFullscreen) return setFullscreen(false);
    fullscreen.setAttribute('aria-pressed', String(on));
    fullscreen.title = on ? 'Exit fullscreen (F)' : 'Fullscreen (F)';
    settleReturn();
  }
  // The window shrinks after Close, sometimes a little after the change event.
  // Return to the reading position again until the visitor takes over.
  function settleReturn() {
    if (leaving && !gallery.open && !isFullscreen()) leaving.restore();
  }
  function endReturn() {
    clearTimeout(leaving?.timer);
    leaving = null;
  }
  if (canFullscreen) {
    fullscreen.hidden = false;
    for (const row of shortcuts.querySelectorAll('.shortcuts-fullscreen')) row.hidden = false;
    fullscreen.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    window.addEventListener('resize', settleReturn);
    for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, endReturn, { capture: true, passive: true });
    // A smaller window or larger text can hide the button while it has focus.
    gallery.addEventListener('focusin', event => { onFullscreen = event.target === fullscreen; });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
      if (!onFullscreen || !gallery.open || shortcuts.open || fullscreen.getClientRects().length) return;
      onFullscreen = false;
      stage.focus({preventScroll: true});
    }).observe(fullscreen);
  }
  function showShortcuts(event) {
    if (closing || !gallery.open || shortcuts.open) return;
    pauseSlideshow();
    endGesture();
    shortcuts.querySelector('.shortcuts-touch').hidden = !navigator.maxTouchPoints && !matchMedia('(any-pointer: coarse)').matches;
    help.setAttribute('aria-expanded', 'true');
    shortcuts.showModal();
    instructions.scrollTop = 0;
    focusControl(dismiss, !event.pointerType);
    guardDoubleClick(event, true);
  }
  function hideShortcuts(event) {
    shortcuts.close();
    help.setAttribute('aria-expanded', 'false');
    focusControl(help, !event?.pointerType);
    guardDoubleClick(event, true);
  }
  help.addEventListener('click', showShortcuts);
  dismiss.addEventListener('click', hideShortcuts);
  shortcuts.addEventListener('cancel', hideShortcuts);
  shortcuts.addEventListener('click', event => {
    if (event.target === shortcuts) hideShortcuts(event); // Backdrop.
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseSlideshow(); });
  window.visualViewport?.addEventListener('resize', () => {
    if (window.visualViewport.scale > 1.01) pauseSlideshow();
  });
  function resetCopy() {
    copyAttempt++;
    if (document.activeElement === linkValue) copy.focus({preventScroll: true});
    manualLink.hidden = true;
    linkValue.value = '';
    copied(false);
  }
  function copied(done) {
    clearTimeout(copyTimer);
    copyTimer = null;
    copy.classList.toggle('is-copied', done);
    copy.setAttribute('aria-label', done ? 'Link copied' : 'Copy image link');
    copy.title = done ? 'Link copied' : 'Copy image link (C)';
    copyStatus.textContent = done ? 'Link copied' : '';
    if (done) copyTimer = setTimeout(() => copied(false), copyResetDelay);
  }
  async function copyImageLink() {
    if (closing || !gallery.open) return;
    pauseSlideshow(); // The next picture would take away the link being copied.
    const attempt = ++copyAttempt;
    const url = imageURL(current).href;
    copied(false);
    try {
      await navigator.clipboard.writeText(url);
      if (attempt !== copyAttempt || !gallery.open) return;
      manualLink.hidden = true;
      copied(true);
    } catch {
      if (attempt !== copyAttempt || !gallery.open) return;
      manualLink.hidden = false;
      linkValue.value = url;
      linkValue.focus({preventScroll: true});
      linkValue.select();
      linkValue.scrollIntoView({block: 'nearest'});
    }
  }
  copy.addEventListener('click', copyImageLink);

  function updateZoomControls(level, scale) {
    wheelTravel = 0; // Part of a pinch must not carry over to a new scale or picture.
    // Keep a keyboard user inside the viewer when a limit disables their button.
    if ((level === 0 && [smaller, reset].includes(document.activeElement)) ||
        (level === maxLevel && document.activeElement === larger)) stage.focus({preventScroll: true});
    smaller.disabled = level === 0;
    larger.disabled = level === maxLevel;
    const label = `${Math.round(scale * 10) / 10}×`;
    if (magnification.value !== label) magnification.value = label;
    reset.disabled = level === 0;
    reset.textContent = label;
    reset.setAttribute('aria-label', `Reset zoom from ${label}`);
    stage.setAttribute('aria-label', zoomControls.hidden ? 'Image' : level
      ? 'Zoomed image. Scroll or use arrow keys to pan. Press plus or minus to zoom, Enter to fit.'
      : 'Enlarged image. Select it or press Enter to zoom in. Use plus and minus to zoom in steps.');
  }
  function fitImage() {
    stageResize?.disconnect();
    zoom = null;
    endGesture();
    stage.classList.remove('is-zoomed');
    stage.style.removeProperty('--zoom-width');
    stage.scrollTo(0, 0);
    updateZoomControls(0, 1);
  }
  function zoomReady() {
    return gallery.open && !pendingLoad && !picture.hidden && picture.naturalWidth > 0;
  }
  function sameStageSize() {
    return stage.clientWidth === zoom.viewWidth && stage.clientHeight === zoom.viewHeight;
  }
  // A resize can clamp the old scroll offsets before ResizeObserver runs.
  // Only a pan in the recorded viewport should change the point we follow.
  function rememberPan() {
    if (!zoom || !sameStageSize()) return;
    const left = stage.scrollLeft, top = stage.scrollTop;
    if (left === zoom.left && top === zoom.top) return;
    zoom.point = null;
    if (left !== zoom.left) zoom.x = (left + zoom.viewWidth / 2) / zoom.width;
    if (top !== zoom.top) zoom.y = (top + zoom.viewHeight / 2) / zoom.height;
    zoom.left = left;
    zoom.top = top;
  }
  stage.addEventListener('scroll', rememberPan);
  const stageResize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    // Larger text can take away the scale while it has focus.
    if ([reset, document.body].includes(document.activeElement) && !reset.getClientRects().length) stage.focus({preventScroll: true});
    if (zoom && !sameStageSize() && stage.clientWidth && stage.clientHeight) placeZoom(zoom.level);
  });
  function placeZoom(level, point) {
    pauseSlideshow();
    const ratio = picture.naturalWidth / picture.naturalHeight;
    // Measure the real fit, including desktop gutters and space for portrait
    // arrows. Only a stage resize or a new zoom needs a fresh measurement.
    let fit = zoom?.fit;
    if (!zoom || !sameStageSize()) {
      if (zoom) point = null;
      stage.classList.remove('is-zoomed');
      fit = picture.getBoundingClientRect().width;
      stage.classList.add('is-zoomed');
    }
    // Fit includes the strip. Zoom reclaims its height for the picture.
    const viewWidth = stage.clientWidth, viewHeight = stage.clientHeight;
    // Equal ratios between steps. Keep the old two-axis pan room at the top.
    const cover = Math.max(viewWidth, viewHeight * ratio);
    const maximum = Math.max(picture.naturalWidth, 2 * Math.min(viewWidth, viewHeight * ratio), 1.25 * cover);
    const width = fit * (maximum / fit) ** (level / maxLevel);
    const height = width / ratio;
    stage.style.setProperty('--zoom-width', `${width}px`);
    // A selected detail stays under the pointer until a pan or resize.
    // Then follow the unrounded centre, even across a temporary edge.
    let x = zoom?.x ?? .5, y = zoom?.y ?? .5;
    stage.scrollTo(point ? point.x * width - point.left : x * width - viewWidth / 2,
      point ? point.y * height - point.top : y * height - viewHeight / 2);
    const left = stage.scrollLeft, top = stage.scrollTop;
    if (zoom && gesture?.type === 'mouse') {
      gesture.left += left - zoom.left;
      gesture.top += top - zoom.top;
    }
    if (point) {
      x = width > viewWidth ? (left + viewWidth / 2) / width : .5;
      y = height > viewHeight ? (top + viewHeight / 2) / height : .5;
    }
    zoom = { level, fit, point, viewWidth, viewHeight, width, height, left, top, x, y };
    updateZoomControls(level, width / fit);
  }
  // The image point under the pointer, or the nearest edge beside the picture.
  function pointAt(event) {
    const rect = picture.getBoundingClientRect(), view = stage.getBoundingClientRect();
    const share = value => Math.min(1, Math.max(0, value));
    return { x: share((event.clientX - rect.left) / rect.width), y: share((event.clientY - rect.top) / rect.height),
      left: event.clientX - view.left, top: event.clientY - view.top };
  }
  function stepZoom(delta, event, point) {
    if (!zoomReady()) return;
    const level = (zoom?.level ?? 0) + delta;
    if (level < 0 || level > maxLevel) return;
    // Pointer users can pan with arrows immediately. Keep keyboard activation
    // on the button for repeated Enter or Space presses.
    if (event?.detail) stage.focus({preventScroll: true});
    if (!level) return fitImage();
    rememberPan(); // A keyboard step can beat the next scroll event.
    placeZoom(level, point ?? zoom?.point);
    stageResize?.observe(stage);
  }
  smaller.addEventListener('click', event => stepZoom(-1, event));
  larger.addEventListener('click', event => stepZoom(1, event));
  reset.addEventListener('click', event => {
    if (event.detail) stage.focus({preventScroll: true});
    fitImage();
  });
  // Browsers report a trackpad pinch as a wheel with ctrlKey. Its small deltas
  // add up to a step; a mouse notch passes the threshold and counts just once.
  // The arrows lie over the picture, so include them. Keep the page itself
  // from zooming at both limits too. An ordinary wheel still pans.
  gallery.addEventListener('wheel', event => {
    if (!event.ctrlKey || !zoomReady() || !event.target.closest('.gallery-stage, .gallery-nav')) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode ? 40 : 1); // Lines or pages, else pixels.
    if (event.timeStamp - wheelTime > 300 || delta * wheelTravel < 0) wheelTravel = 0;
    wheelTime = event.timeStamp;
    wheelTravel += delta;
    if (Math.abs(wheelTravel) < 30) return;
    stepZoom(wheelTravel < 0 ? 1 : -1, null, pointAt(event));
    wheelTravel = 0;
    // As after a click, arrows should pan at once, but without a keyboard ring.
    if (document.activeElement !== stage) stage.focus({preventScroll: true, focusVisible: false});
  }, { passive: false });
  function toggleZoom(event) {
    if (zoom) return fitImage();
    if (!zoomReady()) return;
    placeZoom(2, event && pointAt(event));
    stageResize?.observe(stage);
    stage.focus({preventScroll: true});
  }
  function resetLoad() {
    stage.querySelector('canvas')?.remove();
    if (!pendingLoad) return;
    clearTimeout(pendingLoad.timer);
    pendingLoad.image.onload = pendingLoad.image.onerror = null;
    pendingLoad.image.removeAttribute('src');
    pendingLoad = null;
  }
  function smallURL(link) {
    return new URL(`img/${link.dataset.galleryId}-640.webp`, document.baseURI).href;
  }
  function revealThumbnail(smooth) {
    if (!strip.clientWidth) return;
    strip.children[current].scrollIntoView({
      block: 'nearest', inline: 'center', container: 'nearest',
      behavior: smooth && matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'instant',
    });
  }
  function buildStrip() {
    links.forEach((link, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.title = picker.options[index].text;
      button.setAttribute('aria-label', button.title);
      button.addEventListener('click', () => {
        if (index !== current) navigate(index);
      });
      const tile = link.querySelector('img');
      const src = smallURL(link);
      const fallback = () => { button.textContent = String(index + 1).padStart(2, '0'); };
      // Do not retry a broken tile just because the viewer opened.
      if (tile.complete && !tile.naturalWidth && tile.currentSrc === src) fallback();
      else {
        const img = new Image(64, 36);
        img.alt = '';
        img.draggable = false;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.onerror = fallback;
        img.src = src;
        button.append(img);
      }
      strip.append(button);
    });
    manualLink.before(strip);
    // The row moves focus with the selection, so reaching it takes over.
    strip.addEventListener('focusin', pauseSlideshow);
    // Rotation or returning from zoom can expose a different part of the row.
    if (typeof ResizeObserver !== 'undefined') {
      const resize = new ResizeObserver(() => {
        if (!gallery.open) return;
        if (strip.clientWidth) revealThumbnail(false);
        else if (strip.contains(document.activeElement) || document.activeElement === document.body) {
          stage.focus({preventScroll: true});
        }
      });
      resize.observe(strip);
      // Fit and rotation can happen in one frame. The strip then measures
      // zero both times, even though its newly focused button just vanished.
      resize.observe(gallery);
    }
  }
  function selectThumbnail() {
    if (!strip.isConnected) buildStrip();
    const previous = strip.querySelector('[aria-current]');
    const selected = strip.children[current];
    if (previous) {
      previous.removeAttribute('aria-current');
      previous.tabIndex = -1;
    }
    selected.setAttribute('aria-current', 'true');
    selected.tabIndex = 0;
    // One Tab stop for the row. The viewer already handles arrows, Home and End.
    if (strip.contains(document.activeElement)) selected.focus({preventScroll: true});
    revealThumbnail(previous && previous !== selected);
  }
  function showPreview(link, thumbnail) {
    // srcset adjusts naturalWidth for density. Only copy the selected 640w
    // file if it is already available, without waking a lazy thumbnail.
    if (!thumbnail.complete || !thumbnail.naturalWidth || thumbnail.currentSrc !== smallURL(link)) return false;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', thumbnail.alt);
    try {
      const context = canvas.getContext('2d');
      if (!context) return false;
      context.drawImage(thumbnail, 0, 0, canvas.width, canvas.height);
    } catch {
      return false; // A failed copy must still leave Retry available.
    }
    status.before(canvas);
    return true;
  }
  function showImage(index, retrying = false, automatic = false) {
    resetLoad();
    resetCopy();
    cancelPicker();
    clearTimeout(slideTimer);
    current = (index + links.length) % links.length;
    const link = links[current];
    const thumbnail = link.querySelector('img');
    // Do not leave keyboard focus on a control we are about to hide. The
    // slideshow keeps the zoom group, so it never moves the visitor's focus.
    if (!automatic) {
      if (document.activeElement === retry || zoomControls.contains(document.activeElement)) stage.focus({preventScroll: true});
      zoomControls.hidden = true;
    }
    fitImage();
    retry.hidden = true;
    status.textContent = 'Loading image…';
    status.hidden = false;
    stage.setAttribute('aria-busy', 'true');
    picker.selectedIndex = current;
    count.replaceChildren(String(current + 1), total);
    position.textContent = `Image ${current + 1} of ${links.length}: `;
    caption.textContent = picker.options[current].text;
    // A fresh element binds load/error events to this attempt, even after Close/Next.
    const image = new Image(1280, 720);
    image.decoding = 'async';
    image.hidden = true;
    image.draggable = false;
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
        pauseSlideshow();
        if (zoomControls.contains(document.activeElement)) stage.focus({preventScroll: true});
        zoomControls.hidden = true;
        image.removeAttribute('src');
        if (showPreview(link, thumbnail)) {
          stage.setAttribute('aria-label', 'Image preview');
          status.textContent = `The full image ${error}. Showing a preview.`;
        } else {
          status.textContent = `This image ${error}. Try again or choose another picture.`;
        }
        retry.hidden = false;
      } else {
        image.hidden = false;
        zoomControls.hidden = false;
        updateZoomControls(0, 1);
        status.textContent = '';
        status.hidden = true;
        queueSlide();
      }
    }
    image.onload = () => finish();
    image.onerror = () => finish('could not load');
    attempt.timer = setTimeout(() => finish('is taking too long'), loadTimeout);
    // Only this selected delivery image: no preload of neighbours or originals.
    const url = new URL(link.href);
    // An explicit retry must not reuse a cached error or join the stalled request.
    if (retrying) url.searchParams.set('gallery-retry', `${Date.now()}-${++retryCount}`);
    image.src = url.href;
    selectThumbnail();
  }
  // Scroll limits for the whole opener, including space for its focus ring.
  // Measure on the unlocked page so hiding the scrollbar cannot change them.
  function openerRange(link) {
    const box = link.getBoundingClientRect();
    const nav = document.querySelector('.site-nav').getBoundingClientRect();
    return [Math.ceil(window.scrollY + box.bottom - window.innerHeight + 8),
      Math.floor(window.scrollY + box.top - nav.bottom - 8)];
  }
  // The dialog may already have focused Close or the opener. Changing
  // the ring on an already focused element needs a fresh focus transition.
  function focusControl(target, focusVisible) {
    if (target === document.activeElement) {
      if (focusVisible === undefined || target.matches(':focus-visible') === focusVisible) return;
      target.blur();
    }
    target.focus({ preventScroll: true, focusVisible });
  }
  function restoreOpener(focusVisible) {
    const link = openers.get(returnPoint.opener);
    focusControl(link, focusVisible);
    let [x, y] = returnPoint.scroll;
    // Keep the exact reading position, even for a partly visible tile, unless
    // reflow changed the limits. Older entries have no range.
    if (returnPoint.range) {
      const [min, max] = openerRange(link);
      if (min !== returnPoint.range[0] || max !== returnPoint.range[1]) {
        y = Math.min(max, Math.max(min, y)); // Align the top if the tile is too tall.
      }
    }
    window.scrollTo(x, y);
  }
  // Let page overlays above the gallery (such as the embedded film player)
  // close before we record scrollY and openerRange, keeping the opener in place.
  function prepareOpen(anchor) {
    const beforeTop = anchor ? anchor.getBoundingClientRect().top : Infinity;
    const track = beforeTop < window.innerHeight;
    gallery.dispatchEvent(new Event('gallery:beforeopen'));
    if (track) {
      const shift = anchor.getBoundingClientRect().top - beforeTop;
      if (shift) window.scrollBy(0, shift);
    }
  }
  function openImage(index) {
    if (!gallery.open) {
      endReturn();
      const entry = ownedEntry();
      prepareOpen(entry ? null : links[0]);
      // Even a manually changed hash can be undone with browser Back.
      returnPoint = entry ?? { opener: links[index].dataset.galleryId, scroll: [window.scrollX, window.scrollY] };
      baseHash = entry ? new URL(entry.base, location.href).hash : '';
      oldOverflow = document.documentElement.style.overflow;
      // On rotation Chromium can adopt a strip image for an offscreen lazy
      // tile, then upgrade it to 1280w on rotating back. Keep the background
      // grid's pending candidates at their opening size until Close.
      for (const tile of document.querySelectorAll('.shots img')) {
        if (tile.complete) continue;
        tileSizes.set(tile, tile.sizes);
        tile.sizes = `${tile.getBoundingClientRect().width}px`;
      }
      gallery.showModal();
      document.documentElement.style.overflow = 'hidden';
      showImage(index);
    } else if (index !== current) showImage(index);
  }
  function closeImage(action) {
    // After dismissing help or reloading, Escape can be non-cancelable.
    // The browser then closes the dialog before Back reaches this cleanup.
    if (oldOverflow === undefined) return;
    gallery.close();
    pauseSlideshow();
    resetLoad();
    resetCopy();
    cancelPicker();
    suppressClick = false;
    document.documentElement.style.overflow = oldOverflow;
    oldOverflow = undefined;
    for (const [tile, sizes] of tileSizes) tile.sizes = sizes;
    tileSizes.clear();
    picture.removeAttribute('src');
    picture.hidden = true;
    zoomControls.hidden = true;
    status.hidden = true;
    status.textContent = '';
    retry.hidden = true;
    stage.setAttribute('aria-busy', 'false');
    fitImage();
    const wasFullscreen = wantsFullscreen || isFullscreen();
    wantsFullscreen = false;
    if (isFullscreen()) setFullscreen(false);
    // Let unrelated fragment navigation keep its native anchor scrolling.
    if (location.hash && location.hash !== baseHash) return;
    returnToPage(action);
    if (wasFullscreen) leaving = { restore: () => returnToPage(action), timer: setTimeout(endReturn, 2000) };
  }
  function returnToPage(action) {
    if (action?.direct) {
      // A shared link has no opener. Centre the last selection below the
      // sticky nav, or show its top if the tile is taller than the space.
      const link = links[current];
      focusControl(link, action.focusVisible);
      const [min, max] = openerRange(link);
      window.scrollTo(window.scrollX, Math.min(max, (min + max) / 2));
    } else restoreOpener(action?.focusVisible);
  }
  function syncLocation() {
    if (shortcuts.open) hideShortcuts();
    cancelWrite();
    endReturn(); // Further traversal belongs to the visitor.
    const action = closing;
    closing = null;
    escapeDown = false;
    lastHash = location.hash;
    const index = selectedIndex();
    pauseSlideshow();
    if (index < 0) return closeImage(action);
    // Back can interrupt a burst before keyup. On Forward recover only
    // this entry's pending choice, without loading its older image first.
    const pending = pendingSelections.get(window.navigation?.currentEntry?.id);
    openImage(pending ?? index);
    if (pending !== undefined) writeSelection();
  }
  function plainClick(event) {
    return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  }
  // WebKit can synthesize mouse clicks with detail 1 for every tap. Track
  // the actual contacts on both sides of the dialog, without blocking gestures.
  document.addEventListener('pointerdown', event => {
    touchStart = event.isPrimary && event.pointerType === 'touch'
      ? { time: event.timeStamp, x: event.clientX, y: event.clientY } : null;
  }, true);
  function repeatedTouch(first) {
    if (!first || !touchStart || first === touchStart) return false;
    const gap = touchStart.time - first.time;
    return gap >= 0 && gap <= 300 && Math.hypot(touchStart.x - first.x, touchStart.y - first.y) <= 20;
  }
  // Opening, closing or hiding Retry can change the target of the second press.
  // Use the browser's count for both mouse and touch. Cancel mousedown
  // before it moves focus, then click before a control or link can act.
  function guardDoubleClick(event, withinGallery = false) {
    // Enter on a link can have detail 1 in Firefox, with an empty pointerType.
    if (event?.detail !== 1 || event.pointerType === '' || !plainClick(event)) return;
    const expectInside = withinGallery || event.currentTarget === retry || !gallery.contains(event.target);
    let previousTouch = touchStart;
    // Choosing another picture can happen without an intervening click.
    const selection = picture;
    function guard(next) {
      if (picture !== selection || gallery.contains(next.target) !== expectInside) return;
      const repeated = next.detail > 1 || (next.detail === 1 && repeatedTouch(previousTouch));
      if (!repeated || !plainClick(next)) return;
      next.preventDefault();
      next.stopPropagation();
      // A third tap can hit the same replacement target. Continue only
      // after a suppressed click, until the first independent press.
      if (next.type === 'click') {
        previousTouch = touchStart;
        watchNextPress();
      }
    }
    function watchNextPress() {
      document.addEventListener('mousedown', guard, { capture: true, once: true });
      document.addEventListener('click', guard, { capture: true, once: true });
    }
    watchNextPress();
  }
  function forgetSelection(event) {
    pendingSelections.delete(event.target.id);
  }
  function cancelWrite() {
    clearTimeout(writeTimer);
    writeTimer = undefined;
  }
  function replaceURL(url) {
    try {
      history.replaceState(history.state, '', url);
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      // Other scripts can exhaust the shared allowance. A bare # avoids a
      // reload on direct Close. Stop its native jump to the top, which
      // WebKit can apply again when a pending image finally loads.
      if (!url.hash) window.navigation?.addEventListener('navigate', event => {
        if (event.hashChange && event.canIntercept) event.intercept({ scroll: 'manual', focusReset: 'manual' });
      }, { once: true });
      location.replace(url.hash || '#');
    }
    lastHash = location.hash;
  }
  function writeSelection() {
    cancelWrite();
    // A native traversal can have changed the URL before hashchange runs.
    if (!gallery.open || location.hash !== lastHash) return;
    pendingSelections.delete(window.navigation?.currentEntry?.id);
    const url = imageURL(current);
    if (url.hash === lastHash) return;
    // WebKit allows 100 push/replace calls in ten seconds. Allow eight
    // immediate changes, then earn one more every 150 ms, leaving room
    // for opening and closing. Only the URL waits, never the selection.
    nextWrite = Math.max(nextWrite, performance.now() - 7 * historyInterval) + historyInterval;
    replaceURL(url);
  }
  function requestClose(event) {
    if (closing || !gallery.open) return;
    pauseSlideshow();
    guardDoubleClick(event);
    // Keep the closing input across the asynchronous Back. A native cancel
    // without an Escape press leaves the focus cue to the browser.
    closing = { direct: !ownedEntry() };
    if (event) closing.focusVisible = !event.pointerType;
    else if (escapeDown) closing.focusVisible = true;
    if (!closing.direct) {
      // Only a step created by a gallery opener has a known on-site predecessor.
      if (writeTimer) writeSelection(); // Forward should recover the last choice.
      history.back();
    } else {
      cancelWrite();
      const url = new URL(location.href);
      url.hash = '';
      replaceURL(url);
      if (!location.hash) syncLocation();
    }
  }
  function navigate(index, automatic = false) {
    if (closing) return;
    if (!automatic) pauseSlideshow();
    showImage(index, false, automatic);
    const delay = nextWrite - performance.now();
    if (delay <= 0) return writeSelection();
    const entry = window.navigation?.currentEntry;
    if (entry) {
      entry.addEventListener('dispose', forgetSelection, { once: true });
      pendingSelections.set(entry.id, current);
    }
    if (!writeTimer) writeTimer = setTimeout(writeSelection, Math.ceil(delay));
  }
  retry.addEventListener('click', event => {
    showImage(current, true);
    guardDoubleClick(event); // Bind to the new attempt, even if it fails immediately.
  });
  picker.addEventListener('change', () => navigate(picker.selectedIndex));
  // Opening the list counts too; merely tabbing past it does not.
  picker.addEventListener('pointerdown', pauseSlideshow);
  picker.addEventListener('click', pauseSlideshow);
  picker.addEventListener('keydown', event => {
    if (!['Tab', 'Shift'].includes(event.key)) pauseSlideshow();
  });
  // An outside press can arrive after :open clears. Remember the open
  // state between frames, but watch only while the list is open: a window
  // switch can dismiss it without blur, click or pointer movement.
  const supportsOpen = CSS.supports('selector(select:open)');
  function stopPickerWatch() {
    if (pickerFrame !== null) cancelAnimationFrame(pickerFrame);
    pickerFrame = null;
  }
  function syncPicker() {
    stopPickerWatch();
    if (supportsOpen && picker.matches(':open')) pickerFrame = requestAnimationFrame(syncPicker);
  }
  // A press can beat the next frame, just after opening or closing the list.
  gallery.addEventListener('pointerover', syncPicker);
  function cancelPicker() {
    stopPickerWatch();
    pickerPressed = false;
  }
  picker.addEventListener('pointercancel', cancelPicker);
  picker.addEventListener('blur', cancelPicker);
  window.addEventListener('blur', cancelPicker);
  picker.addEventListener('click', syncPicker);
  picker.addEventListener('keydown', () => requestAnimationFrame(syncPicker));
  picker.addEventListener('keyup', syncPicker);
  function bindOpener(link, index, key) {
    openers.set(key, link);
    link.setAttribute('aria-haspopup', 'dialog');
    link.setAttribute('aria-controls', 'gallery');
    link.addEventListener('click', event => {
      // Modified clicks retain the normal open-in-new-tab behaviour.
      if (!plainClick(event)) return;
      if (closing) return event.preventDefault();
      prepareOpen(link);
      const state = {...history.state, [stateKey]: {
        version: 1, base: location.href, opener: key,
        scroll: [window.scrollX, window.scrollY], range: openerRange(link),
      }};
      try {
        history.pushState(state, '', imageURL(index));
      } catch (error) {
        if (error.name === 'SecurityError') return; // Follow the original WebP link.
        throw error;
      }
      event.preventDefault();
      lastHash = location.hash;
      openImage(index);
      if (event.pointerType) focusControl(close, false);
      guardDoubleClick(event);
    });
  }
  // Keep the original v1 thumbnail keys. About links open the same pictures
  // but must return to the text even after navigation and a reload.
  links.forEach((link, index) => {
    const label = link.querySelector('span');
    picker.add(new Option(label.textContent, link.dataset.galleryId));
    captions?.append(label.cloneNode(true));
    bindOpener(link, index, link.dataset.galleryId);
  });
  document.querySelectorAll('a[data-gallery-open]').forEach(link => {
    const id = link.dataset.galleryOpen;
    const index = links.findIndex(item => item.dataset.galleryId === id);
    if (index >= 0) bindOpener(link, index, `about:${id}`);
  });
  close.addEventListener('click', requestClose);
  gallery.addEventListener('cancel', event => {
    event.preventDefault();
    // Escape leaves fullscreen first. Most browsers do that by themselves.
    if (isFullscreen() && event.cancelable) {
      escapeDown = false;
      setFullscreen(false);
    } else requestClose();
  });
  gallery.querySelector('.gallery-prev').addEventListener('click', () => navigate(current - 1));
  gallery.querySelector('.gallery-next').addEventListener('click', () => navigate(current + 1));
  // Pointer gestures on the picture: tap/click zooms, horizontal swipes browse
  // and a downward swipe closes when fitted; mouse drag pans when zoomed (touch pans natively).
  function endGesture() {
    gesture = null;
    stage.classList.remove('is-dragging');
  }
  gallery.addEventListener('pointerdown', event => {
    if (gesture && event.pointerId !== gesture.id) endGesture();
    pickerPressed = event.target === picker;
    suppressClick = pickerFrame !== null && !pickerPressed;
    stopPickerWatch();
    if (suppressClick) event.stopPropagation();
  }, true);
  // A system popup can consume the press and send only the release to
  // the page, followed by a click on the shared parent of both targets.
  gallery.addEventListener('pointerup', event => {
    if (event.target !== picker) {
      if (pickerPressed) suppressClick = true;
      // Keyboard opening can also yield a lone release, with no press.
      // After a drag off the picker the list can still be open.
      syncPicker();
    }
    pickerPressed = false;
    if (gesture?.id !== event.pointerId) return;
    const done = gesture;
    endGesture();
    const dx = event.clientX - done.x, dy = event.clientY - done.y;
    if (!done.moved && Math.hypot(dx, dy) <= 8) return;
    suppressClick = true; // A drag or swipe is not a click on the picture or the background.
    if (done.type !== 'mouse' && !stage.classList.contains('is-zoomed') && !(window.visualViewport?.scale > 1.01)) {
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) navigate(current + (dx < 0 ? 1 : -1));
      else if (dy > 60 && dy > Math.abs(dx) * 1.5) requestClose(event);
    }
  });
  stage.addEventListener('pointerdown', event => {
    pauseSlideshow(); // A tap, swipe or pinch on the picture takes over.
    if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
    // Keep the release on the image even over the toolbar or outside the window.
    if (zoom && event.pointerType === 'mouse') stage.setPointerCapture(event.pointerId);
    gesture = { id: event.pointerId, type: event.pointerType, x: event.clientX, y: event.clientY,
      left: stage.scrollLeft, top: stage.scrollTop, moved: false };
  });
  gallery.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    if (gesture.type === 'mouse' && !(event.buttons & 1)) return endGesture();
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (Math.hypot(dx, dy) > 8) gesture.moved = true;
    if (gesture.moved && gesture.type === 'mouse' && stage.classList.contains('is-zoomed')) {
      stage.classList.add('is-dragging');
      stage.scrollTo(gesture.left - dx, gesture.top - dy);
    }
  });
  gallery.addEventListener('pointercancel', event => {
    if (gesture?.id === event.pointerId) endGesture();
  });
  stage.addEventListener('lostpointercapture', event => {
    if (gesture?.id === event.pointerId) endGesture();
  });
  stage.addEventListener('dragstart', event => event.preventDefault());
  gallery.addEventListener('keyup', event => {
    escapeDown = false;
    // Settle a held arrow on release. Borrow at most one interval so a
    // rapid series of separate down/up pairs is still rate limited.
    if (writeTimer && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) &&
        nextWrite - performance.now() <= historyInterval) writeSelection();
  });
  window.addEventListener('blur', () => { escapeDown = false; });
  gallery.addEventListener('keydown', event => {
    if (event.isComposing) return;
    // A held Escape that has just left fullscreen or help must not close too.
    if (event.key === 'Escape' && event.repeat && !escapeDown) return event.preventDefault();
    escapeDown = !shortcuts.open && event.key === 'Escape';
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '?' && event.target !== linkValue && event.target !== picker) {
      event.preventDefault();
      if (event.repeat) return;
      if (shortcuts.open) hideShortcuts(event);
      else showShortcuts(event);
      return;
    }
    // The nested modal owns Escape and scrolling. Keep Tab inside it, including
    // the instructions only when they need a keyboard scroll target.
    if (shortcuts.open) {
      if (event.key === 'Tab') {
        event.preventDefault();
        const scrollable = instructions.scrollHeight > instructions.clientHeight;
        (scrollable && document.activeElement === dismiss ? instructions : dismiss).focus();
      }
      return;
    }
    if (event.key === 'Tab') {
      const controls = [...gallery.querySelectorAll('button:not(:disabled), select, input, [tabindex="0"]')]
        .filter(control => control.tabIndex >= 0 && control.getClientRects().length);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
      return;
    }
    if (event.target === linkValue || event.target === picker) return;
    if (event.key === 'c' || event.key === 'C') {
      if (!event.repeat) {
        event.preventDefault();
        copyImageLink();
      }
      return;
    }
    if (event.key === 'p' || event.key === 'P') {
      event.preventDefault();
      if (!event.repeat) toggleSlideshow();
      return;
    }
    if (canFullscreen && (event.key === 'f' || event.key === 'F')) {
      event.preventDefault();
      if (!event.repeat) toggleFullscreen();
      return;
    }
    if (zoomReady() && ['+', '=', '-', '−', '0'].includes(event.key)) {
      event.preventDefault();
      if (event.key === '0') fitImage();
      else stepZoom(event.key === '-' || event.key === '−' ? -1 : 1);
      stage.focus({preventScroll: true});
      return;
    }
    if (event.target === stage && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      toggleZoom();
      return;
    }
    // Leave arrow, Home and End keys to native scrolling when inspecting a zoomed image.
    if (stage.classList.contains('is-zoomed') && document.activeElement === stage) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      navigate(current + (event.key === 'ArrowRight' ? 1 : -1));
    } else if (!event.shiftKey && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : links.length - 1;
      if (target !== current) navigate(target);
    }
  });
  // The viewer fills the window: a click on the picture zooms; a click on the
  // empty area around it fits a zoomed picture, or else closes like a backdrop.
  gallery.addEventListener('click', event => {
    if (shortcuts.open) return;
    if (suppressClick && event.detail) {
      suppressClick = false;
      event.stopPropagation();
      return;
    }
    if (event.target === picture) { toggleZoom(event); return; }
    if (event.target.closest('button, input, label, .gallery-caption, .gallery-strip, .gallery-zoom, .gallery-copy-status')) return;
    // The preview passes gestures to the stage. Only its empty margins close.
    const preview = stage.querySelector('canvas')?.getBoundingClientRect();
    if (preview && event.clientX >= preview.left && event.clientX <= preview.right &&
        event.clientY >= preview.top && event.clientY <= preview.bottom) return;
    if (stage.classList.contains('is-zoomed')) fitImage();
    else requestClose(event);
  }, true);
  // Fragment traversal applies native scroll/focus after popstate, before hashchange.
  // Finish there, so closing never schedules a scroll that could override the user.
  window.addEventListener('popstate', () => {
    if (location.hash === lastHash) syncLocation();
  });
  window.addEventListener('hashchange', () => {
    // A fallback replacement also queues hashchange. Its old selection
    // must not cancel a newer press waiting to update the same entry.
    if (location.hash !== lastHash) syncLocation();
  });
  syncLocation();
})();
