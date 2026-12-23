const AVATAR_TONES = [
  'bg-[#E9D9CA] text-[#1F2A3C]',
  'bg-[#F4721E] text-[#1B2433]',
  'bg-[#7D93B8] text-[#1A2435]',
  'bg-[#D7C0AA] text-[#1F2A3C]',
  'bg-[#687FA4] text-[#F6EDE4]',
];

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function getToneClass(seed = '') {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) {
    sum += seed.charCodeAt(i);
  }
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

export default function AvatarCircle({
  name = '',
  size = 'md',
  toneIndex,
  className = '',
  ringClass = 'ring-2 ring-[#4D6080]',
}) {
  const sizeClass =
    size === 'xs'
      ? 'h-7 w-7 text-[10px]'
      : size === 'sm'
        ? 'h-9 w-9 text-xs'
        : size === 'lg'
          ? 'h-12 w-12 text-sm'
          : size === 'xl'
            ? 'h-14 w-14 text-base'
            : 'h-10 w-10 text-xs';

  const toneClass =
    toneIndex !== undefined
      ? AVATAR_TONES[Math.abs(toneIndex) % AVATAR_TONES.length]
      : getToneClass(name);

  return (
    <span
      title={name}
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold tracking-tight shadow-sm ${sizeClass} ${toneClass} ${ringClass} ${className}`}
    >
      {getInitials(name)}
    </span>
  );
}
