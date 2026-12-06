# recall

Per-user semantic memory for coding agents. recall keeps the notes an agent learns about you and your projects (your preferences, feedback you gave, how a repo works) in a small service you run on your own Cloudflare account, so they follow you across machines and harnesses.

- A command-line client, `recall`, saves, lists, searches and edits memories from any shell or agent.
- A Cloudflare Worker stores each user's memories in that account's own Durable Object, with an embedding per memory and a full-text index, and answers searches with both.
- `recall mcp` serves the same operations as MCP tools over stdio, for a harness that speaks MCP and has no shell of its own.
- A Claude Code plugin names the CLI as the memory path, adds matching memories to each prompt, and either syncs Claude's auto-memory files to recall or replaces auto-memory outright.
- A remote MCP connector at `<hostname>/mcp` serves the same tools to a client with no CLI and no working copy, behind its own Cloudflare Access application.
- An opt-in add-on carries messages between the Claude Code sessions on the hosts signed in as you: news every session there reads, or an order one of them carries out.
- A dashboard in the browser reads the same store: live sessions, the session history, one session's transcript, the memories and what the tokens cost, and it sends a session a message.

## Install

### The CLI

Install the latest release on Linux or macOS (x86_64 or arm64):

```bash
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/mvhenten/recall/releases/latest/download/recall-installer.sh | sh
```

The installer puts `recall` and `recall-update` in `~/.cargo/bin`. Update to the latest release with:

```bash
recall update
```

Without a release for your platform, build from source with `cargo install --git https://github.com/mvhenten/recall recall`, or `cargo install --path cli` from a checkout. Sign each host in once:

```bash
recall login --endpoint https://recall.example.com
```

The CLI prints a URL and a code and opens a browser when it can. Open the URL, sign in with the one-time PIN Cloudflare Access mails you, check the code and approve. The CLI then writes `RECALL_ENDPOINT` and `RECALL_TOKEN` to `~/.config/recall/env` (mode 600; `RECALL_ENV_FILE` points elsewhere). Both can also come from the environment. When `RECALL_TOKEN` is unset, the CLI uses the Recall connector access token in `CDE_CONNECTOR_RECALL`, which a cde session sets. That token rotates, so `recall listen --ensure` also writes it to the env file, and the listener, which starts without it in its environment and outlives the turn that started it, reads its token from there for every request and every reconnect.

```bash
recall devices                  # every device signed in as you
recall devices --revoke <id>    # sign another device out
recall sessions                 # the Claude Code sessions running on all of them
recall logout                   # revoke this device and remove its token
```

A revoked or unknown token gets a 401, and the CLI says to run `recall login`.

To release, run `npm run release -- X.Y.Z` on a clean, up-to-date main: it sets the version, commits, tags `vX.Y.Z` and pushes, and the tag builds and publishes the binaries.

### Self-host the service

You need a Cloudflare account with a domain on it and Zero Trust switched on (the free plan is enough: open Zero Trust in the dashboard once and pick a team name). From a checkout, with Node 22 or later:

```bash
npm ci
read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN
npm run setup -- --hostname recall.example.com --user alice --email alice@example.com
recall login --endpoint https://recall.example.com
```

The setup creates the D1 database, the R2 bucket the transcript archive lives in, and three Cloudflare Access applications. One bypasses Access on `/v2`, `/mcp`, `/openapi.json`, `/.well-known` and `/oauth` so clients can authenticate with the Worker. The browser application covers the hostname and admits the listed emails through the one-time PIN login method, which the setup switches on. The third covers `/oauth/consent`, the sign-in step of the [custom connector](#custom-connector)'s OAuth flow, which every deployment serves at `<hostname>/mcp`. The setup then migrates the database, maps the emails to the user id, deploys the Worker to the hostname and prints the `recall login` command. Run it again at any time: it finds what exists and creates the rest. Run it with a new `--user` and `--email` to add a person; their memories stay apart. `--email` repeats for more addresses, `--dry-run` prints what it would do and `--account <id>` picks an account when the token sees several. `--artifact-hostname <pages.example.com>` turns on [artifacts](#artifacts) and adds a second bucket and a second hostname.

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

### The Claude Code plugin

In Claude Code:

```
/plugin marketplace add mvhenten/recall
/plugin install recall@recall
```

The plugin is five hooks and registers no MCP server. A Claude Code session has a shell, so it reaches recall through the CLI, and a tool set would load its schemas into that session whether it saves a memory or not. A client with no shell and no working copy — the desktop app, the browser — uses the [connector](#custom-connector) instead. The hooks need `node` 22 or later and find `recall` on `PATH` or in `~/.cargo/bin`.

- Before a `Write` to an auto-memory file, it saves the content to recall under the file name as a kebab-case slug (`agent_dispatch.md` becomes `agent-dispatch`), with the same tag rules as below, and blocks the write so the local memory folder stops growing; Claude is told the memory is in recall and how to read or change it. When the save fails or takes over 5 seconds, the write goes ahead locally as a fallback and a message shows the first error line. An `Edit` or `MultiEdit` to a memory file is blocked with a pointer to `recall edit <name>`, and any write to `MEMORY.md` is blocked because recall finds memories by search, not by index.
- After a `Write` or `Edit` to an auto-memory file (under `autoMemoryDirectory`, or `~/.claude/projects/*/memory/` when that is unset; `MEMORY.md` excluded), it runs `recall save` under the same slug of the file name. `user` and `feedback` memories are saved as global; `project` and `reference` memories get the repo tag of the session's directory, or `global` outside a repo. When the save fails, a message says the memory was saved locally but not synced.
- On each prompt of three words or more that is not a slash command, it runs `recall inject` in the session's directory and adds the top five memories to the prompt as context, descriptions only. The search covers every memory and ranks the ones from the current repo and `global` first; whatever sorts below them follows under "In other scopes:", which may be nothing at all. When recall fails, a one-line `recall unavailable: …` message shows and the prompt goes through unchanged.
- On every prompt, including the ones too short to search on, it rewrites the moving half of the session's record — focus, prompt count, last activity, branch, last commit and permission mode — and counts the usage the transcript has grown since the last reading, at most one reading every thirty seconds. Both are local writes, and the listener is what carries them to the service, so `recall sessions` shows from any host what this session is working on and no prompt waits on a call.
- At session start, it adds a short block: recall is the memory across sessions and no local memory file or `MEMORY.md` index holds anything, the CLI commands that reach it, and the session directory's repo tag (or "global only") with the reminder that a save from a repo needs `--global` to be filed anywhere else. In `tools` mode it first adds the longer memory instructions: what to save, what not to, to update rather than duplicate, and to delete what turns out wrong. When `recall` is missing, it adds an install hint instead.
- Every hook run appends one line to `${XDG_STATE_HOME:-~/.local/state}/recall/hooks.log`: time, session id, outcome (`hits=<n>`, `no-hits`, `skipped:<reason>`, each followed by `focus:<state>`, plus `crib:<mode>:repo:messaging:<state>`, `crib:<mode>:global:messaging:<state>`, `messaging:<state>`, `not-installed`, `timeout`, `saved:<name>`, `redirect:saved:<name>`, `redirect:fallback:<error>`, `redirect:index`, `redirect:edit`, `error:<message>`) and duration. `recall sessions --end`, which the session end hook starts detached, adds its own `sessions:…` lines, and the listener adds `listen:…`, `message:…`, the `sessions:synced:…`, `sessions:usage:…` and `sessions:archived:…` of the live sessions it carries, the `sessions:ended:…` of the ones its tick found gone, and the `sessions:adopted:…` and `sessions:refreshed:…` of the ones it took on. Prompts, focus lines and memory bodies are never logged.

### Modes

The plugin works in one of two modes, set per host with `recall config set mode hook|tools` and stored in `~/.config/recall/config.json`.

- `hook` (the default) leaves Claude Code's built-in auto-memory on as a backstop: session start names the CLI commands as the only save path and says no memory file and no `MEMORY.md` index is written whatever else the session is told, and the redirect hook blocks each memory file write and saves it to recall instead.
- `tools` replaces auto-memory with recall. Session start says the same, naming the `recall_*` tools for a harness that has them and the CLI where it does not. Turn auto-memory off yourself too, since a plugin cannot change your settings: add `"autoMemoryEnabled": false` to `~/.claude/settings.json`, or set `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. `recall` says so on every `config set` until you do.

Both modes add matching memories to each prompt.

### MCP over stdio

`recall mcp` serves the operations as MCP tools for a harness that speaks MCP and has no shell of its own: `recall_search`, `recall_get`, `recall_list`, `recall_save`, `recall_edit`, `recall_delete`, `recall_publish`, `recall_artifacts`, `recall_unpublish`, and the [review tools](#versions-and-comments) `recall_read`, `recall_versions`, `recall_revert`, `recall_comments`, `recall_comment_replies`, `recall_comment`, `recall_comment_reply` and `recall_comment_status`. It serves no tool that shares an artifact or invites an account. The inbox tools `recall_inbox_post`, `recall_inbox_unread`, `recall_inbox_thread` and `recall_inbox_mark_read` are always available; `recall_send`, `recall_order` and `recall_peek` are registered while messaging is on. They tag like the CLI, from the directory the harness runs in, and `recall_save` tags `user` and `feedback` memories global unless told otherwise. A failure comes back as a tool error with the CLI's message, such as `run recall login`. Register it where you want it; the Claude Code plugin does not.

Tag a memory `standard` to make it a standing instruction. The MCP initialize result tells the model to load up to 100 `standard` memories with one `recall_list` call before its first reply in a session, and to follow them. The tag is the only convention, and you decide which memories carry it.

### CLI and MCP side by side

One row per operation, so a command or a tool added to one side shows up here as a gap on the other. "stdio" is `recall mcp`; "connector" is [the custom connector](#custom-connector); a tool with neither note is on both. "Host-local" is a command that reads or writes this host's own disk or processes, which a remote MCP client has none of, so it has no tool on purpose.

| Operation                              | CLI                                                        | MCP                                          |
| -------------------------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| Search memories                        | `recall search`                                            | `recall_search`                              |
| Read one memory                        | `recall get`                                               | `recall_get`                                 |
| List memories                          | `recall list`                                              | `recall_list`                                |
| Save a memory                          | `recall save`                                              | `recall_save`                                |
| Change a memory                        | `recall edit`                                              | `recall_edit`                                |
| Delete a memory                        | `recall delete`                                            | `recall_delete`                              |
| Memories for a prompt                  | `recall inject`                                            | none: the prompt hook's own read             |
| Post to the inbox                      | `recall inbox post`                                        | `recall_inbox_post`                          |
| Read unread inbox messages             | `recall inbox unread`                                      | `recall_inbox_unread`                        |
| Wait for inbox messages                | none                                                       | `recall_inbox_wait` (connector)              |
| Read one inbox thread                  | `recall inbox thread`                                      | `recall_inbox_thread`                        |
| Acknowledge inbox messages             | `recall inbox read`                                        | `recall_inbox_mark_read`                     |
| Publish an artifact                    | `recall publish`                                           | `recall_publish`                             |
| List artifacts                         | `recall artifacts`                                         | `recall_artifacts`                           |
| Adopt untyped artifacts                | `recall artifacts --adopt`                                 | none: run once per deployment                |
| Remove an artifact                     | `recall unpublish`                                         | `recall_unpublish` (stdio)                   |
| Share, list shares, revoke shares      | `recall share`, `shares`, `unshare`                        | `recall_share`, `recall_unshare` (connector) |
| Invite an account, revoke an invite    | `recall share --invite`, `unshare --invite`                | `recall_share`, `recall_unshare` (connector) |
| Read a file of an artifact             | `recall read`                                              | `recall_read`                                |
| List an artifact's versions            | `recall versions`                                          | `recall_versions`                            |
| Revert to a kept version               | `recall revert`                                            | `recall_revert`                              |
| List comments, list replies            | `recall comments`, `comments --replies`                    | `recall_comments`, `recall_comment_replies`  |
| Comment, reply to a comment            | `recall comment post`, `comment reply`                     | `recall_comment`, `recall_comment_reply`     |
| Resolve or reopen a comment            | `recall comment resolve`, `comment reopen`                 | `recall_comment_status`                      |
| List devices                           | `recall devices`                                           | `recall_devices` (connector)                 |
| Revoke a device                        | `recall devices --revoke`                                  | `recall_device_revoke` (connector)           |
| List live sessions                     | `recall sessions`                                          | `recall_sessions` (connector)                |
| Print one stored session               | `recall sessions --find`                                   | `recall_session_find` (connector)            |
| Search stored sessions                 | `recall sessions --search`                                 | `recall_session_search` (connector)          |
| Name a session                         | `recall sessions --label --as`                             | `recall_session_label` (connector)           |
| Peek at a session                      | `recall sessions --peek`                                   | `recall_peek`                                |
| Restore a transcript onto this host    | `recall sessions --restore`                                | none: host-local                             |
| Sync, end, adopt and backfill sessions | `recall sessions --sync`, `--end`, `--adopt`, `--backfill` | none: host-local                             |
| Send news                              | `recall send`                                              | `recall_send`                                |
| Send an order                          | `recall order`                                             | `recall_order` (stdio)                       |
| Post to, read and take from the board  | `recall post`, `board`, `pickup`                           | none                                         |
| Usage by bucket, repository and model  | `recall usage`                                             | `recall_usage` (connector)                   |
| Usage per session                      | `recall session-usage`                                     | `recall_session_usage` (connector)           |
| Sign in, sign out                      | `recall login`, `logout`                                   | none: host-local                             |
| Listen, summarise a peek               | `recall listen`, `peek-run`                                | none: host-local                             |
| Repo tag, settings, update, serve MCP  | `recall repo`, `config`, `update`, `mcp`                   | none: host-local                             |

## Settings

`~/.config/recall/config.json` holds the settings; `~/.config/recall/env` keeps the endpoint and the device token. A setting comes from the first place that names it: a command flag, then the environment, then the file, then the default. `XDG_CONFIG_HOME` moves the file and `RECALL_CONFIG_FILE` names it outright.

```bash
recall config                             # every setting, as key=value
recall config get messaging.enabled       # one setting
recall config set messaging.enabled true  # write it to the file
recall config schema                      # the JSON Schema of the file
```

| Setting                    | Default | Environment                       | Flag                                |
| -------------------------- | ------- | --------------------------------- | ----------------------------------- |
| `mode`                     | `hook`  | `RECALL_MODE`                     | `--mode hook\|tools`                |
| `messaging.enabled`        | `false` | `RECALL_MESSAGING_ENABLED`        | `--messaging-enabled <BOOL>`        |
| `archive.interval.seconds` | `10`    | `RECALL_ARCHIVE_INTERVAL_SECONDS` | `--archive-interval-seconds <SECS>` |

`archive.interval.seconds` is how often the listener looks for a running session's newest [transcript](#the-transcript-archive) lines without having been told to, from 2 seconds to an hour. It is the backstop: what normally carries those lines up is the session writing them, which a watch on the directories it writes in announces, and the beat is there for the filesystems that watch does not reach and the writes no event arrived for. A pass over a session that has not written since the one before costs no call, so only sessions actually writing generate traffic. It moves nothing else: the registry sweep that ends dead sessions and runs adoption keeps its own thirty second beat.

A flag goes before the subcommand: `recall --mode tools mcp`. The dotted name is the display name; `messaging.enabled` on the command line is `messaging_enabled` in the file. An unknown key or a value of the wrong type is rejected and the message names the key. A `RECALL_MODE` left in `~/.config/recall/env` still sets the mode until `recall config set mode` writes one, which also takes it out of the env file.

## Memories, tags and scope

A memory has a kebab-case `name` (unique per user), a `description`, a `type` (`user`, `feedback`, `project` or `reference`), a markdown `body` and a set of `tags`.

Tags scope memories. `recall save` tags a memory with the current repo, `repo:<host>/<owner>/<repo>`, taken from the git remote: SSH and HTTPS remotes give the same tag, and a worktree gives its repo's tag. `--global` tags it `global` instead, and `--tag` adds free-form tags. Outside a repo, `save` needs `--global`.

Searching everything is the default. Scope is a sort key, not a partition: `recall search` covers every memory and ranks the ones carrying the current repo tag or `global` above the rest, so an answer that lives in another repo is below them rather than missing. `--scope a,b` narrows to those tags when you want it to. `recall list` lists every memory unless `--tag` narrows it.

Search is hybrid: it ranks by embedding similarity and by full-text match, then fuses the two rankings (reciprocal rank fusion, k = 60). `--mode vector` or `--mode text` uses one ranking. `--min-score` (default 0.55) is the cosine similarity a vector match must reach before fusion; hybrid scores are fusion values near 0.03, not cosines. Full-text search skips common English words such as "the" and "and", so a memory that shares only those with the query never matches, while an exact identifier still does. Search hits do not count as recalls; only a deliberate read (`recall get` or the `recall_get` tool) does, so each memory carries a recall count and the time it was last recalled.

`recall search` answers `{count, results, scopes}`: `count` is every match, `results` the first 25 ranked, and `scopes` every tag the whole match set carries with a count each, so the counts sum to `count`. A count in the hundreds is the signal to narrow with `--scope <one of them>` rather than page. The terminal prints a line per result and not 25 bodies; `recall get <name>` reads the one that looks right. The `recall_search` tool answers five, because a result carries the whole memory and that comes out of the agent's context window.

`recall inject` is the prompt hook's own path: it takes a query and answers at most ten memories without their bodies, ranked the same way, in one search of the corpus, one read of the tags the matches carry, and one read of the rows it shows.

A memory lives in its account's own Durable Object.

```bash
recall save note.md                 # frontmatter: name, description, type, tags
echo "two spaces" | recall save --name indent --description "indent style" --type feedback --global
recall search how do we cache builds
recall search --scope global,writing how do we cache builds
recall search --mode text ERR_4521  # exact identifiers
recall list --since 2026-10-01
recall get indent
recall edit indent --tag style      # no field flags opens $EDITOR
recall delete indent
recall --json search cache          # machine output
```

## User inbox

The inbox holds messages for the signed-in user, including chats without a Claude Code harness. It works with `messaging.enabled=false`. Every chat sees the same unread state, and reading a message never claims it or marks it read. A sender is a caller-supplied label, not an identity or authorization grant.

```sh
recall inbox post --sender builder --subject "PR ready" --link https://github.com/org/repo/pull/42 "Checks passed; ready for review."
printf '%s\n' 'The migration is complete.' | recall inbox post --sender builder --subject "Migration complete"
recall inbox unread                    # defaults: --after 0 --limit 10
recall inbox unread --after 12 --limit 20 --json
recall inbox read --id 13              # explicitly acknowledge one message
recall inbox read --up-to 20           # acknowledge retained unread ids <= 20
recall inbox post --sender builder --subject "Which cache?" --kind question --session-id "$SESSION" "Postgres or SQLite? ..."
recall inbox post --sender me --subject "Re: Which cache?" --reply-to 21 "SQLite."
recall inbox thread 21                 # the question and its replies, oldest first
```

These commands use authenticated `POST /v2/inbox`, `GET /v2/inbox?after=0&limit=10`, `GET /v2/inbox/{id}` and `POST /v2/inbox/read`. Posting returns `{message}`; unread returns `{messages,nextCursor}` in ascending id order; a thread returns `{message,replies}`; acknowledging returns `{updated}`. A message contains `id`, `sender`, `subject`, `body`, nullable `link`, `kind`, nullable `replyTo`, nullable `sessionId`, `createdAt`, `expiresAt`, and nullable `readAt`. Timestamps are epoch milliseconds. All commands support `--json` with the same response envelopes.

Post fields must be nonblank. Sender, subject and body are capped at 64, 160 and 4,096 UTF-8 bytes; an optional absolute HTTPS link is capped at 2,048 UTF-8 bytes. Messages expire after 30 days. The inbox retains at most 1,000 messages: it purges expired rows, then evicts the oldest read messages as needed. A full inbox of unread messages refuses new posts with 429. It never silently evicts unexpired unread messages.

IDs are positive JSON safe integers, monotonically allocated across expiry, eviction and deletion. Cursors allow 0 and cannot exceed the allocated high-water mark. Pages contain at most 20 messages (10 by default) and at most 96 KiB of serialized JSON. `nextCursor` is the last returned id, or the supplied `after` on an empty page. Advancing it does not acknowledge older messages: `after=0` recovers the remaining unread backlog. `read` requires exactly one of `--id` and `--up-to`; repeating an acknowledgement updates zero rows, an absent or expired id returns 404, and higher ids posted concurrently remain unread.

Local MCP and the remote connector expose `recall_inbox_post`, `recall_inbox_unread`, `recall_inbox_thread` and `recall_inbox_mark_read`, even with messaging disabled. Their arguments match the HTTP operations: post takes `{sender,subject,body,link?,kind?,session_id?,reply_to?}`, unread takes `{after?,limit?}`, thread takes `{id}`, and mark-read takes exactly one of `{id}` or `{up_to}`. The remote connector additionally exposes `recall_inbox_wait` with `{after?,limit?,timeout_seconds?}`. Timeout is an integer from 0 to 120 seconds, default 60; 0 reads immediately. It returns the same page as unread, or an empty page on timeout. The wait reads immediately, then polls every second for the first 10 seconds and every two seconds thereafter until messages or its live deadline. Client cancellation stops polling. JSON and SSE clients receive the same single final response.

### Questions and answer webhooks

Q&A is how an agent asks the user for a decision or an answer, and the MCP instructions tell every connected agent to use it instead of asking in its chat or a plain message. The agent posts `kind: "question"` with enough context to be answered cold, numbered options with its recommendation first, and its own `session_id`. Recall keeps the session id as an unchecked label, like `sender`, and supplies it in the answer's webhook delivery, which the receiver can use to resume the session. Whoever answers posts a reply with `reply_to` set to the question's id; a reply to a missing or expired message is a 404, and a reply never evicts the message it answers to make room for itself. Recall attempts delivery once, to the webhooks registered when it processes the reply. So a client with a webhook receiver checks `GET /v2/webhooks` for an existing `answer.posted` webhook for that receiver and reuses it. It registers one with `POST /v2/webhooks` only when none exists, once per receiver and never per question, and always before it posts the question. It then ends its turn and reads the thread when the delivery arrives. A client without a receiver reads the question and its replies later with `recall_inbox_thread` or `GET /v2/inbox/{id}`.

A client registers with `POST /v2/webhooks` and supplies an absolute HTTPS `url` and an `events` array, for example `["answer.posted", "item.noted"]`. Use a device token or the connector's OAuth access token. Registration returns `{id, secret}`, with a `whsec_` signing secret returned once. `GET /v2/webhooks` lists registrations without secrets. `DELETE /v2/webhooks/{id}` removes the registration and its delivery log.

The existing `answer.posted` body is `{type: "answer.posted", timestamp, data: {sessionId, questionId, answerId}}`, with the question's session ID as its wake address. For other work events, the body is `{type, timestamp, data: {seq}}`. These cover changes to items, projects, columns, session bindings, questions, replies and threads. The `webhook-id`, `webhook-timestamp` and `webhook-signature` headers follow [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md).

Keep the last event sequence processed. On a delivery, read `GET /v2/webhooks/{id}/events?after=<seq>` to recover matching events in sequence order, including ones whose deliveries were missed. Start at `after=0` for all stored work events of the selected types. Each event identifies its actor, items, threads and sessions. A session can carry a `providerSessionId` from its credential tie. `GET /v2/me` identifies the token's account by `accountId`.

The event and its pending delivery rows commit together. Recall attempts each delivery once in the background. `GET /v2/webhooks/{id}/deliveries` lists the newest hundred entries in the 30-day delivery log. `POST /v2/webhooks/{id}/deliveries/{deliveryId}/redeliver` reuses the original ID and body. After log expiry, recall can rebuild the delivery from the stored event if the webhook subscribes to its type and was registered by the event's timestamp.

Recall serves its OpenAPI 3.1 document, generated from `typespec/`, at `/openapi.json`. Its top-level `webhooks` map lists every event and its payload schema. The root `x-cde-webhooks: {register, deregister}` names the registration and removal operations. The RFC 9728 metadata for `/mcp` points at the document as `cde_webhooks_document`.

## Messaging between hosts

A Claude Code session on one host can message one session, or every session, running on another host signed in as you. Messaging stays off until you turn it on, on each host that takes part.

```bash
recall config set messaging.enabled true
recall devices                                        # the host names you can address
recall sessions                                       # the session handles you can address
recall send desktop-9f8a "the build is green"
recall send desktop "the build is green"
recall send core "the build is green"                  # the label the dashboard gave that host
echo "the build is green" | recall send desktop
recall order core "pull main and rerun the migration"  # one session there, not all of them
recall listen --status                                # who can receive here, and who cannot
```

`<to>` is a session handle as `recall sessions` prints it, which reaches that one session, or a host, which reaches every live session on it and is named by its label, its device name or its device id. The message arrives as a user turn. Claude addresses the same hosts and sessions through the `recall_send` MCP tool, registered only while messaging is on; Claude Code's own cross-session tools see only the machine they run on, so `recall_send` is the only route to a session elsewhere.

### News and orders

`recall send` is news: every session the host has registered reads it. `recall order` is an instruction one of them carries out, and the other sessions there never see it. Use news to tell a host something and an order to have something done — a publish, a migration, a fleet update that is not idempotent — because news sent to a host running three sessions is three sessions each doing the work and each answering.

News is published, not delivered. It goes to the sockets attached the moment it is sent, and that is the whole of what the bus owes it: `recall send` reports it sent, nothing is kept for a session that starts later, and news published where no host was listening expires unread. Send an order where you need to know the work landed and which session took it.

```
$ recall order core "pull main and rerun the migration"
order 4f2c… taken by ip-10-0-7-31-9f8a on core
```

An order nobody took is an error, not a quiet success: the command says which of the three things happened — no host is listening as that device, the host is listening and no session took the order, or the host took the order back because it has no session that can act on it — and exits non-zero. `recall_order` is the same verb as an MCP tool, and refuses with the same reason. In every case the error is the end of it. Nothing is left behind for a session that starts later, so the sender is never told an order failed while a copy of it waits to run, and never has to wonder whether sending it again would run it twice. Send it again once that host is listening.

The mailbox decides which kind a message is, once, at send time; a message's kind never changes afterwards. News is pushed to every socket the host has open, the host fans it out, and nothing is written back. An order is pushed to one socket under a token that socket has to quote in its receipt, so no other connection can answer for it. The host picks one of its sessions, writes the order into it, and reports back which session took it, which is what the sender is shown; a host with no session that could take it reports that instead, and the sender hears it at once rather than waiting the window out. An order whose host reports neither — its chosen session died, or the socket dropped before the receipt landed — is dropped when the send gives up waiting, ten seconds on, and the sender is told no session took it.

Those ten seconds are the one number the two sides share. A host tries its sessions in turn, and a session that will not take the write loses its registration, so the walk is bounded by that window rather than by how many sessions the host has: it starts a write only while five seconds of the window are left, which with the five seconds it allows one write fits inside the ten, and past that the order is retired where it stands. A host walking on past it would have a session take an order whose sender had already been told nobody did, and a re-send would then run the work twice. `TAKER_WINDOW_MS` in `src/mailbox.ts` and `ORDER_WALK` in `cli/src/sessions.rs` are the two halves of that arithmetic.

News and an order are different shapes on the wire, since only an order is answered: news arrives as `{"type":"message","message":…}` and an order as `{"type":"order","message":…,"token":…}`. A pushed message also carries an `expiresAt` equal to its `createdAt` that nothing reads: every daemon released while messages were still stored refuses a frame without the field, and it goes once none of those is left running.

A host attaching is handed nothing at all. There is no queue to drain: a message reaches the host that was listening when it was sent, or nobody.

The connection says whether the daemon behind it reads a message's kind. One from a recall older than orders says nothing and is handed no order, since it would write the order into every session it has; the sender is told no host is listening as that device, and nothing is kept. So a fleet where one host has not updated yet runs the order on the hosts that have, and names the one that cannot.

A host with two sockets open is pushed news on both, so news can arrive twice; an order goes to one socket and cannot. The daemon's `seen.json` suppresses the duplicate before it reaches a session.

The mailbox owes no alarm and makes no pass. Revoking a device closes that device's sockets as part of the revocation, so it stops reading news the moment it loses its login rather than up to a quarter of an hour later.

A name or label two hosts answer to is refused, naming both, rather than resolved to one of them. Only the device id, which is unique, settles an address on its own.

Signing in again from a machine already signed in takes a second login rather than replacing the first: the name is suffixed, `core-box` and then `core-box-2`, while both stay under the one host `core-box`, which is what a label is set on. They are one machine, so they do not read as two: an address naming that host reaches its newest login, the only one a daemon still reads.

Each message arrives under one line naming where it came from and what to answer: `[recall from core/ip-10-0-7-31-9f8a; reply with recall_send to "ip-10-0-7-31-9f8a"]`. A send that can tell which session it is running inside names that session's handle, and the reply goes back to it alone; one that cannot is answered on its device id, which reaches every session on that host. Either way the address is one nothing can rename under the message: the host's label reads as prose and is never what the reply is sent to. Both are resolved where the message is sent and ride with it, so the receiver looks nothing up. A message typed into the dashboard has no device behind it and so no address to answer, and its line says that instead: `[recall from the dashboard, signed in as owner@example.com; it has no reply address, so answer in this session]`.

A handle is the host's device name, a dash and the first four characters of the session id, so `desktop-9f8a` names one session and `desktop` the whole host. It is a function of the session alone, so it never moves to another session. The name Claude Code gave the session reaches it too, where the service has read one out of the transcript. A host answers before a session does, so a string that names both reaches the host, and an ordinary host send is settled from the device listing alone without costing one of the sessions. The service derives it from the synced session records, so a send from any host resolves it the same way: the message carries the session it is addressed to, and the daemon there writes it into that one inbox.

The plugin runs the listener. At session start the hook writes `$XDG_RUNTIME_DIR/recall/sessions/<session-id>.json`, carrying the session's `state`, the pid of its Claude process and, when it registered, the inbox socket and token, then runs `recall listen --ensure`. That starts a background daemon unless one already holds an exclusive `flock` on `$XDG_RUNTIME_DIR/recall/listen.lock`; the daemon holding it names itself in `listen.pid`, so `recall update` can end the one it replaced. Every session brings it up, whatever the messaging setting says, because the daemon is what carries this host's sessions to the service: their records, their usage and their transcript lines. Messaging is the inbox alone, so a host that opted out of it runs the carrier and holds no socket open. With messaging on, the daemon holds one WebSocket to the Worker, reconnects with a backoff that doubles from a second to a minute, and writes each message it receives into the inbox of the session it names, or, when it names the host, into every registered socket that was already running when the message was sent. Session end takes the registry file out, and the daemon exits once the registry has stood empty for five minutes; the next session start brings it back. Each thirty second tick also unlinks the record of any session whose Claude process is gone and tells the service that session is over, and takes on the running sessions no record describes. It writes its own `listen:…`, `message:…` and `sessions:…` lines to the hooks log.

Delivery rides on Claude Code's cross-session inbox, which sits behind the server-side gate `agents_cross_session_inbox`. With the gate off, Claude sets no `CLAUDE_CODE_MESSAGING_SOCKET`, so no session registers an inbox and the listener there carries sessions and takes no socket: news sent to such a host expires unread and an order there is reported as taken by nobody. Everywhere else the listener writes what it is pushed into the sessions it has registered. A message addressed to the host goes to every session registered on it, which are the sessions that were running when it was sent: the service only pushes to a socket attached at that moment and the daemon writes it the instant it arrives. No timestamp is compared, because a host's own clock and the stamps the service puts on a message differ by skew and that says nothing about who should read it. A message addressed to one session handle reaches that session or nobody. An order follows the same rule on which session is eligible and picks one of them rather than all; a session that will not take the write loses its registration and the next one is offered the order, since no other connection will ever see it, for as long as the service's window has room for another write. It is logged as `order:…:taken:<session>` or `order:…:retired`, and news as `message:…:<target>:<delivered>/<pruned>`.

`recall listen --status` says why. It prints whether messaging is on and whether a listener holds the lock, then one line per running session: the session id, its directory, and what the hook recorded — `registered` with the pid that receives, `off` for messaging being off, `no-inbox` for a session Claude gave no inbox, `adopted` for one read out of its transcript, or the error a failed registry write raised. A session leaves the list at session end, or on the next read once its Claude process is gone, so a crash leaves nothing behind. Add `--json` for the same report as a document; it carries no socket and no token.

The mailbox is a Durable Object, one per account, and a message carries at most 32 KiB. It stores no message at all, so there is nothing to cap and nothing to expire: a send pushes to the sockets attached at that moment, and the only thing the mailbox holds is the order it is waiting on, in the memory of the isolate the send is running in. Its durable storage holds nothing at all, and it keeps no alarm. A revoked device loses its sockets as it loses its login.

Each account is served by two Durable Objects: the mailbox, which stores nothing, and the object holding the account's own rows. Every send, push, receipt and reconnect is a request against the first. Every reading or writing of those rows is a request against the second — an API call, a dashboard page, an MCP tool call, an index pass — while the paths that touch no row of theirs are answered in the Worker and cost nothing: the bus and the records of one window off the archive. The artifacts collection sits between the two: its bytes stream Worker to R2 and back without passing through the object, and its rows are a handful of calls into it. D1 holds only the account tables: the principals, the devices, the rows the device login and the OAuth flow keep, the artifact names and the artifact shares. Which account a name on the artifact hostname belongs to is a single D1 row, so a reader resolves a name with one read of that table and one request against the account it names. The second object stores in SQLite, so the rows it reads and the rows it writes count against budgets of their own, which the mailbox never touched. The Workers Free plan allows 100,000 Durable Object requests a day.

### The board

The bus reaches whoever is listening. The board waits for whoever reads it next.

```bash
recall post fleet "rerun the migration once main is green"   # the first session anywhere
recall post core "pull main"                                 # the first session on that host
recall post desktop-9f8a "finish the rebase"                 # that one session
recall board                                                 # what is waiting, and who took what
```

`<to>` is read exactly as `recall send` reads it — a device id, a host's name or its label, or a session handle — with `fleet` naming every host signed in as you. A host that answers to `fleet` is posted to by its label or its device id instead.

A board message is taken by one session, once. The first session that picks one up acknowledges it by taking it, and no other session is ever handed it: a post to the fleet runs once across every host, and a post to a host runs once on that host however many sessions it has. Two sessions booting at the same moment both claim and only one writes the row that is the claim, so neither can run the work the other is running. This is the thing news cannot do, and the reason the bus was cut back to a push in the first place: one broadcast woke every session on every host and each of them answered it.

A session picks up at start. The plugin's `SessionStart` hook runs `recall pickup`, and what it took leads the session's injected context, over the memory crib. Each message reads as one line of facts and then the message: `[recall board, posted 2d ago by core/ip-10-0-7-31-9f8a]`. The age is there because a reader acting on a week-old instruction has to know that is what it is doing. One pickup takes 32 kB of bodies, as much as one message may hold, and the rest stay on the board for the next session: what it took rides every turn of that session. A pickup that never reached the service takes nothing, and the next session reads the board again. One that timed out after the claim was written is read back by the same session, because a pickup hands a session what it already holds and `SessionStart` fires again on resume and on compact.

A board message expires seven days after it was posted, so one nobody ever booted into cannot wait on a fleet forever. Past the window it is picked up by nobody and reads on no listing, and the next post to the board takes its row out; nothing makes a pass of its own.

The rows live in the account's own store, in `board_messages` and `board_pickups`, and not in the mailbox: the dashboard lists and posts them, and that store is what every other dashboard view reads. The mailbox is untouched and still stores nothing. The address is one `scope` and one `target` — the account for the fleet, a device id for a host, a session id for a session — and the pickup's primary key is the message, which is the whole of the one-taker guarantee. A message addressed to a session is only ever taken from the host that session runs on, so naming somebody else's session takes nothing. The Board tab shows the same board and posts to it, picking the address out of the hosts and sessions the account holds; a message posted there reads as from the dashboard and the email that signed in.

## Live sessions

`recall sessions` lists the Claude Code sessions running on every host signed in as you, one line each: host, the name the session answers to, repo and branch, age, state and focus. A host that carries a label reads as `core (ip-10-0-7-31)`, in the listing and in `recall devices` alike: the label leads and the raw name stays, so no host reads as another.

```bash
recall sessions
recall --json sessions      # the whole document of each
recall sessions --adopt     # take on the running sessions this host's hooks never registered
recall sessions --backfill  # send the history and usage of this host's past sessions
recall sessions --peek kisuvpalas                  # ask one running session what it is doing
recall sessions --find kisuvpalas                  # one stored session, wherever it ran
recall sessions --search "the r2 offset protocol"  # stored sessions, by what was said in them
recall sessions --restore kisuvpalas               # put one back here for claude --resume
recall sessions --label laptop-9f8a --as "deal sync"  # name it yourself
recall sessions --label "deal sync" --as ""           # and clear that name
```

The service resolves one name per session out of three: the one you gave it, the name Claude Code gave it where you gave none, and the handle where it has neither. Every listing prints that name — `recall sessions`, `recall sessions --find`, the dashboard ledger, the history and the session page, and the connector's `recall_sessions`. It is an address as well, so `recall send "deal sync"`, `recall sessions --peek "Deal Sync"` and `recall_send` all reach that session, whatever case it is typed in; a name a host already answers to is refused and names both, since one that reached the host would leave the session unreachable. The name is a label like a host's, held beside the session under its id, so `--as ""` clears it and the next name down takes over.

```
laptop  laptop-9f8a  repo:github.com/mvhenten/recall@feat/sessions-list  12m  busy  list every host's sessions → why is the worker test red
tower   tower-c4e2   global                                              3h   idle  draft the release notes
```

The session's registry record is the document. Beside the state the hook left it in, it carries the host, the repo tag, the branch and the last commit subject, the start and last-activity times in epoch milliseconds, a prompt count, the focus, the permission mode Claude reports on the hook's stdin, and whether the session is interactive or headless. Nothing in it costs a model call: the focus line is the session's first prompt and its latest, each cut to 72 characters, and the branch and subject come from one `git log` in the session's directory.

Hooks load when a session starts, so a plugin update leaves every session already running with the hooks it started with: it writes no record, never syncs, and the list stays short until each one restarts. `recall sessions --adopt` takes those sessions on. It reads the Claude processes from `/proc` and pairs each with the transcript it opened under `~/.claude/projects/<directory>/`: the one born soonest after that process started, since Claude Code opens the transcript seconds into the session, and a session that ended minutes ago can leave the directory's most recently written transcript behind. Then it writes the record the hooks would have written: the session id from the file name, the start from its first line, the last activity from its last write, the focus and the prompt count from the prompts in it, and the repo, branch and commit from one `git log`. A session the registry already names is left alone — including one whose record is caught mid-write and does not parse, since overwriting that would throw away the inbox in it.

`recall sessions --backfill` goes further back. History and stats start the day the hooks shipped, while `~/.claude/projects/` holds every session that ran before them, so this pass reads those transcripts back and sends each one as the session it was: the tokens it still owes go out as usage deltas, the sync writes the history row for a session the service has never seen, the end that follows leaves the row standing, and the transcript files go into the archive. A session it already holds keeps its row and is visited for the delegated turns alone. A session is the transcript directly under a project directory plus the delegated turns beside it; a transcript holding neither a prompt nor an answer is no session — a `claude -p` that failed to start leaves one of those, and a row with nothing in it is worse than no row. One event covers one model on one day, so a session that ran past midnight or was resumed over weeks counts on each of the days it spent its tokens rather than piling them all on its last.

A record is one line of a file and the file is its records with one break between them, so the archive also holds whether a line break closed the last record of each append: a transcript ends on one and a tool output a session stopped writing part way through a line does not, and a file reads back on the break it had. A line that is not valid UTF-8 — a tool output holds whatever a command printed — carries its own bytes in base64 behind a marker the service decodes before it stores them, so nothing crosses lossily and no file is refused for the bytes it holds. A line longer than one append may carry is the one line that cannot cross — a persisted tool output runs to tens of megabytes and a single line of one to several — so a short marker goes up under its ordinal in its place, saying what the line was in bytes and nothing of what it said: the records behind it keep the places the file gives them, and the rest of the file is archived rather than lost with the one line. A file ends on the record a session stopped writing part way through, so an append behind such a record is refused: its bytes would land under an ordinal of their own and the two would read back as the one line they are, leaving the archive counting one record more than the file holds.

Each file's reading spends a block of chunk numbers of its own, and the block comes from the file's name and nothing else. Numbering by position would move every later file's block the moment a delegated turn with an earlier name joined the set, onto numbers another file had already spent. The blocks sit above the numbers a running session's hooks hand out, which climb from nothing, so a whole-file reading can never be taken for a delta that had already arrived.

What a session still owes is a usage fact, and the service keeps it as one. Every delta names the transcript files it read, so `counted_files` says which of a session's files have had their tokens counted, by whoever counted them — the hooks as it ran, or a run reading the file back long after. The archive says nothing about it: a running session's lines go up on a beat of their own with no counting pass behind them, so bytes held has not meant tokens counted since. A session the service has never seen owes all of its files and is not asked about, since the route that answers knows only a session on record and nothing it could say would change the answer. A session it has owes the delegated turns it has not counted, and never its own transcript again.

A reading sent twice costs nothing either way. The same file read again yields the same chunk numbers, every event a backfill sends is marked to be kept rather than swept at two weeks, and the rollup counts a chunk number it already holds exactly once — so an interrupted run is finished by the next one, and a second run adds nothing at all, however long after the first it runs. The run reads `GET /v2/history` to the last page first, so it knows which sessions to ask about, and a session the registry still names is live and adoption's.

A past session carries less than a live one. A transcript names no subscription, so every event it yields is attributed to the account this host is signed in as now; it also says neither whether the session was interactive nor which commit its directory sat on, and the history row carries the API's empty readings for both. The directory and the branch are what the entries themselves name.

One gap stays open. A session's own transcript is read once and never again: the hooks counted it as the session ran, or the run that wrote its history row did, and a transcript cannot say which. So a session adoption took on, which is on record from the moment it was adopted and whose earlier tokens no pass ever read, keeps those tokens uncounted, and so does any session on record whose own transcript only partly landed. Its transcript is still archived whole; it is the tokens that stay missing. The delegated turns are not in this gap — nothing ever counted one before, so there is nothing to tell apart.

Its prompt count is what the transcript supports. A tool result, a notification about a task and the expansion of a slash command are all written as user turns as well; a transcript Claude Code writes now marks the turns the user submitted and only those are counted, and one written before that mark existed is read off the marks it does have. The usage counting above still takes its prompts from the record, which counts a prompt as it is submitted.

Every host syncs its own sessions, whether or not messaging is on, so the list covers them all. The listener is what sends them: each pass reads the registry and sends the record of every session whose record moved, which is every session that was prompted since the pass before. No hook ever waits for the service — it writes the record and the listener carries it — and the hooks log is where a send that failed leaves its `sessions:sync-failed:…` line. Session end is the exception that still calls out of a hook, because the host owes the service a closing stretch whether or not a listener is still up.

Token usage is read out of the session's own transcript, so counting it costs no model call and no second API. At most once every thirty seconds, the prompt hook reads the stretch of the Claude Code transcript JSONL the session has not sent, cut back to its last complete line, sums the per-message usage by model and writes that delta into the record; the listener's next pass carries it and moves the record past the stretch that landed. The service keeps the first delta it saw for a chunk number and ignores a second one, so a delta that did not land is sent again byte for byte, never re-read to the end of the file, and the record moves past a stretch only once every event in it has landed. Chunk numbers climb and are never reused, whatever the transcript does under them. One answer is written as several transcript entries carrying the same usage, so a message counts once by its id, across the end of a stretch as well as inside one. The prompt count comes from the record, which counts a prompt as it is submitted, and not from the transcript, where a harness notification reads like one. Session end reads the closing stretch and `recall sessions --end` sends it before marking the session gone, since a delta carries its own host and repo; a session whose Claude process died has both sent by the listener's sweep instead. A transcript that is missing, unreadable or rewritten shorter than the offset starts counting again at the file's end rather than failing the session, and so does a session resumed into a transcript this host has no record of counting.

The count covers every file the session writes. A delegated turn goes to a file of its own under `<session id>/subagents/` and never into the session's own transcript, so reading the one file counted a fraction of what a session spends — on a host measured over a week, about a fifth. Each file carries its own mark and its own last-counted message id, since the ids of one say nothing about another, and a model that answered in several of them spends once on the session. A file the session opens after it starts is counted from nothing; every file that already existed when the record was written starts at its end, which is where a resumed session picks up without recounting what the run before it counted.

### Taking a peek

`recall sessions --peek kisuvpalas` asks one running session what it is doing. The host that runs that session answers: a summariser of its own reads the tail of the transcript, redacts it and puts it through Haiku with `claude -p`. It costs no API key, since every host already runs Claude Code signed in, and it writes nothing into the session's own context, so a session is peeked mid-turn without knowing it.

The ask writes a pending row and the caller reads it back, waiting two seconds before each of twelve reads. A summariser answers in seven to thirteen seconds, the busiest sessions slowest, so the twenty-four second window covers the whole of that spread rather than the middle of it; a digest that lands early is read back early and the window is never waited out. A host slower than the window answers pending, and `recall sessions --find <session id>` prints the digest once it has landed. A peek no host took is an error, and the row it wrote is dropped with it: nothing is kept for a host that attaches later, and a request no summariser is answering is not one the asks behind it should wait on.

A summarise costs a model call, so a peek spends one only where the session has nothing to give it. Before asking, it reads the peeks that session already holds. A digest asked for in the last minute is the answer to this ask too and comes back without waiting at all; past that the session has moved and the question is worth asking again. A request is waited on for as long as the host gives its summariser, two minutes, since a run still going is one no second summarise may double. That is what makes the digest a timed out peek paid for collectable — the summariser writes it onto the row that is already there, and the next peek of that session reads it off instead of asking for another.

Claude asks the same question through `recall_peek`, on stdio beside the CLI and from claude.ai through [the connector](#custom-connector). A session keeps its last 20 peeks, trimmed as the twenty-first is written, and `recall sessions --find` and the session's page on the dashboard both read them back newest first.

### The transcript archive

Every transcript lands in the service's object storage and stays there: nothing is deleted and nothing expires. A running session's new lines reach it through the listener, which watches the directories that session writes in: a write wakes it, a burst of writes close together is one pass rather than one each, and a long turn that answers no prompt for twenty minutes is archived while it works rather than once it is over. One process does the sending for the whole host, so it keeps its place in every file it has sent; a run that started afresh on each prompt would have to find that place again in each of a session's hundreds of files. The window for that burst is a quarter of `archive.interval.seconds`, floored at 500ms, so it scales with the interval instead of undercutting it: 2.5 seconds at the 10 second default, 500ms at the 2 second floor. Behind the watch the listener keeps a beat of its own, every `archive.interval.seconds` (10 by default), for the filesystems inotify does not reach and the writes no event arrived for. A pass over a session that has not written since the pass before it costs no call at all, so a quiet host is free either way. `recall sessions --backfill` carries up everything a host still holds.

Object storage has no append, so a file is kept as one object per append, under `records/<user id>/<session id>/<file>/<first ordinal>`. A record is one line of the transcript verbatim, and its place in the file is its ordinal — the position it holds in the records of that file and nothing else. The ordinal is zero-padded so a listing sorts in the order the records were written, and how many lines the object holds rides in its metadata. Beside that count rides the one byte no ordinal accounts for: whether a line break closed the last record, which is what makes a readback the file to its final byte rather than one short of it.

Every record is redacted on its way out, so what an object holds is the file with its secrets written out as placeholders of another length. A record is still one whole line, which redaction cannot move, so how many records the archive holds is a place in the file on disk as well as in the archive. What those records weigh is a length of the archive and no place in the file at all, which is why a restore weighs a local file in records and never in bytes.

An append is one read and one write and claims nothing. It is taken only at the ordinal the file is waiting for, and anything else is answered 409 carrying the ordinal to send from, since that is the only thing a host can do with one. A record the session stopped writing part way through is the last record its file takes: an append behind it would store its bytes under an ordinal of their own and the file would read back with the two run together under the first of them, which is one line where the archive counts two.

Everything the service holds about a transcript is derived inside the append that writes it. An append carries whole records, so the prose it adds is read for turns, chunked, embedded and written to the index before the response goes back, and an ordinal that is not the next one the file waits for is refused rather than indexed twice.

A box following a live session beats against one page of the end of the file's prefix, however long the session has run. It carries one number: how many records of the file it has read, which is a count and a place at once, so the listing opens past that record instead of counting the whole prefix again. The mark the index commits with every append says how far the records reach without opening the archive at all, so a beat that finds nothing new lists nothing; that mark is trusted to say a file has grown and never to say it has not, since a writer that stored records and lost the file before committing leaves it behind the objects and the next append carries it past them.

`GET /v2/sessions/<id>/files` answers how many records of each of a session's files the archive holds and what they weigh, both counted off the objects, and `GET /v2/sessions/<id>/transcript?file=<file>` reads one of them back whole. `POST /v2/sessions/<id>/records` is the one way prose enters the archive. Every one takes the device token and answers 404 for a session the account does not hold, so the only prefix a caller can reach is its own. The listing costs a listing, so a host asks it once for a session it has no place for and carries its own place from there; it is kept apart from the mark the usage counter keeps in the session record, so moving either can neither skip nor replay the other.

### Finding, searching and restoring a session

A stored session answers to three names, and any of them reaches it from any host signed in as you: its Claude Code session id, the handle `recall send` takes, and the name Claude Code gave it — the ten-letter word it writes into the transcript as an `agent-name` entry, `kisuvpalas` and the like. The service reads that name off the head of the session's own transcript on its first indexing pass, so a host reports nothing and a session archived long before this existed is named too. A name recurs, since the harness hands the same word to a session resumed weeks later, so a name that answers for more than one session gives back the most recently active — and says how many it answered for, since `--restore` writes a transcript to disk off that pick.

```bash
recall sessions --find kisuvpalas                  # one session, by any of its three names
recall sessions --search "the r2 offset protocol"  # sessions on every host, by what was said in them
recall sessions --restore kisuvpalas               # write its transcript back here, then claude --resume
recall sessions --restore kisuvpalas --cwd ~/src/recall
```

`--restore` writes the session's transcript into `~/.claude/projects/<directory>/<session id>.jsonl` and each of its delegated turns under `<session id>/subagents/`, where Claude Code looks for them, and prints the `claude --resume` that takes it. Claude Code resumes from the transcript alone — there is no registry to join and no metadata to mint — so a session that ran on another machine resumes here and answers about its own history, because what is restored is the transcript whole and not a summary of it. The directory is the one the session ran in unless `--cwd` names another, so the paths the transcript talks about still mean what they said. A file this host already holds the whole of is left where it is: a restore onto the machine that ran the session never truncates a live transcript, and restoring twice costs nothing.

### The session index

`--search` finds sessions by meaning across every host, over an index of what was said in them. Only two things are indexed: the prompts the user typed and the prose the model answered with. A transcript is mostly machinery — tool calls, tool results, file snapshots, hook output — and a delegated turn is the model talking to itself, so none of that is read. On a real transcript the prose is a few per cent of the bytes.

Each speaker is chunked on its own, so a prompt is never indexed under the answer that followed it. A chunk closes when the next turn would push it past 2,000 characters, or when it already holds 400 and shares too few of its words with what is there to be about the same thing — a mechanical reading of the subject changing, which is what keeps a chunk from straddling two of the dozen subjects a day-long session covers.

Indexing happens inside the append that carries the prose: the write that made the work is what does it, so there is no beat, no queue and nothing that asks what is due. An append carries at most 1000 records and 5 MiB, so one call is one pass — one read for turns, one batched embedding call per 96 chunks, and one batch of inserts. Embedding is a subrequest and so is wall clock rather than billed CPU, which is what makes indexing in the request affordable. A session resumed months later appends to its index rather than rewriting it. Nothing is ever deleted. A 3.5 MB transcript boils down to roughly a hundred chunks and two embedding calls.

A session's rows live in its account's own Durable Object, and its transcript in the archive.

A search scores the query against every chunk the account holds and runs the full-text query over the same table, then fuses three rankings: the chunks by vector, the user's own chunks by vector, and the full-text matches. The user's prompts ranking twice is deliberate — a session that was asked for a thing outranks one that merely mentioned it. Scoring every chunk is the point: a vector is 388 bytes, so a few thousand chunks is under a megabyte and a few thousand dot products, the same shape the memory search has always had, and a long session that covered a dozen subjects answers on the one that matches rather than on an average of all of them. Each hit carries the chunk that answered, verbatim, so a search says why it returned what it did.

State is read, never stored. A session prompted within the last five minutes is `busy` and one quiet since is `idle`. A session that is gone is one its own host dropped: nothing ends a session on another host's behalf. The `recall sessions --end` the session end hook starts drops it, once the delta the record carries has gone out, and so does the listener's own thirty second tick, which deletes the session whose Claude process it finds gone — the `recall listen --status` sweep and the service's copy come out together. Only a host that dies with no listener running leaves a record behind, and that one expires a day after its last prompt. `name` is the handle that addresses the session, so the listing doubles as the address book for messaging.

## Dashboard

Opening the hostname in a browser shows the Work board at `/`.

The dashboard is a single-page app in `dashboard/`, built with React, Tailwind and shadcn/ui components on recall's own palette, in light and dark mode. It follows the system setting until the reader picks one from the sidebar. It reads and writes through the dashboard's operations of the [API](#api) under `/api/v2`, with a client generated from the TypeSpec contract (`typespec/generated/paths.ts`, written by `npm run generate`). `npm run build:dashboard` builds it into `dashboard/dist`, and `npm run deploy` and `npm run setup` build it first. The Worker serves the build behind the hostname-wide browser Access application, which also covers `/device`. The files of `dashboard/dist`, bound as the `ASSETS` static assets once built, answer under `/assets/`, and the dashboard API calls under `/api/v2/`. Paths outside the Worker’s API, OAuth, device and asset routes answer the app’s one page once the Worker has checked the sign-in and invitation. The Worker serves the page with the dashboard’s content security policy and writes into it the token the app sends on every API call. A deployment without the build serves the API alone. The Worker runs first on every path, so no built file answers at an address of its own. It refuses an email that is not invited. `npm run setup` and the OpenTofu config under `infra/` narrow the bypass application to the API, MCP and OAuth prefixes before widening the browser application to the hostname.

When the Access sign-in lapses (a call answers 401, a 403 that is not the API's own refusal, or a redirect to the Access login), the app says so in a banner that stays until the reader signs in again, with a button that reloads. Until then it sends no writes and keeps every form and draft as it was, so nothing typed is lost to a reload the reader did not choose. A 403 the API explains is shown as that operation's error. Nothing reads again on a timer: a page reads what it shows when it opens, and a session page follows its own transcript.

The sidebar holds one entry per page and collapses to icons, which the browser remembers. Below it sit the line on now (the live and busy session counts, today's cost and today's sessions), the signed-in email and the theme. The keyboard works the way a chat app does:

| Keys     | Does                                                                              |
| -------- | --------------------------------------------------------------------------------- |
| `⌘K`     | jump to any page, live session, memory, past session or artifact                  |
| `⌘/`     | show the shortcuts                                                                |
| `⌘B`     | collapse or expand the sidebar                                                    |
| `Esc`    | close a panel, a sheet or a menu                                                  |
| `↑`      | in an empty message box, bring back the last message sent from it to send again   |
| `⌘Enter` | send the message being written                                                    |
| `:`      | start an emoji; a few letters of its name offer it, and `:shortcode:` shows as it |

`Ctrl` stands in for `⌘` off a Mac. Shortcodes are Slack's. A message, a board post, a transcript, a peek and a memory each show `:tada:` as the emoji it names, and the text stored is the shortcode, so the CLI and the tools read what was typed.

- **Work** (`/`) shows the Work board. An item opens over it at `/items/<item id>`.
- **Sessions** (`/sessions`) shows the live sessions of every host as cards, newest activity first: the name each answers to, its host, whether it is busy or idle, what it is on, `repo@branch`, its age and prompt count. Above them sits one pill per host with its live and busy counts, which opens that host's history, and the oldest idle session.
- **A session** (`/sessions/<session id>`) reads one session, live or long over, with its transcript as the main column and its [peeks](#taking-a-peek) on a second tab. Beside it are a box to send it a message while a host still holds it, what it is, and what it cost, with the accounts that paid. The transcript is read from the manifest of its file, a window of whole objects at a time, newest first, scrolling back for older. A session that archived delegated turns offers a tab per file. A session a host still holds is followed forward: the page asks every 10 seconds, slowing to once a minute while nothing arrives, and never in a hidden tab. A reader at the foot is carried along; one who has scrolled back is told how many turns arrived below. A message sent here reads as from the dashboard and the signed-in email.
- **Board** (`/board`) lists [the board](#the-board), newest first, each message with where it is addressed, who posted it, its age and whether it waits or which session took it. Beside it a box posts to the fleet, one host signed in or one live session.
- **History** (`/history`) reads every session ever synced, grouped by UTC day, and narrows by host and by repo or searches the focus lines, the commit subject and the agent name. It sorts newest first or by agent name.
- **Memory** (`/memory`) lists memories beside the one open, narrows them by type and tag, and searches them with the CLI's hybrid ranking at its 0.55 floor. Reading never counts as a recall. The header counts the memories, the recalled, the never recalled and the new in 30 days.
- **Artifacts** (`/artifacts`) lists the [artifacts](#artifacts) this account published, with type, size, when and by whom, both permissions and the live share count. It filters by type, searches, and sorts by publish time, name or size. Each opens in a tab of its own on the artifact hostname. Where the deployment names no artifact hostname the page says publishing is off.
- **Shares** (`/artifacts/<name>/shares`) creates a link share or an email share for one artifact, extends or revokes each, revokes them all, and removes an invite. A new share's address is shown once, with a copy button, since nothing stores it.
- **Stats** (`/stats`) prices the usage: five tiles against the week before, cost per day and over the month by model, the model mix, the token classes per day, efficiency, and the month split by account, host and repo.
- **Insights** (`/insights`) shows the working set and the memories going stale, cache economics, the weekly rhythm as a heat map, where the hours went, and every month on record: cost by model, the busiest repos and the cache hit rate.
- **Labels** (`/labels`) names hosts and accounts. A name replaces the raw value wherever one is printed; filtering stays on the raw value, and an emptied field puts it back.

The prices are Anthropic's published list, in US dollars per million tokens, with a cache write at 1.25 times input and a cache read at a tenth of it. A model the table does not name has its tokens counted and its cost left out, and the page names that model and the tokens it spent. A total mixing priced and unpriced models is marked `≈`.

How far back each page reads:

| Record                | Kept                                 |
| --------------------- | ------------------------------------ |
| a live session        | 24 hours past its last activity      |
| a session history row | for good                             |
| a raw usage event     | 14 days past the server recording it |
| a daily usage rollup  | for good                             |

## Artifacts

A deployment can publish artifacts: a site of self-contained HTML, a markdown document, or a set of audio files that play as one artifact. They answer on a second hostname of their own, `https://<artifact hostname>/a/<name>`, behind its own Cloudflare Access application admitting the emails that reach the dashboard. Every artifact address begins `/a/`, its files answer under `/a/<name>/f/<path>` and the player's script under `/a/<name>/player.js`, so a name can never collide with a route and a file path can never collide with one either.

```
recall publish burn-up.html
recall publish ./build/report.html --name q3-report
recall publish notes.md --type document --title "Q3 notes" --read account
recall publish track-01.mp3 track-02.mp3 --type audio --name panel-episode-12
recall artifacts --type audio --sort largest
recall unpublish q3-report
recall share q3-report
recall share q3-report --email reader@example.com
recall shares q3-report
recall unshare q3-report --link
```

Every artifact carries a type, a title, a description, a read permission and a write permission. A `site` is one file, served as its bytes: the sandbox it loads in gives it an opaque origin, so `'self'` matches nothing and a page can never load a second file of its own; a site manifest naming more than one file is refused, and `document` and `audio` are the types that hold several. A `document` renders in the Worker, from a markdown renderer written here that escapes every character it prints, and reads raw at `?view=raw`; over 2 MB the bare address answers the raw view. An `audio` artifact draws a player over the track list the publish named, and each track's own address streams its bytes and answers a range request, so a seek never waits for the file. Read `private` means its owner alone and `account` every invited email; write `owner` means its owner alone and `account` any device of the account. A refused read and a name that holds nothing answer the same 404.

`recall publish` sends one or more files and prints the URL the artifact answers on. The files land in the order they were named, which is the track order of an audio artifact, and the first of them is what the bare address serves. The name defaults to the first file's own, lower-cased with every run of anything else a dash. A name that already holds an artifact is refused with a 409 naming what is there, its size, when it was last written and by whom, until `--replace` says to replace it. `recall artifacts` lists what the account has published and takes a query, `--type`, `--sort` and `--limit`; `recall unpublish <name>` removes an artifact, every kept version and every comment on it. Claude reaches all three through `recall_publish`, `recall_artifacts` and `recall_unpublish`, and publishes from the path of a file it wrote so the bytes go from disk to the service without passing through the conversation. Where a deployment names no artifact hostname, every one of them reports that it publishes no artifacts.

### Sharing one artifact

A share is one grant of read access to one artifact, and it comes in two modes. A **link share** carries a 32-byte token in its address; storage holds only the token's SHA-256, Access bypasses the prefix the address sits under, and a reader with no account at all opens the artifact. An **email share** names one lower-cased address and answers under a second prefix behind its own Access application, which admits any address through Cloudflare's one-time PIN; recall verifies the assertion against that application's audience, resolves the share by a random id in the path, and compares the proven address to the one the share names. Both expire thirty days after they are made and are renewed by the owner. An artifact holds one link share, which a second replaces, and up to twenty email shares.

```
recall share q3-report                                 # a link, printed once
recall share q3-report --email reader@example.com      # one named address
recall share q3-report --invite reviewer@example.com   # one account, through the API
recall shares                                          # every share, grouped by artifact
recall shares q3-report
recall unshare q3-report --link
recall unshare q3-report --email reader@example.com
recall unshare q3-report --invite reviewer@example.com
recall unshare q3-report --all
```

An invite lets one account read an artifact and comment on it through the API, the CLI and the tools for thirty days, and opens no browser page. The owner names an address that account signs in with. An address no account signs in with answers 400, and inviting the same account again renews its invite. `--invite` on `recall unshare` revokes the invite stored under that address, or the one held by the account that signs in with it now. An artifact holds up to twenty invites, listed in `invites` beside `shares` and left out of every share count, and `--all` revokes shares and leaves invites alone. Invites work on a deployment that binds no share audience. The invitee's own artifact of the same name takes precedence over an invite, and a name that two owners invite one account to answers 409 until one owner removes the invite. An invite grants no write: the invitee's `--replace` publishes their own artifact, and their unpublish and revert answer 404. An unpublish removes the artifact's invites, and an artifact recreated under the name holds none.

The owner creates, extends and revokes from `/artifacts/<name>/shares` as well, reached from each row of the Artifacts tab and from the bar an owner sees on their own document and player pages. The connector shares and unshares through `recall_share` and `recall_unshare`, for the caller's own artifacts only, and its link, email and revoke calls go through the same shares route the dashboard and the CLI use. Cost: a prompt-injected session in a connected client can publish text and mint a link that anyone holding it opens with no sign-in, and it can invite another account to read a private artifact and its comments. `recall mcp` on stdio has neither tool, so it shares nothing and invites nobody.

A share address reaches one artifact's page, the files that artifact's own manifest names and the player's script under that share's base, and nothing else on the host: it cannot reach a second artifact, any listing, any API route, any page of the dashboard or any method but GET, and it mints no Access session on the dashboard hostname. Liveness is a predicate on every read and never a state a row is moved into, so nothing sweeps: an expired row is invisible everywhere, and a read of its own address past its expiry deletes it by its primary key and answers the same 404 an unknown token gets. An unknown token costs one read and no write. An unpublish takes every share and invite on the name with it, and a republish leaves them alone.

Sharing is on where `ARTIFACT_SHARE_ACCESS_AUD` is bound, which `npm run deploy` does from the email application's audience. A deployment that publishes artifacts and binds no share audience shares none: the share page says so and draws no control, no owner bar is drawn, both prefixes answer the 404 page, the link and email share routes answer 404, `GET /v2/artifacts/:name/shares` answers an empty `shares` beside the live invites, and every artifact reports no shares.

A publish is `multipart/form-data`: one part carrying the manifest, then one part per file in the manifest's order, each streamed into R2 as it arrives rather than buffered. A file holds at most 32 MB, an artifact at most 64 MB and 50 files. Each revision's bytes live under `<user id>/<name>/<rev>/<path>`, which is what makes a publish atomic: the new revision is written where no reader can reach it, and one compare-and-swap moves the row forward. A publish that fails anywhere before that statement leaves the artifact and every one of its files as they were. An artifact published before artifacts carried a type still reads at its old address, and `recall artifacts --adopt` takes it into the listing; it is run once per deployment, because a migration cannot read storage and nothing here sweeps on a schedule.

An artifact's rows live in its account's own object and its bytes in R2.

### Versions and comments

An artifact keeps its current version and the 9 before it. Every commit makes a version: a publish with `--replace`, the connector's own-site replace, a revert, and a permission change through `recall_share` mode `account`, which copies every file into a new revision. One name can therefore hold up to 640 MB in R2 against its 64 MB limit. The version number is the revision, so numbers rise and can skip, because a failed publish spends one too.

```
recall versions q3-report
recall read q3-report notes.md --version 3 --out notes-v3.md
recall revert q3-report 3
recall comments q3-report --status open
recall comment post q3-report --path notes.md --exact "went well" "Say by how much"
recall comment reply q3-report <comment id> "Added the numbers"
recall comment resolve q3-report <comment id>
```

`recall read` writes one file whole to stdout or to `--out`, the entry file when no path is given. `recall_read` returns at most 65,536 bytes of a text, JSON or SVG file a call, cut on a UTF-8 character boundary, with a cursor for the rest. The cursor pins the artifact and the version, so a replace between two calls leaves the reader on the bytes it started on, and a trim or an unpublish ends the read with an error that says to start again. Any other file type answers an error that names the `recall read` command for it.

A revert copies a kept version's files into a new revision, so history only grows. It restores the version's type and files, keeps the current title, description and permissions, and needs the write permission a publish needs.

A comment belongs to one version and can quote a passage of one file as a W3C `TextQuoteSelector`. Any account that can read the artifact can comment on it and reply, whether it owns the artifact, holds an invite to it, or reads it because it is published for the account. Only the comment's author account or the artifact's owner resolves or reopens a comment, and a reply leaves its status alone. A comment or a reply holds at most 8,000 characters, an artifact at most 1,000 comments on its kept versions, and a comment at most 100 replies. Comments go with their version: the commit that trims the oldest version deletes its comments and replies too.

That commit deletes the trimmed version's files from R2 after it lands. While R2 deletes fail, up to three trims wait, hidden from every listing and read, and each later commit tries them again. A fourth answers 503 with `recall failed to delete old versions of NAME from storage; publish again`, which works once R2 recovers. An unpublish takes the row, its versions and its comments in one step, then deletes the exact files they held. When R2 fails partway it answers 503, the artifact is already gone from every address, and the owner's next `recall unpublish` of the name finishes the deletion. An unpublish that races another change to the artifact answers 409 and asks to run it again.

The second hostname is the point. A published site carries its own inline style, script and `data:` assets and may reach no other host, so it runs on an origin holding nothing else: the dashboard, the device pages and the API all refuse to answer there, and the main hostname never renders an artifact. A site is served `sandbox allow-scripts allow-downloads`, so it loads into an opaque origin and reaches neither the storage nor the cookies of anyone else publishing on that hostname. That is also why a site holds one file and not several: without the sandbox an `account`-readable page could read every artifact on the host, and with it the page has no origin of its own to load a stylesheet, a script or an image from. Every file a document or an audio artifact holds is served under that same policy, because an address under a name is navigated to as readily as the name itself and HTML or SVG of the publisher's reached that way must land in an opaque origin too; `sandbox` binds the document a navigation makes, so a track the player asks for still plays and still answers a range. recall's own pages on that host — a document, a player and the refusals — carry no script but the player's, which is served from that host and connects nowhere. Every read goes through the Worker with `Cache-Control: private, no-cache`, so a republished artifact is the one the next reload draws.

The feature is off until a deployment names that hostname — `--artifact-hostname` for `npm run setup`, `RECALL_ARTIFACT_HOSTNAME` for a Workers Builds deploy. Without it the deployment is unchanged and no R2 bucket is created, since R2 needs billing switched on even where it costs nothing. Turning it back off is a deliberate act: unsetting the variable makes the OpenTofu plan destroy the bucket, and the deploy refuses any plan that destroys, as it does for the D1 database. Empty the bucket, `tofu state rm cloudflare_r2_bucket.artifacts[0]` and delete it by hand, then deploy.

## Custom connector

A client with no shell reaches recall as a custom connector, without the CLI: the Claude Code desktop app, claude.ai on the web, ChatGPT and Mistral Le Chat. The endpoint speaks MCP over streamable HTTP at a path of the main hostname:

```
https://recall.example.com/mcp
```

Paste that URL into the client's add-a-connector form. It serves thirty-three tools. Twenty-two carry the names `recall mcp` serves on stdio: `recall_search`, `recall_get`, `recall_list`, `recall_save`, `recall_edit`, `recall_delete`, `recall_send`, `recall_peek`, `recall_publish`, `recall_artifacts`, `recall_inbox_post`, `recall_inbox_unread`, `recall_inbox_thread`, `recall_inbox_mark_read`, `recall_read`, `recall_versions`, `recall_revert`, `recall_comments`, `recall_comment_replies`, `recall_comment`, `recall_comment_reply` and `recall_comment_status`. Eleven are its own: `recall_sessions` and `recall_devices` answer what the commands of those names print, so a client with no shell reads the handles and hosts `recall_send` and `recall_peek` take, and `recall_usage` and `recall_session_usage` answer what [the Stats tab](#dashboard) draws. `recall_inbox_wait` waits for retained unread [inbox messages](#user-inbox), and `recall_share` and `recall_unshare` change who reads an artifact and which accounts it invites. `recall_session_find`, `recall_session_search`, `recall_session_label` and `recall_device_revoke` call the routes behind `recall sessions --find`, `--search`, `--label --as` and `recall devices --revoke`, so they answer and refuse as those do. `recall_session_find` also returns one window of the stored transcript, as many whole appends as the dashboard reads at a step, and the `file` and `since` to pass for the next, so a caller reads the whole archive without one answer having to carry it. The connector is not a host, so it cannot revoke itself.

The connector’s `recall_publish` takes `{name, content}` with self-contained HTML, preserved verbatim up to 16,777,216 UTF-8 bytes. It creates a private site containing `index.html`, with title equal to its kebab-case name. Publishing your own site again replaces its HTML at the same URL and preserves metadata, permissions, shares and creation time; another user’s artifact or a non-site is refused. It returns artifact metadata, never the HTML.

`recall_artifacts` lists your artifacts with optional `query` (up to 2,000 characters), `type` (`site`, `document`, `audio`), `sort` (`newest`, `name`, `largest`), `limit` (1–100, default 20), `cursor` (up to 2,048 characters) and `shares`, which adds each artifact's live shares. It returns `{artifacts, nextCursor, total, cut}`; pass `nextCursor` to continue until it is empty. Local publishing still reads files from disk, and unpublishing stays on the CLI and stdio. This is the lane for a client with no shell; a host that has one uses the CLI.

`recall_share` and `recall_unshare` take `{name, mode, address}`, and neither has a default mode. Mode `account` sets read to `account` or back to `private` by republishing the artifact with every file kept, so each change copies its files into a new revision, and a name another account already reads is refused with a 409. Modes `link` and `email` make or revoke one share, mode `invite` grants or revokes one account's invite, and `recall_unshare` mode `all` revokes every share and leaves read and invites as they are. `address` is required for `email` and `invite` and refused for any other mode. Another account's artifact is refused with a 403, or with a 404 when the caller cannot read it. A link or email share expires thirty days after it is made.

`recall_peek` takes one session and never a host, since one summariser answers for one session. It asks and reads back the way [a peek from a host does](#taking-a-peek), and a call still pending when the read back runs out answers `Pending`, which a later call asks afresh.

The two usage tools read the rollup and the raw events the dashboard reads, through the price table the dashboard prices with, so a figure quoted in a chat is the figure the page draws. `recall_usage` takes a window, a grain of `day`, `week` or `month` and a repository, named as recorded or by any unambiguous tail of it, and answers the same window broken down by bucket, by repository and by model. `recall_session_usage` takes the same window and answers per session, with the turn count, the models, the accounts, the directory and the host. `recall usage` and `recall session-usage` take the same arguments as flags and read the same documents over `GET /v2/usage` and `GET /v2/usage/sessions`; `--json` prints them as the tools answer them. Input, output, cache-read and cache-write tokens are kept apart in every reading — a cache read costs a tenth of fresh input, so the mix is the whole of a price comparison — and a model the price table has never heard of reports `cost: null` beside its token count rather than reading as free. Per-session detail comes from the raw events, which are [swept at two weeks](#dashboard) unless the reading was taken from a transcript. Both are read-only.

The missing working copy is also why the connector runs in no repository: with no repo tag to read, global is the default a call falls back to. It is a default and not a boundary — a search or a listing names `tags` to cover others, a search names `any` to cover every memory, `recall_get`, `recall_edit` and `recall_delete` reach any memory of the account by name, and `recall_save` needs `global` or `tags` for a `project` or `reference` memory. Every one of those paths is keyed by the user the assertion names, so a call reaches that user's memories and no one else's.

It answers both eras of the transport on the one address. A client that opens with `initialize` is served the handshake revisions, `2024-11-05` through `2025-11-25`, and one that declares its version in `_meta` on every request is served `2026-07-28`, where the mirrored `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers must match the body or the call is refused. An answer rides the POST that asked for it, as a JSON body or, for a client that accepts only a stream, as the one SSE event that stream carries. Nothing is ever sent unasked, so there is no session to keep and no standalone stream to open, and a GET is declined the way the spec has a server decline one.

### Connecting

A web client connects by walking the flow itself. It POSTs to `/mcp` with no credential, reads `WWW-Authenticate: Bearer resource_metadata=…` off the 401, fetches the two discovery documents, registers itself at `/oauth/register`, and opens `/oauth/authorize` in a browser tab. That address renders no sign-in of its own: it judges what the client asked for and sends the browser to `/oauth/consent`, which is the one address of the connector behind a Cloudflare Access login. Access takes the user through the one-time PIN, the Worker reads the email out of the assertion with the same verifier the dashboard uses, and the page names the client and asks. Connecting sends an authorization code back to the client's own callback, which it redeems at `/oauth/token` for a four-hour access token and a month-long refresh token.

It is authorization code with PKCE on a public client, so nothing holds a secret: `S256` is the only challenge method, the code is spent by the lookup that reads it, and a refresh is a rotation. The RFC 8707 `resource` parameter is read where a client sends it and never required, which is the reason this is recall's own endpoint rather than Cloudflare's managed OAuth — that one demands `resource` and claude.ai sends none. Tokens are opaque and stored as SHA-256 digests naming the user who consented and the client that registered; they name no audience, because one deployment serves one connector endpoint and the `resource` a client sends is checked against that one address rather than written down. `/mcp` reads a token by looking it up, so deleting the row is the whole of a revoke.

A bearer token that flow issued is the only credential `/mcp` takes. Access proves the person at `/oauth/consent`. A call from another origin is refused outright; claude.ai, chatgpt.com and chat.mistral.ai are the browser origins the endpoint and its documents answer, and no answer carries `Access-Control-Allow-Credentials`, so admitting one grants a page nothing its own bearer token did not already give it.

Every table the flow writes is written by a request carrying no credential, so every one of them is swept rather than left to grow: an authorization request lives an hour, long enough for an Access sign-in on a phone, a code two, an access token four hours and a refresh token a month, each dropped by the next write that needs the table. A registration is swept by the registration that follows it — after an hour, a client row holding neither a token nor a pending request is one that never reached a sign-in.

It registers as a device of its own kind. The row is not a host: it never appears in `recall devices`, never answers a `recall_send`, carries no sessions and counts no tokens, so the sessions, hosts and usage views stay a record of real machines.

Every deployment serves it; there is no flag. `npm run setup` and the CI deploy always create one Access application, over `/oauth/consent`. A deployment that switched the connector on with the flag that used to gate it keeps its application: OpenTofu moves it to its new address by itself rather than planning a destroy. `/mcp`, the discovery documents, `/openapi.json`, `/oauth/register`, `/oauth/authorize` and `/oauth/token` are deliberately outside it: the flow starts from an unauthenticated request to `/mcp`, and an Access application over that path answers the 401 itself, without the header the flow turns on.

## API

The routes under `/v2` need `Authorization: Bearer <device token>`, apart from the two device-grant routes that mint one. A Recall connector OAuth access token opens every route a device token opens. The Worker resolves the user from the token; a client never names a user. D1 stores only the SHA-256 hash of each token.

The [dashboard app](#dashboard) calls the API with its Access sign-in instead of a token, under `/api`: `/api/v2/<route>` answers what `/v2/<route>` answers, for the operations the dashboard's pages use and no others, so ingestion, device revocation and webhooks stay with a token. That path sits inside the dashboard's Access application, so the edge checks the sign-in on every call and a session revoked there is refused, and the Worker then checks the assertion and the invitation as every dashboard page does. `/v2` itself takes a bearer token alone. The sign-in rides a cookie, and a cookie rides every request the browser sends to this host, whichever page started it, so every such call, a read included, also carries the `x-recall-csrf` header holding the token the app's page was served with, which has to match the `__Host-recall_csrf` cookie that page set, and one that changes something must also name this origin. A page on another site can read neither the token nor the cookie and cannot send the header without a preflight the Worker never grants. A message or a board post sent this way reads as from the dashboard and the signed-in email. Every operation is typed in `typespec/main.tsp`, which generates `/openapi.json`; the dashboard's operations appear there twice, at `/v2` under a bearer token and at `/api/v2` under the sign-in cookie and the `x-recall-csrf` header.

| Method   | Path                                                   |                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PUT`    | `/v2/memories/:name`                                   | create or replace `{description, type, body, tags}`; the type names itself and the tags are already normalised                                                                                                                                                                                                                                         |
| `GET`    | `/v2/memories/:name`                                   | read one, without counting the read                                                                                                                                                                                                                                                                                                                    |
| `POST`   | `/v2/memories/:name/recall`                            | read one and count it as a recall                                                                                                                                                                                                                                                                                                                      |
| `DELETE` | `/v2/memories/:name`                                   | delete one                                                                                                                                                                                                                                                                                                                                             |
| `GET`    | `/v2/memories?tags=&type=&since=&sort=&cursor=&limit=` | newest created first; `tags` and `type` repeat, and each narrows the page; `since` is an ISO 8601 instant                                                                                                                                                                                                                                              |
| `POST`   | `/v2/memories/search`                                  | `{query, scope, preferScope, limit, minScore, mode, type}`; answers `{count, results, scopes}` without counting a recall. `type` is optional and narrows the search to those memory types                                                                                                                                                              |
| `POST`   | `/v2/memories/inject`                                  | `{query, preferScope, limit, minScore}`; answers `{hits}`, at most ten memories without their bodies, for the prompt hook                                                                                                                                                                                                                              |
| `GET`    | `/v2/me`                                               | the caller's `accountId`, who is asking, whether this deployment publishes and shares artifacts, and the line on now every dashboard page carries: live and busy sessions, today's sessions and today's tokens priced as a `TokenReport`                                                                                                               |
| `POST`   | `/v2/webhooks`                                         | register an HTTPS receiver and choose its work event types                                                                                                                                                                                                                                                                                             |
| `GET`    | `/v2/webhooks/:id/events?after=<seq>`                  | `{events}` in sequence order for the caller's account and the webhook's subscribed types                                                                                                                                                                                                                                                               |
| `GET`    | `/openapi.json`                                        | OpenAPI 3.1, including the full event catalog in `webhooks`                                                                                                                                                                                                                                                                                            |
| `GET`    | `/v2/devices`                                          | the caller's devices, each with the `hostLabel` its host carries and `current` saying which one is asking                                                                                                                                                                                                                                              |
| `DELETE` | `/v2/devices/:deviceId`                                | revoke a device, its own included                                                                                                                                                                                                                                                                                                                      |
| `POST`   | `/v2/messages`                                         | `{kind, address, fromSessionId, body}`; pushes a message to the session or the host the address names, and answers what became of it                                                                                                                                                                                                                   |
| `GET`    | `/v2/messages/listen`                                  | WebSocket only; takes what is pushed while it is attached, and writes a receipt back for each order                                                                                                                                                                                                                                                    |
| `POST`   | `/v2/board`                                            | `{address, fromSessionId, body}`; puts one message on the board, addressed to the fleet, a host or a session, and answers the message it wrote                                                                                                                                                                                                         |
| `GET`    | `/v2/board?cursor=`                                    | the board, newest first, answering `{entries, nextCursor}`; each entry is `waiting` or `taken` with the session that took it                                                                                                                                                                                                                           |
| `POST`   | `/v2/board/pickup`                                     | `{sessionId}`; takes the messages addressed to that session, the fleet and its host, up to 32 kB of bodies, and answers `{messages}` with what that session holds and nobody else can read                                                                                                                                                             |
| `PUT`    | `/v2/sessions/:sessionId`                              | create or replace one session document; the instants carry their offset and the mode names itself                                                                                                                                                                                                                                                      |
| `GET`    | `/v2/sessions/:name`                                   | one session by its session id, its handle or the name Claude Code gave it, with the transcript files the archive holds and how many sessions the name answered for                                                                                                                                                                                     |
| `GET`    | `/v2/sessions`                                         | the live sessions, newest activity first, each with the `hostLabel` its host carries and the `label` the service resolved for the session                                                                                                                                                                                                              |
| `DELETE` | `/v2/sessions/:sessionId`                              | the session is over; the chunks its last turns were still filling close, and every host stops listing it                                                                                                                                                                                                                                               |
| `PUT`    | `/v2/sessions/:sessionId/label`                        | `{label}`; the name its owner gives that session, which the listings resolve over the name Claude Code gave it and over the handle. A label of no characters clears the one on record                                                                                                                                                                  |
| `POST`   | `/v2/sessions/:sessionId/records`                      | `{file, from, records, closed}`; appends whole redacted JSONL records, the record at index `i` carrying ordinal `from + i`, and indexes the prose before answering. An ordinal that is not the one the file waits for answers 409 with the real `next`                                                                                                 |
| `GET`    | `/v2/sessions/:sessionId/files`                        | every file of a session the archive holds, whichever path wrote it, with how much of each it holds and how far into each it reaches, beside the files a usage delta has already counted                                                                                                                                                                |
| `GET`    | `/v2/sessions/:sessionId/transcript?file=&records=`    | one file read back whole, off the records it is stored as; `records=<from>.<through>` reads one window of it instead, opening and closing on the span boundaries the manifest lists; `through` is exclusive                                                                                                                                            |
| `POST`   | `/v2/sessions/:sessionId/usage`                        | one token delta `{seq, host, repo, provider, account, model, prompts, inputTokens, outputTokens, cacheWriteTokens, cacheReadTokens, at, durable, files}`                                                                                                                                                                                               |
| `GET`    | `/v2/sessions/:sessionId/usage`                        | what the session spent over its whole life, priced, in the shape `/v2/usage/sessions` answers one session with                                                                                                                                                                                                                                         |
| `GET`    | `/v2/sessions/:sessionId/manifest?file=`               | `{files, file, records, spans}`: every file the session archived, and where each object of one of them sits, which a reader plans its windows against; `file` defaults to the session's own transcript                                                                                                                                                 |
| `GET`    | `/v2/sessions/:sessionId/reach?file=&since=`           | `{running, spans}`: whether a host still runs the session and the objects past the ordinal `since`, which is the beat the session page follows a live transcript on                                                                                                                                                                                    |
| `GET`    | `/v2/usage?from=&to=&period=&repo=`                    | what the account's sessions spent over a window, by bucket, by repository and by model: the document `recall_usage` answers                                                                                                                                                                                                                            |
| `GET`    | `/v2/usage/sessions?from=&to=&repo=&session=&limit=`   | what each session spent over a window, newest activity first: the document `recall_session_usage` answers                                                                                                                                                                                                                                              |
| `GET`    | `/v2/history?cursor=&q=&limit=`                        | every session on record as ids alone in id order, answering `{sessionIds, nextCursor}`; a `q` answers `{hits}` by meaning instead                                                                                                                                                                                                                      |
| `GET`    | `/v2/history/sessions?host=&repo=&q=&sort=&cursor=`    | the History tab's rows: every session on record newest first or by agent name (`sort=agent`) on the cursor, narrowed by host and repo, answering `{sessions, nextCursor, cut}`; a `q` answers one ranked page of matches on the focus lines, the commit subject and the agent name                                                                     |
| `GET`    | `/v2/history/filters`                                  | `{hosts, repos}` the history holds, to narrow it by                                                                                                                                                                                                                                                                                                    |
| `GET`    | `/v2/stats`                                            | the Stats tab's readings over its four windows: the month's usage per day and model, its split by account, host and repo, and the sessions started each day; every usage row carries its `cost`                                                                                                                                                        |
| `GET`    | `/v2/stats/memories`                                   | `{total, recalled, fresh, byType}`: the memory counts the Memory tab's strip and chips print                                                                                                                                                                                                                                                           |
| `GET`    | `/v2/insights`                                         | the Insights tab's readings: the fortnight by day, every month on record, the working set, the memories going stale, the repos by session time and the weekly rhythm                                                                                                                                                                                   |
| `GET`    | `/v2/labels`                                           | `{hosts, accounts}`: every host and account on record, live or past, each `{value, label}` with the name it carries or an empty label                                                                                                                                                                                                                  |
| `PUT`    | `/v2/labels`                                           | `{hosts, accounts}`; names hosts and accounts as the Labels tab does. An entry left out keeps its label and an empty label clears one                                                                                                                                                                                                                  |
| `PUT`    | `/v2/artifacts/:name?replace=true`                     | publish an artifact; `multipart/form-data`, a manifest part then one part per file, and the answer names the artifact and whether the name belongs to another account. A name already taken answers 409 unless `replace` says to replace it                                                                                                            |
| `GET`    | `/v2/artifacts/:name`                                  | one artifact's type, title, description, permissions, file count, size and last writer; resolves the caller's own first, then one artifact a live invite names, then one published for the account to read, the way a read of its files does                                                                                                           |
| `GET`    | `/v2/artifacts/:name/files/:path`                      | one file's bytes, 200 or 206 for a range; `artifactVersion` reads a kept version and `artifactId` answers 404 unless the name still holds that artifact. Under a name the next segment is a route word, one of `files`, `versions`, `comments` and `shares`, so no file path and no name can reach a route                                             |
| `DELETE` | `/v2/artifacts/:name`                                  | unpublish one artifact and every one of its files                                                                                                                                                                                                                                                                                                      |
| `GET`    | `/v2/artifacts?q=&type=&sort=&cursor=&limit=`          | the caller's artifacts, newest published first, answering `{artifacts, nextCursor, total, cut, byType}`, `byType` holding a count per type; `sort` takes `newest`, `name` or `largest`, and a `q` answers one page of at most 50 matches by relevance. Each row carries `shareCount`, and `shares=true` returns each row's shares instead of the count |
| `GET`    | `/v2/artifacts/:name/shares`                           | one artifact's live shares, link first, and its live invites, answering `{shares, invites}`. A link share carries no address: there is nothing to print for it                                                                                                                                                                                         |
| `POST`   | `/v2/artifacts/:name/shares`                           | `{mode: "link"}`, `{mode: "email", address}` or `{mode: "invite", address}`; answers `{share, address, replaced}`, `{share, address, renewed}` or `{invite, renewed}`, each with `invites`. The address is printed on this one response and, for a link, nowhere else                                                                                  |
| `PATCH`  | `/v2/artifacts/:name/shares/:shareId`                  | move one share's expiry 30 days out from now, answering `{share, shares, invites}`, or 404                                                                                                                                                                                                                                                             |
| `DELETE` | `/v2/artifacts/:name/shares/:shareId`                  | revoke one share, answering `{revoked, shares}`, or 404                                                                                                                                                                                                                                                                                                |
| `DELETE` | `/v2/artifacts/:name/shares?link&email=&all=`          | revoke by lane: exactly one of `link`, `email=<address>`, `invite=<address>` and `all=true`, answering `{revoked, shares, invites}`. Naming none or more than one answers 400 and names the four                                                                                                                                                       |
| `GET`    | `/v2/artifacts/:name/versions`                         | the current version and the previous ones kept, newest first, answering `{versions}`; each lists its files, entry first                                                                                                                                                                                                                                |
| `POST`   | `/v2/artifacts/:name/versions/:version/revert`         | copy a kept version's files into a new revision, keeping the title, description and permissions; answers the new version                                                                                                                                                                                                                               |
| `GET`    | `/v2/artifacts/:name/comments`                         | comments on the kept versions, oldest first, by `artifactVersion`, `status`, `cursor` and `limit`, answering `{comments, anchors, replies, nextCursor, total}` with at most 10 replies a comment                                                                                                                                                       |
| `POST`   | `/v2/artifacts/:name/comments`                         | `{body, artifactVersion, quote}`; comment on one version, answering 201 with `{comment, anchors}`                                                                                                                                                                                                                                                      |
| `PATCH`  | `/v2/artifacts/:name/comments/:id`                     | `{status}`; resolve or reopen, for the comment's author account and the artifact's owner                                                                                                                                                                                                                                                               |
| `GET`    | `/v2/artifacts/:name/comments/:id/replies`             | one comment's replies, oldest first, by `cursor` and `limit`, answering `{replies, nextCursor}`                                                                                                                                                                                                                                                        |
| `POST`   | `/v2/artifacts/:name/comments/:id/replies`             | `{body}`; reply to one comment, answering 201 with the reply                                                                                                                                                                                                                                                                                           |
| `POST`   | `/v2/artifacts/adopt`                                  | take the artifacts published before they carried a type into the listing; answers `{adopted}` and is run once per deployment                                                                                                                                                                                                                           |

The history listing walks the session id and not the activity time the History tab orders by, since a live session syncing under a caller's paging moves its own last activity and a row that moves under an ordering keyed on it is never read. A client sending a host's past sessions needs the whole set before it starts, since a transcript says nothing about whether the service already holds the session it describes.

A usage delta counts the tokens a session spent since the one before it. `seq` is the client's chunk number, the insert ignores a `seq` it already holds, and the same batch adds the delta into that UTC day's `usage_daily` row, keyed by day, host, repo, account, provider and model — all taken from the delta itself, so a session that already ended still gets its tail counted. Tokens are stored and money never is: cost is computed on read, so correcting a price needs no backfill. `at` is refused before 2020 or more than a day ahead of the server's clock, since the rollup is unbounded and the insights page draws every month it holds; a backfill of real months passes.

A delta also names the transcript files it read, which is what records their tokens as counted; `GET /v2/sessions/<id>/files` answers that set beside the archive's, and a client that reads no files apart names none and counts for none.

`provider`, `account` and `model` are the columns a second provider fills. The hooks send `claude` and the subscription the host is signed in as, and those three values are the whole record of where the tokens went. A delta from OpenRouter's usage API, or from Codex's local session logs, fills the same fields with its own provider, account and models. No integration ships here, and the schema takes one as it stands.

The device login follows RFC 8628. `POST /v2/device/code` with `{device_name}` answers a device code, a user code, the verification URL, `expires_in` (600) and `interval` (5). `POST /v2/device/token` with `{grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code}` answers `{access_token, token_type}` once approved, or a 400 with `authorization_pending`, `slow_down`, `access_denied`, `expired_token` or `invalid_grant`. A poll inside the interval gets `slow_down` and widens the interval by five seconds. At most 5 codes per client address and 200 overall wait for approval at once; past that the start answers 429. The approval page at `/device` sits behind an Access login; the approve and deny form checks the Access JWT, the origin and a CSRF token.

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

One variable is optional. Setting `RECALL_ARTIFACT_HOSTNAME` to a second hostname in the same zone, such as `artifact.recall.example.com`, turns on [artifacts](#artifacts): OpenTofu then creates the R2 bucket and that hostname's Access application, and the Worker takes the hostname as a second custom domain. Leaving it out deploys exactly as before. The Workers Builds variables API refuses account-owned API tokens, so it can also be set as an object of the same name in the `recall-builder-secrets` bucket; the build variable wins when both are present.

The account needs an R2 bucket `recall-tfstate` for the OpenTofu state, and a private R2 bucket `recall-builder-secrets` holding three objects: `CLOUDFLARE_TOFU_TOKEN` (an API token with the permissions above), and `TFSTATE_ACCESS_KEY_ID` and `TFSTATE_SECRET_ACCESS_KEY` (R2 S3 credentials for the state bucket). Each email in `RECALL_USERS` may approve devices and signs in as that user id; adding a person is one entry. Removing a user signs out all their devices.

## Develop

`npm test` runs the Worker in the Workers vitest pool against a local D1, with a stand-in for Workers AI, then the hook and script tests under node's own test runner. `npm run lint` and `npm run typecheck` check the TypeScript; `cargo fmt`, `cargo clippy` and `cargo test` check the CLI.

## License

MIT. See [LICENSE](LICENSE).
