# Artifacts

A deployment can publish four types of artifact. Prose, notes, specs and reports are a document: markdown recall renders and readers comment on. A designed or interactive page is a site: HTML with its own stylesheets, scripts, fonts and images, each a separate file. Recorded tracks are audio, played as one artifact. Episodes added over time are a podcast. Artifacts answer on a second hostname of their own, `https://<artifact hostname>/a/<name>`, behind its own Cloudflare Access application. Every artifact address begins `/a/`, its files answer under `/a/<name>/f/<path>`, and `?view=files` lists each file's path, size, type and link.

```
recall publish burn-up.html
recall publish ./build/report.html --name q3-report
recall publish ./holiday-mockup
recall publish notes.md --type document --title "Q3 notes" --read account
recall publish track-01.mp3 track-02.mp3 --type audio --name panel-episode-12
recall publish episode-04.mp3 --name blueprint-podcast --append
recall artifacts --type audio --sort largest
recall unpublish q3-report
recall share q3-report
recall share q3-report --email reader@example.com
recall shares q3-report
recall unshare q3-report --link
```

Every artifact carries a type, a title, a description, a read permission and a write permission, and holds up to 200 files and 64 MB. A file path is segments joined by `/`, up to 512 UTF-8 bytes, with no leading `/`, no empty, `.` or `..` segment and no control character. Read `private` means its owner alone and `account` every invited email; write `owner` means its owner alone and `account` any device of the account. A refused read and a name that holds nothing answer the same 404.

`recall publish` sends one or more files and prints the URL the artifact answers on. The files land in the order they were named, which is the track order of an audio artifact, and the first is what the bare address serves. A single directory publishes every file under it at its path relative to the directory, dotfiles skipped, entry first: `index.html` for a site and `index.md` for a document. The name defaults to the first file's or the directory's own, lower-cased with every run of anything else a dash. A name that already holds an artifact is refused with a 409 until `--replace` says to replace it. `--append` adds the named files as new episodes of a podcast in one new version, taking type, title, description and permissions from the podcast unless a flag names them; past 200 episodes or with an episode over 32 MB it answers 413. A publish that loses a race answers 409, and sending the same request again adds the episodes. `recall unpublish <name>` removes an artifact, every kept version and every comment on it. Where a deployment names no artifact hostname, every one of these reports that it publishes no artifacts.

A site serves its entry file at its bare address and every other file at its own path, so a page loads its assets by relative reference. A document renders from markdown and reads raw at `?view=raw`; over 2 MB the bare address answers the raw view. Audio and podcast draw a player over the track list; each track's own address streams its bytes and answers a range request, and each row carries a Download link whose `?download=1` answers as an attachment. A site's manifest can name `formOrigins`, up to 10 https origins its forms may post to; every publish states the list, so a publish that leaves it out clears it.

A published site runs on the second hostname in a sandboxed opaque origin: the dashboard, the device pages and the API refuse to answer there, and a site's script reaches no storage and no cookies. Without that isolation, an `account`-readable page could read every artifact on the host.

## Sharing one artifact

A share is one grant of read access to one artifact, in two modes. A link share carries a 32-byte token in its address; storage holds only the token's SHA-256, and a reader with no account at all opens the artifact. An email share names one lower-cased address and answers under a second prefix behind its own Access application, which admits any address through Cloudflare's one-time PIN. Both expire thirty days after they are made and are renewed by the owner. An artifact holds one link share, which a second replaces, and up to twenty email shares.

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

An invite lets one account read an artifact and comment on it through the API, the CLI and the tools for thirty days, and opens no browser page. An address no account signs in with answers 400, and inviting the same account again renews its invite. An artifact holds up to twenty invites, and `--all` revokes shares and leaves invites alone. An invite grants no write: the invitee's `--replace` publishes their own artifact, and their unpublish and revert answer 404. An unpublish removes the artifact's invites, and an artifact recreated under the name holds none. Invites work on a deployment that binds no share audience.

The owner creates, extends and revokes shares from the artifact's panel on the dashboard, at `/artifacts?artifact=<name>`. The connector shares and unshares through `recall_share` and `recall_unshare`, for the caller's own artifacts only. Cost: a prompt-injected session in a connected client can publish text and mint a link anyone holding it opens with no sign-in, and can invite another account to read a private artifact and its comments. `recall mcp` on stdio has neither tool.

A share address reaches one artifact's page and the files that artifact's own manifest names, and nothing else on the host: no second artifact, no listing, no API route, no method but GET. An expired share is invisible everywhere and its own read past expiry deletes it. An unpublish takes every share and invite on the name with it.

Sharing is on where `ARTIFACT_SHARE_ACCESS_AUD` is bound, which `npm run deploy` does from the email application's audience. A deployment that publishes artifacts and binds no share audience shares none: the share controls are not drawn and the share routes answer 404.

## Versions and comments

An artifact keeps every version until it is unpublished. A publish with `--replace`, a connector publish that replaces, a revert, and a permission change through `recall_share` mode `account` each make a version. The version number is the revision, so numbers rise and can skip. `recall_versions` lists each file with a `/view/` address valid 12 hours, from which an agent downloads a file with `curl`.

```
recall versions q3-report
recall read q3-report notes.md --version 3 --out notes-v3.md
recall revert q3-report 3
recall comments q3-report --status open
recall comment post q3-report --path notes.md --exact "went well" "Say by how much"
recall comment reply q3-report <comment id> "Added the numbers"
recall comment resolve q3-report <comment id>
```

`recall read` writes one file whole to stdout or to `--out`, the entry file when no path is given. `recall_read` returns at most 65,536 bytes of a text, JSON or SVG file per call, with a cursor for the rest. The cursor pins the artifact and the version, so a replace between two calls leaves the reader on the bytes it started on.

A revert copies a kept version's files into a new revision, so history only grows. It restores the version's type and files and keeps the current title, description, permissions and form origins.

A comment belongs to one version and can quote a passage of one file as a W3C `TextQuoteSelector`. Any account that can read the artifact can comment and reply. Only the comment's author account or the artifact's owner resolves or reopens a comment. A comment or a reply holds at most 32,768 characters, a version at most 1,000 comments, and a comment at most 100 replies.

A version published with a `session_id` wakes that session when someone comments; the work event log records `comment.posted` or `comment.replied`. A commenter that passes the same `session_id` wakes nobody.

An unpublish takes the row, its versions and its comments in one step, then deletes the exact files they held. When the file deletion fails partway it answers 503, the artifact is already gone from every address, and the owner's next `recall unpublish` of the name finishes it. An unpublish that races another change answers 409 and asks to run it again.

The feature is off until a deployment names the second hostname: `--artifact-hostname` for `npm run setup`, `RECALL_ARTIFACT_HOSTNAME` for a Workers Builds deploy. Without it no R2 bucket is created. To turn it back off, empty the bucket, `tofu state rm cloudflare_r2_bucket.artifacts[0]`, delete it by hand, then deploy.
