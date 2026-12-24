const SIZE_CLASSES = {
  sm: 'h-10 w-10 rounded-2xl p-0.5',
  md: 'h-12 w-12 rounded-2xl p-1',
  lg: 'h-14 w-14 rounded-2xl p-1',
};

export default function BrandLogo({
  size = 'sm',
  className = '',
  alt = 'DTSS Complaint Portal logo',
}) {
  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.sm;

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden bg-[#FAF4EE] shadow-[0_10px_22px_-12px_rgba(20,28,42,0.55),inset_0_1px_0_rgba(255,255,255,0.9)] ring-1 ring-[#1F2A3C]/10 ${sizeClass} ${className}`.trim()}
    >
      <img
        src="/logo.png"
        alt={alt}
        className="h-full w-full object-contain select-none"
        decoding="async"
      />
    </span>
  );
}
