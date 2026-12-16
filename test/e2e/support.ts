import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext } from "@playwright/test";
import { importJWK, SignJWT } from "jose";

const PORT = process.env.E2E_PORT ?? "8799";
export const ORIGIN = `http://127.0.0.1:${PORT}`;
const STATE = join(import.meta.dirname, "..", "..", ".tmp", "e2e");
const ISSUER = "https://recall-e2e.cloudflareaccess.com";
const AUDIENCE = "recall-e2e-aud";

const keys = (): { kid: string; privateJwk: Record<string, string> } =>
  JSON.parse(readFileSync(join(STATE, "keys.json"), "utf8"));

// What Access mints for a signed-in browser, signed with the key the test Worker trusts.
export const assertionFor = async (email: string, lifetime: string | number = "2h"): Promise<string> => {
  const { kid, privateJwk } = keys();
  return new SignJWT({ email, type: "app" })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(ISSUER)
    .setAudience([AUDIENCE])
    .setIssuedAt()
    .setExpirationTime(lifetime)
    .sign(await importJWK(privateJwk, "RS256"));
};

const send = async (path: string, init: RequestInit): Promise<Response> =>
  fetch(`${ORIGIN}${path}`, { redirect: "manual", ...init });

const must = async (response: Response, what: string): Promise<Response> => {
  if (!response.ok) throw new Error(`${what}: ${response.status} ${await response.text()}`);
  return response;
};

// The real device login: the Worker mints a code, an Access-signed browser approves it and the host
// polls for its token. The Worker makes a host wait out the poll interval, so the token is kept for
// the run.
const deviceToken = async (assertion: string): Promise<string> => {
  const started: { device_code: string; user_code: string; interval: number } = await (
    await must(
      await send("/v2/device/code", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": randomUUID() },
        body: JSON.stringify({ device_name: "e2e" }),
      }),
      "device code",
    )
  ).json();
  const page = await must(
    await send(`/device?code=${started.user_code}`, { headers: { "cf-access-jwt-assertion": assertion } }),
    "device page",
  );
  const csrf = /name="csrf" value="([^"]+)"/.exec(await page.text())?.[1];
  if (csrf === undefined) throw new Error("the approval page shows no form");
  await must(
    await send("/device", {
      method: "POST",
      headers: {
        "cf-access-jwt-assertion": assertion,
        origin: ORIGIN,
        cookie: `__Host-recall_csrf=${csrf}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ user_code: started.user_code, action: "approve", csrf }),
    }),
    "approval",
  );
  await new Promise((resolve) => setTimeout(resolve, (started.interval + 0.5) * 1000));
  const granted: { access_token: string } = await (
    await must(
      await send("/v2/device/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: started.device_code,
        }),
      }),
      "device token",
    )
  ).json();
  return granted.access_token;
};

export interface Account {
  email: string;
  assertion: string;
  v2: <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;
}

// One invited account per project of the run, with its device token kept on disk so the specs of one
// project share the minute the login takes.
export const accountFor = async (project: string): Promise<Account> => {
  const file = join(STATE, `account-${project}.json`);
  const kept: { email: string; token: string } | undefined = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : undefined;
  const email = kept?.email ?? `${project}-${randomUUID()}@example.com`;
  const assertion = await assertionFor(email);
  if (kept === undefined) {
    await must(await send("/__e2e/invite", { method: "POST", body: JSON.stringify({ email }) }), "invite");
  }
  const token = kept?.token ?? (await deviceToken(assertion));
  if (kept === undefined) writeFileSync(file, JSON.stringify({ email, token }));
  return {
    email,
    assertion,
    v2: async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const response = await must(
        await send(`/v2${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        `${method} ${path}`,
      );
      return response.status === 204 || response.status === 205 ? (undefined as T) : ((await response.json()) as T);
    },
  };
};

export const signIn = async (
  context: BrowserContext,
  account: Account,
  assertion = account.assertion,
): Promise<void> => {
  await context.addCookies([{ name: "CF_Authorization", value: assertion, url: ORIGIN }]);
};

export const unique = (label: string): string => `${label} ${randomUUID().slice(0, 8)}`;

interface Project {
  projectId: string;
}
interface Created {
  itemId: string;
}

export const seedProject = (account: Account, name: string): Promise<Project> =>
  account.v2<Project>("POST", "/work/projects", { name });

export const seedItem = async (account: Account, project: string, item: Record<string, unknown>): Promise<string> => {
  const created = await account.v2<Created>("POST", "/work/items", { item });
  await account.v2("POST", `/work/projects/${project}/items`, { itemIds: [created.itemId] });
  return created.itemId;
};

export const epic = (title: string) => ({ kind: "Epic", title, endCondition: `${title} is done` });

export const story = (title: string, epicItemId?: string) => ({
  kind: "Story",
  title,
  outcome: `${title} works`,
  parent: epicItemId === undefined ? { kind: "None" } : { kind: "Epic", epicItemId },
});

export const task = (title: string, parentItemId: string) => ({
  kind: "Task",
  title,
  definitionOfDone: `${title} is done`,
  parentItemId,
});

export const publish = async (account: Account, name: string, html: string): Promise<void> => {
  const body = new FormData();
  body.set(
    "manifest",
    JSON.stringify({
      type: "site",
      title: name,
      description: "",
      read: "private",
      write: "owner",
      files: [{ path: "index.html", bytes: html.length }],
    }),
  );
  body.append("file", new Blob([html]), "index.html");
  const encoded = new Request("http://encode.invalid/", { method: "PUT", body });
  const bytes = await encoded.blob();
  const token = JSON.parse(readFileSync(join(STATE, `account-${account.email.split("-")[0]}.json`), "utf8"))
    .token as string;
  const response = await send(`/v2/artifacts/${name}`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": encoded.headers.get("content-type") ?? "",
      "content-length": String(bytes.size),
    },
    body: bytes,
  });
  await must(response, `publish ${name}`);
};

export const syncSession = (account: Account, sessionId: string, host: string): Promise<unknown> =>
  account.v2("PUT", `/sessions/${sessionId}`, {
    host,
    cwd: "/home/you/src/recall",
    repo: "repo:github.com/mvhenten/recall",
    branch: "main",
    commit: "feat: something",
    startedAt: new Date(Date.now() - 600_000).toISOString(),
    lastActivityAt: new Date().toISOString(),
    prompts: 3,
    focus: { first: "make the dashboard", latest: "check the board" },
    mode: "Interactive",
    permissionMode: "default",
    pid: 4242,
  });
