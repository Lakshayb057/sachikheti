import React, { useEffect, useRef, useState } from 'react';

/**
 * Parses a formatted metric string (e.g. "400+", "100%", "25k+", "1,500")
 * into { prefix, target, decimals, hasCommas, suffix }.
 */
function parseMetricValue(raw) {
  const str = String(raw ?? '').trim();
  const match = str.match(/^([^0-9.-]*)(-?\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!match) {
    return { prefix: '', target: null, decimals: 0, hasCommas: false, suffix: str };
  }
  const [, prefix, numStr, suffix] = match;
  const hasCommas = numStr.includes(',');
  const cleanNum = numStr.replace(/,/g, '');
  const target = Number(cleanNum);
  const decimalPart = cleanNum.split('.')[1];
  const decimals = decimalPart ? decimalPart.length : 0;

  return {
    prefix,
    target: Number.isFinite(target) ? target : null,
    decimals,
    hasCommas,
    suffix,
  };
}

function formatNumber(val, decimals, hasCommas) {
  const fixed = decimals > 0 ? val.toFixed(decimals) : Math.round(val).toString();
  if (!hasCommas) return fixed;
  const [intPart, decPart] = fixed.split('.');
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
}

export default function AnimatedNumber({ value, duration = 1100, className = '', style }) {
  const parsed = parseMetricValue(value);
  const ref = useRef(null);
  const rafRef = useRef(null);
  const [display, setDisplay] = useState(() =>
    parsed.target === null
      ? String(value ?? '')
      : `${parsed.prefix}${formatNumber(0, parsed.decimals, parsed.hasCommas)}${parsed.suffix}`
  );

  useEffect(() => {
    const el = ref.current;
    if (!el || parsed.target === null) {
      setDisplay(String(value ?? ''));
      return undefined;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const finalText = `${parsed.prefix}${formatNumber(
      parsed.target,
      parsed.decimals,
      parsed.hasCommas
    )}${parsed.suffix}`;

    if (prefersReduced) {
      setDisplay(finalText);
      return undefined;
    }

    const runAnimation = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      const start = performance.now();

      const step = (now) => {
        const elapsed = now - start;
        const progress = Math.min(elapsed / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = parsed.target * eased;
        setDisplay(
          `${parsed.prefix}${formatNumber(current, parsed.decimals, parsed.hasCommas)}${parsed.suffix}`
        );

        if (progress < 1) {
          rafRef.current = requestAnimationFrame(step);
        } else {
          setDisplay(finalText);
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(step);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            runAnimation();
          } else {
            if (rafRef.current) {
              cancelAnimationFrame(rafRef.current);
              rafRef.current = null;
            }
            setDisplay(
              `${parsed.prefix}${formatNumber(0, parsed.decimals, parsed.hasCommas)}${parsed.suffix}`
            );
          }
        }
      },
      { threshold: 0.2 }
    );

    observer.observe(el);

    return () => {
      observer.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [value, duration]);

  return (
    <span ref={ref} className={`sk-animated-number ${className}`.trim()} style={style}>
      {display}
    </span>
  );
}
