import createClient from "openapi-fetch";
import type { components, paths } from "../../typespec/generated/paths";

export type Schemas = components["schemas"];

const meta = (name: string): string => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";

// The Worker writes the token into the page it serves, and the API's browser lane wants it back on
// every request beside the cookie set with it.
// A lapsed Access session answers a call with a redirect to the Access login, which a fetch must
// not follow to another origin; it is kept as an opaque redirect and read as signed out.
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

const problemOf = (error: unknown, response: Response): string => {
  if (response.type === "opaqueredirect") return "Your dashboard sign-in has ended";
  return typeof error === "object" && error !== null && "error" in error && typeof error.error === "string"
    ? error.error
    : `${response.status} ${response.statusText}`;
};

// A lapsed Access session answers with a redirect to its login, kept here as an opaque redirect;
// a call the Worker refuses for the sign-in or the token answers 401 or 403. Each is fixed by a
// fresh navigation, which goes back through Access and serves the page a new token, so the tab
// reloads once per failing request: the request is held until it succeeds again, and a renewal
// refused again shows the refusal instead of looping. Message drafts outlive the reload, kept by
// the composer.
const RENEWING_KEY = "recall-renewing";

export const signedOut = (status: number): boolean => status === 0 || status === 401 || status === 403;

const renew = (request: string): void => {
  if (sessionStorage.getItem(RENEWING_KEY) === request) return;
  sessionStorage.setItem(RENEWING_KEY, request);
  window.location.reload();
};

// Every read and write goes through here: an answer the API refused is thrown with what it said,
// so a page draws the refusal rather than a blank.
export const settled = async <D>(sent: Promise<{ data?: D; error?: unknown; response: Response }>): Promise<D> => {
  const { data, error, response } = await sent;
  if (!response.ok) {
    if (signedOut(response.status)) renew(response.url);
    throw new ApiFailure(response.status, problemOf(error, response));
  }
  if (sessionStorage.getItem(RENEWING_KEY) === response.url) sessionStorage.removeItem(RENEWING_KEY);
  return data as D;
};
