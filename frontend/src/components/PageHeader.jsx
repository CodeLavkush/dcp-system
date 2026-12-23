export default function PageHeader({ title, subtitle, actions, badge }) {
  return (
    <div
      className="dcp-card-sand relative flex flex-col gap-3 overflow-hidden rounded-[28px] p-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-6"
      style={{ '--notch-bg': '#4B5E7E' }}
    >
      <div className="w-full min-w-0 sm:w-auto sm:flex-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="break-words text-xl font-extrabold tracking-tight text-[#1F2A3C] sm:text-2xl">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <p className="mt-1 break-words text-xs font-medium text-[#4D6080] sm:text-sm">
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
