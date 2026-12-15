# recall

Per-user semantic memory for coding agents. recall keeps the notes an agent learns about you and your projects (your preferences, feedback you gave, how a repo works) in a small service you run on your own Cloudflare account, so they follow you across machines and harnesses.

- The `recall` CLI saves, lists, searches and edits memories from any shell or agent.
- A Cloudflare Worker stores each user's memories with an embedding and a full-text index, and searches both.
- `recall mcp` serves the same operations as MCP tools over stdio.
- A Claude Code plugin adds matching memories to each prompt and saves Claude's auto-memory to recall.
- A remote MCP connector at `<hostname>/mcp` serves the same tools to a client with no CLI.
- An opt-in add-on carries messages between the Claude Code sessions on your hosts.
- A browser dashboard shows live sessions, session history, transcripts, memories and token cost.

Read the documentation at [recall.technischepartij.nl](https://recall.technischepartij.nl).

## Quick start

### Install

Install the latest release on Linux or macOS (x86_64 or arm64):

```bash
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/mvhenten/recall/releases/latest/download/recall-installer.sh | sh
```

### Sign in

Sign each host in to your recall service once:

```bash
recall login --endpoint https://recall.example.com
```

The CLI prints a URL and a code. Open the URL, sign in and approve the code. [Self-host the service](#self-host-the-service) explains how to run your own service.

### Save and search a memory

```bash
echo "two spaces" | recall save --name indent --description "indent style" --type feedback --global
recall search indent style
```

### Add the Claude Code plugin

In Claude Code:

```
/plugin marketplace add mvhenten/recall
/plugin install recall@recall
```

## Documentation

- [The CLI](docs/cli.md): install, update, sign in and manage devices.
- [The Claude Code plugin](docs/plugin.md): the hooks, the two modes, MCP over stdio and the CLI and MCP tools side by side.
- [Settings](docs/settings.md): the settings file and where each setting comes from.
- [Memories, tags and scope](docs/memories.md): saving, tagging and searching memories.
- [Questions on work items](docs/work-items.md): asking for decisions and answer webhooks.
- [Messaging between hosts](docs/messaging.md): news and orders between sessions.
- [Live sessions](docs/sessions.md): peeks, the transcript archive, search and restore, and the session index.
- [Dashboard](docs/dashboard.md): the pages in the browser.
- [Artifacts](docs/artifacts.md): publishing documents, sites, audio and podcasts.
- [Custom connector](docs/connector.md): connecting a client with no shell.
- [API](docs/api.md): the HTTP routes.

## Self-host the service

You need a Cloudflare account with a domain on it and Zero Trust switched on (the free plan is enough: open Zero Trust in the dashboard once and pick a team name). From a checkout, with Node 22 or later:

```bash
npm ci
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
npm run setup -- --hostname recall.example.com --user alice --email alice@example.com
recall login --endpoint https://recall.example.com
```

The setup creates the D1 database, the R2 bucket the transcript archive lives in, and three Cloudflare Access applications. One bypasses Access on `/v2`, `/mcp`, `/openapi.json`, `/.well-known` and `/oauth` so clients can authenticate with the Worker. The browser application covers the hostname and admits the listed emails through the one-time PIN login method, which the setup switches on. The third covers `/oauth/consent`, the sign-in step of the [custom connector](docs/connector.md#custom-connector)'s OAuth flow, which every deployment serves at `<hostname>/mcp`. The setup then migrates the database, maps the emails to the user id, deploys the Worker to the hostname and prints the `recall login` command. Run it again at any time: it finds what exists and creates the rest. Run it with a new `--user` and `--email` to add a person; their memories stay apart. `--email` repeats for more addresses, `--dry-run` prints what it would do and `--account <id>` picks an account when the token sees several. `--artifact-hostname <pages.example.com>` turns on [artifacts](docs/artifacts.md#artifacts) and adds a second bucket and a second hostname.

Create the API token under My Profile → API Tokens → Create Custom Token, with:

| Scope   | Permission                                                   |
| ------- | ------------------------------------------------------------ |
| Account | Account Settings · Read                                      |
| Account | D1 · Edit                                                    |
| Account | Workers R2 Storage · Edit                                    |
| Account | Workers Scripts · Edit                                       |
| Account | Workers AI · Read                                            |
| Account | Access: Apps and Policies · Edit                             |
| Account | Access: Service Tokens · Edit                                |
| Account | Access: Organizations, Identity Providers, and Groups · Edit |
| Zone    | Zone · Read                                                  |
| Zone    | DNS · Edit                                                   |
| Zone    | Workers Routes · Edit                                        |

Limit the zone resources to the zone that holds your hostname. The token is read from the environment only and never printed.

## Deploying from CI

As an alternative to `npm run setup`, Cloudflare Workers Builds can deploy the repo on every push with `npm run deploy` as the deploy command. It applies `infra/` with OpenTofu, migrates D1, syncs the users from `RECALL_USERS` and deploys the Worker. The account needs the One-time PIN login method (Zero Trust, Settings, Authentication). It refuses a plan that would destroy a resource, except the retired Access service tokens and their policies and the retired transcript queues. Use one path per deployment, not both.

A deployment that last ran a release holding the transcript queue's consumer has one step to run by hand before the next deploy, because Cloudflare refuses to destroy a queue it still sees a consumer on and `wrangler deploy` does not detach one:

```
npx wrangler queues consumer remove recall-transcripts recall
```

The deploy after it destroys the two queues and the storage rule that fed them. Nothing is consuming them: prose reaches the index inside the append that carries it, and the Worker exports no queue handler.

The build reads the instance from build variables and stops with a message naming any that is missing:

| Variable            | Example                                        |
| ------------------- | ---------------------------------------------- |
| `RECALL_ACCOUNT_ID` | `0123456789abcdef0123456789abcdef`             |
| `RECALL_ZONE_ID`    | `fedcba9876543210fedcba9876543210`             |
| `RECALL_HOSTNAME`   | `recall.example.com`                           |
| `RECALL_USERS`      | `{"alice": {"emails": ["alice@example.com"]}}` |

One variable is optional. Setting `RECALL_ARTIFACT_HOSTNAME` to a second hostname in the same zone, such as `artifact.recall.example.com`, turns on [artifacts](docs/artifacts.md#artifacts): OpenTofu then creates the R2 bucket and that hostname's Access application, and the Worker takes the hostname as a second custom domain. Leaving it out deploys exactly as before. The Workers Builds variables API refuses account-owned API tokens, so it can also be set as an object of the same name in the `recall-builder-secrets` bucket; the build variable wins when both are present.

The account needs an R2 bucket `recall-tfstate` for the OpenTofu state, and a private R2 bucket `recall-builder-secrets` holding three objects: `CLOUDFLARE_TOFU_TOKEN` (an API token with the permissions above), and `TFSTATE_ACCESS_KEY_ID` and `TFSTATE_SECRET_ACCESS_KEY` (R2 S3 credentials for the state bucket). Each email in `RECALL_USERS` may approve devices and signs in as that user id; adding a person is one entry. Removing a user signs out all their devices.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open an issue or a pull request. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). [SECURITY.md](SECURITY.md) says how to report a vulnerability privately. Recall is MIT licensed, as [LICENSE](LICENSE) states.
