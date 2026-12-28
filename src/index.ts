import { accessVerifier, cachedAccessKeys, type KeySource } from "./access";
import type { ArtifactHost, McpHost } from "./app";
import { createApp } from "./app";
import type { Bucket } from "./bucket";
import { DEVICE_CODE_LIMITS } from "./device";
import type { Mailbox } from "./mailbox";
import type { Embedder } from "./model";
import { DIMENSIONS, normalize } from "./rank";
import type { Tenant } from "./tenant";

export { Mailbox } from "./mailbox";
export { Tenant } from "./tenant";

export interface Env {
  DB: D1Database;
  AI: Ai;
  MAILBOX: DurableObjectNamespace<Mailbox>;
  TENANT: DurableObjectNamespace<Tenant>;
  TRANSCRIPTS: Bucket;
  // The dashboard app's built files, which the Worker serves at /assets/; bound once built.
  ASSETS?: Fetcher;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  // The four arrive together, or not at all: a deployment that publishes no artifacts binds none.
  // The dashboard hostname is among them because every artifact page carries one link back to the
  // dashboard, which answers on a second host; a deployment that cannot name that host publishes
  // no artifacts rather than drawing a link to nowhere.
  ARTIFACT_HOSTNAME?: string;
  ARTIFACT_ACCESS_AUD?: string;
  DASHBOARD_HOSTNAME?: string;
  ARTIFACTS?: Bucket;
  // The fifth of the group, and the one that is independently optional: a deployment can publish
  // artifacts and share none. It is the email share application's audience, and binding it is what
  // turns both share modes on.
  ARTIFACT_SHARE_ACCESS_AUD?: string;
  // The secret that signs view and upload tokens. A deployment that publishes artifacts binds it;
  // the deploy and the setup generate it once and never replace it.
  ARTIFACT_SITE_KEY?: string;
  // The audience of the Access application fronting the connector's consent page, which is the
  // one address of the OAuth flow a person signs in at; every deployment binds it. The endpoint
  // itself takes a bearer token that sign-in led to.
  MCP_ACCESS_AUD: string;
}

const EMBEDDING_MODEL = "@cf/baai/bge-small-en-v1.5";

const workersAiEmbedder = (ai: Ai): Embedder => ({
  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const output = await ai.run(EMBEDDING_MODEL, { text: texts });
    const vectors = "data" in output ? output.data : undefined;
    if (!vectors || vectors.length !== texts.length) {
      throw new Error(`${EMBEDDING_MODEL} answered ${texts.length} texts with ${vectors?.length ?? 0} embeddings`);
    }
    return vectors.map((vector) => {
      if (vector.length !== DIMENSIONS)
        throw new Error(`${EMBEDDING_MODEL} returned no ${DIMENSIONS}-dimension embedding`);
      return normalize(vector);
    });
  },
});

let app: ReturnType<typeof createApp> | undefined;

const artifactHost = (env: Env, keys: KeySource, issuer: string): ArtifactHost | null => {
  const {
    ARTIFACT_HOSTNAME: hostname,
    ARTIFACT_ACCESS_AUD: audience,
    DASHBOARD_HOSTNAME: dashboard,
    ARTIFACTS: bucket,
    ARTIFACT_SHARE_ACCESS_AUD: shareAudience,
    ARTIFACT_SITE_KEY: siteKey,
  } = env;
  if (!hostname || !audience || !dashboard || !bucket) return null;
  if (!siteKey) {
    throw new Error(
      "this deployment publishes artifacts and binds no ARTIFACT_SITE_KEY; run the deploy or setup again",
    );
  }
  return {
    hostname,
    siteKey,

    verify: accessVerifier(keys, issuer, audience),
    bucket,
    dashboard: `https://${dashboard}/`,
    sharing: shareAudience ? { verify: accessVerifier(keys, issuer, shareAudience) } : null,
  };
};

const mcpHost = (env: Env, keys: KeySource, issuer: string): McpHost => {
  if (!env.MCP_ACCESS_AUD) throw new Error("this deployment binds no MCP_ACCESS_AUD; run the setup or deploy again");
  return { verify: accessVerifier(keys, issuer, env.MCP_ACCESS_AUD) };
};

const appFor = (env: Env): ReturnType<typeof createApp> => {
  if (app) return app;
  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  const keys = cachedAccessKeys(`${issuer}/cdn-cgi/access/certs`);
  app = createApp({
    verify: accessVerifier(keys, issuer, env.ACCESS_AUD),
    dashboardAssets: env.ASSETS ?? null,
    artifactHost: artifactHost(env, keys, issuer),
    mcpHost: mcpHost(env, keys, issuer),
    deviceCodeLimits: DEVICE_CODE_LIMITS,
    embedder: workersAiEmbedder(env.AI),
    now: Date.now,
  });
  return app;
};

export default {
  fetch(request, env) {
    return appFor(env).fetch(request, env);
  },
} satisfies ExportedHandler<Env>;
