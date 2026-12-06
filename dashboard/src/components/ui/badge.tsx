import type { ComponentProps } from "react";
import { cn, type Tone, toned } from "../../lib";

// A pastel pill: the tone names the colour, which tells a state, a kind or a lane apart.
export const Badge = ({ className, tone = "faint", style, ...props }: ComponentProps<"span"> & { tone?: Tone }) => (
  <span
    className={cn(
      "tint inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap [&_svg]:size-3",
      className,
    )}
    style={{ ...toned(tone), ...style }}
    {...props}
  />
);

export const Dot = ({ tone, className }: { tone: Tone; className?: string }) => (
  <span className={cn("tint-dot inline-block size-2 shrink-0 rounded-full", className)} style={toned(tone)} />
);
