import { useEffect, useRef } from 'react';
import { animateCounter } from '../utils/animations.js';

export default function AnimatedCounter({ value = 0, className = '' }) {
  const ref = useRef(null);

  useEffect(() => {
    animateCounter(ref.current, value);
  }, [value]);

  return (
    <span ref={ref} className={className}>
      {value}
    </span>
  );
}
