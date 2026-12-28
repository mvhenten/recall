import createClient from "openapi-fetch";
import { useSyncExternalStore } from "react";
import type { components, paths } from "../../../typespec/generated/paths";
import { lapseOf, problemOf, sendsNothing } from "./lapse.ts";
import { limitedFetch } from "./limited-fetch.ts";

export type Schemas = components["schemas"];

export const dashboardCsrf = document.querySelector('meta[name="recall-csrf"]')?.getAttribute("content") ?? "";

export const LAPSED = "Your sign-in expired or this page is out of date";

// Whether the Access sign-in behind this tab has lapsed. It is set once, by the first call that
// says so, and only a reload clears it: the reader chooses when, so nothing typed is lost to a
// navigation the app started on its own.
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
  fetch: limitedFetch,
  headers: { "x-recall-csrf": dashboardCsrf },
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
    if (sendsNothing(lapsed, request.method, request.url)) {
      throw new ApiFailure(401, `${LAPSED}. Nothing was sent.`);
    }
    return request;
  },
});

// Every read and write goes through here: an answer the API refused is thrown with what it said,
// so a page draws the refusal rather than a blank.
export const settled = async <D>(sent: Promise<{ data?: D; error?: unknown; response: Response }>): Promise<D> => {
  const { data, error, response } = await sent;
  if (response.ok) return data as D;
  const said = problemOf(error);
  if (lapseOf(response, said)) {
    lapse();
    throw new ApiFailure(401, LAPSED);
  }
  throw new ApiFailure(response.status, said ?? `${response.status} ${response.statusText}`);
};
