// Starts the Worker the end-to-end run drives: a fresh local store, a fresh signing key and the
// dashboard build behind a test entry that reads the CF_Authorization cookie. The private key goes to
// .tmp/e2e/keys.json for the specs to sign with, and the public half goes to the Worker.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { exportJWK, generateKeyPair } from "jose";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const STATE = join(ROOT, ".tmp", "e2e");
const PORT = process.env.E2E_PORT ?? "8799";

rmSync(STATE, { recursive: true, force: true });
mkdirSync(STATE, { recursive: true });

const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
const kid = "e2e";
const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };
const privateJwk = { ...(await exportJWK(privateKey)), kid, alg: "RS256" };
writeFileSync(join(STATE, "keys.json"), JSON.stringify({ kid, privateJwk }));

const persist = join(STATE, "wrangler");
const migrated = spawnSync(
  "npx",
  ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--config", "wrangler.e2e.jsonc", "--persist-to", persist],
  { cwd: ROOT, stdio: "inherit" },
);
if (migrated.status !== 0) process.exit(migrated.status ?? 1);

const server = spawn(
  "npx",
  [
    "wrangler",
    "dev",
    "--config",
    "wrangler.e2e.jsonc",
    "--ip",
    "127.0.0.1",
    "--port",
    PORT,
    "--persist-to",
    persist,
    "--var",
    `E2E_JWKS:${JSON.stringify([publicJwk])}`,
  ],
  { cwd: ROOT, stdio: "inherit" },
);
server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
