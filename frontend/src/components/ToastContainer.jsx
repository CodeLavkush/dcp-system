import {
  faCircleCheck,
  faCircleExclamation,
  faCircleInfo,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { createPortal } from 'react-dom';
import { useToast } from '../store/ToastContext.jsx';

const TOAST_STYLES = {
  success: {
    container: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    iconClass: 'text-emerald-600',
    icon: faCircleCheck,
  },
  warning: {
    container: 'border-amber-200 bg-amber-50 text-amber-900',
    iconClass: 'text-amber-600',
    icon: faTriangleExclamation,
  },
  info: {
    container: 'border-sky-200 bg-sky-50 text-sky-900',
    iconClass: 'text-sky-600',
    icon: faCircleInfo,
  },
  error: {
    container: 'border-rose-200 bg-rose-50 text-rose-900',
    iconClass: 'text-rose-600',
    icon: faCircleExclamation,
  },
};

export default function ToastContainer() {
  const { toasts, dismissToast } = useToast();

  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 top-3 z-[60] flex flex-col gap-2 sm:inset-x-auto sm:top-4 sm:right-4 sm:w-full sm:max-w-sm"
    >
      {toasts.map((item) => {
        const style = TOAST_STYLES[item.type] || TOAST_STYLES.info;
        const isAssertive = item.type === 'error' || item.type === 'warning';

        return (
          <div
            key={item.id}
            role={isAssertive ? 'alert' : 'status'}
            aria-live={isAssertive ? 'assertive' : 'polite'}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm shadow-lg transition-all ${style.container}`}
          >
            <FontAwesomeIcon
              icon={style.icon}
              className={`mt-0.5 shrink-0 ${style.iconClass}`}
            />
            <div className="min-w-0 flex-1">
              {item.title && (
                <p className="text-xs font-semibold">{item.title}</p>
              )}
              <p className="break-words text-xs font-medium leading-relaxed sm:text-sm">
                {item.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              aria-label="Close notification"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md opacity-70 transition hover:bg-black/5 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              <FontAwesomeIcon icon={faXmark} className="text-xs" />
            </button>
          </div>
        );
      })}
    </div>,
    document.body
  );
}
