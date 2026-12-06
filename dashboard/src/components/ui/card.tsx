import type { ComponentProps } from "react";
import { cn } from "../../lib";

// A surface: rounded, borderless, lifted by a soft shadow rather than outlined.
export const Card = ({ className, ...props }: ComponentProps<"section">) => (
  <section className={cn("rounded-[18px] bg-card text-card-foreground shadow-soft", className)} {...props} />
);

export const CardHeader = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    className={cn("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-6 pt-5", className)}
    {...props}
  />
);

export const CardTitle = ({ className, ...props }: ComponentProps<"h2">) => (
  <h2 className={cn("text-[15px] font-normal tracking-[.01em]", className)} {...props} />
);

export const CardDescription = ({ className, ...props }: ComponentProps<"p">) => (
  <p className={cn("text-xs text-faint", className)} {...props} />
);

export const CardContent = ({ className, ...props }: ComponentProps<"div">) => (
  <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 px-6 pt-4 pb-6", className)} {...props} />
);
