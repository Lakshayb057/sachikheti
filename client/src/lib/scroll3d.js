const REVEAL_SELECTORS = [
  '.hero-h1',
  '.hero-punjabi-quote',
  '.hero-desc',
  '.hero-cta-group',
  '.hero-badges-wrap',
  '.hero-image-wrapper',
  '.hero-logo-card',
  '.story-header',
  '.story-pillar-card',
  '.story-metric-item',
  '.story-cta-box',
  '.leadership-header',
  '.director-card',
  '.catalog-header',
  '.catalog-controls',
  '.product-card',
  '.blogs-hero-content',
  '.blog-card',
  '.contact-hero-content',
  '.contact-info-card',
  '.contact-form-card',
  '.footer-brand-col',
  '.footer-col',
  '.sk-animate-3d',
  'main h1',
  'main h2',
  'main .section-subtitle',
].join(', ');

/**
 * Attaches smooth, aligned 3D entrance animations to elements inside `container`
 * and re-triggers them whenever elements enter/re-enter the viewport or `routeKey` changes.
 */
export function initScroll3DAnimations(container, routeKey) {
  if (!container || typeof window === 'undefined') {
    return () => {};
  }

  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) {
    return () => {};
  }

  const observed = new WeakSet();
  let rafId = null;

  const isInViewport = (el) => {
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    return rect.top < vh * 0.98 && rect.bottom > 0;
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const el = entry.target;
        if (entry.isIntersecting) {
          el.classList.add('sk-3d-visible');
        } else {
          // Reset only when cleanly outside viewport so re-visiting re-animates without edge flicker
          const vh = window.innerHeight || document.documentElement.clientHeight;
          if (entry.boundingClientRect.top > vh || entry.boundingClientRect.bottom < -24) {
            el.classList.remove('sk-3d-visible');
          }
        }
      }
    },
    {
      threshold: 0.06,
      rootMargin: '0px 0px -2% 0px',
    }
  );

  const registerElements = () => {
    const nodes = container.querySelectorAll(REVEAL_SELECTORS);
    let staggerIndex = 0;

    nodes.forEach((el) => {
      if (observed.has(el)) return;
      observed.add(el);

      el.classList.add('sk-3d-reveal');
      const delayMs = (staggerIndex % 6) * 55;
      el.style.setProperty('--sk-delay', `${delayMs}ms`);
      staggerIndex += 1;

      io.observe(el);

      if (isInViewport(el)) {
        // Trigger on next frame so initial CSS state paints first, then animates smoothly
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            el.classList.add('sk-3d-visible');
          });
        });
      }
    });
  };

  // On route change, reset existing elements briefly if they stayed mounted (e.g. footer)
  container.querySelectorAll('.sk-3d-reveal.sk-3d-visible').forEach((el) => {
    if (isInViewport(el)) {
      el.classList.remove('sk-3d-visible');
    }
  });

  rafId = requestAnimationFrame(() => {
    registerElements();
  });

  const mo = new MutationObserver(() => {
    registerElements();
  });
  mo.observe(container, { childList: true, subtree: true });

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    mo.disconnect();
    io.disconnect();
  };
}
