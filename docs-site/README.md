# Docs kit

A documentation site on the Fabric design system: Astro and Starlight in the Fabric shell, with search, light and dark mode, and `llms.txt`. It publishes a repository's `README.md` as the home page and each file in its `docs/` folder as a page.

Docs: https://fabric.technischepartij.nl/building/docs-kit/

## Use it

Copy this directory into the repository it documents:

```sh
npx degit mvhenten/fabric/docs-kit docs-site
cd docs-site
npm install
```

The `sync` script in `package.json` takes two arguments: the source root and the blob base URL. The source root is the directory that holds `README.md` and `docs/`. The blob base URL is the GitHub prefix of those files, such as `https://github.com/<owner>/<repo>/blob/main`. Links to files that are not pages point there. A fresh copy points at `example/`, so it builds before you change anything.

```sh
npm run dev          # sync, then http://localhost:4321/
npm run build        # sync, then build into dist/
npm test             # node:test, for the logic in src/**/*.test.ts
npm run typecheck    # tsc
```

After you edit a source doc during `npm run dev`, run `npm run sync` again.

Node 22.18 or later runs the `.ts` scripts and tests without a build step.

## What's where

- `astro.config.mjs`: the site title and the site URL.
- `src/components/shell/Sidebar.astro`: the section icons, in the `ICONS` map.
- `scripts/sync-docs.ts`: copies the source files into `src/content/docs/`, which git ignores.
- `src/lib/repo-docs.ts`: titles, page URLs, link rewrites and the sidebar order, with its tests beside it.
- `src/styles/tokens.css` contains the Fabric design tokens. Sync that file when Fabric's tokens change.
- `example/`: an invented product's repository, the default source.
