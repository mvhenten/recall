import { DAY_MS } from "./model";

export const INBOX_RETENTION_MS = 30 * DAY_MS;
export const INBOX_BODY_BYTES = 4096;

export const boundedText = (key: string, value: string, max: number): string | null =>
  value.trim() === "" || new TextEncoder().encode(value).length > max
    ? `${key} must be nonblank and at most ${max} UTF-8 bytes`
    : null;
