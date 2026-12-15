# Contributing

Recall is a hobby project with one maintainer. Bug reports, ideas and pull requests are welcome.

## Report a bug

Open an issue with the bug report form. Say what you ran, what you expected and what happened instead. Include the error message and the `recall` CLI version when they apply.

Report a security problem privately. [SECURITY.md](SECURITY.md) says how.

## Propose a change

Open an issue first for anything large, such as a new feature, a new dependency or a change to the API. Agree on the approach there before you write the code. A small fix can go straight to a pull request.

Keep one feature in one pull request.

## Set up a checkout

The Worker, the dashboard and the scripts need Node 22. The CLI in `cli/` needs stable Rust with `rustfmt` and `clippy`.

```sh
npm ci
```

`npm run fix` formats and fixes the TypeScript with Biome.

## Checks

CI runs these checks on every pull request. Run them before you push.

```sh
npm run lint
npm run typecheck
npm run build:dashboard
npm test
npm run generate:check
cargo fmt --all --check
cargo clippy -p recall --all-targets -- -D warnings
cargo test --workspace
```

`npm test` runs the Worker in the Workers vitest pool against a local D1, with a stand-in for Workers AI, then the hook and script tests under node's own test runner. `npm run lint` and `npm run typecheck` check the TypeScript; `cargo fmt`, `cargo clippy` and `cargo test` check the CLI.

`npm run generate:check` regenerates the API types from `typespec/` and fails when the result differs from the committed files. Run `npm run generate` and commit the result after you change the TypeSpec.

## Pull request titles

A pull request title is a conventional commit subject: `type(scope): summary`. The type is one of `feat`, `fix`, `chore`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `style` or `revert`. Write the summary in lower case and in the imperative, with no full stop. Keep the whole title under 72 characters.

The squash merge turns the title into the commit subject on `main`.

## Code of conduct

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).
