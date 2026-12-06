import React from "react";
import { cn } from "@/lib/utils";

export function Badge({
  className,
  variant = "neutral",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: "neutral" | "amber" | "sage" | "terracotta";
}) {
  const styles = {
    neutral: "bg-[#F5F2EB] text-[#78716C] border-[#E6E2D8]",
    amber: "bg-[#F7EFE1] text-[#8E6B32] border-[#E5D3B3]",
    sage: "bg-[#ECF2EE] text-[#496555] border-[#D3E1D8]",
    terracotta: "bg-[#F9ECE8] text-[#A85847] border-[#EED3CA]",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums",
        styles[variant],
        className
      )}
      {...props}
    />
  );
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
        checked
          ? "bg-[#5B7A68] border-[#5B7A68]"
          : "bg-[#E6E2D8] border-[#D5CFC2]",
        disabled && "opacity-50 pointer-events-none",
        className
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-3.5 w-3.5 rounded-full bg-white transition-transform",
          checked ? "translate-x-4" : "translate-x-0.5"
        )}
      />
    </button>
  );
}
