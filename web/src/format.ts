// How the dashboard prints a session, a size and a sum, so a browser reads a session the way a
// terminal does: these port markdown::repo_at_branch, sessions::age and sessions::focus_line.

import type { Schemas } from "./api";

export const repoAtBranch = (repo: string, branch: string): string => {
  if (repo === "") return "global";
  return branch === "" ? repo : `${repo}@${branch}`;
};

export const age = (since: number, now: number): string => {
  const seconds = Math.floor(Math.max(0, now - since) / 1000);
  for (const [unit, size] of [
    ["d", 86_400],
    ["h", 3_600],
    ["m", 60],
  ] as const) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  }
  return `${seconds}s`;
};

const FOCUS_FIRST_CHARS = 60;

const shorten = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit).trimEnd()}…`;

export const focusLine = (focus: Schemas["SessionFocus"]): { first: string; latest: string } => {
  if (focus.first === "") return { first: "", latest: focus.latest };
  if (focus.latest === "" || focus.latest === focus.first) return { first: "", latest: focus.first };
  return { first: shorten(focus.first, FOCUS_FIRST_CHARS), latest: focus.latest };
};

const MILLION = 1_000_000;

export const money = (amount: number): string => `$${amount.toFixed(2)}`;

export const dollars = (amount: number): string => `$${Math.round(amount).toLocaleString("en-US")}`;

export const tokens = (count: number): string => {
  if (count < 1_000) return String(count);
  if (count < MILLION) return `${(count / 1_000).toFixed(count < 10_000 ? 1 : 0)}k`;
  const millions = count / MILLION;
  if (millions < 10) return `${millions.toFixed(1)}M`;
  return `${Math.round(millions).toLocaleString("en-US")}M`;
};

export const percent = (ratio: number, places: number): string => `${(ratio * 100).toFixed(places)}%`;

export const moment = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

export const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export const labelled = (labels: Schemas["LabelEntry"][] | undefined, value: string): string => {
  const label = labels?.find((entry) => entry.value === value)?.label ?? "";
  return label === "" ? value : label;
};
