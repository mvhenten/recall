import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import type { components } from "../../typespec/generated/paths";

// The INTEGER PRIMARY KEY keeps the FTS content rowid stable across VACUUM.
export const workItems = sqliteTable(
  "work_items",
  {
    itemSeq: integer("item_seq").primaryKey().notNull(),
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    kind: text("kind", { enum: ["Task", "Story", "Epic"] }).notNull(),
    title: text("title").notNull(),
    statement: text("statement").notNull(),
    state: text("state", { enum: ["Open", "Blocked", "DoneMet", "DoneDropped"] }).notNull(),
    reason: text("reason").notNull(),
    itemVersion: integer("item_version").notNull(),
    lastMovementAt: integer("last_movement_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    unique().on(table.userId, table.itemId),
    check("work_items_kind", sql`${table.kind} IN ('Task', 'Story', 'Epic')`),
    check("work_items_state", sql`${table.state} IN ('Open', 'Blocked', 'DoneMet', 'DoneDropped')`),
    check("work_items_reason", sql`${table.state} IN ('Blocked', 'DoneDropped') OR ${table.reason} = ''`),
  ],
);

export const workTaskParents = sqliteTable(
  "work_task_parents",
  {
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    parentItemId: text("parent_item_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId] })],
);

export const workStoryEpics = sqliteTable(
  "work_story_epics",
  {
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    epicItemId: text("epic_item_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId] })],
);

export const workOwners = sqliteTable(
  "work_owners",
  {
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    partyKind: text("party_kind", { enum: ["you", "session"] }).notNull(),
    partyId: text("party_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.itemId] }),
    check("work_owners_party_kind", sql`${table.partyKind} IN ('you', 'session')`),
  ],
);

export const workForemen = sqliteTable(
  "work_foremen",
  {
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    sessionId: text("session_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId] })],
);

export const workSessionBindings = sqliteTable(
  "work_session_bindings",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    itemId: text("item_id").notNull(),
    outcome: text("outcome", { enum: ["Owner", "Foreman", "Bound", "Unknown", "Done"] }).notNull(),
    boundAt: integer("bound_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.sessionId] }),
    check("work_session_bindings_outcome", sql`${table.outcome} IN ('Owner', 'Foreman', 'Bound', 'Unknown', 'Done')`),
  ],
);

export const workProjects = sqliteTable(
  "work_projects",
  {
    userId: text("user_id").notNull(),
    projectId: text("project_id").notNull(),
    name: text("name").notNull(),
    state: text("state", { enum: ["Open", "Inactive", "Archived"] }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.projectId] })],
);

export const workProjectItems = sqliteTable(
  "work_project_items",
  {
    userId: text("user_id").notNull(),
    projectId: text("project_id").notNull(),
    itemId: text("item_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.projectId, table.itemId] })],
);

export const workTimeline = sqliteTable(
  "work_timeline",
  {
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    seq: integer("seq").notNull(),
    entry: text("entry").notNull(),
    kind: text("kind").notNull(),
    text: text("text").notNull(),
    actorKind: text("actor_kind").notNull(),
    actorId: text("actor_id").notNull(),
    detail: text("detail").notNull(),
    at: integer("at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId, table.seq] })],
);

export const workReferences = sqliteTable(
  "work_references",
  {
    userId: text("user_id").notNull(),
    referenceId: text("reference_id").notNull(),
    itemId: text("item_id").notNull(),
    type: text("type").notNull(),
    targetId: text("target_id").notNull(),
    createdByKind: text("created_by_kind").notNull(),
    createdById: text("created_by_id").notNull(),
    clientName: text("client_name").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.referenceId] }),
    unique().on(table.userId, table.itemId, table.type, table.targetId),
    index("work_references_by_target").on(table.userId, table.type, table.targetId, table.itemId),
  ],
);

export const workReferenceTargets = sqliteTable(
  "work_reference_targets",
  {
    userId: text("user_id").notNull(),
    targetId: text("target_id").notNull(),
    target: text("target").notNull(),
  },
  // work_reference_targets_by_uri, an index on lower(json_extract(target, '$.uri')), is hand-written
  // in 0022_github_movement.sql because drizzle-kit cannot write an expression index.
  (table) => [primaryKey({ columns: [table.userId, table.targetId] })],
);

export const workDecisions = sqliteTable(
  "work_decisions",
  {
    userId: text("user_id").notNull(),
    questionId: integer("question_id").notNull(),
    answerId: integer("answer_id").notNull(),
    itemId: text("item_id").notNull(),
    noteSeq: integer("note_seq").notNull(),
    text: text("text").notNull(),
    authorKind: text("author_kind").notNull(),
    authorId: text("author_id").notNull(),
    decidedAt: integer("decided_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questionId] })],
);

export const workChangeSeq = sqliteTable("work_change_seq", {
  userId: text("user_id").primaryKey().notNull(),
  seq: integer("seq").notNull(),
});

type WorkEvent = components["schemas"]["WorkEvent"];
type WorkEventData =
  | components["schemas"]["AnswerPostedData"]
  | components["schemas"]["ArtifactCommentedData"]
  | components["schemas"]["WorkEventBellData"];

export const workEvents = sqliteTable(
  "work_events",
  {
    userId: text("user_id").notNull(),
    seq: integer("seq").notNull(),
    type: text("type").$type<WorkEvent["type"]>().notNull(),
    actorKind: text("actor_kind").$type<WorkEvent["actor"]["kind"]>().notNull(),
    actorId: text("actor_id").notNull(),
    items: text("items", { mode: "json" }).$type<WorkEvent["items"]>().notNull(),
    threads: text("threads", { mode: "json" }).$type<WorkEvent["threads"]>().notNull(),
    projectId: text("project_id"),
    data: text("data", { mode: "json" }).$type<WorkEventData>().notNull(),
    sessions: text("sessions", { mode: "json" }).$type<WorkEvent["sessions"]>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.seq] })],
);

export const workBoardColumns = sqliteTable(
  "work_board_columns",
  {
    userId: text("user_id").notNull(),
    columnId: text("column_id").notNull(),
    name: text("name").notNull(),
    holds: text("holds", { enum: ["Open", "Done"] }).notNull(),
    position: integer("position").notNull(),
    hidden: integer("hidden", { mode: "boolean" }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.columnId] }),
    unique().on(table.userId, table.name),
    check("work_board_columns_holds", sql`${table.holds} IN ('Open', 'Done')`),
  ],
);

export const workItemColumns = sqliteTable(
  "work_item_columns",
  {
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    columnId: text("column_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.itemId] })],
);

export const workSessionCredentials = sqliteTable(
  "work_session_credentials",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    viaKind: text("via_kind", { enum: ["device", "connector"] }).notNull(),
    credentialId: text("credential_id").notNull(),
    providerSessionId: text("provider_session_id"),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

export const workPullMerges = sqliteTable(
  "work_pull_merges",
  {
    userId: text("user_id").notNull(),
    targetId: text("target_id").notNull(),
    mergeSha: text("merge_sha").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.targetId] }),
    index("work_pull_merges_by_sha").on(table.userId, table.mergeSha),
  ],
);
