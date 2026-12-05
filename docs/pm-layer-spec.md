# Project-management layer: technical spec

| Field   | Value                                                                                                                                                       |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                                                                    |
| Scope   | The contract, storage, wire shape and rendering of the tracker the product and views docs describe, as recall builds it, and the one field a provider adds |
| Related | [Product behaviour](pm-layer-product.md), [Project-management views](pm-layer-ux.md), [README: API](../README.md#api)                                       |

## Summary

The tracker is one set of operations in `typespec/main.tsp`, served under `/v2/work` and `/v2/inbox` by the Worker. Its rows live in the account's own Durable Object, beside the sessions, the inbox and the artifacts, in tables of their own. The remote connector, `recall mcp` and the dashboard call those routes and decide nothing themselves. Every product rule is checked in the Durable Object, in the transaction that commits the write, so a refusal reads the same on every surface.

Questions, answers and replies are inbox messages, so Decide writes the answer, the Decision note and the decision row in one SQLite transaction. The machinery the Tumpel spec needed to span two services is gone: no receiver, no questions credential, no binding before the write, no wake cursor, no open-question mirror, no party closures. A provider passes one optional item reference when it starts a session, and recall binds the session record it already keeps.

Product rules keep their ids (S, B, T, W, D, Q, I, N, R, G, A, M). This spec numbers its own decisions K1 onward. The views doc's phone rules are cited as phone rules P1 to P5.

## Sources

This spec re-targets [tumpel/.github `docs/pm-layer-spec.md`](https://github.com/tumpel/.github/blob/main/docs/pm-layer-spec.md) and the architect ruling on [tumpel/.github#11](https://github.com/tumpel/.github/pull/11). What holds from them: the spine models and their unions, the state table, the patch and assignment shapes, derived-on-read rollups and stalls, `nextStall`, the brief builder, reference classification by URI shape, and the dashboard acceptance criteria. What does not apply, and why:

| Tumpel spec                                                          | Here                                                                                                              |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Party URIs under `/t/<tenantId>/`, the envelope as labels             | Parties are typed columns inside one account (K3). Only items and reference targets have URIs                    |
| Questions credential, receiver, `recall_receivers`, delivery verify   | Threads are local rows. Nothing receives a delivery (ruling items 2, 15, 16, 17)                                 |
| `decision_bindings`, `decision_answers`, Finish, bound text           | One transaction writes all three halves (K20; ruling items 11, 12)                                               |
| `open_questions`, `source_version`, `ThreadChanged`                   | Open questions are read from `inbox_messages` in the same query (ruling items 6, 9, 10)                          |
| `party_closures`, `seat_withdrawals`, `close-party`                   | No members leave an account. Withdraw is a local update ordered against Decide by the object (ruling items 3, 4, 5, 13) |
| `agent_thread_cursors`, wake turns                                    | The provider wakes its session from the existing webhook (ruling items 7, 8)                                     |
| R2 bodies for note text, ADR-010 exception                            | Text is bounded per row and stays in SQLite, as inbox bodies and comments do (ruling item 19 does not arise)    |
| Tenant event log, event stream, Web Push                              | No event log. The Work board re-reads on a timer derived from `nextStall` (K31)                                  |
| GitHub App webhooks into the control plane                            | Recall reads GitHub on demand with an optional deployment token (K27)                                             |
| `Items_startAgent`                                                    | Dropped. A provider starts the session with a spine reference (K13)                                              |
| 30 operations needing API-rule approval                               | Recall has no such rule. The operations are listed here for review                                               |

## Boundary with memory

K1: The tracker is a module of its own: `src/work.ts` for its rules and queries, `src/schema/work.ts` for its tables, `src/work-page.ts` for its dashboard views and `migrations/tenant/0009_work.sql` for its schema. `drizzle.tenant.config.ts` names both schema files. The inbox changes sit in the inbox's own files: `src/inbox.ts`, the inbox functions of `src/store.ts`, `src/webhooks.ts` and `migrations/tenant/0010_inbox_threads.sql`.

K2: No memory code path changes. These stay byte for byte as they are: the `memories` and `memory_tags` tables, `memories_fts`, every memory function in `src/store.ts`, `src/rank.ts`, the embedding calls, the `/v2/memories` routes, the `recall_save`, `recall_search`, `recall_get`, `recall_list`, `recall_edit` and `recall_delete` tools, `recall save|search|get|list|edit|delete|inject`, and the memory hooks (`recall-memories.mjs`, `save-memory.mjs`, `redirect-memory.mjs`, `memory-files.mjs`). The tracker's tables join no memory table, no tracker query reads one, no tracker row holds an embedding, and `work_items_fts` is a separate FTS5 table with its own triggers. A tracker PR that touches any of those files is out of scope (M1 to M4).

## Parties and callers

K3: A party is stored as two columns, `party_kind` and `party_id`, and read as one union:

```typespec
@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union Party {
  You: YouParty,             // { kind: "You" }
  Session: SessionParty,     // { kind: "Session"; sessionId: string }
  ChatAgent: ChatAgentParty, // { kind: "ChatAgent"; clientId: string; clientName: string }
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union QuestionTarget {
  You: YouParty,
  Session: SessionParty,
  ChatAgent: ChatAgentParty,
  DriverSeat: DriverSeatParty, // { kind: "DriverSeat" }
  ItemOwner: ItemOwnerTarget,  // { kind: "ItemOwner"; itemId: ItemId }, resolved when asked (Q5)
}
```

`party_kind` is one of `you`, `session`, `chat_agent` and `seat`, and `party_id` is the session id, the OAuth client id, or the empty string. Every column is `NOT NULL`, as recall's tables are.

K4: `Caller` in `src/device.ts` gains `via`, set where the Worker resolves the credential, and nothing else changes for the routes that ignore it:

```ts
type Via = { kind: "dashboard" } | { kind: "device" } | { kind: "connector"; clientId: string };
```

The dashboard's Access sign-in sets `dashboard`, a `/v2` device token sets `device`, and a connector access token sets `connector` with the `client_id` of its `oauth_tokens` row. The single connector device row stays as it is.

K5: A tracker write takes an optional `sessionId` in its body, and the MCP tools take `session_id`, as the inbox post does. The acting party is:

| `via`       | `sessionId` given | Party                            |
| ----------- | ----------------- | -------------------------------- |
| any         | yes               | Session (A1)                     |
| `dashboard` | no                | You                              |
| `device`    | no                | You, never the Driver (A2)       |
| `connector` | no                | ChatAgent with that client id    |

A `sessionId` must name a session the account holds in `sessions` or `session_history`, or the write answers 400. The label is never checked against the token: it only narrows rights.

## Grants

K6: Every rule runs in `src/work.ts` inside the Durable Object call that commits the write. The Worker passes the `Caller` with its `via` and decides nothing. MCP tools reach the same handlers through the connector's existing `route(method, path, body)`, and the dashboard's form posts call the same handlers in-process with the dashboard caller, so story 24 holds by construction.

K7: A Driver action (G2) is a write that only the seat allows. The handler first applies the caller's own rights: owner, foreman, parent owner or foreman, N3 author row, Q6 party. When those allow it, it is an ordinary action. When only the seat does, the same transaction reads the seat and refuses with 403 unless all hold:

1. The party is not a Session (G3).
2. `via` is `dashboard` with the seat held by You, or `connector` with the seat held by that client (A2). A `device` call is never the Driver.
3. Otherwise the error names the holder: `Driver action: the Driver seat is held by <holder>`.

| Operation             | Driver action when                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| `decide`              | Always                                                                                                  |
| `appendNote`          | The kind is Decision, or Supervisor on an item a session owns or directs, or Choice on an item the Driver owns |
| `replyToQuestion`     | The thread targets the Driver seat and the caller is not its sender                                     |
| `assignItem`          | The assign table gives the change only to the Driver                                                    |
| `transitionItem`, `patchItem` | The caller neither owns nor directs the item                                                    |
| `transferDriverSeat`  | The caller is not You on the dashboard                                                                  |

K8: `grantDriver` and `revokeDriver` answer 403 to every `via` but `dashboard` (G4). Every other failed actor rule answers 403 with the rule in words in `Problem.error`, for example `only the task's owner, its parent's owner or foreman, or the Driver assigns its owner (S5)`. Recall's `Problem` stays `{ error }`; the dashboard tells a seat refusal by its 403 on a Driver route and re-reads the seat.

K9: Each tool description says who may call it. The connector's MCP instructions gain two lines: an agent passes its own `session_id` on every tracker write, and the Driver seat is never a session's. The Driver tools (`recall_work_decide`, `recall_work_assign` as Driver, `recall_work_seat_transfer`) are registered on the remote connector only, as `recall_share` is; `recall mcp` on stdio carries a device token and could only be refused.

## Spine models

```typespec
@pattern("^itm_[0-9a-f]{32}$") scalar ItemId extends string;
@minLength(1) @maxLength(200) scalar ItemTitle extends string;
@minLength(1) @maxLength(4000) scalar ItemStatement extends string;
@minLength(1) @maxLength(1000) scalar ItemReason extends string;

@discriminated(#{ envelope: "none", discriminatorPropertyName: "state" })
union ItemState {
  Open: OpenState,               // { state: "Open" }
  Blocked: BlockedState,         // { state: "Blocked"; reason: ItemReason }
  DoneMet: DoneMetState,         // { state: "DoneMet" }
  DoneDropped: DoneDroppedState, // { state: "DoneDropped"; reason: ItemReason }
}

union Ownership { Owned: Owned /* { kind: "Owned"; owner: YouParty | SessionParty } */, Unowned: Unowned }
union Direction {
  Active: ForemanActive,     // { kind: "Active"; sessionId: string }
  Inactive: ForemanInactive, // { kind: "Inactive"; sessionId: string }, S4
  None: NoForeman,           // { kind: "None" }
}
union StoryParent { Epic: UnderEpic /* { kind: "Epic"; epicItemId: ItemId } */, None: TopLevel }

model TaskItem  { kind: "Task";  itemId: ItemId; title: ItemTitle; definitionOfDone: ItemStatement; parentItemId: ItemId; owner: Ownership; state: ItemState; itemVersion: safeint; createdAt: safeint; }
model StoryItem { kind: "Story"; itemId: ItemId; title: ItemTitle; outcome: ItemStatement; parent: StoryParent; direction: Direction; state: ItemState; itemVersion: safeint; createdAt: safeint; }
model EpicItem  { kind: "Epic";  itemId: ItemId; title: ItemTitle; endCondition: ItemStatement; reviewAt: offsetDateTime; owner: Ownership; state: ItemState; itemVersion: safeint; createdAt: safeint; }
union Item { Task: TaskItem, Story: StoryItem, Epic: EpicItem }

model Rollup { metTasks: int32; allTasks: int32; } // S11, W5

@discriminated(#{ envelope: "none", discriminatorPropertyName: "reason" })
union Stall {
  None: NotStalled,                // { reason: "None" }
  WaitingOnQuestion: WaitingStall, // { reason: "WaitingOnQuestion"; since: offsetDateTime; questionId: InboxId }
  PastReviewDate: PastReviewStall, // { reason: "PastReviewDate"; since: offsetDateTime }
  NoMovement: NoMovementStall,     // { reason: "NoMovement"; since: offsetDateTime }
}
union NextStall { None: NoNextStall, At: StallAt /* { kind: "At"; at: offsetDateTime; reason } */ }

union ProjectMembership {
  Direct: DirectMembership,       // { kind: "Direct"; projectId; name; state }
  Inherited: InheritedMembership, // { kind: "Inherited"; projectId; name; state; ancestorItemId: ItemId }
}

model BoundSession { sessionId: string; label: SessionText; host: SessionText; live: boolean; boundAt: safeint; }

@doc("An item as a card shows it. Every field but item is derived on read (S13).")
model ItemCard {
  item: Item;
  rollup: Rollup;
  stall: Stall;
  nextStall: NextStall;
  needsAssignment: boolean;
  openQuestions: int32;
  stalledDescendants: int32;
  lastMovementAt: offsetDateTime;
  references: ReferenceRollup;
  memberships: ProjectMembership[];
}

model ItemDetail {
  ...ItemCard;
  ancestors: ItemRef[];       // nearest first, for the breadcrumb
  links: ReferenceView[];
  waitingOn: ItemRef[];       // items whose blocks reference counts this item (R1)
  sessions: BoundSession[];   // B3, newest bind first, at most 20
}

union ItemTransition {
  Block: Block,     // { to: "Blocked"; reason: ItemReason }
  Unblock: Unblock, // { to: "Open" }
  Meet: Meet,       // { to: "DoneMet" }
  Drop: Drop,       // { to: "DoneDropped"; reason: ItemReason }
}
union ItemAssignment {
  Owner: AssignOwner,     // { kind: "Owner"; owner: YouParty | SessionParty }, task or epic
  Foreman: AssignForeman, // { kind: "Foreman"; sessionId: string }, story
}
union ItemPatch {
  Task: TaskPatch,   // { kind: "Task"; itemVersion; title?; definitionOfDone?; parentItemId? }
  Story: StoryPatch, // { kind: "Story"; itemVersion; title?; outcome?; parent? }
  Epic: EpicPatch,   // { kind: "Epic"; itemVersion; title?; endCondition?; reviewAt? }
}
```

Every model in `main.tsp` carries `@extension("additionalProperties", false)` and its OpenAPI twin, as the existing models do; the sketches leave them out. Instants a person sets are `offsetDateTime`, as the session document's are, and row times are epoch milliseconds as `safeint`, as the inbox's are.

K10: `createItem` takes `{ item: TaskCreate | StoryCreate | EpicCreate; assignment?: ItemAssignment; sessionId? }`. An empty statement, a parent that breaks S1 or a `reviewAt` not in the future answers 400. `patchItem` follows the inbox's absent-field rule: an absent field keeps its value. A stale `itemVersion` answers 409. A patch whose `kind` is not the item's answers 400.

K11: `transitionItem` takes one `ItemTransition`. A transition the state table does not list answers 409 naming the current state. Any write but a note or a reference on a Done item answers 409 `item is done (S7)`.

## Projects

```typespec
@pattern("^prj_[0-9a-f]{32}$") scalar ProjectId extends string;
enum ProjectState { Open, Archived }
model Project { projectId: ProjectId; name: SessionText; startsAt: offsetDateTime; endsAt: offsetDateTime; state: ProjectState; createdAt: safeint; }
model ProjectCreate { name: SessionText; startsAt: offsetDateTime; endsAt: offsetDateTime; }
model ProjectLane { project: Project; rollup: Rollup; stalledCards: int32; openQuestions: int32; }
enum ItemLevel { Epic, Story, Task }
```

K12: `listProjects` takes `state` (default `Open`) and `level`, which W7's stalled counter counts at. The projects that hold an item come with `getItem`'s `memberships`, so no second read serves them. `addProjectItems` takes up to 100 ids and answers the lane; an item already in the content changes nothing (W3). `removeProjectItem` on an item held through an ancestor answers 409 naming the ancestor's title. Both answer 409 on an archived project. `archiveProject` on an archived project answers it unchanged.

## Binding a session

K13: The binding rides on the session document the host already sends:

1. A provider that starts a session for an item sets `RECALL_SPINE_ITEM` in the harness's environment to the item's URI, `https://<hostname>/dashboard/work/items/<itemId>`.
2. `hooks/session-start.mjs` reads it and writes `spineItem` into the session's registry file beside `cwd` and `repo`. When the variable is set, the hook also runs `recall work brief <item>` and leads the session's injected context with the brief, ahead of the board pickup, inside the pickup's 32 kB budget.
3. The listener carries the field on `PUT /v2/sessions/:sessionId`. `SessionSync` gains `spineItem?: ItemUri`. A host that sends none is unchanged, and an older listener never sends it.
4. The route calls `putSession` unchanged, then `bindSession(userId, sessionId, spineItem)` in `src/work.ts`. `work_session_bindings` is keyed by the session, so a later PUT of the same session binds nothing again, and a different `spineItem` on a later PUT is ignored: a session binds once.
5. The bind applies B2 and B3 in one transaction: an unknown or Done item binds nothing and answers nothing different to the PUT; an Open task or epic with no owner takes the session as owner, and an Open story with no foreman takes it as foreman; otherwise the session is listed as bound. Each bind appends a timeline entry with the session as actor.

K14: The provider side is that one optional field, and nothing else:

- **Tumpel.** `Sessions_start` (`tumpel_session_start`, `tumpel session start`) gains `spineItem?: string`, an `https` URI, and the guest sets it as `RECALL_SPINE_ITEM` in the harness environment of that session's turns. Tumpel stores nothing of it and validates only that it is an `https` URI of at most 2,048 bytes.
- **CDE.** Its session start request gains the same optional `spineItem`, set the same way as `RECALL_SPINE_ITEM` beside the `CDE_CONNECTOR_RECALL` token it already sets.

Neither provider reads the tracker, and neither carries tracker state. A session started without the field is untouched.

K15: A bound session's last activity counts as movement (B4, T1): the movement query takes the newest of the item's own `last_movement_at` and the `last_activity_at` of the sessions bound to it and its descendants, read from `sessions` and `session_history`. A foreman is Active while its session has a row in `sessions`, which `expireSessions` already drops 24 hours after the last prompt and the session end hook drops at once (S4). Both are reads of the session tables, which the tracker never writes.

## The Driver seat and the decision queue

```typespec
union SeatHolder { You: YouParty, ChatAgent: ChatAgentParty }
model DriverSeat { holder: SeatHolder; since: safeint; }
model DriverGrant { clientId: string; clientName: string; createdAt: safeint; }
model DriverGrantList { seat: DriverSeat; grants: DriverGrant[]; clients: ConnectorClient[]; } // clients: dashboard only
model SeatTransfer { to: SeatHolder; }

union QueueEntry {
  Question: QuestionEntry,           // { kind: "Question"; questionId: InboxId; enteredAt; asker: Party; about: ItemRef; links: ReferenceView[] }
  AssignOwner: AssignOwnerEntry,     // { kind: "AssignOwner"; enteredAt; item: ItemRef }
  AssignForeman: AssignForemanEntry, // { kind: "AssignForeman"; enteredAt; item: ItemRef }
}
model Decision { questionId: InboxId; answerId: InboxId; noteSeq: safeint; text: NoteText; decidedBy: Party; decidedAt: safeint; }
model DecisionQueue { seat: DriverSeat; entries: QueueEntry[]; history: Decision[]; }
model DecideInput { text: NoteText; }
```

K16: The seat is one row, `work_driver_seat`, absent meaning You (D1). A transfer writes it; `revokeDriver` on the holding client writes it back to You in the same transaction (D4). A holder client whose refresh tokens have all lapsed loses the seat on read: the Worker reads `oauth_tokens` in D1 for a live refresh token of that client before the call and passes `holderLive` into the object, which then treats the seat as yours and writes the row back on its next write. That is one indexed D1 read on a seat read or a Driver action and nothing else.

K17: `listDriverGrants` serves the candidate list and the seat sheet: the seat, the granted clients, and for a dashboard caller every connector client the account has signed in with, from `oauth_clients` joined to its `oauth_tokens`. A chat agent holding the seat reads the same list without `clients`. Everyone else gets 403.

K18: `getDecisionQueue` answers the open entries in D7 order: open questions to the seat about an item, from `inbox_messages`; tasks and epics Open with no owner; stories that need a director. History lists `work_decisions` of the last 7 days, newest first (D13). Every party reads it, and the read carries the seat (D14).

K19: `answerQuestion` on a thread to the Driver seat answers 403 with `answer it with Decide`. `transferDriverSeat` to a client without a grant answers 404.

K20: `decide` is one `PUT /v2/inbox/{id}/decision`, one role-gated, idempotent operation. One Durable Object transaction does all of it:

1. Read `work_decisions` for the question. A row with the same text answers it, 200, and writes nothing. A row with other text answers 409 with the decided text and its author (D10).
2. Check the seat (K7).
3. Read the question: it must be a question, target the seat, be about an item, and be open (no answer, not withdrawn), or 409 naming its state.
4. Insert the answer as an inbox message, `kind: "answer"`, `reply_to` the question, sender party the seat and author the holder; append the Decision note to the item; insert the `work_decisions` row with the answer id and the note's seq.
5. Commit, then deliver `answer.posted` as every answer does (K24).

The object runs one call at a time, so a concurrent Decide, a withdrawal and a transfer each see the other's commit or none of it. The first to commit wins: a later withdrawal finds an answer and answers 409, and a Decide after a withdrawal fails step 3 (Q7). There is no binding, no Deciding state and nothing to finish (D11).

## Questions in the inbox

K21: The inbox stays one table, `inbox_messages`. `0010_inbox_threads.sql` adds columns, each `NOT NULL` with a default that leaves every existing row meaning what it meant:

| Column                       | Default     | Meaning                                                                                   |
| ---------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `kind`                       | (existing)  | Its enum gains `answer` and `reply`                                                        |
| `party_kind`, `party_id`     | `''`        | The verified sender party (K5). `sender` stays the free label it is                       |
| `author_kind`, `author_id`   | `''`        | Who wrote a post made as the seat: the holder (D10)                                       |
| `target_kind`, `target_id`   | `you`, `''` | A question's target (I1). An existing question targets you                                |
| `about_item_id`              | `''`        | A question's subject item, or none                                                         |
| `withdrawn_at`               | `0`         | When the sender withdrew it (I3)                                                          |

`session_id` stops being required on a question (I2): a question from a session still names it, and one from You or a chat agent names none. `InboxQuestionPost.session_id` becomes optional, and the post gains `target?: QuestionTarget` and `about?: ItemId`.

K22: The thread operations:

| Operation           | Route                                 | Rule                                                                                                                                                    |
| ------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `askQuestion`       | `POST /v2/inbox` with `kind: "question"` | Every party (Q5). `ItemOwner` resolves to the owner or foreman in the same transaction. A seat target needs `about` (D8)                              |
| `answerQuestion`    | `POST /v2/inbox` with `kind: "answer"`, `reply_to` | The target party only; a question targeting You is also answered by a chat agent acting for you. A second answer, or one to a withdrawn question, is 409 (I3, I4) |
| `replyToQuestion`   | `POST /v2/inbox` with `kind: "reply"`, `reply_to` | The sender and the target (Q6). Before or after the answer (D12). Withdrawn is 409                                                     |
| `withdrawQuestion`  | `POST /v2/inbox/{id}/withdraw`        | The sender only. Answered is 409, a repeat succeeds (Q7)                                                                                                |
| `markThreadRead`    | `POST /v2/inbox/{id}/read`            | The sender and the target; writes that reader's row (I7)                                                                                                 |
| `listThreads`       | `GET /v2/inbox/threads?box=&about=&target=` | Every party; `box` is `to-me`, `from-me` or `answered`, as Q8 assigns them for the calling party                                                |
| `getThread`         | `GET /v2/inbox/{id}` (existing)       | Every party; answers `{message, answer, replies}` with `answer` null until there is one                                                                  |

A post with `reply_to`, no `kind`, to an open unanswered question, from its target, is its answer, exactly as today, so `recall inbox post --reply-to` keeps working. Any other post with `reply_to` and no `kind` is a reply.

K23: Retention (I6). The purge that expires messages after 30 days and the eviction past 1,000 skip an open question and every message of its thread. Answering or withdrawing sets the thread's `expires_at` to 30 days from then, so a closed thread ages out as messages do today. Open questions count toward the 1,000, and a full inbox of unread messages and open questions refuses a post with 429, as it does now.

K24: Webhooks. `answer.posted` keeps its payload and fires for every answer to a question that names a session, as today; a question with no session has nobody to wake, so it fires nothing. A new event, `reply.posted`, fires for each reply posted after the answer to such a question by a party other than the asking session (I5):

```typespec
model ReplyPostedData { sessionId: InboxSessionId; questionId: InboxId; replyId: InboxId; }
model ReplyPosted { type: "reply.posted"; timestamp: utcDateTime; data: ReplyPostedData; }
```

`WebhookCreate.events` accepts it, `webhook_deliveries.event` gains it, and `npm-scripts/webhooks-map.mjs` adds it to the OpenAPI `webhooks` map. Delivery is unchanged: one attempt with a 10-second timeout, logged, redelivered by hand with the same `webhook-id`. The tracker reads no delivery, so a lost one costs only the wake, which the provider's redelivery covers.

K25: Per-reader read state (I7) is a table, `inbox_thread_reads`, keyed by question and reader party, holding the id read through. The account-wide `read_at` that `recall inbox unread` and `read` use is untouched.

## Notes and briefs

```typespec
enum NoteKind { Supervisor, Choice, Decision }
@minLength(1) @maxLength(20000) scalar NoteText extends string;
model Note { itemId: ItemId; seq: safeint; kind: NoteKind; text: NoteText; author: Party; asDriver: boolean; createdAt: safeint; }
model NoteCreate { kind: NoteKind; text: NoteText; sessionId?: string; }

union TimelineEntry {
  Note: NoteEntry,             // { entry: "Note"; note: Note }
  Transition: TransitionEntry, // { entry: "Transition"; seq; from: ItemState; to: ItemState; actor: Party; at }
  Edit: EditEntry,             // { entry: "Edit"; seq; field; oldValue; newValue; actor; at }
  Assignment: AssignmentEntry, // { entry: "Assignment"; seq; from; to; actor; at }
  Reference: ReferenceEntry,   // { entry: "Reference"; seq; change: "Added" | "Removed"; reference; actor; at }
  Bind: BindEntry,             // { entry: "Bind"; seq; sessionId; became: "Owner" | "Foreman" | "Bound"; at }
}
model Brief { itemId: ItemId; text: string; omittedChoiceNotes: int32; }
```

K26: One append-only primitive with a kind. `appendNote` has no update or delete route, and no operation names a note for writing (N1). The N3 table runs as K7. Every timeline entry is one row of `work_timeline`, numbered by the item's next `seq` in the transaction that writes it; a note's text sits in its row, as an inbox body or an artifact comment does. An item holds at most 1,000 timeline entries; the next write answers 409 naming the cap, as an artifact's 1,000 comments do. `listTimeline` reads by `seq` descending, 50 a page, filtered by `entry` and note `kind`.

A brief is Markdown built on read in N4 order by one function, `buildBrief`, which `getBrief`, the MCP tool and `recall work brief` all call, so every caller gets the same text for the same item at the same moment (N6). Its limit is 32,768 bytes, the budget the session start context already gives the board pickup, because the hook injects it. Over it, the brief drops the item's Choice notes oldest first and says how many; still over, it answers 413 naming its size and the limit (N5). It reads at most three items (S1) and never a memory (M3).

## References

```typespec
enum ReferenceType { Implements, Blocks, Reviews, Mentions }
union ReferenceTarget {
  Issue: IssueTarget,             // { target: "Issue"; uri; repository; number }
  PullRequest: PullRequestTarget, // { target: "PullRequest"; uri; repository; number }
  Artifact: ArtifactTarget,       // { target: "Artifact"; uri; name }
  File: FileTarget,               // { target: "File"; uri }
  Doc: DocTarget,                 // { target: "Doc"; uri }
  Item: ItemTarget,               // { target: "Item"; uri; itemId: ItemId }
}
union TargetState {
  Issue: IssueState,             // Open | Completed | NotPlanned
  PullRequest: PullRequestState, // Draft | Open | Merged | Closed, review None | ChangesRequested | Approved
  Artifact: ArtifactState,       // { version: safeint; openComments: int32 }
  File: FileState,               // also a doc (R3)
  Item: ItemTargetState,         // { state: ItemState }
  Unknown: UnknownState,         // { lastKnown?: TargetState; readAt: safeint }
}
model Reference { referenceId: string; itemId: ItemId; type: ReferenceType; target: ReferenceTarget; createdBy: Party; createdAt: safeint; }
model ReferenceAdd { type: ReferenceType; uri: InboxLink; sessionId?: string; }
model ReferenceView { reference: Reference; state: TargetState; }
model ReferenceRollup { implements?: { implemented: int32; total: int32; readyToClose: boolean }; blocks: int32; review?: string; }
```

K27: `addReference` classifies the URI once by shape: `github.com/<owner>/<repo>/issues/<n>` an issue, `/pull/<n>` a pull request, `/blob/` or `/tree/` a file, the artifact hostname's `/a/<name>` an artifact, a work item URL an item, any other `https` URI a doc. A type that does not take the target kind answers 400 (R1). The id is the SHA-256 of item, type and URI, so adding a link twice answers the existing one. An item holds at most 100 references.

Resolution has three sources and no poller:

- An item resolves from `work_items` in the same query.
- An artifact resolves from the account's `artifacts` and `artifact_comments` rows in the same query, through the artifact module's own read function: the current version and its open comments.
- A GitHub target resolves through the REST API with `RECALL_GITHUB_TOKEN`, an optional Worker secret holding a read-only fine-grained token; without it the Worker calls unauthenticated, and a private repository reads Unknown (R3). `addReference` reads the target once and stores its state and `read_at` in `work_reference_targets`. `getItem` refreshes the item's GitHub targets read more than 5 minutes ago, at most 20 a read, in parallel, before it answers; a failed read keeps the stored state and marks it Unknown with its `read_at`. Lists and the board show the stored state. No GitHub webhook is involved.

`searchReferenceTargets` searches items by title through `work_items_fts` and artifacts by name through the artifact search the Artifacts tab already runs. A GitHub target is added by pasting its URL.

## Operations

All routes sit behind the `/v2` bearer auth and the dashboard's Access sign-in. Each is one `op` in a `@route("/v2/work")` namespace of `main.tsp` (or the inbox's), with an `operationId`, a `Problem` on every refusal, and an MCP tool that calls the route.

| Intent                                   | `operationId`              | Route                                                    | MCP tool                       | CLI                      |
| ---------------------------------------- | -------------------------- | -------------------------------------------------------- | ------------------------------ | ------------------------ |
| List projects with rollups and counters  | `listProjects`             | `GET /v2/work/projects?state&level`                      | `recall_work_projects`         |                          |
| List items                               | `listItems`                | `GET /v2/work/items?kind&q&parent&state&stalled&questions&project&cursor` | `recall_work_items` | `recall work items`      |
| Get an item (memberships, links, sessions) | `getItem`                | `GET /v2/work/items/{itemId}`                            | `recall_work_item`             | `recall work item`       |
| List an item's timeline                  | `listTimeline`             | `GET /v2/work/items/{itemId}/timeline?entry&kind&cursor` | `recall_work_timeline`         |                          |
| Read a brief                             | `getBrief`                 | `GET /v2/work/items/{itemId}/brief`                      | `recall_work_brief`            | `recall work brief`      |
| Search reference targets                 | `searchReferenceTargets`   | `GET /v2/work/reference-targets?q&type`                  | `recall_work_targets`          |                          |
| List threads                             | `listThreads`              | `GET /v2/inbox/threads?box&about&target`                 | `recall_inbox_threads`         | `recall inbox threads`   |
| Get a thread                             | `getThread`                | `GET /v2/inbox/{id}`                                     | `recall_inbox_thread`          | `recall inbox thread`    |
| Get the decision queue                   | `getDecisionQueue`         | `GET /v2/work/decisions`                                 | `recall_work_decisions`        |                          |
| Get the Driver seat                      | `getDriverSeat`            | `GET /v2/work/seat`                                      | `recall_work_seat`             |                          |
| List Driver seat candidates              | `listDriverGrants`         | `GET /v2/work/seat/grants`                               | `recall_work_seat_grants`      |                          |
| Create a project                         | `createProject`            | `POST /v2/work/projects`                                 | `recall_work_project_create`   |                          |
| Archive a project                        | `archiveProject`           | `POST /v2/work/projects/{projectId}/archive`             | `recall_work_project_archive`  |                          |
| Add items to a project                   | `addProjectItems`          | `POST /v2/work/projects/{projectId}/items`               | `recall_work_project_add`      |                          |
| Remove an item from a project            | `removeProjectItem`        | `DELETE /v2/work/projects/{projectId}/items/{itemId}`    | `recall_work_project_remove`   |                          |
| Create an item                           | `createItem`               | `POST /v2/work/items`                                    | `recall_work_item_create`      | `recall work create`     |
| Edit an item                             | `patchItem`                | `PATCH /v2/work/items/{itemId}`                          | `recall_work_item_edit`        |                          |
| Transition an item                       | `transitionItem`           | `POST /v2/work/items/{itemId}/transitions`               | `recall_work_transition`       | `recall work transition` |
| Assign or transfer an owner or foreman   | `assignItem`               | `PUT /v2/work/items/{itemId}/assignment`                 | `recall_work_assign`           |                          |
| Append a note                            | `appendNote`               | `POST /v2/work/items/{itemId}/notes`                     | `recall_work_note`             | `recall work note`       |
| Add a reference                          | `addReference`             | `POST /v2/work/items/{itemId}/references`                | `recall_work_reference_add`    | `recall work link`       |
| Remove a reference                       | `removeReference`          | `DELETE /v2/work/items/{itemId}/references/{referenceId}` | `recall_work_reference_remove` |                         |
| Ask, answer, reply                       | `postInbox` (existing)     | `POST /v2/inbox`                                         | `recall_inbox_post` (existing) | `recall inbox post`      |
| Withdraw a question                      | `withdrawQuestion`         | `POST /v2/inbox/{id}/withdraw`                           | `recall_inbox_withdraw`        | `recall inbox withdraw`  |
| Mark a thread read                       | `markThreadRead`           | `POST /v2/inbox/{id}/read`                               | `recall_inbox_thread_read`     |                          |
| Decide                                   | `decide`                   | `PUT /v2/inbox/{id}/decision`                            | `recall_work_decide`           |                          |
| Transfer the Driver seat                 | `transferDriverSeat`       | `POST /v2/work/seat/transfer`                            | `recall_work_seat_transfer`    |                          |
| Give or take the Driver grant            | `grantDriver`, `revokeDriver` | `PUT`, `DELETE /v2/work/seat/grants/{clientId}`       | none: dashboard only (G4)      |                          |

The CLI carries what a session in hook mode needs, because a session in that mode reaches recall through the shell and has no MCP tools: reading, creating, transitioning, noting, linking and the question thread. Nothing a Driver does is on the CLI, since a device token is never the Driver.

## Storage

K28: `0009_work.sql` adds these tables to the account's Durable Object. Each carries `user_id` and leads its primary key with it, as every tenant table does, and every column is `NOT NULL`. Indexes, the FTS5 table and its triggers are hand-written in the migration, as recall's are. A value that may be absent has its own row, not a null.

| Table                     | Columns beyond `user_id`                                                                 | Key and integrity                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `work_items`              | `item_id`, `kind`, `title`, `statement`, `state`, `reason`, `item_version`, `last_movement_at`, `created_at` | PK item. `CHECK` on `kind` and `state`; `reason` is `''` unless Blocked or Dropped |
| `work_task_parents`       | `item_id`, `parent_item_id`                                                              | PK item. A trigger refuses a parent that is a task (S1)                           |
| `work_story_epics`        | `item_id`, `epic_item_id`                                                                | PK story. No row: a top-level story                                               |
| `work_epic_reviews`       | `item_id`, `review_at`                                                                   | PK epic                                                                           |
| `work_owners`             | `item_id`, `party_kind`, `party_id`                                                      | PK item. `CHECK (party_kind IN ('you','session'))`                                |
| `work_foremen`            | `item_id`, `session_id`                                                                  | PK story                                                                          |
| `work_session_bindings`   | `session_id`, `item_id`, `became`, `bound_at`                                            | PK session (K13). Index on item                                                   |
| `work_projects`           | `project_id`, `name`, `starts_at`, `ends_at`, `state`, `created_at`                      | PK project. `CHECK (ends_at >= starts_at)`                                        |
| `work_project_items`      | `project_id`, `item_id`                                                                  | PK both. Direct members only, at most 200 a project                               |
| `work_timeline`           | `item_id`, `seq`, `entry`, `kind`, `text`, `actor_kind`, `actor_id`, `as_driver`, `detail`, `at` | PK item and seq. `detail` is the entry's small JSON (from, to, field, reference id) |
| `work_references`         | `reference_id`, `item_id`, `type`, `target_id`, `created_by_kind`, `created_by_id`, `created_at` | PK reference. `UNIQUE (item_id, type, target_id)`                         |
| `work_reference_targets`  | `target_id`, `uri`, `target`, `state`, `read_at`, `readable`                             | PK target, the SHA-256 of the URI                                                |
| `work_driver_seat`        | `holder_kind`, `client_id`, `since`                                                      | PK `user_id`: one row an account. No row: You (D1)                                |
| `work_driver_grants`      | `client_id`, `created_at`                                                                | PK client                                                                         |
| `work_decisions`          | `question_id`, `answer_id`, `item_id`, `note_seq`, `text`, `author_kind`, `author_id`, `decided_at` | PK question (D10)                                                  |
| `work_items_fts`          | FTS5 over `work_items.title` and `statement`                                             | Kept by triggers on `work_items`                                                  |

`0010_inbox_threads.sql` adds the columns of K21 and `inbox_thread_reads (user_id, question_id, reader_kind, reader_id, read_through)`. Both files join `TENANT_MIGRATIONS` in `src/tenant-migrations.ts`, which `npm run migrations:tenant` already checks against the journal.

K29: Derived on read (S13). The tracker stores no rollup, stall, badge or count. One query per page walks descendants with a recursive CTE over `work_task_parents` and `work_story_epics`, and project content from `work_project_items` the same way, then aggregates:

| Value                         | Inputs                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Rollup (S11, W5)              | `work_items.state` over descendant or content tasks                                                         |
| Last movement (T1, K15)       | `MAX` of `last_movement_at` over the item and its descendants, and `last_activity_at` of their bound sessions |
| Needs an owner or a director  | `work_owners`, `work_foremen`, and whether the foreman's session is in `sessions`                          |
| Open questions, waiting       | `inbox_messages` with `about_item_id` in the set, a question, unanswered and not withdrawn                 |
| Reference rollup, waiting on  | `work_references` joined to `work_reference_targets` and `work_items`                                      |
| `nextStall`                   | The oldest open owner question plus 60 minutes, the review date, and last movement plus 60 minutes         |
| Lane counters (W7)            | The cards of the page at the board's level                                                                  |

Every write that is movement sets `last_movement_at` on the item it touches in its own transaction. An account's tracker is one person's work, so a recursive walk over a few thousand rows inside the object is the shape the session search already has; nothing is cached, so nothing goes stale.

K30: Events. Recall has no event log, and the tracker adds none. What leaves recall is the inbox's webhooks (K24). Tumpel's `ItemCreated` through `DecisionChanged` catalogue, the event stream and Web Push are not built.

## Dashboard rendering

[Project-management views](pm-layer-ux.md) is the source for every view, and its phone rules P1 to P5 bind every dashboard PR.

K31: The views are server-rendered pages in `src/work-page.ts`, framed by `src/page.ts` like every tab, and they run no script. Each page reads through the same handlers the routes serve. Every control is a link or a form post with the dashboard's CSRF token, posting to a `/dashboard/work/...` path whose handler calls the same operation the `/v2` route calls and redirects back (post, redirect, get). Menus are `<details>` elements. A refusal re-renders the page with the `Problem` text above the form, the field contents kept.

The one-minute badge rule (T3) holds on the Work board page alone: it carries `<meta http-equiv="refresh">` with the seconds to the earliest `nextStall.at` among its cards, never more than 60. The board has no text field, since every form is its own page, so a refresh never eats typing. The drill-down, inbox and queue re-read on load and on every post.

K32: Phone first. The base stylesheet is the phone layout at 360 and 390 wide; one `min-width: 640px` query widens it: lanes side by side, the drill-down's side column, the tab bar into the top bar. A control exists once in the markup and renders at both widths, so no Driver action exists only on a desktop. The viewport meta adds `interactive-widget=resizes-content`, pages size with `dvh`, and each form puts its primary action directly under its focused field, so both stay above the keyboard. Tap targets are 44 px boxes by the stylesheet, not by content.

K33: Each view reads only these operations:

| View            | Reads                                                                    | Writes                                                                                                              |
| --------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Work board      | `listProjects?level`, `listItems?project&level` per lane, `getDriverSeat` | `createProject`, `archiveProject`, `addProjectItems`, `removeProjectItem`                                          |
| Drill-down      | `getItem`, `listItems?parent`, `listTimeline`                            | `transitionItem`, `assignItem`, `patchItem`, `appendNote`, `addReference`, `removeReference`, `addProjectItems`, ask |
| Pickers         | `listItems?q`, `searchReferenceTargets`, `listProjects`                  | As the form they serve                                                                                              |
| Inbox           | `listThreads?box`, `getThread`                                           | `markThreadRead` for the sender or target, answer, reply, `withdrawQuestion`, and `decide` for the holder           |
| Decision queue  | `getDecisionQueue`                                                       | `decide`, reply, `assignItem`                                                                                       |
| Seat sheet      | `listDriverGrants`                                                       | `transferDriverSeat`, `grantDriver`, `revokeDriver`                                                                 |

### Acceptance criteria

Every dashboard PR for this layer meets these, checked by the reviewer on the screenshots the PR attaches:

1. Screenshots at 390 x 844 and 360 x 800 of each screen and state the PR touches (P5).
2. No horizontal scroll at either size (P1).
3. Every tap target at least 44 x 44 px, label inside (P2).
4. Every form and composer usable with the keyboard open: field and primary action in view without scrolling (P3).
5. No Driver action only on a desktop (P4).
6. Each view reads only the operations of K33, runs no script, and the Work board is the only page that refreshes itself.

## Checks

No new test suite comes with this layer, and nothing here asks for container tests. The PR runs what recall runs on every change: `npm test` (the Workers vitest pool and the hook tests), `npm run lint`, `npm run typecheck`, `npm run migrations:tenant`, and the `cargo` checks for the CLI. A test is added where Matthijs asks for one. Story 24's parity holds by construction (K6), and the dashboard criteria are checked on screenshots.

## Delivery

One holistic PR in recall carries the inbox changes, the tracker module, its routes, tools and CLI commands, the hook and listener field, and the dashboard views, with the screenshots the acceptance criteria ask for. One small PR each in Tumpel and CDE adds the optional `spineItem` of K14. Recall ships first; a provider that sets `RECALL_SPINE_ITEM` against an older recall is ignored, since an older hook never reads it.

## FAQ

### What stops a withdrawal racing Decide?

Both are calls into the account's one Durable Object, which runs one at a time. Whichever commits first wins, and the other reads its result (K20).

### Why does an answer stay a post on `/v2/inbox`?

The inbox already posts every message on one route with `kind`. An answer differs only in who may post it and that there is one (K22).

### Where does a note live?

In its row of `work_timeline`, in the account's Durable Object, beside the inbox and the artifact comments (K26).

### How does a stall badge appear when nothing happens?

Each read says when the next stall starts, and the Work board refreshes itself at that moment, at most a minute out (K29, K31).

### Can a session decide?

No. A call that names a session is never the Driver, and a device token never is either (K5, K7).

### Why not give the tracker its own thread store?

The product asks for one set of threads, which the inbox tools and the dashboard both read (Q1). A second store would be the cross-service problem again, inside one service.

## Appendix of terms

| Term          | Meaning                                                                         |
| ------------- | ------------------------------------------------------------------------------- |
| `via`         | How the Worker resolved the credential: dashboard, device or connector (K4)     |
| Driver action | A write only the seat allows the caller to make (K7)                            |
| Spine reference | The item URI a provider passes as `RECALL_SPINE_ITEM` at session start (K13)  |
| Bind          | Recall recording a session against the item its spine reference names (K13)     |
