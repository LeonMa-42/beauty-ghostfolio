import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatMoney(
  value: number | null | undefined,
  options?: { privacy?: boolean; currencySymbol?: string; signed?: boolean; decimals?: number }
): string {
  const { privacy = false, currencySymbol = "¥", signed = false, decimals = 2 } = options || {};
  if (privacy) {
    return "••••••";
  }
  const num = Number(value ?? 0);
  const absFormatted = Math.abs(num).toLocaleString("zh-CN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const signPrefix = num < 0 ? "-" : signed && num > 0 ? "+" : "";
  return `${signPrefix}${currencySymbol}${absFormatted}`;
}

export function formatPct(
  value: number | null | undefined,
  options?: { signed?: boolean; decimals?: number }
): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "--";
  }
  const { signed = true, decimals = 2 } = options || {};
  const num = Number(value);
  const prefix = num > 0 && signed ? "+" : "";
  return `${prefix}${num.toFixed(decimals)}%`;
}
