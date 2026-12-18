export const TOAST_SHOW_EVENT = 'dcp:toast-show';
export const TOAST_DISMISS_EVENT = 'dcp:toast-dismiss';

export function emitToast(detail) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(TOAST_SHOW_EVENT, { detail }));
}

export function emitToastDismiss(idOrKey) {
  if (typeof window === 'undefined' || !idOrKey) return;
  window.dispatchEvent(
    new CustomEvent(TOAST_DISMISS_EVENT, { detail: { id: idOrKey } })
  );
}
