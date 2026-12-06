import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface AnimatedMoneyProps {
  value: number;
  privacy?: boolean;
  currencySymbol?: string;
  signed?: boolean;
  decimals?: number;
  durationMs?: number;
  className?: string;
}

/**
 * 平滑过渡动画金额组件（强制开启 tabular-nums，完美兼容隐私模式脱敏）
 */
export function AnimatedMoney({
  value,
  privacy = false,
  currencySymbol = "¥",
  signed = false,
  decimals = 2,
  durationMs = 380,
  className,
}: AnimatedMoneyProps) {
  const [displayVal, setDisplayVal] = useState<number>(value);
  const fromRef = useRef<number>(value);

  useEffect(() => {
    const startVal = fromRef.current;
    const diff = value - startVal;
    if (Math.abs(diff) < 0.005) {
      setDisplayVal(value);
      fromRef.current = value;
      return;
    }

    let rafId = 0;
    const t0 = performance.now();

    const step = (now: number) => {
      const elapsed = now - t0;
      const progress = Math.min(1, elapsed / durationMs);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startVal + diff * eased;
      setDisplayVal(current);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        fromRef.current = value;
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  if (privacy) {
    return (
      <span className={cn("tabular-nums tracking-wider select-none", className)}>
        ••••••
      </span>
    );
  }

  const absText = Math.abs(displayVal).toLocaleString("zh-CN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sign = displayVal < 0 ? "-" : signed && displayVal > 0 ? "+" : "";

  return (
    <span className={cn("tabular-nums", className)}>
      {sign}
      {currencySymbol}
      {absText}
    </span>
  );
}
