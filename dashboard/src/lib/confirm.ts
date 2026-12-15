import type { Schemas } from "./api.ts";

// What a reader types to take back one share: its email address, or the word link for the link share.
export const revokeWord = (share: Pick<Schemas["ArtifactShare"], "mode"> & { address?: string }): string =>
  share.mode === "link" ? "link" : (share.address ?? "");

export const revokeAllWord = (count: number): string => `revoke ${count}`;

export const typedMatches = (typed: string, expected: string): boolean => expected !== "" && typed.trim() === expected;
