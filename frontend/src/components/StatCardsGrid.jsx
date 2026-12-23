import AnimatedCounter from './AnimatedCounter.jsx';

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
      {items.map((stat, idx) => {
        const isNumeric =
          typeof stat.value === 'number' && Number.isFinite(stat.value);
        const accentDot = idx === 2 || idx === 3;

        return (
          <div
            key={stat.label}
            className="dcp-card-slate flex min-w-0 flex-col justify-between rounded-[24px] p-4 transition duration-200 hover:-translate-y-0.5 hover:border-[#F4721E]/40"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-[11px] font-bold tracking-wide text-[#E9D9CA]/68 uppercase">
                {stat.label}
              </p>
              <span
                className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                  accentDot ? 'bg-[#F4721E]' : 'bg-[#E9D9CA]/40'
                }`}
              />
            </div>

            <p className="mt-2.5 text-2xl font-extrabold tracking-tight text-[#F6EDE4]">
              {isNumeric ? <AnimatedCounter value={stat.value} /> : stat.value}
            </p>

            {stat.hint && (
              <p className="mt-1 break-words text-[10px] font-medium text-[#E9D9CA]/58">
                {stat.hint}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
