# Custom connector

A client with no shell reaches recall as a custom connector: the Claude Code desktop app, claude.ai on the web, ChatGPT and Mistral Le Chat. The endpoint speaks MCP over streamable HTTP at a path of the main hostname:

```
https://recall.example.com/mcp
```

Paste that URL into the client's add-a-connector form.

The connector serves the same 58 tools `recall mcp` serves on stdio. The tool names and their schemas are defined in `src/tools.ts` and `cli/src/mcp.rs`. They cover memories, artifacts, work items, sessions, devices and usage. The connector adds `recall_share` and `recall_unshare`, which change who reads an artifact; stdio serves neither. It is not a host: it never appears in `recall devices`, never answers a `recall_send`, and cannot revoke itself.

## Publishing

`recall_publish` takes `{name, content}` and an optional `type` (`site`, the default, or `document`) and `title`. `content` is HTML for a site, stored as `index.html`, or markdown for a document, stored as `index.md`, up to 16,777,216 UTF-8 bytes. A new artifact is private and takes its name as title unless `title` is given. Publishing your own artifact of the same type again replaces its file at the same URL and keeps its permissions, shares and creation time. Another type under the name answers `<name> holds a <type>; publish under another name`. It returns metadata, never the content.

`recall_publish_ticket` takes `{name}` and returns `{name, uploadUrl, uploadToken, expiresAt}`. The token names the connector sign-in that asked and publishes that one name for 15 minutes. A session with a shell sends the manifest and the files in one `curl`:

```
curl -X PUT "$UPLOAD_URL" -H "authorization: Bearer $UPLOAD_TOKEN" \
  -F 'manifest=<manifest.json;type=application/json' \
  -F 'f=@index.html' -F 'f=@css/site.css' -F 'f=@img/photo-01.jpg'
```

An expired token or a signed-out connector answers 401 with `this upload token expired or its connector was signed out; call recall_publish_ticket again`. A client with no shell publishes one HTML site or one markdown document through `recall_publish`. `recall_publish`, `recall_publish_ticket`, `recall_comment` and `recall_comment_reply` take an optional `session_id`, and a comment wakes the session that published the version. `recall_unpublish` removes one of the caller's own artifacts. A name is the URL: to rename an artifact, publish under the new name and unpublish the old one.

## Listing, sharing and peeking

`recall_artifacts` lists your artifacts with optional `query`, `type`, `sort` (`newest`, `name`, `largest`), `limit` (1 to 100, default 20), `cursor`, `shares` and `session_id`. It answers `{artifacts, nextCursor, total, cut}`; pass `nextCursor` to continue until it is empty.

`recall_share` and `recall_unshare` take `{name, mode, address}`. Mode `account` sets read to `account` or back to `private`. Modes `link` and `email` make or revoke one share, mode `invite` grants or revokes one account's invite, and `recall_unshare` mode `all` revokes every share. `address` is required for `email` and `invite`. A link or email share expires thirty days after it is made, or at `expiresAt`, at most 365 days out.

`recall_peek` takes one session, never a host. It asks and reads back the way [a peek from a host does](sessions.md#taking-a-peek); a call still pending when the read back runs out answers `Pending`.

The two usage tools answer the same readings the dashboard draws: `recall_usage` takes a window, a grain of `day`, `week` or `month` and a repository, and `recall_session_usage` answers per session. A model the price table does not name reports `cost: null` beside its token count. Both are read-only.

With no repository, a call falls back to the `global` tag. A search or listing names `tags` to cover others, a search names `any` to cover every memory, and `recall_get`, `recall_edit` and `recall_delete` reach any memory of the account by name. Every path is keyed by the user the token names, so a call reaches that user's memories and no one else's.

## Connecting

A web client walks the flow itself: it POSTs to `/mcp` with no credential, reads `WWW-Authenticate: Bearer resource_metadata=…` off the 401, fetches the two discovery documents, registers at `/oauth/register`, and opens `/oauth/authorize` in a browser tab. The consent page sits behind a Cloudflare Access login and takes the user through the one-time PIN. The client redeems the authorization code at `/oauth/token` for a four-hour access token and a month-long refresh token.

It is authorization code with PKCE on a public client (`S256` only). The RFC 8707 `resource` parameter is read where a client sends it and never required. Tokens are opaque and stored as SHA-256 digests; deleting the row revokes one. A call from another origin is refused outright.

Every deployment serves the connector; there is no flag. `npm run setup` and the CI deploy always create the one Access application over `/oauth/consent`.
