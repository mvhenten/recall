# The Claude Code plugin

In Claude Code:

```
/plugin marketplace add mvhenten/recall
/plugin install recall@recall
```

The plugin is five hooks and registers no MCP server: a Claude Code session has a shell, so it reaches recall through the CLI. A client with no shell and no working copy, such as the desktop app or the browser, uses [the connector](connector.md#custom-connector) instead. The hooks need `node` 22 or later and find `recall` on `PATH` or in `~/.cargo/bin`.

- Before a `Write` to an auto-memory file, it saves the content to recall under the file name as a kebab-case slug (`agent_dispatch.md` becomes `agent-dispatch`) and blocks the write, so the local memory folder stops growing. When the save fails or takes over 5 seconds, the write goes ahead locally as a fallback and a message shows the first error line. An `Edit` or `MultiEdit` to a memory file is blocked with a pointer to `recall edit <name>`, and any write to `MEMORY.md` is blocked because recall finds memories by search, not by index.
- After a `Write` or `Edit` to an auto-memory file, it runs `recall save` under the same slug. `user` and `feedback` memories are saved as global; `project` and `reference` memories get the repo tag of the session's directory, or `global` outside a repo. When the save fails, a message says the memory was saved locally but not synced.
- On each prompt of three words or more that is not a slash command, it runs `recall inject` and adds the top five memories to the prompt as context, descriptions only. The search ranks the current repo's and `global` memories first. When recall fails, a one-line `recall unavailable: …` message shows and the prompt goes through unchanged.
- On every prompt, it rewrites the moving half of the session's record: focus, prompt count, last activity, branch, last commit and permission mode, and counts the usage the transcript has grown, at most one reading every thirty seconds. The listener carries both to the service, so no prompt waits on a call.
- At session start, it adds a short block: recall is the memory across sessions, the CLI commands that reach it, and the session directory's repo tag (or "global only"). In `tools` mode it first adds the longer memory instructions. When `recall` is missing, it adds an install hint instead.

Every hook run appends one line to `${XDG_STATE_HOME:-~/.local/state}/recall/hooks.log`: time, session id, outcome and duration. Prompts, focus lines and memory bodies are never logged.

## Modes

The plugin works in one of two modes, set per host with `recall config set mode hook|tools` and stored in `~/.config/recall/config.json`.

- `hook` (the default) leaves Claude Code's built-in auto-memory on as a backstop, and the redirect hook blocks each memory file write and saves it to recall instead.
- `tools` replaces auto-memory with recall. Turn auto-memory off yourself too, since a plugin cannot change your settings: add `"autoMemoryEnabled": false` to `~/.claude/settings.json`, or set `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`.

Both modes add matching memories to each prompt.

## MCP over stdio

`recall mcp` serves the operations as MCP tools for a harness that speaks MCP and has no shell of its own. The tool names and schemas are defined in `src/tools.ts` and `cli/src/mcp.rs`; the table below maps each operation to its CLI command and its tool where one exists. `recall_send`, `recall_order` and `recall_peek` are registered while messaging is on. They tag like the CLI, from the directory the harness runs in. A failure comes back as a tool error with the CLI's message, such as `run recall login`. Register it where you want it; the Claude Code plugin does not.

Tag a memory `standard` to make it a standing instruction. The MCP initialize result tells the model to load up to 100 `standard` memories with one `recall_list` call before its first reply and to follow them. The tag is the only convention, and you decide which memories carry it.

## CLI and MCP side by side

One row per operation. "stdio" is `recall mcp`; "connector" is [the custom connector](connector.md#custom-connector); a tool with neither note is on both. "Host-local" is a command that reads or writes this host's own disk or processes, which a remote MCP client has none of, so it has no tool on purpose.

| Operation                              | CLI                                                        | MCP                                          |
| -------------------------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| Search memories                        | `recall search`                                            | `recall_search`                              |
| Read one memory                        | `recall get`                                               | `recall_get`                                 |
| List memories                          | `recall list`                                              | `recall_list`                                |
| Save a memory                          | `recall save`                                              | `recall_save`                                |
| Change a memory                        | `recall edit`                                              | `recall_edit`                                |
| Delete a memory                        | `recall delete`                                            | `recall_delete`                              |
| Memories for a prompt                  | `recall inject`                                            | none: the prompt hook's own read             |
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
| Usage by bucket, repository and model  | `recall usage`                                             | `recall_usage` (connector)                   |
| Usage per session                      | `recall session-usage`                                     | `recall_session_usage` (connector)           |
| Sign in, sign out                      | `recall login`, `logout`                                   | none: host-local                             |
| Listen, summarise a peek               | `recall listen`, `peek-run`                                | none: host-local                             |
| Repo tag, settings, update, serve MCP  | `recall repo`, `config`, `update`, `mcp`                   | none: host-local                             |
