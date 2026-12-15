export const problemOf = (error: unknown): string | null =>
  typeof error === "object" && error !== null && "error" in error && typeof error.error === "string"
    ? error.error
    : null;

interface Answer {
  type: string;
  status: number;
  headers: { get(name: string): string | null };
}

// A lapse is the login redirect, a 401, a 403 that is not the API's own refusal: Access answers
// that one with a page of its own rather than a problem, or the Worker's refusal of a page token
// that no longer matches its cookie, which only a reload mends. Any other 403 the API explains is a
// refusal of the operation, and is shown as that operation's error.
export const lapseOf = (response: Answer, said: string | null): boolean =>
  response.type === "opaqueredirect" ||
  response.status === 401 ||
  (response.status === 403 && (said === null || response.headers.get("x-recall-csrf") === "stale"));

// While the sign-in has lapsed the app sends no writes. A memory search is a POST that only reads.
export const sendsNothing = (lapsed: boolean, method: string, url: string): boolean =>
  lapsed && method !== "GET" && !url.endsWith("/v2/memories/search");
