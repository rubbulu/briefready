import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';

interface AnimatedCounterProps {
  value: number;
  className?: string;
}

export function AnimatedCounter({ value, className = '' }: AnimatedCounterProps) {
  const safeValue = Number.isFinite(value) ? value : 0;
  const prefersReducedMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(safeValue);

  useEffect(() => {
    if (prefersReducedMotion) {
      setDisplayValue(safeValue);
      return;
    }

    const controls = animate(displayValue, safeValue, {
      duration: 0.45,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => setDisplayValue(Math.round(latest)),
    });

    return () => controls.stop();
    // Intentionally animate from current displayed value whenever `value` updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeValue, prefersReducedMotion]);

  return <span className={`tabular-nums ${className}`}>{displayValue}</span>;
}
