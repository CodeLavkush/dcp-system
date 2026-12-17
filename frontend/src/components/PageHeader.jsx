export default function PageHeader({ title, subtitle, actions, badge }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="w-full min-w-0 sm:w-auto sm:flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-base font-semibold text-slate-900">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <p className="mt-0.5 break-words text-xs text-slate-500">
            {subtitle}
          </p>
        )}
      </div>

      {actions && (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
