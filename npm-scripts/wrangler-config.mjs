// The checked-in Worker config both the setup and the deploy start from. `wrangler.jsonc` carries
// comments and JSON.parse does not, so the one reader strips them and both callers get the same
// object out of the same file.

import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// The setup writes its config under .tmp, and wrangler reads a relative path against the config
// that names it, so the dashboard's build is named by its absolute path. A deploy before the app is
// built finds it empty and serves the API and the server-rendered pages alone.
export const readWranglerConfig = () => {
  const config = JSON.parse(
    readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n"),
  );
  const directory = join(ROOT, config.assets.directory);
  mkdirSync(directory, { recursive: true });
  return { ...config, assets: { ...config.assets, directory } };
};
