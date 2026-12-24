import {
  faSpinner,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { animatePopIn } from '../utils/animations.js';
import { lockBodyScroll } from '../utils/scrollLock.js';

export default function ConfirmModal({
  open,
  title = 'Confirm Action',
  message,
  subject = '',
  subjectLabel = 'Complaint',
  cancelLabel = 'Cancel',
  confirmLabel = 'Confirm',
  loadingLabel = 'Processing...',
  loading = false,
  onCancel,
  onConfirm,
}) {
  const titleId = useId();
  const messageId = useId();
  const cancelButtonRef = useRef(null);
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const unlock = lockBodyScroll();
    cancelButtonRef.current?.focus();
    animatePopIn(dialogRef.current);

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

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B2433]/75 p-3 backdrop-blur-sm sm:p-4"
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
        ref={dialogRef}
        className="flex max-h-[90dvh] w-full max-w-md min-w-0 flex-col overflow-hidden rounded-[28px] bg-gradient-to-b from-[#54698C] to-[#3E4F6A] text-[#F6EDE4] shadow-2xl ring-1 ring-[#E9D9CA]/22"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E9D9CA]/12 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[#F4721E]/22 text-[#F4721E]">
              <FontAwesomeIcon icon={faTriangleExclamation} className="text-sm" />
            </span>
            <h3
              id={titleId}
              className="min-w-0 break-words text-base font-extrabold text-[#F6EDE4]"
            >
              {title}
            </h3>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => onCancel?.()}
            aria-label="Close confirmation dialog"
            className="dcp-btn-icon inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-5 text-sm">
          <p id={messageId} className="break-words leading-relaxed text-[#E9D9CA]/90">
            {message}
          </p>

          {subject && (
            <div className="dcp-card-sand rounded-2xl px-4 py-3 text-[#1F2A3C]">
              <p className="text-[10px] font-bold tracking-wider text-[#4D6080] uppercase">
                {subjectLabel}
              </p>
              <p className="mt-0.5 break-words text-xs font-extrabold">
                {subject}
              </p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 bg-[#34435C] px-5 py-3.5">
          <button
            ref={cancelButtonRef}
            type="button"
            disabled={loading}
            onClick={() => onCancel?.()}
            className="dcp-btn-slate rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60"
          >
            {cancelLabel}
          </button>

          <button
            type="button"
            disabled={loading}
            aria-busy={loading}
            onClick={() => onConfirm?.()}
            className="dcp-btn-flame inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-extrabold disabled:opacity-60"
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
