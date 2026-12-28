# Live sessions

`recall sessions` lists the Claude Code sessions running on every host signed in as you, one line each: host, the name the session answers to, repo and branch, age, state and focus. A host that carries a label reads as `core (ip-10-0-7-31)`.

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

The service resolves one name per session out of three: the one you gave it, the name Claude Code gave it, and the handle where it has neither. Every listing prints that name, and it is an address as well: `recall send "deal sync"`, `recall sessions --peek "Deal Sync"` and `recall_send` all reach that session, whatever case it is typed in. A name a host already answers to is refused and names both. `--as ""` clears a name.

```
laptop  laptop-9f8a  repo:github.com/mvhenten/recall@feat/sessions-list  12m  busy  list every host's sessions → why is the worker test red
tower   tower-c4e2   global                                              3h   idle  draft the release notes
```

A session prompted within the last five minutes is `busy`; one quiet since is `idle`. A session is over when its own host says so: `recall sessions --end` sends the closing stretch and marks it over, and so does the listener's thirty second sweep. A record left by a dead host expires a day after its last prompt.

Hooks load when a session starts, so a plugin update leaves running sessions with the hooks they started with. `recall sessions --adopt` takes those on. `recall sessions --backfill` reads back the transcripts under `~/.claude/projects/` from before the hooks shipped and sends each as the session it was: history row, usage deltas and archive. Every host syncs its own sessions through its listener, whether or not messaging is on.

## Taking a peek

`recall sessions --peek kisuvpalas` asks one running session what it is doing. The host that runs it reads the tail of the transcript, redacts it and summarises it with `claude -p`. It costs no API key and writes nothing into the session's own context.

A peek answers at once and never waits for the digest. A first ask answers pending, and the host takes about fifteen seconds to write the digest. Ask again to read it. While a peek is pending, the answer also carries the newest digest on record and the time it was asked for, so the answer to the first ask is there however late you ask again. A digest asked for in the last minute answers the next ask, and an ask within two minutes of a pending one starts no second summary. A peek no host took is an error.

Claude asks the same question through `recall_peek`, on stdio beside the CLI and from claude.ai through [the connector](connector.md#custom-connector). A session keeps its last 20 peeks, and `recall sessions --find` and the session's page on the dashboard read them back newest first.

## The transcript archive

Every transcript lands in the service's object storage and stays there: nothing is deleted and nothing expires. A running session's new lines reach it through the listener, which watches the directories the session writes in. Records are redacted on the way out, so what the archive holds is the file with its secrets written out as placeholders. An append is accepted only at the ordinal the file is waiting for; anything else answers 409 carrying the ordinal to send from.

```
GET /v2/sessions/<id>/files                        # how many records of each file the archive holds
GET /v2/sessions/<id>/transcript?file=<file>        # one file read back whole
POST /v2/sessions/<id>/records                      # the one way prose enters the archive
```

Every one takes the device token and answers 404 for a session the account does not hold.

## Finding, searching and restoring a session

A stored session answers to three names, and any of them reaches it from any host signed in as you: its Claude Code session id, the handle `recall send` takes, and the name Claude Code gave it, a ten-letter word such as `kisuvpalas`. A name that answers for more than one session gives back the most recently active and says how many it answered for.

```bash
recall sessions --find kisuvpalas                  # one session, by any of its three names
recall sessions --search "the r2 offset protocol"  # sessions on every host, by what was said in them
recall sessions --restore kisuvpalas               # write its transcript back here, then claude --resume
recall sessions --restore kisuvpalas --cwd ~/src/recall
```

`--restore` writes the session's transcript into `~/.claude/projects/<directory>/<session id>.jsonl` and its delegated turns under `<session id>/subagents/`, then prints the `claude --resume` that takes it. The directory is the one the session ran in unless `--cwd` names another. A file this host already holds whole is left where it is.

`--search` finds sessions by meaning across every host. Only the prompts the user typed and the prose the model answered with are indexed. A search fuses vector and full-text rankings, and each hit carries the chunk that answered, verbatim.
