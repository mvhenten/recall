# recall

Per-user semantic memory for coding agents. recall keeps the notes an agent learns about you and your projects (your preferences, feedback you gave, how a repo works) in a small service you run on your own Cloudflare account, so they follow you across machines and harnesses.

- The `recall` CLI saves, lists, searches and edits memories from any shell or agent.
- A Cloudflare Worker stores each user's memories with an embedding and a full-text index, and searches both.
- `recall mcp` serves the same operations as MCP tools over stdio.
- A Claude Code plugin adds matching memories to each prompt and saves Claude's auto-memory to recall.
- A remote MCP connector at `<hostname>/mcp` serves the same tools to a client with no CLI.
- An opt-in add-on carries messages between the Claude Code sessions on your hosts.
- A browser dashboard shows live sessions, session history, transcripts, memories and token cost.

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

The CLI prints a URL and a code. Open the URL, sign in and approve the code. [Self-host the service](docs/self-host.md) explains how to run your own service.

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
- [Self-host the service](docs/self-host.md): set up a deployment on Cloudflare.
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

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open an issue or a pull request. Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). [SECURITY.md](SECURITY.md) says how to report a vulnerability privately. Recall is MIT licensed, as [LICENSE](LICENSE) states.
