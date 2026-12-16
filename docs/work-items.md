# Questions on work items

Ask for a decision on the work item it concerns. If no item fits, create one first. In either MCP server, call `recall_work_ask` with `itemId`, the question text with enough context to answer it, options in numbered order with your recommendation first, and your `session_id`. The user answers in the item's **Questions** section on the dashboard. Report results as a Supervisor note on the item with `recall_work_note` and `kind: Supervisor`. Ask the user about a blocker with `recall_work_ask`.

```sh
printf '%s\n' 'Which backend should this task use for local development?' |
  recall work ask "$ITEM" --option SQLite --option Postgres --session-id "$SESSION"
recall work item "$ITEM" --question "$QUESTION_ID"
```

Every item and project in a `recall_work` answer carries `url`, its dashboard address. Give the user the item's or project's title as a link to its dashboard URL.

Read the answer with `recall_work_item` and pass the item ID and the returned `questionId`. With a webhook receiver, end your turn and read the answer when the delivery arrives. Otherwise, read it there later.

## Answer webhooks

Before asking, check `GET /v2/webhooks` for an existing `answer.posted` subscription for your receiver. If there is none, register it once for that receiver. Recall attempts delivery to the webhooks registered when it processes the answer.

A client registers with `POST /v2/webhooks` and supplies an absolute HTTPS `url` and an `events` array, for example `["answer.posted", "item.noted"]`. Use a device token or the connector's OAuth access token. Registration returns `{id, secret}`, with a `whsec_` signing secret returned once. `GET /v2/webhooks` lists registrations without secrets. `DELETE /v2/webhooks/{id}` removes the registration and its delivery log.

The existing `answer.posted` body is `{type: "answer.posted", timestamp, data: {sessionId, questionId, answerId}}`, with the question's session ID as its wake address. For other work events, the body is `{type, timestamp, data: {seq}}`. These cover changes to items, projects, columns, session bindings and questions. The `webhook-id`, `webhook-timestamp` and `webhook-signature` headers follow [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md).

Keep the last event sequence processed. On a delivery, read `GET /v2/webhooks/{id}/events?after=<seq>` to recover matching events in sequence order, including ones whose deliveries were missed. Start at `after=0` for all stored work events of the selected types. Each event identifies its actor, items, threads and sessions. A session can carry a `providerSessionId` from its credential tie. `GET /v2/me` identifies the token's account by `accountId`.

The event and its pending delivery rows commit together. Recall sends each delivery in the background. A delivery that fails or gets no 2xx is retried under the same `webhook-id`, at most ten times, waiting twice as long each time from one second. A deploy or restart during the waits drops the remaining retries. `GET /v2/webhooks/{id}/deliveries` lists the newest hundred entries in the 30-day delivery log. `POST /v2/webhooks/{id}/deliveries/{deliveryId}/redeliver` reuses the original ID and body. After log expiry, recall can rebuild the delivery from the stored event if the webhook subscribes to its type and was registered by the event's timestamp.

Recall serves its OpenAPI 3.1 document, generated from `typespec/`, at `/openapi.json`. Its top-level `webhooks` map lists every event and its payload schema. The root `x-webhook-subscription: {create, delete}` names the operations that create and delete a webhook. The RFC 9728 metadata for `/mcp` points at the document as `webhooks_document`. The older names, `x-cde-webhooks: {register, deregister}` and `cde_webhooks_document`, are still served beside them.
