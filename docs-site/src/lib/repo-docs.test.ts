import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSite } from "./repo-docs.ts";

const BLOB = "https://github.com/acme/widget/blob/main";

const site = (files: Record<string, string>, extra: string[] = []) => {
  const paths = new Set([...Object.keys(files), ...extra]);
  return buildSite(
    Object.entries(files).map(([path, text]) => ({ path, text })),
    (path) => paths.has(path),
    BLOB,
  );
};

const body = (result: ReturnType<typeof site>, file: string): string => {
  const page = result.pages.find((candidate) => candidate.file === file);
  assert.ok(page, `no page ${file}`);
  return page.body;
};

test("the title comes from the first # heading and leaves the body", () => {
  const result = site({ "README.md": "Intro line.\n\n# Widget\n\nWidgets for all.\n" });
  assert.equal(result.pages[0].title, "Widget");
  assert.equal(result.pages[0].body, "Intro line.\n\nWidgets for all.");
});

test("a file without a # heading fails and names the file", () => {
  assert.throws(() => site({ "README.md": "# Widget\n", "docs/setup.md": "## Setup\n" }), /docs\/setup\.md/);
});

test("a page link keeps its anchor from home and from a doc", () => {
  const result = site({
    "README.md": "# Widget\n\nSee [setup](docs/setup.md#install).\n",
    "docs/setup.md": "# Setup\n\nThen [usage](usage.md#flags) and [this page](setup.md).\n",
    "docs/usage.md": "# Usage\n",
  });
  assert.equal(body(result, "index.md"), "See [setup](docs/setup/#install).");
  assert.equal(body(result, "docs/setup.md"), "Then [usage](../usage/#flags) and [this page](./).");
});

test("a doc's link to a README heading returns home at that heading", () => {
  const result = site({ "README.md": "# Widget\n", "docs/setup.md": "# Setup\n\n[Install](../README.md#install)\n" });
  assert.equal(body(result, "docs/setup.md"), "[Install](../../#install)");
});

test("an image is copied and its link points at the copy beside the page", () => {
  const result = site(
    { "README.md": "# Widget\n\n![Flow](docs/img/flow.png)\n", "docs/setup.md": "# Setup\n\n![Flow](img/flow.png \"The flow\")\n" },
    ["docs/img/flow.png"],
  );
  assert.deepEqual(result.images, ["docs/img/flow.png"]);
  assert.equal(body(result, "index.md"), "![Flow](./docs/img/flow.png)");
  assert.equal(body(result, "docs/setup.md"), '![Flow](./img/flow.png "The flow")');
});

test("a link to a repo file that is not a page becomes a blob URL", () => {
  const result = site(
    { "README.md": "# Widget\n\n[Licence](LICENSE), [code](src/main.ts#L4) and [notes](docs/old/notes.md).\n" },
    ["LICENSE", "src/main.ts", "docs/old/notes.md"],
  );
  assert.equal(
    body(result, "index.md"),
    `[Licence](${BLOB}/LICENSE), [code](${BLOB}/src/main.ts#L4) and [notes](${BLOB}/docs/old/notes.md).`,
  );
});

test("a link to a missing path fails and names the file and the link", () => {
  assert.throws(() => site({ "README.md": "# Widget\n", "docs/setup.md": "# Setup\n\n[Gone](gone.md)\n" }), {
    message: /docs\/setup\.md.*gone\.md/,
  });
});

test("absolute URLs, bare anchors and links in code blocks stay as written", () => {
  const text = "# Widget\n\n[Site](https://widget.example) [Top](#top)\n\n```md\n[Setup](docs/missing.md)\n```\n\n`[x](nope.md)`\n";
  assert.equal(body(site({ "README.md": text }), "index.md"), text.replace("# Widget\n\n", "").trim());
});

test("a reference-style definition is rewritten", () => {
  const result = site({
    "README.md": "# Widget\n\nRead [the setup][setup].\n\n[setup]: <docs/setup.md#install> \"Setup\"\n",
    "docs/setup.md": "# Setup\n",
  });
  assert.equal(body(result, "index.md"), 'Read [the setup][setup].\n\n[setup]: <docs/setup/#install> "Setup"');
});

test("the sidebar follows the order the README first links each doc, then the rest by file name", () => {
  const result = site({
    "README.md": "# Widget\n\n[Usage](docs/usage.md), [Setup](docs/setup.md), [Usage again](docs/usage.md)\n",
    "docs/setup.md": "# Setup\n",
    "docs/usage.md": "# Usage\n",
    "docs/faq.md": "# FAQ\n",
    "docs/api.md": "# API\n",
  });
  const order = result.pages
    .filter((page) => page.order !== undefined)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((page) => page.file);
  assert.deepEqual(order, ["docs/usage.md", "docs/setup.md", "docs/api.md", "docs/faq.md"]);
});
