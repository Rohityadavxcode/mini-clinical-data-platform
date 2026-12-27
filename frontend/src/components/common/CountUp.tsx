import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

interface CountUpProps {
  value: number;
  formatter?: (n: number) => string;
  durationMs?: number;
}

export function CountUp({
  value,
  formatter = (n) => Math.round(n).toLocaleString("en-US"),
  durationMs = 450,
}: CountUpProps) {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState(() => (prefersReduced ? value : 0));
  const animatedRef = useRef<number | null>(null);

  useEffect(() => {
    if (prefersReduced || animatedRef.current === value) {
      setDisplay(value);
      animatedRef.current = value;
      return;
    }
    let rafId = 0;
    const start = performance.now();
    const from = 0;

    const frame = (now: number) => {
      const progress = Math.min((now - start) / durationMs, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (value - from) * eased);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        animatedRef.current = value;
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, durationMs, prefersReduced]);

  return <span className="tabular">{formatter(display)}</span>;
}
