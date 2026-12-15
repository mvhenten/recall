import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildSite, pageSource } from "../src/lib/repo-docs.ts";

const [root, blobBase] = process.argv.slice(2);
if (root === undefined || blobBase === undefined) throw new Error("Usage: node scripts/sync-docs.ts <source root> <blob base URL>");

const out = "src/content/docs";
const docs = existsSync(join(root, "docs"))
  ? readdirSync(join(root, "docs"), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => `docs/${entry.name}`)
  : [];
const files = ["README.md", ...docs].map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
const site = buildSite(files, (path) => existsSync(join(root, path)), blobBase);

rmSync(out, { recursive: true, force: true });
for (const page of site.pages) {
  mkdirSync(dirname(join(out, page.file)), { recursive: true });
  writeFileSync(join(out, page.file), pageSource(page));
}
for (const image of site.images) {
  mkdirSync(dirname(join(out, image)), { recursive: true });
  copyFileSync(join(root, image), join(out, image));
}
console.log(`Synced ${site.pages.length} pages and ${site.images.length} images from ${root}`);
