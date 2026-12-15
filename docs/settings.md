# Settings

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

`archive.interval.seconds` is how often the listener looks for a running session's newest [transcript](sessions.md#the-transcript-archive) lines without having been told to, from 2 seconds to an hour. It is the backstop: what normally carries those lines up is the session writing them, which a watch on the directories it writes in announces, and the beat is there for the filesystems that watch does not reach and the writes no event arrived for. A pass over a session that has not written since the one before costs no call, so only sessions actually writing generate traffic. It moves nothing else: the registry sweep that ends dead sessions and runs adoption keeps its own thirty second beat.

A flag goes before the subcommand: `recall --mode tools mcp`. The dotted name is the display name; `messaging.enabled` on the command line is `messaging_enabled` in the file. An unknown key or a value of the wrong type is rejected and the message names the key. A `RECALL_MODE` left in `~/.config/recall/env` still sets the mode until `recall config set mode` writes one, which also takes it out of the env file.
