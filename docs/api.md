# API

The routes under `/v2` need `Authorization: Bearer <device token>`, apart from the two device-grant routes that mint one. A Recall connector OAuth access token opens every route a device token opens. The Worker resolves the user from the token; a client never names a user. D1 stores only the SHA-256 hash of each token.

The [dashboard app](dashboard.md#dashboard) calls the API with its Access sign-in instead of a token, under `/api`: `/api/v2/<route>` answers what `/v2/<route>` answers, for the operations the dashboard's pages use. That path sits inside the dashboard's Access application, and every call also carries the `x-recall-csrf` header matching the `__Host-recall_csrf` cookie the page set. Every operation is typed in `typespec/main.tsp`, which generates `/openapi.json`.

| Method | Path | |
| --- | --- | --- |
| `PUT` | `/v2/memories/:name` | create or replace `{description, type, body, tags}` |
| `GET` | `/v2/memories/:name` | read one, without counting the read |
| `POST` | `/v2/memories/:name/recall` | read one and count it as a recall |
| `DELETE` | `/v2/memories/:name` | delete one |
| `GET` | `/v2/memories?tags=&type=&since=&sort=&cursor=&limit=` | newest created first; `tags` and `type` repeat and narrow; `since` is ISO 8601 |
| `POST` | `/v2/memories/search` | `{query, scope, preferScope, limit, minScore, mode, type}`; answers `{count, results, scopes}` without counting a recall |
| `POST` | `/v2/memories/inject` | `{query, preferScope, limit, minScore}`; at most ten memories without bodies, for the prompt hook |
| `GET` | `/v2/me` | the caller's `accountId`, whether this deployment publishes and shares artifacts, and the live session and token counts |
| `POST` | `/v2/webhooks` | register an HTTPS receiver and choose its work event types |
| `GET` | `/v2/webhooks/:id/events?after=<seq>` | `{events}` in sequence order for the subscribed types |
| `GET` | `/openapi.json` | OpenAPI 3.1, including the full event catalog in `webhooks` |
| `GET` | `/v2/devices` | the caller's devices, each with its host's `hostLabel` and `current` |
| `DELETE` | `/v2/devices/:deviceId` | revoke a device, its own included |
| `POST` | `/v2/messages` | `{kind, address, fromSessionId, body}`; push a message to the session or host the address names |
| `GET` | `/v2/messages/listen` | WebSocket only; takes what is pushed while attached and receipts each order |
| `PUT` | `/v2/sessions/:sessionId` | create or replace one session document |
| `GET` | `/v2/sessions/:name` | one session by id, handle or Claude Code name, with its archived files and how many sessions the name answered for |
| `GET` | `/v2/sessions` | the live sessions, newest activity first, each with its host's `hostLabel` and the resolved `label` |
| `DELETE` | `/v2/sessions/:sessionId` | the session is over |
| `PUT` | `/v2/sessions/:sessionId/label` | `{label}`; empty clears the one on record |
| `POST` | `/v2/sessions/:sessionId/records` | `{file, from, records, closed}`; append whole redacted JSONL records, record `i` carrying ordinal `from + i`. A wrong ordinal answers 409 with the real `next` |
| `GET` | `/v2/sessions/:sessionId/files` | every archived file, how much of each it holds, and which files a usage delta already counted |
| `GET` | `/v2/sessions/:sessionId/transcript?file=&records=` | one file read back whole; `records=<from>.<through>` reads one window, `through` exclusive |
| `POST` | `/v2/sessions/:sessionId/usage` | one token delta `{seq, host, repo, provider, account, model, prompts, inputTokens, outputTokens, cacheWriteTokens, cacheReadTokens, at, durable, files}`; a `seq` already held is ignored |
| `GET` | `/v2/sessions/:sessionId/usage` | what the session spent over its whole life, priced |
| `GET` | `/v2/sessions/:sessionId/manifest?file=` | `{files, file, records, spans}`: every archived file and where each object sits |
| `GET` | `/v2/sessions/:sessionId/reach?file=&since=` | `{running, spans}`: whether a host still runs the session and the objects past `since` |
| `GET` | `/v2/usage?from=&to=&period=&repo=` | what the account spent over a window, by bucket, repository and model |
| `GET` | `/v2/usage/sessions?from=&to=&repo=&session=&limit=` | what each session spent over a window |
| `GET` | `/v2/history?cursor=&q=&limit=` | every session on record as ids, `{sessionIds, nextCursor}`; a `q` answers `{hits}` by meaning |
| `GET` | `/v2/history/sessions?host=&repo=&q=&sort=&cursor=` | the History tab's rows, `{sessions, nextCursor, cut}`; `sort=agent` orders by agent name |
| `GET` | `/v2/history/filters` | `{hosts, repos}` the history holds |
| `GET` | `/v2/stats` | the Stats tab's readings: the month's usage per day and model, its split by account, host and repo, and sessions per day; every row carries its `cost` |
| `GET` | `/v2/stats/memories` | `{total, recalled, fresh, byType}` |
| `GET` | `/v2/insights` | the Insights tab's readings: the fortnight by day, every month on record, the working set, the stale memories, the repos by session time and the weekly rhythm |
| `GET` | `/v2/labels` | `{hosts, accounts}`: every host and account on record, each `{value, label}` |
| `PUT` | `/v2/labels` | `{hosts, accounts}`; an entry left out keeps its label, an empty label clears one |
| `PUT` | `/v2/artifacts/:name?replace=true` | publish an artifact: `multipart/form-data`, a manifest part then one part per file. A taken name answers 409 unless `replace`. Also takes an upload token from `recall_publish_ticket` |
| `GET` | `/v2/artifacts/:name` | one artifact's type, title, description, permissions, file count, size and last writer |
| `GET` | `/v2/artifacts/:name/files/:path` | one file's bytes, 200 or 206 for a range; `artifactVersion` reads a kept version |
| `DELETE` | `/v2/artifacts/:name` | unpublish one artifact and every file |
| `GET` | `/v2/artifacts?q=&type=&sort=&cursor=&limit=&sessionId=` | the caller's artifacts, `{artifacts, nextCursor, total, cut, byType}`; `sort` takes `newest`, `name`, `largest`; a `q` answers at most 50 matches. `shares=true` returns each row's shares |
| `GET` | `/v2/artifacts/:name/shares` | live shares, link first, and live invites: `{shares, invites}`. A link share carries no address |
| `POST` | `/v2/artifacts/:name/shares` | `{mode: "link"}`, `{mode: "email", address}` or `{mode: "invite", address}`, with optional `expiresAt` up to 365 days out; answers `{share, address, …}` with `invites`. The address prints on this one response and nowhere else |
| `PATCH` | `/v2/artifacts/:name/shares/:shareId` | move one share's expiry 30 days out, or 404 |
| `DELETE` | `/v2/artifacts/:name/shares/:shareId` | revoke one share, or 404 |
| `DELETE` | `/v2/artifacts/:name/shares?link&email=&all=` | revoke by lane: exactly one of `link`, `email=<address>`, `invite=<address>`, `all=true`; anything else answers 400 |
| `GET` | `/v2/artifacts/:name/versions` | every version, newest first, each file with a `url` valid 12 hours |
| `POST` | `/v2/artifacts/:name/versions/:version/revert` | copy a kept version's files into a new revision |
| `GET` | `/v2/artifacts/:name/comments` | comments on the kept versions, oldest first, by `artifactVersion`, `status`, `cursor`, `limit` |
| `POST` | `/v2/artifacts/:name/comments` | `{body, artifactVersion, quote, sessionId}`; answers 201 with `{comment, anchors}` |
| `PATCH` | `/v2/artifacts/:name/comments/:id` | `{status}`; resolve or reopen, for the author account and the owner |
| `GET` | `/v2/artifacts/:name/comments/:id/replies` | one comment's replies, oldest first |
| `POST` | `/v2/artifacts/:name/comments/:id/replies` | `{body, sessionId}`; answers 201 with the reply |
| `POST` | `/v2/artifacts/adopt` | adopt artifacts published before they carried a type; run once per deployment |

A usage delta counts the tokens a session spent since the one before it and adds it into that UTC day's `usage_daily` row. Tokens are stored and money never is: cost is computed on read from the price table, so correcting a price needs no backfill. `at` is refused before 2020 or more than a day ahead of the server's clock. `provider`, `account` and `model` record where the tokens went; the hooks send `claude` and the signed-in subscription.

The device login follows RFC 8628. `POST /v2/device/code` with `{device_name}` answers a device code, a user code, the verification URL, `expires_in` (600) and `interval` (5). `POST /v2/device/token` with the device code answers `{access_token, token_type}` once approved, or a 400 with `authorization_pending`, `slow_down`, `access_denied`, `expired_token` or `invalid_grant`. At most 5 codes per client address and 200 overall wait for approval; past that the start answers 429. The approval page at `/device` sits behind an Access login.
