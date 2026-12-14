# Project-management layer: technical spec

| Field   | Value                                                                                                                                                      |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status  | Proposed                                                                                                                                                   |
| Scope   | The contract, storage, wire shape and rendering of the tracker the product and views docs describe, as recall builds it, and the one field a provider adds |
| Related | [Product behaviour](pm-layer-product.md), [Project-management views](pm-layer-ux.md), [README: API](../README.md#api)                                      |

## Summary

The tracker is one set of operations in `typespec/main.tsp`, served under `/v2/work` and `/v2/inbox` by the Worker. Its rows live in the account's own Durable Object, beside the sessions, the inbox and the artifacts, in tables of their own. The remote connector, `recall mcp` and the dashboard call those routes and decide nothing themselves. The dashboard is the React single-page app of the dashboard refactor, which calls `/v2` through the TypeSpec-generated client (K31). Every product rule is checked in the Durable Object, in the transaction that commits the write, so a refusal reads the same on every surface.

Questions, answers and replies are inbox messages, so Decide writes the answer, the Decision note and the decision row in one SQLite transaction. The machinery the Tumpel spec needed to span two services is gone: no receiver, no questions credential, no binding before the write, no wake cursor, no open-question mirror, no party closures. A provider passes one optional item reference when it starts a session, and recall binds the session record it already keeps.

Product rules keep their ids (S, B, T, W, D, Q, I, N, R, G, A, M). This spec numbers its own decisions K1 onward. The views doc's layout rules are cited as V1 to V11.

## Sources

This spec re-targets [tumpel/.github `docs/pm-layer-spec.md`](https://github.com/tumpel/.github/blob/main/docs/pm-layer-spec.md) and the architect ruling on [tumpel/.github#11](https://github.com/tumpel/.github/pull/11). What holds from them: the spine models and their unions, the state table, the patch and assignment shapes, derived-on-read rollups and stalls, `nextStall`, the brief builder, reference classification by URI shape, and the dashboard acceptance criteria. What does not apply, and why:

| Tumpel spec                                                         | Here                                                                                                                                    |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Party URIs under `/t/<tenantId>/`, the envelope as labels           | Parties are typed columns inside one account (K3). Only items and reference targets have URIs                                           |
| Questions credential, receiver, `recall_receivers`, delivery verify | Threads are local rows. Nothing receives a delivery (ruling items 2, 15, 16, 17)                                                        |
| `decision_bindings`, `decision_answers`, Finish, bound text         | One transaction writes all three halves (K20; ruling items 11, 12)                                                                      |
| `open_questions`, `source_version`, `ThreadChanged`                 | Open questions are read from `inbox_messages` in the same query (ruling items 6, 9, 10)                                                 |
| `party_closures`, `seat_withdrawals`, `close-party`                 | No members leave an account. Withdraw is a local update ordered against Decide by the object (ruling items 3, 4, 5, 13)                 |
| `agent_thread_cursors`, wake turns, a new reply event               | The provider wakes its session from the existing `answer.posted` webhook, which now also carries later replies (K24; ruling items 7, 8) |
| R2 bodies for note text, ADR-010 exception                          | Text is bounded per row and stays in SQLite, as inbox bodies and comments do (ruling item 19 does not arise)                            |
| Tenant event log, event stream, Web Push                            | No event log and no Web Push. The open dashboard hears each change on one WebSocket from the account's `Mailbox` (K30)                  |
| GitHub App webhooks into the control plane                          | A repository or organization webhook reports movement only. Recall makes no call to GitHub (K27, K37)                                   |
| `Items_startAgent`                                                  | Dropped. A provider starts the session with a spine reference (K13)                                                                     |
| 30 operations needing API-rule approval                             | Recall has no such rule. The operations are listed here for review                                                                      |

## Boundary with memory

K1: The tracker is a module of its own: `src/work.ts` for its rules and queries, `src/schema/work.ts` for its tables, the PM pages in the single-page app's source tree that the dashboard refactor sets up, and `migrations/tenant/0009_work.sql` for its schema. `drizzle.tenant.config.ts` names both schema files. The inbox changes sit in the inbox's own files: `src/inbox.ts`, the inbox functions of `src/store.ts`, `src/webhooks.ts` and `migrations/tenant/0010_inbox_threads.sql`.

K2: The boundary is by function, not by file. The tracker reuses the existing session functions (`putSession`, `listSessions`) and inbox functions (`postInbox`, the thread read, `markInboxRead`, the purge and eviction) and extends them where K13 and K21 to K25 say. It never calls, changes or reads the memory functions, tables, routes, tools or instructions: the `memories`, `memory_tags` and `memories_fts` tables, every memory function in `src/store.ts`, `src/rank.ts`, the embedding calls, the `/v2/memories` routes, the `recall_save`, `recall_search`, `recall_get`, `recall_list`, `recall_edit` and `recall_delete` tools, the MCP and hook memory instructions, the `recall save|search|get|list|edit|delete|inject` commands, and the memory hooks (`recall-memories.mjs`, `save-memory.mjs`, `redirect-memory.mjs`, `memory-files.mjs`). In `hooks/session-start.mjs` the memory context it emits stays as it is; K13 adds the spine lines beside it. No tracker row holds an embedding, and `work_items_fts` is a separate FTS5 table with its own triggers (M1 to M4).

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
  ItemOwner: ItemOwnerTarget,  // { kind: "ItemOwner"; itemId: ItemId }, resolved when asked (Q5)
}
```

`party_kind` is one of `you`, `session` and `chat_agent`, and `party_id` is the session id, the OAuth client id, or the empty string. Every column is `NOT NULL`, as recall's tables are.

K4: `Caller` in `src/device.ts` gains `via`, set where the Worker resolves the credential, and nothing else changes for the routes that ignore it:

```ts
type Via = { kind: "dashboard" } | { kind: "device" } | { kind: "connector"; clientId: string; signInId: string };
```

The dashboard's Access sign-in on `/v2` (K34) sets `dashboard`, a `/v2` device token sets `device`, and a connector access token sets `connector` with the `client_id` and the `sign_in_id` of its `oauth_tokens` row. `sign_in_id` is new: the consent that issues a code mints it, `oauth_codes` and `oauth_tokens` carry it, and the refresh exchange copies it from the redeemed refresh token to the new pair, so it names one connector sign-in for as long as its tokens rotate (D1 migration `migrations/0028_connector_sign_ins.sql`, K28). The single connector device row stays as it is.

K5: A tracker write takes an optional `sessionId` in its body, and the MCP tools take `session_id`, as the inbox post does. Recall looks the id up only against the calling credential, never across the account:

| `via`       | The id is tied to the caller when                                       | Tied    | Not tied, or no id         |
| ----------- | ----------------------------------------------------------------------- | ------- | -------------------------- |
| `device`    | `work_session_credentials` holds that id with the caller's `device_id`  | Session | You                        |
| `connector` | `work_session_credentials` holds that id with the caller's `sign_in_id` | Session | ChatAgent with that client |
| `dashboard` | never                                                                   | -       | You                        |

`work_session_credentials` is the association: `putSession` writes it inside its own transaction only when no `session_history` row exists for the session before its upsert, its first sync since recall began, keyed by the session, with the syncing credential (the device id, or the connector `sign_in_id`), and never changes it on a later sync. `sessions.device_id`, which a later sync rewrites, is never read for authority. A session first synced before `0009_work` is never tied: recall cannot prove which credential first synced it, so every id it names stays context only and it acts as you or as the chat agent, while its wake address (K24) keeps working. Nothing is backfilled. An id that is not tied is context only: it is stored on the timeline entry or message as the label it is and grants nothing (A1). The `session_id` on an inbox question is a separate thing, the wake address (K24): it is kept as given, tied or not, and grants nothing.

## Grants

K6: Every rule runs in `src/work.ts` inside the Durable Object call that commits the write. The Worker passes the `Caller` with its `via` and decides nothing. MCP tools reach the same handlers through the connector's existing `route(method, path, body)`, and the dashboard calls the same `/v2` routes through the generated client with the dashboard caller (K34), so story 24 holds by construction.

K7: Recall has no Driver seat. The chat agent you talk to acts for you because you say so, and recall needs no mechanism for that. Every write is a plain write any caller on the account may make: You on the dashboard, a chat agent through the connector, a device through the CLI or `recall mcp`, or a session. No write is refused for the kind of caller; the resolved party is recorded as the author and grants nothing. Recall's `Problem` stays `{ error }`.

K9: The connector's MCP instructions gain one line: an agent passes its own `session_id` on every tracker write. Every tracker tool, `recall_work_decide` and the column tools included, is registered on both the remote connector and `recall mcp`.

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
model EpicItem  { kind: "Epic";  itemId: ItemId; title: ItemTitle; endCondition: ItemStatement; owner: Ownership; state: ItemState; itemVersion: safeint; createdAt: safeint; }
union Item { Task: TaskItem, Story: StoryItem, Epic: EpicItem }

model Rollup { metTasks: int32; allTasks: int32; } // S11, W5

@discriminated(#{ envelope: "none", discriminatorPropertyName: "reason" })
union Stall {
  None: NotStalled,                // { reason: "None" }
  WaitingOnQuestion: WaitingStall, // { reason: "WaitingOnQuestion"; since: offsetDateTime; questionId: InboxId }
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
  column: ColumnId;           // K35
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
  Epic: EpicPatch,   // { kind: "Epic"; itemVersion; title?; endCondition? }
}
```

Every model in `main.tsp` carries `@extension("additionalProperties", false)` and its OpenAPI twin, as the existing models do; the sketches leave them out. Instants a person sets are `offsetDateTime`, as the session document's are, and row times are epoch milliseconds as `safeint`, as the inbox's are.

K10: `createItem` takes `{ item: TaskCreate | StoryCreate | EpicCreate; assignment?: ItemAssignment; sessionId? }`. An empty statement or a parent that breaks S1 answers 400. When the request supplies `sessionId` and omits `assignment`, `createItem` applies the default assignment in S4. `patchItem` follows the inbox's absent-field rule: an absent field keeps its value. A stale `itemVersion` answers 409. A patch whose `kind` is not the item's answers 400.

K11: `transitionItem` takes one `ItemTransition`. A transition the state table does not list answers 409 naming the current state. Any write but a note or a reference on a Done item answers 409 `item is done (S7)`.

## Projects

```typespec
@pattern("^prj_[0-9a-f]{32}$") scalar ProjectId extends string;
enum ProjectState { Open, Inactive, Archived }
model Project { projectId: ProjectId; name: SessionText; state: ProjectState; createdAt: safeint; }
model ProjectCreate { name: SessionText; }
model ProjectStateRequest { state: ProjectState.Open | ProjectState.Inactive; sessionId?: string; }
model ProjectLane { project: Project; rollup: Rollup; stalledCards: int32; openQuestions: int32; hiddenCards: int32; }
enum ItemLevel { Epic, Story, Task }
```

K12: `listProjects` takes `state` (default `Open`) and `level`, which W7's stalled counter counts at. The projects that hold an item come with `getItem`'s `memberships`, so no second read serves them. `addProjectItems` takes up to 100 ids and answers the lane; an item already in the content changes nothing. `removeProjectItem` on an item held through an ancestor answers 409 naming the ancestor's title. Both take an open or an inactive project and answer 409 on an archived one. `archiveProject` on an archived project answers it unchanged. `setProjectState` switches a project between `Open` and `Inactive` and records `project.changed`. Asking for the state the project already has answers it unchanged and records nothing. An archived project answers 409 `project is archived`.

## Board columns

```typespec
@pattern("^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$") scalar ColumnId extends string;
@minLength(1) @maxLength(40) scalar ColumnName extends string;
enum ColumnHolds { Open, Done }
model BoardColumn { columnId: ColumnId; name: ColumnName; holds: ColumnHolds; hidden: boolean; }
model BoardColumns { columns: BoardColumn[]; } // board order, hidden columns included
model ColumnCreate { name: ColumnName; holds: ColumnHolds; after?: ColumnId; } // no after: first
model ColumnRename { name: ColumnName; }
model ColumnOrder { columnIds: ColumnId[]; } // every column exactly once
model ColumnVisibility { hidden: boolean; }
model ItemPlacement { columnId: ColumnId; itemVersion: safeint; sessionId?: string; }
```

K35: Columns are stored configuration, mapped onto item states (F1 to F7), and served by `/v2` like every tracker operation, so the dashboard and MCP edit them through the same calls.

- **Defaults.** With no row in `work_board_columns`, `listBoardColumns` answers the five defaults with the fixed ids `todo`, `planned`, `in-progress`, `review` and `done`, the first four holding Open and the last Done. The first column edit writes those five rows and then applies the edit, in one transaction. A new column gets a `col_` id.
- **Who edits.** `createBoardColumn`, `renameBoardColumn`, `reorderBoardColumns` and `hideBoardColumn` are plain writes (K7, F4), and every party reads. A duplicate name, a 13th column, or hiding the last visible column of its class answers 409 naming the rule. A reorder that does not list every column exactly once answers 400, and an unknown id answers 404.
- **Mapping.** An item's column is derived on read (K29) in one place, `columnOf`. It is the item's `work_item_columns` row when that names a column of the item's class; otherwise it is the first visible column of that class. A row whose column is hidden keeps the card off the board and counts it in its row's `hiddenCards` (F6); `listItems` still answers the card with that `column`, which is the list the count opens. Since F4 keeps a visible column for each class, every item whose placement is not hidden has a visible column.
- **Moves.** `placeItem` is a plain write (K7). Into a column of the item's class, it writes the placement and an Edit timeline entry with field `column`. From an Open column into a Done column, it runs the Meet transition of K11 and the placement in one transaction. From a Done column into an Open column, it answers 409 (S7). Into a hidden column, it answers 409. A Meet or Drop through `transitionItem` deletes the item's placement row, so the item reads in the first visible Done column. Block and Unblock leave the row alone.
- **Storage.** `work_board_columns` and `work_item_columns` (K28) sit in `0009_work.sql` with the other tracker tables, outside recall's memory code (K2). Every column write bumps `work_change_seq` (K30).

## Binding a session

K13: The binding rides on the session document the host already sends:

1. A provider that starts a session for an item sets `RECALL_SPINE_ITEM` in the harness's environment to the item's URI, `https://<hostname>/items/<itemId>`. The provider also sets `RECALL_PROVIDER_SESSION_ID` to its own session ID.
2. `hooks/session-start.mjs` writes `spineItem` into the session's registry record beside `cwd` and `repo`. `SessionStart` fires again on resume and on compact and rewrites that record; the rewrite keeps the `spineItem` and `providerSessionId` the record already holds and takes the corresponding environment variable only when the record has none. When the record carries one, the hook also runs `recall work brief <item>` and leads the injected context with the brief.
3. The listener carries both fields on every `PUT /v2/sessions/:sessionId` when present. `SessionSync` accepts `spineItem?: ItemUri` and `providerSessionId?: string`.
4. `putSession` writes the session's credential association (K5) and settles the binding inside its own existing transaction, by calling `settleBinding(tx, caller, sessionId, spineItem)` from `src/work.ts` after its upsert. `settleBinding` runs only when the syncing credential equals the session's `work_session_credentials` row in that transaction; when it does not, or there is no row, the sync ignores `spineItem` and records no outcome, so only the tied credential settles the binding or writes a timeline entry as the session. The first such sync that carries a reference settles it and records exactly one outcome in `work_session_bindings`, keyed by the session: `Owner`, `Foreman`, `Bound`, `Unknown` (no such item) or `Done`. A later sync finds the row and changes nothing, whatever reference it carries, so a session that settled `Unknown` or `Done` stays unbound (B2). The upsert and the outcome commit together. `tieSession` writes `providerSessionId` as `work_session_credentials.provider_session_id` on a new tie. The tied credential can fill the field once on a later sync. The mapping survives expiry of the live session row and grants no permissions.
5. `Owner` is recorded when the item is an Open task or epic with no owner, and the session becomes its owner; `Foreman` when it is an Open story with no foreman; otherwise `Bound`. Each of the three appends a timeline entry with the session as actor.

K14: Providers supply the optional spine reference and their session ID in the harness environment.

- **Tumpel.** `Sessions_start` (`tumpel_session_start`, `tumpel session start`) gains `spineItem?: string`, an `https` URI, and the guest sets it as `RECALL_SPINE_ITEM` in the harness environment of that session's turns. Tumpel stores nothing of it and validates only that it is an `https` URI of at most 2,048 bytes. The guest sets `RECALL_PROVIDER_SESSION_ID` to the Tumpel session ID on every turn.
- **CDE.** Its session start request gains the same optional `spineItem`, set the same way as `RECALL_SPINE_ITEM` beside the `CDE_CONNECTOR_RECALL` token it already sets. CDE supplies its own session ID as `RECALL_PROVIDER_SESSION_ID`.

K15: Recall marks a foreman Active at read time when its `sessions` row has `last_activity_at` later than the current time minus `SESSION_TTL_MS`. Otherwise, Recall marks the foreman Inactive. Active or Inactive is display only for every foreman. Liveness never decides needs a director or the queue (S4). Both are reads of the session tables, which the tracker writes only through K13's settle.

## The decision queue

```typespec
model QuestionEntry { kind: "Question"; questionId: InboxId; enteredAt: safeint; asker: Party; about: ItemRef; links: ReferenceView[]; }
model Decision { questionId: InboxId; answerId: InboxId; noteSeq: safeint; text: NoteText; decidedBy: Party; decidedAt: safeint; }
model DecisionQueue { entries: QuestionEntry[]; history: Decision[]; }
model DecideInput { text: InboxBody; } // the inbox's 4,096-byte bound, so the answer and the note hold the same text
```

K18: `getDecisionQueue` answers open questions to You about an item, from `inbox_messages`, ordered by `created_at` then `id`, at most 100. `needsAssignment` on the item card applies S3: a `work_foremen` row directs a story, a `work_owners` row owns a task or epic, and project membership comes from `work_project_items` rows for the item and its ancestors. History lists `work_decisions` of the last 7 days, newest first (D13). Every party reads it.

K20: `decide` is one `PUT /v2/inbox/{id}/decision`, one idempotent operation that any caller on the account may make (K7). The Worker parses `DecideInput` first, so a text over the inbox body bound of 4,096 UTF-8 bytes is a 400 before anything runs. One Durable Object transaction then does the rest, in this order:

1. Read `work_decisions` for the question. A row with the same text answers it, 200, and writes and delivers nothing. A row with other text answers 409 with the decided text and its author (D10).
2. Read the question: it must be a question, target You, be about an item, and be open (no answer, not withdrawn), or 409 naming its state.
3. Post the answer through the inbox's own post function, as K22 answers any question, with the caller as sender party, named as the Decision note names it, so it spends the question's reserved slot (K23); append the Decision note to the item; insert the `work_decisions` row with the answer id and the note's seq.
4. Commit, then deliver `answer.posted` by K24's rule.

The object runs one call at a time, so a concurrent Decide and a withdrawal each see the other's commit or none of it. The first to commit wins: a later withdrawal finds an answer and answers 409, and a Decide after a withdrawal fails step 2 (Q7). There is no binding, no Deciding state and nothing to finish (D11).

## Questions in the inbox

K21: The inbox stays one table, `inbox_messages`, and its wire contract stays as the released CLI reads it: `kind` is still `message` or `question` in every request and response, and an answer is still a message in the thread's `replies`. `0010_inbox_threads.sql` adds columns, each `NOT NULL` with a default:

| Column                     | Default     | Meaning                                                    |
| -------------------------- | ----------- | ---------------------------------------------------------- |
| `answer_id`                | `0`         | On a question: the id of its answer, or 0 (I4)             |
| `party_kind`, `party_id`   | `''`        | The sender party (K5). `sender` stays the free label it is |
| `target_kind`, `target_id` | `you`, `''` | A question's target (I1). An existing question targets you |
| `about_item_id`            | `''`        | A question's subject item, or none                         |
| `withdrawn_at`             | `0`         | When the sender withdrew it (I3)                           |

The same migration backfills what the old rows already say. Each question's `answer_id` becomes the id of its first retained message whose `reply_to` names it, which is what the old inbox treated as its answer, so an answered question never reopens and never takes a second answer. Each question's `party_kind` and `party_id` become `session` and its `session_id` where it has one, keeping the asking session as its sender.

`session_id` stops being required on a question (I2). `InboxQuestionPost` gains `target?: QuestionTarget`, `about?: ItemId` and `options?: InboxOption[]` (at most 6, each 1 to 200 characters; Q9). A reply can carry `as?: "answer" | "reply"` and an optional `session_id` for caller party resolution (K5). Only a question stores its wake address in `session_id`. Responses gain `answerId`, `withdrawnAt`, `target`, `about`, `options` and the caller's `archived` on a question; the released CLI ignores fields it does not know, and its `InboxPost` never sends the new ones.

K22: The thread operations reuse the inbox's routes:

| Operation          | Route                                                  | Rule                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `askQuestion`      | `POST /v2/inbox`, `kind: "question"`                   | Every party (Q5). `ItemOwner` resolves to the owner or foreman in the same transaction. A question to You about an item enters the decision queue (D8)                                  |
| `answerQuestion`   | `POST /v2/inbox`, `reply_to`, `as: "answer"`           | Any caller; one about an item only by Decide (403 `answer it with Decide`). A second answer, or one to a withdrawn question, is 409 (I3, I4)                                            |
| `replyToQuestion`  | `POST /v2/inbox`, `reply_to`, `as: "reply"`            | Any caller (Q6). Before or after the answer (D12). Withdrawn is 409                                                                                                                     |
| `withdrawQuestion` | `POST /v2/inbox/{id}/withdraw`                         | Any caller. Answered is 409, a repeat succeeds (Q7)                                                                                                                                     |
| `markThreadRead`   | `POST /v2/inbox/{id}/read`                             | Any caller; writes that reader's receipt (I7)                                                                                                                                           |
| `listThreads`      | `GET /v2/inbox/threads?box=&about=&target=&q=&unread=` | Every party; `box` is `to-me`, `from-me`, `answered` or `archived`, as Q8 and Q10 assign them for the calling party; `q` matches the question, its replies and the subject item's title |
| `archiveThreads`   | `POST /v2/inbox/archive`                               | Each party for itself (Q10, K36)                                                                                                                                                        |
| `deleteThreads`    | `POST /v2/inbox/delete`                                | Any caller (Q11, K36)                                                                                                                                                                   |
| `getThread`        | `GET /v2/inbox/{id}` (existing)                        | Every party; answers `{message, replies}` as today, the answer among the replies and named by `message.answerId`                                                                        |

A post with `reply_to` and no `as` keeps today's meaning: to an open question with no answer, from the question's target, or a chat agent on a question to You, it is the answer; otherwise it is a reply. So `recall inbox post --reply-to` from a released CLI, and a chat agent answering a question to you, work as they do now.

K23: Capacity and retention, in the inbox's existing post transaction (I4, I6). A thread is its root question and the messages whose `reply_to` names it.

- Admission budgets one answer per question: a post that is not an answer is admitted only while the retained messages plus the open questions without an answer stay under 1,000, so every admitted question keeps a slot for its answer. An answer, Decide's included, is admitted to any open question whatever the count; the one-time ceiling for questions open at migration is the next bullet's 2,000. A full inbox refuses other posts with 429, as now.
- Questions already open when `0010` runs, up to 1,000 of them, hold no reserved slot. Because an answer is never refused for capacity, every one of them can be answered without evicting anything, and the inbox may then hold up to 2,000 messages. Other posts stay refused until closed threads expire or are evicted and the count falls under 1,000; from then on the reservation rule keeps it there.
- A thread has one deadline, its root's `expires_at`, and goes as a unit at that deadline: root, answer, replies and read receipts together, so a late reply never outlives its thread. An open question's thread does not expire. Every answer or withdrawal after `0010` sets the deadline to the later of the root's `expires_at` and 30 days after the close, so a question answered after 30 days stays readable for 30 days, as any message is. A thread already closed when `0010` runs keeps its stored `expires_at`.
- Eviction past 1,000 evicts whole read threads, oldest root first, with their receipts, and never an open question's thread. A message outside any thread evicts as it does now.

K24: Webhooks. `answer.posted` keeps its Standard Webhooks payload `{type: "answer.posted", timestamp, data: {sessionId, questionId, answerId}}`. It covers posts replying to a question with a `session_id` when the existing wake rules apply, including its answer. When the asker replies as a tied Session party, only its answer produces a wake. `data.answerId` names the new message. A successful delivery writes a read receipt through that message when the question's asker is tied to the addressed session. The outcome and any receipt commit together.

A registration selects its types through `events`. The other types are `item.created`, `item.assigned`, `item.edited`, `item.transitioned`, `item.placed`, `item.noted`, `item.referenced`, `item.unreferenced`, `item.decided`, `column.changed`, `project.changed`, `session.bound`, `question.asked`, `reply.posted`, `thread.withdrawn`, `thread.archived` and `thread.deleted`. Their signed body is `{type, timestamp, data: {seq}}`. The OpenAPI document at `/openapi.json` publishes every type in `webhooks`.

The work event and pending delivery rows commit together. The Tenant Durable Object attempts each delivery in the background after commit. The ID is `msg_<webhookId>_<seq>` for the first attempt and every redelivery. The delivery log keeps 30 days. After that, redelivery can rebuild the body for the original ID from the account's stored event if its type is subscribed and the event is at least as recent as the registration.

A receiver keeps the last `seq` it processed. Each delivery prompts one bearer-authenticated `GET /v2/webhooks/{id}/events?after=<seq>` for the account's stored events of the registration's selected types, in sequence order. The record includes `seq`, `type`, `actor`, `items`, `threads`, `sessions` and `projectId` on project events. `GET /v2/me` gives the receiver the `accountId` for its credential.

K36: Archive and delete (Q10 to Q12), in the inbox's own code (`src/inbox.ts` and the inbox functions of `src/store.ts`) and outside the memory code (K2). Dismiss is `archiveThreads` for the calling reader; there is no third primitive.

```typespec
model ThreadArchive { ids: InboxId[]; archived: boolean; } // 1 to 100 distinct question ids
model ThreadDelete { ids: InboxId[]; }                     // 1 to 100 distinct question ids
```

- **One transaction, all or nothing.** Each call runs in one Durable Object transaction. An id that names no question answers 404, and a delete of an open question answers 409. The `Problem` names every refused id with its rule, and nothing is written. Per item is a call with one id.
- **Archive.** It writes or deletes the caller's row in `inbox_thread_archives`, keyed by question and reader party, and archiving also writes that reader's receipt (K25). The answer, reply and Decide posts of K22 and K20 delete the thread's archive rows in their own transaction. Archive leaves K23 as it is: the thread keeps its deadline and its place in the count, and it evicts as any read thread does.
- **Delete.** It removes the root, its answer, its replies, their receipts and their archive rows in one transaction, for everyone. Only a closed thread (answered or withdrawn) can be deleted, so no open question's reserved answer slot (K23) is ever released by a delete, and the count drops by the thread's messages at once. A Decide on a deleted question fails K20's step 3 with 404, and a repeat of a Decide already made still answers its stored decision by step 2. The `work_decisions` row and the Decision note stay (N1, D13), and the queue history shows that decision with its thread gone. Decide is one transaction (K20), so there is never a bound or unfinished Decide for a delete to cut.
- **Events.** Each batch records one `thread.archived` or `thread.deleted` event (K30).

K25: Per-reader read state (I7) is a table, `inbox_thread_reads`, keyed by question and reader party, holding the id read through. The purge and the eviction of K23 delete a thread's receipts in the same transaction as its root. The account-wide `read_at` that `recall inbox unread` and `read` use is untouched.

## Notes and briefs

```typespec
enum NoteKind { Supervisor, Choice, Decision }
@minLength(1) @maxLength(20000) scalar NoteText extends string;
model Note { itemId: ItemId; seq: safeint; kind: NoteKind; text: NoteText; author: Party; createdAt: safeint; }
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

K26: One append-only primitive with a kind. `appendNote` has no update or delete route, and no operation names a note for writing (N1). Every timeline entry is one row of `work_timeline`, numbered by the item's next `seq` in the transaction that writes it; a note's text sits in its row, as an inbox body or an artifact comment does. The timeline has no lifetime cap, so an append-only trail can never lock an item: each entry's text is bounded (a note at 20,000 characters, a reason at 1,000), and `listTimeline` reads by `seq` descending, 50 a page, filtered by `entry` and note `kind`.

A brief is Markdown built on read in N4 order by one function, `buildBrief`, which `getBrief`, the MCP tool and `recall work brief` all call, so every caller gets the same text for the same item at the same moment (N6). Its limit is 32,768 bytes. Over it, the brief drops the item's Choice notes oldest first and says how many; still over, it answers 413 naming its size and the limit (N5). It reads at most three items (S1) and never a memory (M3).

## References

```typespec
enum ReferenceType { Implements, Blocks, Reviews, Mentions }
union ReferenceTarget {
  Issue: IssueTarget,             // { target: "Issue"; uri }
  PullRequest: PullRequestTarget, // { target: "PullRequest"; uri }
  Artifact: ArtifactTarget,       // { target: "Artifact"; uri; name }
  File: FileTarget,               // { target: "File"; uri }
  Doc: DocTarget,                 // { target: "Doc"; uri }
  Item: ItemTarget,               // { target: "Item"; uri; itemId: ItemId }
}
union TargetState {
  Artifact: ArtifactState,       // { version: safeint; openComments: int32 }
  File: FileState,               // also a doc, an issue and a pull request (R3)
  Item: ItemTargetState,         // { state: ItemState }
  Unknown: UnknownState,         // an item or artifact that no longer exists
}
model Reference { referenceId: string; itemId: ItemId; type: ReferenceType; target: ReferenceTarget; createdBy: Party; createdAt: safeint; }
union ReferencePick {
  Item: ItemPick,         // { kind: "Item"; itemId: ItemId }, from the picker's search row
  Artifact: ArtifactPick, // { kind: "Artifact"; name: string }, from the picker's search row
  Issue: UrlPick,         // { kind: "Issue"; url: InboxLink }, from the URL field
  PullRequest: UrlPick,   // { kind: "PullRequest"; url }
  Doc: UrlPick,           // { kind: "Doc"; url }
  File: UrlPick,          // { kind: "File"; url }
}
model ReferenceAdd { type: ReferenceType; target: ReferencePick; sessionId?: string; }
model ReferenceView { reference: Reference; state: TargetState; }
model ReferenceRollup { implements?: { implemented: int32; total: int32; readyToClose: boolean }; blocks: int32; review?: string; }
```

K27: The caller names the target's kind and id; recall never guesses a kind from a URL. The picker posts the kind and id of the row picked from its item and artifact search, or the kind chosen beside its URL field and the URL. `addReference` validates the pair once, in the shared operation every surface calls:

- An `Item` must name an item of the account, and an `Artifact` must name an artifact published by the account.
- An `Issue` must be `https://github.com/<owner>/<repo>/issues/<n>`, a `PullRequest` `.../pull/<n>`. A `Doc` or `File` is any `https` URL except one on the deployment's own hostname or its artifact hostname: what recall serves is referenced by its typed kind, so no URL can point a reference at a memory, a dashboard page or a route (M3).
- The type must take the kind (R1), or 400.

The id is the SHA-256 of item, type, kind and id, so adding a link twice answers the existing one. An item holds at most 100 references.

Every surface reads live state through one function, `resolveTargets`, in the same Durable Object call that reads the items: the board's cards, `listItems`, `getItem`, the queue and the brief all call it, so every surface applies the same rule. It takes the distinct targets of the whole read and resolves each once:

- An item from `work_items`, and an artifact from the account's artifact rows through the artifact module's own read, in the same query. One that no longer exists reads Unknown.
- An issue, a pull request, a doc or a file is the stored URL with its kind and reads File: a link with no state (R3). Recall makes no call to GitHub and holds no GitHub token. It receives GitHub webhook deliveries and uses them for movement only (K37).

`searchReferenceTargets` searches items by title through `work_items_fts` and the account’s artifacts by name through the artifact search the Artifacts tab already runs. It returns one bounded page of at most 50 matches of each kind. Issues, pull requests, docs and files are entered in the URL field.

## GitHub movement

K37: Movement (T1) is GitHub activity on a linked pull request or issue, and a check suite on a linked pull request's merge commit. `createItem` sets the first `last_movement_at`, and only a matched delivery writes it after that.

- `ensureGithubHook` (`PUT /v2/work/github-hook`) creates the account's `github_hooks` row with a random 32-byte secret on the first call and answers the same row on every later call. It answers the delivery URL `https://<hostname>/v2/github/<userId>`, the secret as 64 hex characters, and the six events: `pull_request`, `pull_request_review`, `pull_request_review_comment`, `issues`, `issue_comment` and `check_suite`. No MCP tool returns the secret. `recall work github-hook` prints GitHub's create-hook body, so the secret goes to `gh` through a pipe.
- `receiveGithubDelivery` (`POST /v2/github/{userId}`) takes no bearer, because the signature is its credential. The Worker answers 404 when no `principals` row names the user id and 413 for a body over 1 MiB, before it calls the tenant object. The object verifies `X-Hub-Signature-256` with `crypto.subtle.verify` against the hook secret and answers 401 when the account has no hook or the signature does not match.
- Subjects are `pull_request.html_url` for the three pull request events and `issue.html_url` for `issues` and `issue_comment`. A `check_suite` names `<repository.html_url>/pull/<n>` for each `pull_requests[].number`, plus every target whose `work_pull_merges.merge_sha` equals `check_suite.head_sha`. GitHub owner and repository names are case-insensitive, so the object lowercases each URL and finds every target whose stored URI matches it in lower case, through the expression index `work_reference_targets_by_uri`. Reference and target ids keep the URI as entered (K27), so the match covers rows stored before K37. References of every type match. `ping` and every other event answer 204 and write nothing.
- A `pull_request` delivery with `pull_request.merged` true upserts `merge_commit_sha` into `work_pull_merges` for each matched target. That row links a later check suite on the merge commit, which is how a deploy reports, back to the card.
- A match sets `last_movement_at = max(last_movement_at, now)` on every matched item in one transaction, bumps `work_change_seq` and publishes `WorkChanged` to the account's `Mailbox`. It writes no timeline entry, no `work_events` row and no webhook delivery, and it leaves `item_version` alone, so a concurrent `patchItem` keeps its version.

## Operations

All routes sit behind the `/v2` bearer auth and the dashboard's Access sign-in (K34), except `receiveGithubDelivery`, which the signature authenticates (K37). Each is one `op` in a `@route("/v2/work")` namespace of `main.tsp` (or the inbox's), with an `operationId` and a `Problem` on every refusal. The MCP column names the tool that calls the route, where one exists.

| Intent                                     | `operationId`            | Route                                                                     | MCP tool                       | CLI                       |
| ------------------------------------------ | ------------------------ | ------------------------------------------------------------------------- | ------------------------------ | ------------------------- |
| List projects with rollups and counters    | `listProjects`           | `GET /v2/work/projects?state&level`                                       | `recall_work_projects`         |                           |
| List items                                 | `listItems`              | `GET /v2/work/items?kind&q&parent&state&stalled&questions&project&cursor` | `recall_work_items`            | `recall work items`       |
| Get an item (memberships, links, sessions) | `getItem`                | `GET /v2/work/items/{itemId}`                                             | `recall_work_item`             | `recall work item`        |
| List an item's timeline                    | `listTimeline`           | `GET /v2/work/items/{itemId}/timeline?entry&kind&cursor`                  | `recall_work_timeline`         |                           |
| Read a brief                               | `getBrief`               | `GET /v2/work/items/{itemId}/brief`                                       | `recall_work_brief`            | `recall work brief`       |
| Search reference targets                   | `searchReferenceTargets` | `GET /v2/work/reference-targets?q&type`                                   | `recall_work_targets`          |                           |
| List threads                               | `listThreads`            | `GET /v2/inbox/threads?box&about&target&q&unread`                         | `recall_inbox_threads`         | `recall inbox threads`    |
| Get a thread                               | `getThread`              | `GET /v2/inbox/{id}`                                                      | `recall_inbox_thread`          | `recall inbox thread`     |
| Get the decision queue                     | `getDecisionQueue`       | `GET /v2/work/decisions`                                                  | `recall_work_decisions`        |                           |
| Create a project                           | `createProject`          | `POST /v2/work/projects`                                                  | `recall_work_project_create`   |                           |
| Archive a project                          | `archiveProject`         | `POST /v2/work/projects/{projectId}/archive`                              | `recall_work_project_archive`  |                           |
| Mark a project active or inactive          | `setProjectState`        | `PUT /v2/work/projects/{projectId}/state`                                 | `recall_work_project_state`    |                           |
| Add items to a project                     | `addProjectItems`        | `POST /v2/work/projects/{projectId}/items`                                | `recall_work_project_add`      |                           |
| Remove an item from a project              | `removeProjectItem`      | `DELETE /v2/work/projects/{projectId}/items/{itemId}`                     | `recall_work_project_remove`   |                           |
| Create an item                             | `createItem`             | `POST /v2/work/items`                                                     | `recall_work_item_create`      | `recall work create`      |
| Edit an item                               | `patchItem`              | `PATCH /v2/work/items/{itemId}`                                           | `recall_work_item_edit`        |                           |
| Transition an item                         | `transitionItem`         | `POST /v2/work/items/{itemId}/transitions`                                | `recall_work_transition`       | `recall work transition`  |
| Assign or transfer an owner or foreman     | `assignItem`             | `PUT /v2/work/items/{itemId}/assignment`                                  | `recall_work_assign`           |                           |
| Append a note                              | `appendNote`             | `POST /v2/work/items/{itemId}/notes`                                      | `recall_work_note`             | `recall work note`        |
| Add a reference                            | `addReference`           | `POST /v2/work/items/{itemId}/references`                                 | `recall_work_reference_add`    | `recall work link`        |
| Remove a reference                         | `removeReference`        | `DELETE /v2/work/items/{itemId}/references/{referenceId}`                 | `recall_work_reference_remove` |                           |
| Ask, answer, reply                         | `postInbox` (existing)   | `POST /v2/inbox`                                                          | `recall_inbox_post` (existing) | `recall inbox post`       |
| Withdraw a question                        | `withdrawQuestion`       | `POST /v2/inbox/{id}/withdraw`                                            | `recall_inbox_withdraw`        | `recall inbox withdraw`   |
| Archive or unarchive threads (dismiss)     | `archiveThreads`         | `POST /v2/inbox/archive`                                                  | `recall_inbox_archive`         |                           |
| Delete threads                             | `deleteThreads`          | `POST /v2/inbox/delete`                                                   | `recall_inbox_delete`          |                           |
| Mark a thread read                         | `markThreadRead`         | `POST /v2/inbox/{id}/read`                                                | `recall_inbox_thread_read`     |                           |
| Decide                                     | `decide`                 | `PUT /v2/inbox/{id}/decision`                                             | `recall_work_decide`           |                           |
| List the board's columns                   | `listBoardColumns`       | `GET /v2/work/columns`                                                    | `recall_work_columns`          |                           |
| Add a column                               | `createBoardColumn`      | `POST /v2/work/columns`                                                   | `recall_work_column_create`    |                           |
| Rename a column                            | `renameBoardColumn`      | `PUT /v2/work/columns/{columnId}/name`                                    | `recall_work_column_rename`    |                           |
| Reorder the columns                        | `reorderBoardColumns`    | `PUT /v2/work/columns/order`                                              | `recall_work_columns_reorder`  |                           |
| Hide or show a column                      | `hideBoardColumn`        | `PUT /v2/work/columns/{columnId}/hidden`                                  | `recall_work_column_hide`      |                           |
| Move a card to a column                    | `placeItem`              | `PUT /v2/work/items/{itemId}/column`                                      | `recall_work_place`            |                           |
| Hear changes (K30)                         | `workEvents`             | `GET /v2/work/events`, WebSocket upgrade, dashboard only                  | none                           |                           |
| Answer the account's GitHub hook (K37)     | `ensureGithubHook`       | `PUT /v2/work/github-hook`                                                | none                           | `recall work github-hook` |
| Receive a GitHub delivery (K37)            | `receiveGithubDelivery`  | `POST /v2/github/{userId}`, signed, no bearer                             | none                           |                           |

The CLI carries what a session in hook mode needs, because a session in that mode reaches recall through the shell and has no MCP tools: reading, creating, transitioning, noting, linking and the question thread. Decide and the column edits are on `recall mcp` and the connector, not CLI commands.

## Storage

K28: `0009_work.sql` adds these tables to the account's Durable Object. Each carries `user_id` and leads its primary key with it, as every tenant table does, and every column is `NOT NULL`. Indexes, the FTS5 table and its triggers are hand-written in the migration, as recall's are. A value that may be absent has its own row, not a null.

| Table                    | Columns beyond `user_id`                                                                                        | Key and integrity                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `work_items`             | `item_id`, `kind`, `title`, `statement`, `state`, `reason`, `item_version`, `last_movement_at`, `created_at`    | PK item. `CHECK` on `kind` and `state`; `reason` is `''` unless Blocked or Dropped                   |
| `work_task_parents`      | `item_id`, `parent_item_id`                                                                                     | PK item. A trigger refuses a parent that is a task (S1)                                              |
| `work_story_epics`       | `item_id`, `epic_item_id`                                                                                       | PK story. No row: a top-level story                                                                  |
| `work_owners`            | `item_id`, `party_kind`, `party_id`                                                                             | PK item. `CHECK (party_kind IN ('you','session'))`                                                   |
| `work_foremen`           | `item_id`, `session_id`                                                                                         | PK story                                                                                             |
| `work_session_bindings`  | `session_id`, `item_id`, `outcome`, `bound_at`                                                                  | PK session (K13). `outcome` is `Owner`, `Foreman`, `Bound`, `Unknown` or `Done`. Index on item       |
| `work_projects`          | `project_id`, `name`, `state`, `created_at`                                                                     | PK project                                                                                           |
| `work_project_items`     | `project_id`, `item_id`                                                                                         | PK both. Direct members only, at most 200 a project                                                  |
| `work_timeline`          | `item_id`, `seq`, `entry`, `kind`, `text`, `actor_kind`, `actor_id`, `detail`, `at`                             | PK item and seq. `detail` is the entry's small JSON (from, to, field, reference id)                  |
| `work_references`        | `reference_id`, `item_id`, `type`, `target_id`, `created_by_kind`, `created_by_id`, `client_name`, `created_at` | PK reference. `UNIQUE (item_id, type, target_id)`                                                    |
| `work_reference_targets` | `target_id`, `target`                                                                                           | PK target, the SHA-256 of the URI                                                                    |
| `work_decisions`         | `question_id`, `answer_id`, `item_id`, `note_seq`, `text`, `author_kind`, `author_id`, `decided_at`             | PK question (D10)                                                                                    |
| `work_items_fts`         | FTS5 over `work_items.title` and `statement`                                                                    | Kept by triggers on `work_items`                                                                     |
| `work_change_seq`        | `seq`                                                                                                           | PK `user_id`: one row an account, bumped by every write K30 names                                    |
| `work_board_columns`     | `column_id`, `name`, `holds`, `position`, `hidden`, `created_at`                                                | PK column. `UNIQUE (user_id, name)`, `CHECK (holds IN ('Open','Done'))`. No rows: the defaults (K35) |
| `work_item_columns`      | `item_id`, `column_id`                                                                                          | PK item. No row: the first visible column of the item's class (K35)                                  |
| `github_hooks`           | `secret`, `created_at`                                                                                          | PK `user_id`: one hook an account (K37)                                                              |
| `work_pull_merges`       | `target_id`, `merge_sha`                                                                                        | PK target. Index on `merge_sha` (K37)                                                                |

`0009_work.sql` also adds `work_session_credentials (user_id, session_id, via_kind, credential_id)`, PK session (K5). `0010_inbox_threads.sql` adds the columns of K21 with their backfill, and `inbox_thread_reads (user_id, question_id, reader_kind, reader_id, read_through)` and `inbox_thread_archives (user_id, question_id, reader_kind, reader_id, archived_at)`, PK question and reader (K36). `0009_work` and `0010_inbox_threads` are registered in `TENANT_MIGRATIONS` in `src/tenant-migrations.ts`, after `0008_artifact_review`, which `npm run migrations:tenant` checks against the journal. The account tables live in D1, which the tenant runner never touches, so `migrations/0028_connector_sign_ins.sql`, adding `sign_in_id` to `oauth_codes` and `oauth_tokens` (K4), is the next file of the D1 sequence after `0027_artifact_invites.sql`, applied by the deploy's D1 migration step like the others. `0022_github_movement.sql` adds `github_hooks`, `work_pull_merges` and the hand-written index `work_reference_targets_by_uri` on `(user_id, lower(json_extract(target, '$.uri')))`, and is registered in `TENANT_MIGRATIONS` after `0021_podcast_type`.

K29: Derived on read (S13). The tracker stores no rollup, stall, badge or count. One query per page walks descendants with a recursive CTE over `work_task_parents` and `work_story_epics`, and project content from `work_project_items` the same way, then aggregates:

| Value                        | Inputs                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rollup (S11, W5)             | `work_items.state` over descendant or content tasks                                                                                                                                                            |
| Last movement (T1, K37)      | `MAX` of `last_movement_at` over the item and its descendants                                                                                                                                                  |
| Needs an owner or a director | S3's assignment rule                                                                                                                                                                                           |
| Open questions, waiting      | `inbox_messages` with `about_item_id` in the set, a question, unanswered and not withdrawn                                                                                                                     |
| Reference rollup, waiting on | `work_references` joined to `work_reference_targets` and `work_items`                                                                                                                                          |
| `nextStall`                  | The oldest open owner question plus 60 minutes, last movement plus 60 minutes while no open item blocks the item, and the moment an Active foreman's session leaves the live sessions (K15)                    |
| Lane counters (W7)           | Aggregated over all of the project's content before the page is cut: stalled cards at the board's level, and distinct open questions over every item of the content, so paging and filtering never change them |

`createItem` and a matched GitHub delivery are the only writes of `last_movement_at` (K37). An account's tracker is one person's work, so a recursive walk over a few thousand rows inside the object is the shape the session search already has; nothing is cached, so nothing goes stale.

K30: Events. Each named work change appends one tenant `work_events` row in the write's transaction, using the new `work_change_seq` value as its sequence. The row feeds both the dashboard's `WorkChanged` frame and the webhooks selected in K24. The account's `Mailbox` Durable Object holds the dashboard's hibernating WebSockets.

- `GET /v2/work/events` answers only a WebSocket upgrade. It takes the dashboard caller with the subprotocol CSRF token and the Origin check of K34, since a browser sends no custom header on an upgrade. The Worker hands it to the caller's `Mailbox`, which accepts it with the tag `work`. Host sockets carry no tag, so news and orders never reach a dashboard socket, and a `work` frame never reaches a host.
- A batch records one event with the IDs of all affected items and threads. The dashboard receives `{ "event": "WorkChanged", "seq": n, "items": [...], "threads": [...] }`. Read receipts, expiry and evictions from top-level inbox messages can advance the dashboard sequence without recording a work event.
- The event records the sessions bound to affected items, including owners and foremen. A question adds its resolved session target. A reply adds the nearest question's asker and session target. Thread deletion adds both for every removed question. Recall deduplicates these IDs, excludes the actor's own session and includes `providerSessionId` from the tie when present (K13).
- Opening the socket and receiving each frame refresh the open PM views and invalidate cached queries for closed views. After each close, the SPA waits a fixed 5 seconds before reconnecting, with no backoff, attempt cap, or Reconnect button.
- A stall begins without a write, so the board sets one timer to the earliest `nextStall.at` of its cards and re-reads at that moment. That is a scheduled read at a known instant, not polling, and it keeps T3's one-minute rule exactly.

## Dashboard rendering

[Project-management views](pm-layer-ux.md) is the source for every view, and its layout rules V1 to V11 bind every dashboard PR.

K31: The views are pages of the React single-page app the dashboard refactor builds. They use its setup and add nothing to it: the shadcn/ui component set, Tailwind config, build and TypeSpec-generated client that it takes from the Tumpel dashboard, with TanStack Query for reads and TanStack Router for the page routes. Every read and write uses the generated client to call a `/v2` operation of this spec through the `/api/v2` lane, the same API that the CLI and the MCP tools call. There is no browser-only route, no form post and no dashboard handler of its own (MCP and UI parity, story 24). A refusal shows the `Problem` text above the form, with the field contents kept. The views follow the refactor's loading and error states.

For its sender and its target, opening a thread calls `markThreadRead` and then `getThread`. For any other reader it calls only `getThread`.

The views stay current by K30's events. A write re-reads what it changed, and nothing polls.

K32: Wide first. The views fill the page width, and the board's configured columns run left to right, with project or epic rows across them, in their own horizontally scrolling area (V1, V2, K35). A card renders only the face of V3, the Done column starts collapsed, and the card's detail is one component shown on hover, on focus and on open, so the keyboard reaches all of it (V3, V4). Under 640 px the views stay usable, and a control exists once in the component tree and renders at every width, so no action is lost on a phone (V5). Every color and type value comes from the theme tokens of the views doc's Color, Theme and Typography sections, defined beside #210's palette in `src/tokens.ts` and exposed through the `@theme inline` block of `web/src/styles.css`, in a pastel light and dark variant.

K33: Each view reads only these operations:

| View           | Reads                                                                                                                                                                                                                                                                                                            | Writes                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Work board     | `listProjects?state` once per state for the project list; on a project's board `listBoardColumns`, `listItems?kind=Epic&project`, `listItems?parent&kind&project` per epic row and `listItems?kind&project` for the No epic row (with `kind` set, `parent` matches every descendant of that kind, by K29's walk) | `createProject`, `setProjectState`, `archiveProject`, `addProjectItems`, `removeProjectItem`, `placeItem`            |
| Column editor  | `listBoardColumns`                                                                                                                                                                                                                                                                                               | `createBoardColumn`, `renameBoardColumn`, `reorderBoardColumns`, `hideBoardColumn`                                   |
| Drill-down     | `getItem`, `listItems?parent`, `listTimeline`                                                                                                                                                                                                                                                                    | `transitionItem`, `assignItem`, `patchItem`, `appendNote`, `addReference`, `removeReference`, `addProjectItems`, ask |
| Pickers        | `listItems?q`, `searchReferenceTargets`, `listProjects`, `listSessions` (K33a), `getItem`                                                                                                                                                                                                                        | As the form they serve                                                                                               |
| Inbox          | `listThreads?box&q&unread&about&target`, `getThread`                                                                                                                                                                                                                                                             | `markThreadRead`, answer, reply, `withdrawQuestion`, `archiveThreads`, `deleteThreads`, and `decide`                 |
| Decision queue | `getDecisionQueue`, `getThread`                                                                                                                                                                                                                                                                                  | `decide`, reply, and `archiveThreads` and `deleteThreads` on history entries                                         |
| Every view     | `GET /v2/work/events` (K30)                                                                                                                                                                                                                                                                                      | None                                                                                                                 |

K33a: The Assign and Ask forms read the account's live sessions through `listSessions`, the read `GET /v2/sessions` and the Sessions tab already make, and the item through `getItem`. They offer only the choices the rule allows:

| Form                         | Choices                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Assign or transfer an owner  | You, and each live session (task or epic, S2)                                                                                  |
| Assign or transfer a foreman | Each live session (story, S2), so a foreman is assigned from the phone too (V5)                                                |
| Ask                          | You, the item's owner or foreman (`ItemOwner`), You about an item, which enters the decision queue (D8), and each live session |

A chat agent is not offered as an Ask target: recall keeps no listing of connector sign-ins, so a question to a chat agent is asked through the API, where `target` names it.

K34: The dashboard on `/api/v2`. The PM layer depends on the dashboard refactor's two PRs in recall and adds no auth of its own: #209 (crew c69313fe), which makes `/v2` accept the dashboard's Access sign-in and hosts the app, and #210 (crew 3d276ef6), the React single-page app with shadcn/ui on the Tumpel dashboard's setup and its generated client. The PM layer relies on what they build:

1. A request that carries `Authorization: Bearer` takes the device or connector path exactly as today and never reads a cookie, so no token path gets weaker.
2. A request to `/api/v2` is the dashboard when its `CF_Authorization` cookie verifies against the dashboard's Access application (`ACCESS_AUD`) and names an invited email, as #209 and #210 do.
3. CSRF: every cookie-authenticated request, reads included, carries `x-recall-csrf` matching the refactor's `__Host-` CSRF cookie (double submit), and any `Origin` it sends equals this origin. Another site can set neither without a preflight, which recall never grants. The cookie name is whichever of #209 and #210 merges.
4. The PM layer adds one thing on top. #210 names the cookie caller the `dashboard` device, but for the tracker that caller must be `via: dashboard` (K4), never `device`, so its writes are You's (K5). W1 sets it where the cookie lane resolves the caller.
5. A browser sets no header on a WebSocket upgrade, so `GET /api/v2/work/events` (K30) carries the CSRF token as the subprotocol `recall-csrf.<token>`, and the Worker checks it against the cookie, and the `Origin`, before it hands the socket to the `Mailbox`.

### Acceptance criteria

Every dashboard PR for this layer meets these, checked by the reviewer on the screenshots the PR attaches:

1. Screenshots at 1440 x 900 and 1920 x 1080 of each screen and state the PR touches, one with a card's detail shown on focus, and one phone sanity screenshot at 390 x 844 (V6).
2. The board fills the width at both desktop sizes (V1).
3. Horizontal scroll is allowed for lanes and columns, inside the board's area only (V2).
4. Cards show only the face of V3; all other detail appears on hover, focus or open, and is reachable by keyboard (V3, V4). The Done column is collapsed by default (V2). An item opens in the side panel, never a page (V7).
5. The phone stays usable, with no action lost (V5).
6. Each view calls only the operations of K33 and K33a through the generated client, posts to no browser-only route, and stays current from K30's events with no polling.
7. Color and type come only from the theme tokens of the views doc's Color and Typography sections: no hex value and no weight above 500 in a PM component, text contrast at least 4.5:1, and every color paired with a word or name.
8. The inbox and the queue are dense triage views (views doc "Triage"): answer in place, bulk archive and delete, filters and search always visible, and every action reachable by its default key and the command menu.

## Checks

No new test suite comes with this layer, and nothing here asks for container tests. The PR runs what recall runs on every change: `npm test` (the Workers vitest pool and the hook tests), `npm run lint`, `npm run typecheck`, `npm run migrations:tenant`, and the `cargo` checks for the CLI. A test is added where Matthijs asks for one. Story 24's parity holds by construction (K6, K31), and the dashboard criteria are checked on screenshots.

## Delivery

The PM layer builds on the dashboard refactor's two PRs in recall: #209, the `/v2` Access sign-in and app hosting (K34), and #210, the single-page app whose setup K31 uses. One holistic PR in recall carries the inbox changes, the tracker module, its routes, tools and CLI commands, K30's event socket, the hook and listener field, and the PM pages of the SPA, with the screenshots the acceptance criteria ask for. The PM pages are the first pages to ship on the SPA, and they need only the refactor's setup and K34. #210 ports the existing pages; the order in which they move is its to state. One small PR each in Tumpel and CDE adds the optional `spineItem` of K14. Recall ships first; a provider that sets `RECALL_SPINE_ITEM` against an older recall is ignored, since an older hook never reads it.

## FAQ

### What stops a withdrawal racing Decide?

Both are calls into the account's one Durable Object, which runs one at a time. Whichever commits first wins, and the other reads its result (K20).

### Why does an answer stay a post on `/v2/inbox`?

The inbox already posts every message on one route with `kind`. An answer differs only in that there is one (K22).

### Where does a note live?

In its row of `work_timeline`, in the account's Durable Object, beside the inbox and the artifact comments (K26).

### How does a stall badge appear when nothing happens?

Each read says when the next stall starts, and the board sets one timer to that moment and re-reads then. Every change that comes from a write arrives as a K30 event (K29, K30).

### Can a session decide?

Yes. Decide is a plain write any caller on the account may make (K7, K20).

### Why not give the tracker its own thread store?

The product asks for one set of threads, which the inbox tools and the dashboard both read (Q1). A second store would be the cross-service problem again, inside one service.

## Appendix of terms

| Term            | Meaning                                                                      |
| --------------- | ---------------------------------------------------------------------------- |
| `via`           | How the Worker resolved the credential: dashboard, device or connector (K4)  |
| Spine reference | The item URI a provider passes as `RECALL_SPINE_ITEM` at session start (K13) |
| Bind            | Recall recording a session against the item its spine reference names (K13)  |
