import type { ComponentProps } from "react";
import { cn } from "../../lib";

export const fieldClass =
  "w-full rounded-[14px] border border-input bg-field px-3.5 text-sm placeholder:text-faint focus-visible:outline-2 focus-visible:-outline-offset-1 disabled:opacity-60";

export const Input = ({ className, ...props }: ComponentProps<"input">) => (
  <input className={cn(fieldClass, "h-10", className)} {...props} />
);

export const NativeSelect = ({ className, ...props }: ComponentProps<"select">) => (
  <select className={cn(fieldClass, "h-10 w-auto pr-8", className)} {...props} />
);
