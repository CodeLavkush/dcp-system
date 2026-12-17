let activeScrollLocks = 0;
let savedOverflow = '';

/**
 * Reference-counted body scroll lock shared by modals and mobile drawer.
 * Returns a cleanup function that decrements the lock safely.
 */
export function lockBodyScroll() {
  if (typeof document === 'undefined') {
    return () => {};
  }

  if (activeScrollLocks === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  activeScrollLocks += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeScrollLocks = Math.max(0, activeScrollLocks - 1);
    if (activeScrollLocks === 0) {
      document.body.style.overflow = savedOverflow;
      savedOverflow = '';
    }
  };
}
