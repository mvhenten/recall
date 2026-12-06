// The checked-in Worker config both the setup and the deploy start from. `wrangler.jsonc` carries
// comments and JSON.parse does not, so the one reader strips them and both callers get the same
// object out of the same file.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// The dashboard app's build. It is bound only once it is built, so a deployment without it serves
// the API and the server-rendered pages and no app. The Worker runs first on every path, so Access
// and the routes decide what is served and no file answers at an address of its own.
const DASHBOARD_BUILD = join(ROOT, "dashboard", "dist");

export const readWranglerConfig = () => {
  const config = JSON.parse(
    readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n"),
  );
  if (!existsSync(join(DASHBOARD_BUILD, "index.html"))) return config;
  const assets = { directory: DASHBOARD_BUILD, binding: "ASSETS", run_worker_first: true, html_handling: "none" };
  return { ...config, assets };
};
