import { type ClassValue, clsx } from "clsx";
import type { CSSProperties } from "react";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));

// The colours a tint is drawn from: states, the four series, and the four memory types.
export type Tone =
  | "accent"
  | "good"
  | "warn"
  | "bad"
  | "live"
  | "faint"
  | "s1"
  | "s2"
  | "s3"
  | "s4"
  | "t-user"
  | "t-project"
  | "t-reference"
  | "t-feedback";

export const toned = (tone: Tone): CSSProperties => ({ "--c": `var(--${tone})` }) as CSSProperties;
