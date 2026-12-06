import React from "react";
import { cn } from "@/lib/utils";

export function Card({
  className,
  subtle = false,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { subtle?: boolean }) {
  return (
    <div
      className={cn(
        subtle ? "editorial-card-subtle" : "editorial-card",
        className
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-wrap items-start justify-between gap-4 mb-5", className)}
      {...props}
    />
  );
}

export function CardTitle({
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn(
        "font-editorial text-xl font-medium tracking-tight text-[#1C1917] m-0",
        className
      )}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn("text-xs text-[#78716C] mt-1 mb-0", className)} {...props} />
  );
}
