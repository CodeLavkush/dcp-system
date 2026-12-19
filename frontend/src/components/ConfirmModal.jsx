import {
  faSpinner,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { lockBodyScroll } from '../utils/scrollLock.js';

const VARIANT_STYLES = {
  danger: {
    iconWrap: 'border-rose-200 bg-rose-50 text-rose-600',
    confirmButton:
      'bg-rose-600 text-white hover:bg-rose-700 focus:ring-rose-500',
  },
  warning: {
    iconWrap: 'border-amber-200 bg-amber-50 text-amber-600',
    confirmButton:
      'bg-amber-600 text-white hover:bg-amber-700 focus:ring-amber-500',
  },
  primary: {
    iconWrap: 'border-indigo-200 bg-indigo-50 text-indigo-600',
    confirmButton:
      'bg-indigo-600 text-white hover:bg-indigo-700 focus:ring-indigo-500',
  },
};

export default function ConfirmModal({
  open,
  title = 'Confirm Action',
  message,
  subject = '',
  cancelLabel = 'Cancel',
  confirmLabel = 'Confirm',
  loadingLabel = 'Processing...',
  loading = false,
  variant = 'danger',
  onCancel,
  onConfirm,
}) {
  const titleId = useId();
  const messageId = useId();
  const cancelButtonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const unlock = lockBodyScroll();
    cancelButtonRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !loading) {
        onCancel?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unlock();
    };
  }, [open, loading, onCancel]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const styles = VARIANT_STYLES[variant] || VARIANT_STYLES.danger;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onClick={() => {
        if (!loading) {
          onCancel?.();
        }
      }}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-md min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${styles.iconWrap}`}
            >
              <FontAwesomeIcon icon={faTriangleExclamation} className="text-sm" />
            </span>
            <h3
              id={titleId}
              className="min-w-0 break-words text-base font-semibold text-slate-900"
            >
              {title}
            </h3>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => onCancel?.()}
            aria-label="Close confirmation dialog"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-4 text-sm sm:p-5">
          <p id={messageId} className="break-words leading-relaxed text-slate-700">
            {message}
          </p>

          {subject && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Complaint
              </p>
              <p className="mt-0.5 break-words text-xs font-semibold text-slate-800">
                {subject}
              </p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <button
            ref={cancelButtonRef}
            type="button"
            disabled={loading}
            onClick={() => onCancel?.()}
            className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cancelLabel}
          </button>

          <button
            type="button"
            disabled={loading}
            aria-busy={loading}
            onClick={() => onConfirm?.()}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60 ${styles.confirmButton}`}
          >
            {loading && <FontAwesomeIcon icon={faSpinner} spin />}
            <span>{loading ? loadingLabel : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
