// How the dashboard prints a session, a size and a sum. repoAtBranch, age and the focus line port
// the CLI's own, so a browser reads a session the way a terminal does.

import type { Schemas } from "./api.ts";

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

export const partyName = (party: Schemas["Party"]): string => {
  switch (party.kind) {
    case "You":
      return "You";
    case "Session":
      return party.sessionId;
    case "ChatAgent":
      return party.clientName;
  }
};

export const focusLine = (focus: Schemas["SessionFocus"]): { first: string; latest: string } => {
  if (focus.first === "" || focus.latest === "" || focus.latest === focus.first) {
    return { first: "", latest: focus.latest === "" ? focus.first : focus.latest };
  }
  return { first: focus.first, latest: focus.latest };
};

const MILLION = 1_000_000;

export const money = (amount: number): string => `$${amount.toFixed(2)}`;

export const dollars = (amount: number): string => `$${Math.round(amount).toLocaleString("en-US")}`;

// A sum that leaves an unpriced model out says so: `≈` where some were priced, and no figure at
// all where none were.
export const cost = (amount: number | null, floor = false): string =>
  amount === null ? "unpriced" : `${floor ? "≈ " : ""}${money(amount)}`;

export const tokens = (count: number): string => {
  if (count < 1_000) return String(count);
  if (count < MILLION) return `${(count / 1_000).toFixed(count < 10_000 ? 1 : 0)}k`;
  const millions = count / MILLION;
  if (millions < 10) return `${millions.toFixed(1)}M`;
  return `${Math.round(millions).toLocaleString("en-US")}M`;
};

export const sizeText = (bytes: number): string => {
  if (bytes < 1_024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${Math.round(bytes / 1_024)} kB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
};

export const percent = (ratio: number, places: number): string => `${(ratio * 100).toFixed(places)}%`;

export const moment = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

export const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

export const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export const labelled = (labels: Schemas["LabelEntry"][] | undefined, value: string): string => {
  const label = labels?.find((entry) => entry.value === value)?.label ?? "";
  return label === "" ? value : label;
};

// What counts as busy: a prompt in the last five minutes, the CLI's own line.
export const IDLE_AFTER_MS = 300_000;
export const LIVE_WITHIN_MS = 180_000;

export const sessionDuration = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  return hours === 0 ? `${minutes}m` : `${hours}h ${minutes % 60}m`;
};
