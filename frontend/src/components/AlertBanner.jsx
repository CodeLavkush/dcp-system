import { CheckCircle2, AlertTriangle, X, AlertCircle } from 'lucide-react';

export default function AlertBanner({ type = 'error', message, onDismiss }) {
  if (!message) return null;

  const config =
    type === 'success'
      ? {
          wrap: 'border-[#E9D9CA]/40 bg-[#E9D9CA] text-[#1F2A3C]',
          icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2E5A44]" />,
        }
      : type === 'warning'
        ? {
            wrap: 'border-[#F4721E]/50 bg-[#F4721E]/20 text-[#F6EDE4]',
            icon: <AlertTriangle className="h-4 w-4 shrink-0 text-[#F4721E]" />,
          }
        : {
            wrap: 'border-[#F4721E]/60 bg-[#322C34]/90 text-[#F6EDE4]',
            icon: <AlertCircle className="h-4 w-4 shrink-0 text-[#F4721E]" />,
          };

  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm font-medium shadow-md backdrop-blur-sm ${config.wrap}`}
      role="alert"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {config.icon}
        <span className="break-words">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="shrink-0 rounded-full p-1 opacity-75 transition hover:bg-black/10 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
