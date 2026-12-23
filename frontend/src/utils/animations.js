import gsap from 'gsap';

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Staggered tactile entrance animation for dashboard sections and cards.
 * Safe to call inside gsap.context().
 */
export function animateEntrance(container, selector = '.gsap-enter', opts = {}) {
  if (!container) return;
  const targets = container.querySelectorAll(selector);
  if (!targets.length) return;

  if (prefersReducedMotion()) {
    gsap.set(targets, { clearProps: 'transform,opacity' });
    return;
  }

  gsap.fromTo(
    targets,
    { y: opts.y ?? 22, opacity: 0, scale: opts.scale ?? 0.985 },
    {
      y: 0,
      opacity: 1,
      scale: 1,
      duration: opts.duration ?? 0.62,
      stagger: opts.stagger ?? 0.065,
      delay: opts.delay ?? 0.04,
      ease: opts.ease ?? 'power3.out',
      clearProps: 'transform',
    }
  );
}

/**
 * Gentle ambient bobbing motion for hero floating pill / showcase elements.
 */
export function animateFloat(target, yOffset = -7, duration = 2.8) {
  if (!target || prefersReducedMotion()) return null;
  return gsap.to(target, {
    y: yOffset,
    duration,
    ease: 'sine.inOut',
    repeat: -1,
    yoyo: true,
  });
}

/**
 * Smooth numeric count-up for KPI counters.
 */
export function animateCounter(element, endValue, duration = 0.75) {
  if (!element) return;
  const numericTarget = Number(endValue);
  if (!Number.isFinite(numericTarget)) {
    element.textContent = String(endValue ?? 0);
    return;
  }

  if (prefersReducedMotion()) {
    element.textContent = String(numericTarget);
    return;
  }

  const counter = { val: 0 };
  gsap.to(counter, {
    val: numericTarget,
    duration,
    ease: 'power2.out',
    onUpdate: () => {
      element.textContent = String(Math.round(counter.val));
    },
  });
}

/**
 * Tactile spring hover helper for pill cards & medallion links.
 */
export function animatePopIn(target) {
  if (!target || prefersReducedMotion()) return;
  gsap.fromTo(
    target,
    { scale: 0.93, y: 16, opacity: 0 },
    {
      scale: 1,
      y: 0,
      opacity: 1,
      duration: 0.38,
      ease: 'back.out(1.25)',
      clearProps: 'transform',
    }
  );
}
