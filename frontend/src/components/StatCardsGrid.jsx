export default function StatCardsGrid({
  items = [],
  ariaLabel = 'Dashboard Statistics',
}) {
  if (!items.length) return null;

  return (
    <section
      aria-label={ariaLabel}
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
    >
      {items.map((stat) => (
        <div
          key={stat.label}
          className="min-w-0 rounded-xl border border-slate-200 bg-white p-3.5"
        >
          <p className="text-[11px] font-medium text-slate-500">{stat.label}</p>
          <p className="mt-1 text-xl font-semibold text-slate-900">
            {stat.value}
          </p>
          {stat.hint && (
            <p className="mt-1 break-words text-[11px] text-slate-500">
              {stat.hint}
            </p>
          )}
        </div>
      ))}
    </section>
  );
}
