import {
  faCircleCheck,
  faCircleExclamation,
  faCircleInfo,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../store/ToastContext.jsx';
import { animatePopIn } from '../utils/animations.js';

const TOAST_STYLES = {
  success: {
    container: 'border-[#E9D9CA] bg-[#E9D9CA] text-[#1F2A3C]',
    iconClass: 'text-[#4D6080]',
    icon: faCircleCheck,
  },
  warning: {
    container: 'border-[#F4721E] bg-[#36455E] text-[#F6EDE4]',
    iconClass: 'text-[#F4721E]',
    icon: faTriangleExclamation,
  },
  info: {
    container: 'border-[#E9D9CA]/30 bg-[#3D4E69] text-[#F6EDE4]',
    iconClass: 'text-[#E9D9CA]',
    icon: faCircleInfo,
  },
  error: {
    container: 'border-[#F4721E] bg-[#F4721E] text-[#1B2433]',
    iconClass: 'text-[#1B2433]',
    icon: faCircleExclamation,
  },
};

function ToastItem({ item, onDismiss }) {
  const itemRef = useRef(null);
  const style = TOAST_STYLES[item.type] || TOAST_STYLES.info;
  const isAssertive = item.type === 'error' || item.type === 'warning';

  useEffect(() => {
    animatePopIn(itemRef.current);
  }, []);

  return (
    <div
      ref={itemRef}
      role={isAssertive ? 'alert' : 'status'}
      aria-live={isAssertive ? 'assertive' : 'polite'}
      className={`pointer-events-auto flex w-full items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs shadow-2xl transition-all sm:gap-3 sm:px-4 sm:py-3 sm:text-sm md:rounded-[22px] md:px-5 md:py-3.5 ${style.container}`}
    >
      <FontAwesomeIcon
        icon={style.icon}
        className={`mt-0.5 shrink-0 text-sm sm:text-base ${style.iconClass}`}
      />
      <div className="min-w-0 flex-1">
        {item.title && (
          <p className="text-xs font-extrabold sm:text-sm">{item.title}</p>
        )}
        <p className="break-words text-xs font-semibold leading-relaxed sm:text-sm">
          {item.message}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Close notification"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-75 transition hover:bg-black/10 hover:opacity-100"
      >
        <FontAwesomeIcon icon={faXmark} className="text-xs sm:text-sm" />
      </button>
    </div>
  );
}

export default function ToastContainer() {
  const { toasts, dismissToast } = useToast();

  if (typeof document === 'undefined' || toasts.length === 0) {
    return null;
  }

  return createPortal(
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-[60] flex max-h-[70dvh] w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 flex-col-reverse gap-2 overflow-y-auto overscroll-contain sm:bottom-6 sm:max-w-md md:top-5 md:bottom-auto md:w-auto md:min-w-[340px] md:max-w-lg md:translate-y-0 md:flex-col md:gap-2.5"
    >
      {toasts.map((item) => (
        <ToastItem key={item.id} item={item} onDismiss={dismissToast} />
      ))}
    </div>,
    document.body
  );
}
