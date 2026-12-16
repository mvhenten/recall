# Questions on work items

Ask for a decision on the work item it concerns. If no item fits, create one first. In either MCP server, call `recall_work_ask` with `itemId`, the question text with enough context to answer it, options in numbered order with your recommendation first, and your `session_id`. The user answers in the item's **Questions** section on the dashboard. Report results as a Supervisor note on the item with `recall_work_note` and `kind: Supervisor`. Ask the user about a blocker with `recall_work_ask`.

```sh
printf '%s\\n' 'Which backend should this task use for local development?' |
  recall work ask "$ITEM" --option SQLite --option Postgres --session-id "$SESSION"
recall work item "$ITEM" --question "$QUESTION_ID"
```

Every item and project in a `recall_work` answer carries `url`, its dashboard address. Give the user the item's or project's title as a link to its dashboard URL.

Read the answer with `recall_work_item` and pass the item ID and the returned `questionId`. With a webhook receiver, end your turn and read the answer when the delivery arrives. Otherwise, read it there later.

## Answer webhooks

Before asking, check `GET /v2/webhooks` for an existing `answer.posted` subscription for your receiver. If there is none, register it once. A client registers with `POST /v2/webhooks` and supplies an absolute HTTPS `url` and an `events` array, for example `["answer.posted", "item.noted"]`, with a device token or the connector's OAuth access token. Registration returns `{id, secret}`, with a `whsec_` signing secret returned once. `GET /v2/webhooks` lists registrations without secrets. `DELETE /v2/webhooks/{id}` removes the registration and its delivery log.

The `answer.posted` body is `{type: "answer.posted", timestamp, data: {sessionId, questionId, answerId}}`, with the question's session ID as its wake address. Other work events carry `{type, timestamp, data: {seq}}` and cover changes to items, projects, columns, session bindings and questions. The `webhook-id`, `webhook-timestamp` and `webhook-signature` headers follow [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md).

Keep the last event sequence processed. On a delivery, read `GET /v2/webhooks/{id}/events?after=<seq>` to recover matching events in sequence order, including missed ones. Start at `after=0` for all stored events of the selected types. `GET /v2/me` identifies the token's account by `accountId`.

A delivery that fails or gets no 2xx is retried under the same `webhook-id`, at most ten times, waiting twice as long each time from one second. `GET /v2/webhooks/{id}/deliveries` lists the newest hundred entries in the 30-day delivery log. `POST /v2/webhooks/{id}/deliveries/{deliveryId}/redeliver` reuses the original ID and body.

Recall serves its OpenAPI 3.1 document, generated from `typespec/`, at `/openapi.json`. Its top-level `webhooks` map lists every event and its payload schema.
