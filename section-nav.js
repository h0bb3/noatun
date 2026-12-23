// Mark the section currently under the sticky navigation with aria-current="location".
// Leave every link unmarked on the opening hero; never change navigation size or history.
(() => {
  const nav = document.querySelector('.site-nav');
  if (!nav) return;
  const links = [...nav.querySelectorAll('a[href^="#"]')];
  const sections = [...document.querySelectorAll('section[aria-labelledby]')]
    .map(section => {
      const id = section.getAttribute('aria-labelledby');
      const link = links.find(a => a.getAttribute('href') === `#${id}`);
      return link ? { section, link } : null;
    })
    .filter(Boolean);
  if (!sections.length) return;

  let current = null;
  function apply(next) {
    if (next === current) return;
    if (current) current.link.removeAttribute('aria-current');
    if (next) next.link.setAttribute('aria-current', 'location');
    current = next;
  }

  function update() {
    const doc = document.documentElement;
    const navBottom = Math.max(0, nav.getBoundingClientRect().bottom);
    const line = navBottom + 2;
    const maxScroll = Math.max(0, doc.scrollHeight - window.innerHeight);
    const last = sections[sections.length - 1];
    let next = null;
    if (maxScroll > 0 && window.scrollY >= maxScroll - 2 &&
        last.section.getBoundingClientRect().top < window.innerHeight) {
      next = last;
    } else {
      for (const item of sections) {
        if (item.section.getBoundingClientRect().top <= line) next = item;
        else break;
      }
    }
    apply(next);
  }

  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  window.addEventListener('pageshow', update);
  window.addEventListener('load', update);
  document.fonts?.ready?.then(update);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    observer.observe(document.body);
  }
  update();
})();
