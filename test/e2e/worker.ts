import { accessVerifier, localKeys } from "../../src/access";
import { createApp } from "../../src/app";
import { DEVICE_CODE_LIMITS } from "../../src/device";
import type { Env } from "../../src/index";
import type { Embedder } from "../../src/model";
import { DIMENSIONS, normalize } from "../../src/rank";

export { Mailbox } from "../../src/mailbox";
export { Tenant } from "../../src/tenant";

interface E2eEnv extends Env {
  E2E_JWKS: string;
}

// Words hashed into one dimension each: the end-to-end run needs an embedder that answers without a
// model, and one that ranks a shared word higher than a stranger.
const wordEmbedder: Embedder = {
  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      const vector = new Array<number>(DIMENSIONS).fill(0);
      for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
        let hash = 0;
        for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        vector[hash % DIMENSIONS] = (vector[hash % DIMENSIONS] ?? 0) + 1;
      }
      return normalize(vector);
    });
  },
};

const appFor = (env: E2eEnv): ReturnType<typeof createApp> => {
  const keys = localKeys(JSON.parse(env.E2E_JWKS));
  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  return createApp({
    verify: accessVerifier(keys, issuer, env.ACCESS_AUD),
    dashboardAssets: env.ASSETS ?? null,
    artifactHost: {
      hostname: env.ARTIFACT_HOSTNAME ?? "",
      verify: accessVerifier(keys, issuer, env.ARTIFACT_ACCESS_AUD ?? ""),
      bucket: env.ARTIFACTS as R2Bucket,
      dashboard: `http://${env.DASHBOARD_HOSTNAME}/`,
      sharing: { verify: accessVerifier(keys, issuer, env.ARTIFACT_SHARE_ACCESS_AUD ?? "") },
      siteKey: env.ARTIFACT_SITE_KEY ?? "",
    },
    mcpHost: { verify: accessVerifier(keys, issuer, env.MCP_ACCESS_AUD) },
    deviceCodeLimits: DEVICE_CODE_LIMITS,
    embedder: wordEmbedder,
    now: Date.now,
  });
};

let app: ReturnType<typeof createApp> | undefined;

const cookieOf = (request: Request, name: string): string | undefined =>
  request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];

// The one route that is not recall's: it invites an email, which a deployed recall does through
// its setup. Access puts the signed sign-in on a header and a cookie. The test entry reads the cookie a browser
// carries, so a Playwright context signs in by holding one, the way a real browser does behind Access.
const invite = async (request: Request, env: E2eEnv): Promise<Response> => {
  const { email } = (await request.json()) as { email: string };
  await env.DB.prepare("INSERT OR IGNORE INTO principals (email, user_id) VALUES (?, ?)")
    .bind(email, crypto.randomUUID())
    .run();
  return new Response(null, { status: 204 });
};

export default {
  async fetch(request: Request, env: E2eEnv): Promise<Response> {
    app ??= appFor(env);
    if (new URL(request.url).pathname === "/__e2e/invite" && request.method === "POST") return invite(request, env);
    const assertion = cookieOf(request, "CF_Authorization");
    if (assertion === undefined || request.headers.has("cf-access-jwt-assertion")) return app.fetch(request, env);
    const headers = new Headers(request.headers);
    headers.set("cf-access-jwt-assertion", assertion);
    return app.fetch(new Request(request, { headers }), env);
  },
} satisfies ExportedHandler<E2eEnv>;
