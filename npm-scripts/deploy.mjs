#!/usr/bin/env node
// The CI deploy step, run by Workers Builds or GitHub Actions: applies infra/ with OpenTofu,
// migrates D1, syncs users into D1, and deploys the Worker. Every value that names this deployment
// comes from the environment (see docs/deploy.md), and a plan that would destroy anything stops the
// deploy.
// With CLOUDFLARE_TOFU_TOKEN set, the state keys are derived from that token. Without it, the token
// and state keys are read from recall-builder-secrets with the token Builds injects. No secret
// reaches argv or stdout.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listSecrets, siteKeySecrets } from "./site-key.mjs";
import { readWranglerConfig } from "./wrangler-config.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const WORK = join(ROOT, ".tmp", "deploy");
const TOFU_VERSION = "1.13.2";
const BUILDER_BUCKET = "recall-builder-secrets";
const STATE_BUCKET = "recall-tfstate";
const API = "https://api.cloudflare.com/client/v4";

const die = (message) => {
  console.error(`deploy: ${message}`);
  process.exit(1);
};

const BUILD_VARIABLES = {
  CLOUDFLARE_API_TOKEN: "the token Workers Builds injects, or the deploy token in GitHub Actions",
  RECALL_ACCOUNT_ID: "the Cloudflare account id",
  RECALL_ZONE_ID: "the id of the zone that holds RECALL_HOSTNAME",
  RECALL_HOSTNAME: "the hostname the Worker serves, behind Access",
  RECALL_USERS: 'users and the emails that sign in as them, as JSON, {"<user>": {"emails": ["<email>"]}}',
};
const missing = Object.keys(BUILD_VARIABLES).filter((name) => !process.env[name]);
if (missing.length > 0) {
  die(
    `missing build variables: ${missing.map((name) => `${name} (${BUILD_VARIABLES[name]})`).join("; ")}; see docs/deploy.md`,
  );
}
const buildsToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.RECALL_ACCOUNT_ID;
const zoneId = process.env.RECALL_ZONE_ID;
const hostname = process.env.RECALL_HOSTNAME;

const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
const isUsers = (value) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(
    (user) => isStrings(user?.emails) && user.emails.length > 0 && Object.keys(user).every((key) => key === "emails"),
  );
const users = (() => {
  try {
    return JSON.parse(process.env.RECALL_USERS);
  } catch (error) {
    return die(`RECALL_USERS is not JSON: ${error.message}`);
  }
})();
if (!isUsers(users)) die(`RECALL_USERS must look like ${BUILD_VARIABLES.RECALL_USERS}`);
const emailOwners = Object.entries(users).flatMap(([userId, user]) =>
  user.emails.map((email) => [email.trim().toLowerCase(), userId]),
);
const duplicate = emailOwners.find(([email], index) => emailOwners.findIndex(([other]) => other === email) !== index);
if (duplicate) die(`RECALL_USERS lists ${duplicate[0]} under more than one user`);

const builderObjectPath = (key) =>
  `/accounts/${accountId}/r2/buckets/${BUILDER_BUCKET}/objects/${encodeURIComponent(key)}`;
const getBuilderObject = (key) =>
  fetch(`${API}${builderObjectPath(key)}`, {
    headers: { authorization: `Bearer ${buildsToken}` },
    signal: AbortSignal.timeout(30_000),
  });

const builderObject = async (key) => {
  const response = await getBuilderObject(key);
  if (!response.ok)
    die(
      `GET ${builderObjectPath(key)} returned ${response.status}; it must hold CLOUDFLARE_TOFU_TOKEN, TFSTATE_ACCESS_KEY_ID and TFSTATE_SECRET_ACCESS_KEY (see docs/deploy.md)`,
    );
  return (await response.text()).trim();
};

// An absent object means the caller's feature is off; anything else is a failure.
const optionalBuilderObject = async (key) => {
  const response = await getBuilderObject(key);
  if (response.status === 404) return "";
  if (!response.ok) die(`GET ${builderObjectPath(key)} returned ${response.status}`);
  return (await response.text()).trim();
};

const cloudflare = async (tofuToken, method, path, body) => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${tofuToken}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) die(`${method} ${path} returned ${response.status}`);
  return (await response.json()).result;
};

// R2 takes an API token as S3 credentials: the token's id is the key id and the SHA-256 of its
// value is the secret (https://developers.cloudflare.com/r2/api/tokens/).
const stateKeysFromToken = async (tofuToken) => {
  const { id } = await cloudflare(tofuToken, "GET", "/user/tokens/verify");
  return [id, createHash("sha256").update(tofuToken).digest("hex")];
};

const tofuToken = process.env.CLOUDFLARE_TOFU_TOKEN || (await builderObject("CLOUDFLARE_TOFU_TOKEN"));
const [stateKeyId, stateSecret] = process.env.CLOUDFLARE_TOFU_TOKEN
  ? await stateKeysFromToken(tofuToken)
  : [await builderObject("TFSTATE_ACCESS_KEY_ID"), await builderObject("TFSTATE_SECRET_ACCESS_KEY")];

// Optional. Unset leaves artifact publishing off and the deployment as it was.
// The Workers Builds variables API refuses account-owned tokens, so the value
// may live as an object in the builder bucket instead of as a build variable.
const artifactHostname =
  process.env.RECALL_ARTIFACT_HOSTNAME ?? (await optionalBuilderObject("RECALL_ARTIFACT_HOSTNAME"));
if (artifactHostname === hostname) {
  die("RECALL_ARTIFACT_HOSTNAME serves published pages on a second host, so it cannot be RECALL_HOSTNAME");
}

const run = (command, args, { env = {}, cwd = ROOT, capture = false, allowFailure = false } = {}) => {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    timeout: 600_000,
  });
  if (result.error) die(`${command} ${args[0]}: ${result.error.message}`);
  if (result.status !== 0 && !allowFailure) die(`${command} ${args.join(" ")} exited with ${result.status}`);
  return result;
};

const installTofu = async () => {
  const arch = { x64: "amd64", arm64: "arm64" }[process.arch] ?? die(`no OpenTofu build for ${process.arch}`);
  const dir = join(WORK, `tofu-${TOFU_VERSION}`);
  const binary = join(dir, "tofu");
  if (existsSync(binary)) return binary;
  mkdirSync(dir, { recursive: true });
  const base = `https://github.com/opentofu/opentofu/releases/download/v${TOFU_VERSION}`;
  const archive = `tofu_${TOFU_VERSION}_linux_${arch}.tar.gz`;
  const download = async (name) => {
    const response = await fetch(`${base}/${name}`, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) die(`downloading ${name} returned ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const [tarball, sums] = await Promise.all([download(archive), download(`tofu_${TOFU_VERSION}_SHA256SUMS`)]);
  const expected = sums
    .toString("utf8")
    .split("\n")
    .find((line) => line.endsWith(`  ${archive}`))
    ?.split(" ")[0];
  const actual = createHash("sha256").update(tarball).digest("hex");
  if (!expected || expected !== actual) die(`${archive} does not match its published SHA256 sum`);
  writeFileSync(join(dir, archive), tarball);
  run("tar", ["-xzf", archive, "tofu"], { cwd: dir });
  chmodSync(binary, 0o755);
  return binary;
};

const identityProviders = `/accounts/${accountId}/access/identity_providers`;
const otpIdpId = (
  ((await cloudflare(tofuToken, "GET", identityProviders)) ?? []).find((provider) => provider.type === "onetimepin") ??
  (await cloudflare(tofuToken, "POST", identityProviders, { name: "One-time PIN", type: "onetimepin", config: {} }))
).id;

const stateBucket = `/accounts/${accountId}/r2/buckets/${STATE_BUCKET}`;
const stateBucketResponse = await fetch(`${API}${stateBucket}`, {
  headers: { authorization: `Bearer ${tofuToken}` },
  signal: AbortSignal.timeout(30_000),
});
if (stateBucketResponse.status === 404) {
  await cloudflare(tofuToken, "POST", `/accounts/${accountId}/r2/buckets`, { name: STATE_BUCKET });
  console.log(`deploy: created the R2 bucket ${STATE_BUCKET}`);
} else if (!stateBucketResponse.ok) {
  die(`GET ${stateBucket} returned ${stateBucketResponse.status}`);
}

const tofu = await installTofu();
const infra = join(ROOT, "infra");
const tofuEnv = {
  CLOUDFLARE_API_TOKEN: tofuToken,
  AWS_ACCESS_KEY_ID: stateKeyId,
  AWS_SECRET_ACCESS_KEY: stateSecret,
  TF_DATA_DIR: join(WORK, "tofu-data"),
  TF_IN_AUTOMATION: "1",
  TF_VAR_account_id: accountId,
  TF_VAR_hostname: hostname,
  TF_VAR_artifact_hostname: artifactHostname,
  TF_VAR_otp_idp_id: otpIdpId,
  TF_VAR_users: JSON.stringify(users),
};

run(tofu, ["init", "-input=false", `-backend-config=endpoints={s3="https://${accountId}.r2.cloudflarestorage.com"}`], {
  cwd: infra,
  env: tofuEnv,
});
const planPath = join(WORK, "recall.tfplan");
run(tofu, ["plan", "-input=false", `-out=${planPath}`], { cwd: infra, env: tofuEnv });
const plan = JSON.parse(run(tofu, ["show", "-json", planPath], { cwd: infra, env: tofuEnv, capture: true }).stdout);
// The byte path's queue, its dead letter queue and the storage rule that fed them. Nothing
// consumes them: prose reaches the index inside the append that carries it, and the Worker exports
// no queue handler. A queue Cloudflare still sees a consumer on refuses to be destroyed, so
// `wrangler queues consumer remove recall-transcripts recall` runs once, by hand, before the
// deploy that applies this — the plan fails loudly rather than quietly if it has not.
const retiredQueues = new Set([
  "cloudflare_r2_bucket_event_notification.transcripts",
  "cloudflare_queue.transcripts",
  "cloudflare_queue.transcripts_dead",
]);
// The connector's service token per user and the non-identity policy that admitted them. They
// worked because Access fronted /mcp and exchanged the client id and secret for an assertion; /mcp
// now sits outside Access so the flow starts from its own 401, and nothing exchanges a pair any
// more. A connector authorizes itself through OAuth instead.
const retiredResource = (change) =>
  change.change.actions.length === 1 &&
  change.change.actions[0] === "delete" &&
  (change.address.startsWith("cloudflare_zero_trust_access_service_token.principal[") ||
    change.address.startsWith("cloudflare_zero_trust_access_service_token.connector[") ||
    change.address === "cloudflare_zero_trust_access_policy.service_tokens" ||
    change.address === "cloudflare_zero_trust_access_policy.connector_tokens[0]" ||
    retiredQueues.has(change.address));
const changes = plan.resource_changes ?? [];
const retired = changes.filter(retiredResource);
const destroyed = changes.filter((change) => change.change.actions.includes("delete") && !retiredResource(change));
if (retired.length > 0) console.log(`deploy: retiring ${retired.map((change) => change.address).join(", ")}`);
if (destroyed.length > 0) {
  die(`the plan destroys ${destroyed.map((change) => change.address).join(", ")}; refusing to apply`);
}
console.log("deploy: the plan destroys nothing but retired resources");
run(tofu, ["apply", "-input=false", planPath], { cwd: infra, env: tofuEnv });
const outputs = JSON.parse(run(tofu, ["output", "-json"], { cwd: infra, env: tofuEnv, capture: true }).stdout);
const output = (name) => outputs[name]?.value ?? die(`tofu output ${name} is missing`);

const wranglerEnv = { CLOUDFLARE_API_TOKEN: tofuToken, CLOUDFLARE_ACCOUNT_ID: accountId };
const wrangler = (args, options = {}) =>
  run(join(ROOT, "node_modules", ".bin", "wrangler"), args, { env: wranglerEnv, ...options });

const base = readWranglerConfig();
const deployConfig = {
  ...base,
  $schema: undefined,
  d1_databases: base.d1_databases.map((database) => ({ ...database, database_id: output("d1_database_id") })),
  // The transcript archive is bound on every deployment; the artifact bucket only where pages
  // are published, so a deployment without an artifact hostname needs no bucket for them.
  r2_buckets: [
    { binding: "TRANSCRIPTS", bucket_name: output("transcript_bucket") },
    ...(artifactHostname === "" ? [] : [{ binding: "ARTIFACTS", bucket_name: output("artifact_bucket") }]),
  ],
  routes: [
    { pattern: hostname, custom_domain: true, zone_id: zoneId },
    ...(artifactHostname === "" ? [] : [{ pattern: artifactHostname, custom_domain: true, zone_id: zoneId }]),
  ],
  vars: {
    ACCESS_TEAM_DOMAIN: output("access_team_domain"),
    ACCESS_AUD: output("access_aud"),
    // The dashboard's own host is bound with the artifact host, because every artifact page
    // carries one link back to the dashboard and the artifact host cannot derive its address.
    ...(artifactHostname === ""
      ? {}
      : {
          ARTIFACT_HOSTNAME: artifactHostname,
          ARTIFACT_ACCESS_AUD: output("artifact_access_aud"),
          ARTIFACT_SHARE_ACCESS_AUD: output("artifact_share_access_aud"),
          DASHBOARD_HOSTNAME: hostname,
        }),
    MCP_ACCESS_AUD: output("mcp_access_aud"),
  },
};
const deployConfigPath = join(ROOT, "wrangler.deploy.json");
writeFileSync(deployConfigPath, `${JSON.stringify(deployConfig, null, 2)}\n`);

wrangler(["d1", "migrations", "apply", "recall", "--remote", "-c", deployConfigPath]);

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const sync = [
  `DELETE FROM principals WHERE email NOT IN (${emailOwners.map(([email]) => quote(email)).join(", ")});`,
  ...emailOwners.map(
    ([email, userId]) =>
      `INSERT INTO principals (email, user_id) VALUES (${quote(email)}, ${quote(userId)}) ON CONFLICT (email) DO UPDATE SET user_id = excluded.user_id;`,
  ),
  "DELETE FROM devices WHERE user_id NOT IN (SELECT user_id FROM principals);",
  "DELETE FROM oauth_tokens WHERE user_id NOT IN (SELECT user_id FROM principals);",
].join("\n");
mkdirSync(WORK, { recursive: true });
const syncPath = join(WORK, "principals.sql");
writeFileSync(syncPath, `${sync}\n`);
wrangler(["d1", "execute", "recall", "--remote", "--yes", `--file=${syncPath}`, "-c", deployConfigPath]);
console.log(`users: ${Object.keys(users).join(", ")}`);

// The secret ships with the code as one version, so a first deploy never runs without its key.
const secrets =
  artifactHostname === ""
    ? null
    : siteKeySecrets(
        listSecrets(join(ROOT, "node_modules", ".bin", "wrangler"), ["-c", deployConfigPath], wranglerEnv),
      );
const secretsPath = join(WORK, "secrets.json");
// The key never outlives the run that ships it, whether the deploy succeeds or dies.
process.on("exit", () => rmSync(secretsPath, { force: true }));
if (secrets !== null) writeFileSync(secretsPath, JSON.stringify(secrets), { mode: 0o600 });
wrangler(["deploy", "-c", deployConfigPath, ...(secrets === null ? [] : ["--secrets-file", secretsPath])]);
