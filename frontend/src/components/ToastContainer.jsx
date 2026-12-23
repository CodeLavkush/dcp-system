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
            className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm shadow-xl transition-all ${style.container}`}
          >
            <FontAwesomeIcon
              icon={style.icon}
              className={`mt-0.5 shrink-0 ${style.iconClass}`}
            />
            <div className="min-w-0 flex-1">
              {item.title && (
                <p className="text-xs font-extrabold">{item.title}</p>
              )}
              <p className="break-words text-xs font-semibold leading-relaxed sm:text-sm">
                {item.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              aria-label="Close notification"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-75 transition hover:bg-black/10 hover:opacity-100"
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
