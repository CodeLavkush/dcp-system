import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { prefersReducedMotion } from '../utils/animations.js';

const TRACK_COLORS = {
  flame: 'linear-gradient(90deg, #F89352 0%, #F4721E 100%)',
  sand: 'linear-gradient(90deg, #F3E6DA 0%, #E9D9CA 100%)',
  slate: 'linear-gradient(90deg, #8BA3C8 0%, #6D85AB 100%)',
};

export default function DottedProgressBar({
  label,
  valueLabel,
  percent = 0,
  color = 'flame',
  dots = 7,
  avatar = null,
}) {
  const clamped = Math.max(8, Math.min(100, Number(percent) || 0));
  const fillRef = useRef(null);
  const thumbRef = useRef(null);

  useEffect(() => {
    const fill = fillRef.current;
    const thumb = thumbRef.current;
    if (!fill || !thumb) return;

    if (prefersReducedMotion()) {
      fill.style.width = `${clamped}%`;
      thumb.style.left = `${clamped}%`;
      return;
    }

    const ctx = gsap.context(() => {
      gsap.fromTo(
        fill,
        { width: '8%' },
        { width: `${clamped}%`, duration: 0.78, ease: 'power3.out' }
      );
      gsap.fromTo(
        thumb,
        { left: '8%' },
        { left: `${clamped}%`, duration: 0.78, ease: 'power3.out' }
      );
    });

    return () => ctx.revert();
  }, [clamped]);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {avatar}
          <span className="truncate text-sm font-semibold text-[#F6EDE4]">
            {label}
          </span>
        </div>
        <span className="shrink-0 text-sm font-bold text-[#E9D9CA]">
          {valueLabel}
        </span>
      </div>

      <div className="px-1.5 py-1">
        <div className="dcp-dot-track">
          <div
            ref={fillRef}
            className="dcp-dot-fill"
            style={{
              width: `${clamped}%`,
              background: TRACK_COLORS[color] || TRACK_COLORS.flame,
            }}
          />
          <div className="pointer-events-none relative z-10 flex h-full items-center justify-between px-3">
            {Array.from({ length: dots }).map((_, idx) => (
              <span
                key={idx}
                className="h-1.5 w-1.5 rounded-full bg-[#F6EDE4]/85 shadow-sm"
              />
            ))}
          </div>
          <span
            ref={thumbRef}
            className="dcp-dot-thumb z-20"
            style={{ left: `${clamped}%` }}
          />
        </div>
      </div>
    </div>
  );
}
