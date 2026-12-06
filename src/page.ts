import { ARTIFACT_CONTENT_TYPE } from "./artifacts";
import { REQUEST_TTL_MS } from "./oauth";

export const CSRF_COOKIE = "__Host-recall_csrf";
// A form in a tab left open still posts for thirty days, as long as the Access session behind
// it. Every page view renews the cookie.
export const CSRF_MAX_AGE_S = 30 * 86_400;

// The connector's consent form carries its own token under its own name. The `__Host-` prefix
// demands `Path=/`, so neither cookie can be scoped to the page that set it: one name for both
// forms would mean an open consent tab silently invalidating a device approval waiting in another,
// and the user would see a refused form with nothing to tell them why.
export const CONNECT_CSRF_COOKIE = "__Host-recall_connect";

// The token the dashboard's page carries and sends back on every API request it makes, under a
// name of its own for the reason the connector's has one: a device approval minting a fresh token
// in one tab must not invalidate a dashboard open in another.
export const DASHBOARD_CSRF_COOKIE = "__Host-recall_api";

// The cookie Cloudflare Access keeps its sign-in in, which a browser sends with every request to
// this host, the API's among them.
export const ACCESS_COOKIE = "CF_Authorization";

export const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );

const DEVICE_STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1a1a1a;background:#fff}
code{font-size:1.6rem;letter-spacing:.15em}button,input{font:inherit;padding:.5rem 1rem;margin:.25rem .5rem .25rem 0}
@media (prefers-color-scheme:dark){body{color:#eee;background:#161616}}`;

const BASE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

// The dashboard's page loads its scripts and styles off this host and reaches no other. Its charts
// position themselves with style attributes, which is the inline style it takes.
export const DASHBOARD_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

// recall's own pages on the artifact hostname. They are not the publisher's bytes, so they take
// none of the sandbox a site takes; they carry no form either, so nothing may be submitted from
// one at all. `img-src 'self'` is what a rendered document needs, and no wider: the renderer
// resolves a relative image into the artifact's own address, and an image a document points at
// another host with stays blocked, because a page here reaches no host but this one.
export const ARTIFACT_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

// The player, and nothing else on that hostname, runs a script and plays media. It connects
// nowhere: the audio element issues its own range requests against the file route.
export const ARTIFACT_PLAYER_CSP = `${ARTIFACT_PAGE_CSP}; script-src 'self'; media-src 'self'`;

// The editor, and nothing else on that hostname, loads EasyMDE and its icons off jsDelivr. The
// policy names each file and the page pins each by its hash. It connects to this host alone, where
// the publish answers, and previews an image not yet saved from a blob.
export const EASYMDE_SCRIPT = "https://cdn.jsdelivr.net/npm/easymde@2.21.0/dist/easymde.min.js";
export const EASYMDE_STYLE = "https://cdn.jsdelivr.net/npm/easymde@2.21.0/dist/easymde.min.css";
export const ICONS_STYLE = "https://cdn.jsdelivr.net/npm/font-awesome@4.7.0/css/font-awesome.min.css";
const ICONS_FONTS = "https://cdn.jsdelivr.net/npm/font-awesome@4.7.0/fonts/";
export const ARTIFACT_EDITOR_CSP =
  `default-src 'none'; script-src 'self' ${EASYMDE_SCRIPT}; style-src 'unsafe-inline' ${EASYMDE_STYLE} ${ICONS_STYLE}; ` +
  `font-src ${ICONS_FONTS}; ` +
  "img-src 'self' blob:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

// A page sets more than one cookie when it both holds a form token and clears a one-shot notice,
// and `set-cookie` is the one header that cannot be folded into a second value, so a list of
// values is appended rather than overwriting.
export const htmlPage = (
  status: number,
  title: string,
  style: string,
  body: string,
  headers: Record<string, string | string[]> = {},
): Response => {
  const built = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": BASE_CSP,
    "x-frame-options": "DENY",
    "referrer-policy": "same-origin",
  });
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      built.set(name, value);
      continue;
    }
    for (const one of value) built.append(name, one);
  }
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${style}</style></head><body>${body}</body></html>`,
    { status, headers: built },
  );
};

// Every user's pages and files share this hostname, so each one loads into an opaque origin:
// inline style and script run, and a page reaches neither another host nor the storage, cookies
// and pages of whoever else publishes here.
export const ARTIFACT_CSP =
  "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline'; " +
  "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:; " +
  "form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

export const artifactPage = (body: ReadableStream): Response =>
  new Response(body, {
    headers: {
      "content-type": ARTIFACT_CONTENT_TYPE,
      "cache-control": "private, no-cache",
      "content-security-policy": ARTIFACT_CSP,
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    },
  });

const page = (status: number, title: string, body: string, headers: Record<string, string> = {}): Response =>
  htmlPage(status, title, DEVICE_STYLE, `<h1>${escapeHtml(title)}</h1>${body}`, headers);

export const messagePage = (status: number, title: string, text: string): Response =>
  page(status, title, `<p>${escapeHtml(text)}</p>`);

export const enterCodePage = (email: string): Response =>
  page(
    200,
    "Sign in a device",
    `<p>Signed in as ${escapeHtml(email)}. Enter the code your terminal shows.</p>
<form method="get" action="/device"><input name="code" autocomplete="off" autofocus required><button type="submit">Continue</button></form>`,
  );

export const confirmPage = (email: string, userCode: string, deviceName: string, csrf: string): Response =>
  page(
    200,
    "Sign in a device",
    `<p>The device <strong>${escapeHtml(deviceName)}</strong> asks to use recall as ${escapeHtml(email)}.</p>
<p>Check that your terminal shows this code:</p><p><code>${escapeHtml(userCode)}</code></p>
<form method="post" action="/device">
<input type="hidden" name="user_code" value="${escapeHtml(userCode)}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
<button type="submit" name="action" value="approve">Approve</button><button type="submit" name="action" value="deny">Deny</button>
</form>`,
    {
      "set-cookie": `${CSRF_COOKIE}=${csrf}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Strict`,
    },
  );

// What the connector's interactive sign-in ends on. Access has just proved the email; this is the
// one step that is the user's rather than Access's, so a client already holding an Access session
// still says yes before a token is minted for it.
//
// Approving answers a redirect to the client's own callback, and Chrome and Safari check
// `form-action` against every hop of that redirect, including the ones the callback makes onward to
// an origin recall never hears of. So the policy sets no `form-action`: a pinned one strands the
// browser on this page after the code is minted, and the next press finds the request spent.
export const grantPage = (email: string, clientName: string, requestId: string, csrf: string): Response =>
  page(
    200,
    "Connect recall",
    `<p><strong>${escapeHtml(clientName)}</strong> asks to read and write your recall memories as ${escapeHtml(email)}.</p>
<p>It reaches the memory tools and nothing else.</p>
<form method="post" action="/oauth/consent">
<input type="hidden" name="request" value="${escapeHtml(requestId)}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
<button type="submit" name="action" value="approve">Connect</button><button type="submit" name="action" value="deny">Cancel</button>
</form>`,
    {
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`,
      "set-cookie": `${CONNECT_CSRF_COOKIE}=${csrf}; Path=/; Max-Age=${REQUEST_TTL_MS / 1000}; Secure; HttpOnly; SameSite=Strict`,
    },
  );

export const readCookie = (header: string | null, name: string): string | null => {
  for (const part of (header ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
};
