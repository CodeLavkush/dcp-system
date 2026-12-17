import {
  faCircleCheck,
  faCircleExclamation,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

export default function AlertBanner({ type = 'error', message, onDismiss }) {
  if (!message) return null;

  const styles =
    type === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : type === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-rose-200 bg-rose-50 text-rose-800';

  const icon =
    type === 'success'
      ? faCircleCheck
      : type === 'warning'
        ? faTriangleExclamation
        : faCircleExclamation;

  return (
    <div
      className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${styles}`}
      role="alert"
    >
      <span className="inline-flex min-w-0 flex-1 items-start gap-2">
        <FontAwesomeIcon icon={icon} className="mt-0.5 shrink-0" />
        <span className="min-w-0 break-words">{message}</span>
      </span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium opacity-70 hover:opacity-100"
        >
          <FontAwesomeIcon icon={faXmark} />
          <span>Dismiss</span>
        </button>
      )}
    </div>
  );
}
