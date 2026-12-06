import createClient from "openapi-fetch";
import type { components, paths } from "../../typespec/generated/paths";

export type Schemas = components["schemas"];

const meta = (name: string): string => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? "";

// The Worker writes both into the page it serves: the email Access signed in, and the token the
// API's browser lane wants back on every request beside the cookie set with it.
export const EMAIL = meta("recall-email");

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

// Every read and write goes through here: an answer the API refused is thrown with what it said,
// so a page draws the refusal rather than a blank.
export const settled = async <D>(sent: Promise<{ data?: D; error?: unknown; response: Response }>): Promise<D> => {
  const { data, error, response } = await sent;
  if (!response.ok) throw new ApiFailure(response.status, problemOf(error, response));
  return data as D;
};
