import React from "react";
import { cn } from "@/lib/utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "outline" | "subtle" | "ghost" | "danger";
  size?: "default" | "sm" | "xs" | "icon";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
      default:
        "bg-[#1C1917] text-[#FBF9F5] border border-[#1C1917] hover:bg-[#332E2A]",
      outline:
        "bg-[#FFFFFF] text-[#1C1917] border border-[#E6E2D8] hover:bg-[#F5F2EB] hover:border-[#D5CFC2]",
      subtle:
        "bg-[#F5F2EB] text-[#1C1917] border border-[#E6E2D8] hover:bg-[#EFECE3]",
      ghost:
        "bg-transparent text-[#78716C] border border-transparent hover:text-[#1C1917] hover:bg-[#F5F2EB]",
      danger:
        "bg-[#F9ECE8] text-[#C26D5A] border border-[#EED3CA] hover:bg-[#EED3CA]",
    };

    const sizes: Record<NonNullable<ButtonProps["size"]>, string> = {
      default: "h-9 px-4 py-2 text-sm rounded-lg",
      sm: "h-8 px-3 text-xs rounded-lg",
      xs: "h-7 px-2.5 text-xs rounded-md",
      icon: "h-9 w-9 rounded-lg p-0",
    };

    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none select-none",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
