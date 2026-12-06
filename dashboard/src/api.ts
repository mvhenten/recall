import createClient from "openapi-fetch";
import type { components, paths } from "../../typespec/generated/paths";

export type Schemas = components["schemas"];

const meta = (name: string): string => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";

// The Worker writes the token into the page it serves, and the API's browser lane wants it back on
// every request beside the cookie set with it.
export const api = createClient<paths>({
  baseUrl: window.location.origin,
  credentials: "same-origin",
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

const problemOf = (error: unknown, response: Response): string =>
  typeof error === "object" && error !== null && "error" in error && typeof error.error === "string"
    ? error.error
    : `${response.status} ${response.statusText}`;

// A lapsed Access sign-in, or a page whose token no longer matches the cookie, is fixed by a fresh
// navigation: Access renews the sign-in silently while its own session lasts and the Worker serves
// the page with a new token. The tab reloads once for it; the marker stays until a request works
// again, so a renewal refused again shows the refusal instead of looping. Nothing is reloaded over
// text a reader has typed and not sent.
const RENEWED_KEY = "recall-renewed";

const unsent = (): boolean =>
  [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("[data-draft]")].some(
    (field) => field.value.trim() !== "",
  );

const renewOnce = (): void => {
  if (sessionStorage.getItem(RENEWED_KEY) !== null || unsent()) return;
  sessionStorage.setItem(RENEWED_KEY, "1");
  window.location.reload();
};

export const signedOut = (status: number, message: string): boolean =>
  status === 401 || (status === 403 && message.includes("x-recall-csrf"));

// Every read and write goes through here: an answer the API refused is thrown with what it said,
// so a page draws the refusal rather than a blank.
export const settled = async <D>(sent: Promise<{ data?: D; error?: unknown; response: Response }>): Promise<D> => {
  const { data, error, response } = await sent;
  if (!response.ok) {
    const message = problemOf(error, response);
    if (signedOut(response.status, message)) renewOnce();
    throw new ApiFailure(response.status, message);
  }
  sessionStorage.removeItem(RENEWED_KEY);
  return data as D;
};
