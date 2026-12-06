import createClient from "openapi-fetch";
import { useSyncExternalStore } from "react";
import type { components, paths } from "../../typespec/generated/paths";

export type Schemas = components["schemas"];

const meta = (name: string): string => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";

// Whether the Access sign-in behind this tab has lapsed. It is set once, by the first call that
// says so, and only a reload clears it: the reader chooses when, so nothing typed is lost to a
// navigation the app started on its own. While it is set the app sends no writes.
let lapsed = false;
const watchers = new Set<() => void>();

const lapse = (): void => {
  if (lapsed) return;
  lapsed = true;
  for (const watcher of watchers) watcher();
};

export const useSignedOut = (): boolean =>
  useSyncExternalStore(
    (change) => {
      watchers.add(change);
      return () => watchers.delete(change);
    },
    () => lapsed,
  );

// The Worker writes the token into the page it serves, and the dashboard's lane of the API wants
// it back on every request beside the cookie set with it. A lapsed Access session answers with a
// redirect to the Access login, which the fetch must not follow to another origin; it is kept as an
// opaque redirect instead.
export const api = createClient<paths>({
  baseUrl: "",
  credentials: "same-origin",
  redirect: "manual",
  headers: { "x-recall-csrf": meta("recall-csrf") },
});

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

api.use({
  onRequest({ request }) {
    if (lapsed && request.method !== "GET" && !request.url.endsWith("/v2/memories/search")) {
      throw new ApiFailure(401, "Your sign-in expired, so nothing was sent. Sign in again, then send it.");
    }
    return request;
  },
});

const problem = (error: unknown): string | null =>
  typeof error === "object" && error !== null && "error" in error && typeof error.error === "string"
    ? error.error
    : null;

// A lapse is the login redirect, a 401, a 403 that is not the API's own refusal: Access answers
// that one with a page of its own rather than a problem, or the Worker's refusal of a page token
// that no longer matches its cookie, which only a reload mends. Any other 403 the API explains is a
// refusal of the operation, and is shown as that operation's error.
const lapseOf = (response: Response, said: string | null): boolean =>
  response.type === "opaqueredirect" ||
  response.status === 401 ||
  (response.status === 403 && (said === null || response.headers.get("x-recall-csrf") === "stale"));

// Every read and write goes through here: an answer the API refused is thrown with what it said,
// so a page draws the refusal rather than a blank.
export const settled = async <D>(sent: Promise<{ data?: D; error?: unknown; response: Response }>): Promise<D> => {
  const { data, error, response } = await sent;
  if (response.ok) return data as D;
  const said = problem(error);
  if (lapseOf(response, said)) {
    lapse();
    throw new ApiFailure(401, "Your sign-in expired.");
  }
  throw new ApiFailure(response.status, said ?? `${response.status} ${response.statusText}`);
};
