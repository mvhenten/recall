// The Worker secret that signs artifact view and upload tokens. A deploy generates it once, when the
// Worker holds none or does not exist yet, and never replaces one: a new key ends every open view
// address. No person handles the key.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

export const SITE_KEY = "ARTIFACT_SITE_KEY";

// What `wrangler secret list --format json` answered: the secret names, or null where the Worker
// does not exist yet. Any other failure stops the deploy.
export const secretNames = ({ status, stdout, stderr }) => {
  if (status === 0) return JSON.parse(stdout).map((secret) => secret.name);
  if (/\b10007\b|does not exist|not found/i.test(`${stdout}\n${stderr}`)) return null;
  throw new Error(`wrangler secret list exited with ${status}: ${stderr.trim()}`);
};

// The secrets file a deploy ships with the code, or null when the key is already bound.
export const siteKeySecrets = (names) =>
  names?.includes(SITE_KEY) ? null : { [SITE_KEY]: randomBytes(32).toString("base64url") };

export const listSecrets = (wrangler, args, env) =>
  secretNames(
    spawnSync(wrangler, ["secret", "list", "--format", "json", ...args], {
      env: { ...process.env, ...env },
      encoding: "utf8",
      timeout: 120_000,
    }),
  );
