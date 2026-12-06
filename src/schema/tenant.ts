import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import type { components } from "../../typespec/generated/paths";
import { vector } from "./columns";

// One account's own tables, in the Durable Object addressed by its user id. Every table here keeps
// its `user_id` column: one object holds one account, so the column is redundant and dropping it
// would rewrite every query for nothing.
//
// Tables and columns only, for the reason `./account` gives: the DESC indexes the keyset pages
// walk, the four FTS5 tables and their triggers are hand-written in `migrations/tenant/`.

export const sessions = sqliteTable(
  "sessions",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    deviceId: text("device_id").notNull(),
    deviceName: text("device_name").notNull().default(""),
    host: text("host").notNull(),
    cwd: text("cwd").notNull(),
    repo: text("repo").notNull(),
    branch: text("branch").notNull(),
    commitSubject: text("commit_subject").notNull(),
    startedAt: integer("started_at").notNull(),
    lastActivityAt: integer("last_activity_at").notNull(),
    prompts: integer("prompts").notNull(),
    focusFirst: text("focus_first").notNull(),
    focusLatest: text("focus_latest").notNull(),
    mode: text("mode", { enum: ["interactive", "headless", ""] }).notNull(),
    permissionMode: text("permission_mode").notNull(),
    pid: integer("pid").notNull(),
    seenAt: integer("seen_at").notNull().default(0),
    agentName: text("agent_name").notNull().default(""),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

export const sessionHistory = sqliteTable(
  "session_history",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    deviceId: text("device_id").notNull(),
    deviceName: text("device_name").notNull(),
    host: text("host").notNull(),
    cwd: text("cwd").notNull(),
    repo: text("repo").notNull(),
    branch: text("branch").notNull(),
    commitSubject: text("commit_subject").notNull(),
    startedAt: integer("started_at").notNull(),
    lastActivityAt: integer("last_activity_at").notNull(),
    prompts: integer("prompts").notNull(),
    focusFirst: text("focus_first").notNull(),
    focusLatest: text("focus_latest").notNull(),
    mode: text("mode", { enum: ["interactive", "headless", ""] }).notNull(),
    agentName: text("agent_name").notNull().default(""),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

// WITHOUT ROWID in `migrations/tenant/0005_peeks.sql`, which drizzle's schema cannot say. A peek
// with an empty digest is one nothing has answered yet.
export const sessionPeeks = sqliteTable(
  "session_peeks",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    peekId: text("peek_id").notNull(),
    digest: text("digest").notNull(),
    requestedAt: integer("requested_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId, table.peekId] })],
);

export const sessionIndex = sqliteTable(
  "session_index",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    archived: integer("archived").notNull(),
    bytes: integer("bytes").notNull(),
    chunks: integer("chunks").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId] })],
);

// `chunk_seq` is `session_chunks_fts`'s content_rowid, which is why it is an INTEGER PRIMARY KEY
// and why the delete trigger in `migrations/tenant/0001_tenant.sql` is load-bearing: SQLite hands
// a deleted rowid out again.
export const sessionChunks = sqliteTable(
  "session_chunks",
  {
    chunkSeq: integer("chunk_seq").primaryKey(),
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    speaker: text("speaker", { enum: ["user", "model"] }).notNull(),
    text: text("text").notNull(),
    embedding: vector("embedding").notNull(),
    at: integer("at").notNull(),
  },
  (table) => [
    unique().on(table.userId, table.sessionId, table.ordinal),
    index("session_chunks_by_time").on(table.userId, table.sessionId, table.at, table.speaker),
  ],
);

// WITHOUT ROWID in `migrations/tenant/0001_tenant.sql`, which drizzle's schema cannot say.
export const sessionRecords = sqliteTable(
  "session_records",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    file: text("file").notNull(),
    nextOrdinal: integer("next_ordinal").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId, table.file] })],
);

// WITHOUT ROWID likewise.
export const sessionOpenChunks = sqliteTable(
  "session_open_chunks",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    file: text("file").notNull(),
    speaker: text("speaker", { enum: ["user", "model"] }).notNull(),
    pieces: text("pieces").notNull(),
    at: integer("at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId, table.file, table.speaker] })],
);

export const usageEvents = sqliteTable(
  "usage_events",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    seq: integer("seq").notNull(),
    provider: text("provider").notNull(),
    account: text("account").notNull(),
    model: text("model").notNull(),
    prompts: integer("prompts").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cacheWriteTokens: integer("cache_write_tokens").notNull(),
    cacheReadTokens: integer("cache_read_tokens").notNull(),
    at: integer("at").notNull(),
    recordedAt: integer("recorded_at").notNull(),
    durable: integer("durable").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId, table.seq] })],
);

export const usageDaily = sqliteTable(
  "usage_daily",
  {
    userId: text("user_id").notNull(),
    day: text("day").notNull(),
    host: text("host").notNull(),
    repo: text("repo").notNull(),
    account: text("account").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    prompts: integer("prompts").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cacheWriteTokens: integer("cache_write_tokens").notNull(),
    cacheReadTokens: integer("cache_read_tokens").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.day, table.host, table.repo, table.account, table.provider, table.model],
    }),
  ],
);

export const labels = sqliteTable(
  "labels",
  {
    userId: text("user_id").notNull(),
    kind: text("kind", { enum: ["host", "account", "session"] }).notNull(),
    value: text("value").notNull(),
    label: text("label").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.kind, table.value] })],
);

export const countedFiles = sqliteTable(
  "counted_files",
  {
    userId: text("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    file: text("file").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.sessionId, table.file] })],
);

export const boardMessages = sqliteTable(
  "board_messages",
  {
    userId: text("user_id").notNull(),
    messageId: text("message_id").notNull(),
    scope: text("scope", { enum: ["fleet", "host", "session"] }).notNull(),
    target: text("target").notNull(),
    fromDeviceId: text("from_device_id").notNull(),
    fromHost: text("from_host").notNull(),
    fromName: text("from_name").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.messageId] })],
);

// What this account has published, one row per artifact. The bytes live in R2 under
// `<user id>/<name>/<rev>/<path>`, and `rev` is what makes a publish atomic: the new revision's
// files are written under a prefix no reader can reach, and the row moving forward is the publish.
// Which account a name belongs to is D1's `artifact_names`; everything the name holds is here.
//
// `last_writer` is the email a publish wrote onto the row rather than a key into `principals`: a
// display field read out of an account table would be this object reaching across the split on
// every listing, and the address that wrote the revision is what the reader is being told anyway.
export const artifacts = sqliteTable(
  "artifacts",
  {
    artifactSeq: integer("artifact_seq").primaryKey(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    rev: integer("rev").notNull(),
    type: text("type", { enum: ["site", "document", "audio"] }).notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    readPerm: text("read_perm", { enum: ["private", "account"] }).notNull(),
    writePerm: text("write_perm", { enum: ["owner", "account"] }).notNull(),
    entryPath: text("entry_path").notNull(),
    files: text("files").notNull(),
    fileCount: integer("file_count").notNull(),
    bytes: integer("bytes").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    lastWriter: text("last_writer").notNull(),
    // One incarnation of the name: a replace and a revert keep it, and an unpublish and a recreate
    // change it. Versions, comments and invites are keyed by it, so none of them outlive the
    // artifact they were written against.
    artifactId: text("artifact_id").notNull().default(""),
  },
  (table) => [unique().on(table.userId, table.name)],
);

// The revisions an artifact replaced and still keeps. Only the newest 9 are read; a row past them
// is a trim whose files the Worker has not yet deleted from R2.
export const artifactVersions = sqliteTable(
  "artifact_versions",
  {
    artifactId: text("artifact_id").notNull(),
    rev: integer("rev").notNull(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: ["site", "document", "audio"] }).notNull(),
    files: text("files").notNull(),
    bytes: integer("bytes").notNull(),
    lastWriter: text("last_writer").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.artifactId, table.rev] })],
);

// The session that published one version, which a comment on that version wakes.
export const artifactVersionSessions = sqliteTable(
  "artifact_version_sessions",
  {
    artifactId: text("artifact_id").notNull(),
    rev: integer("rev").notNull(),
    sessionId: text("session_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.artifactId, table.rev] }),
    index("artifact_version_sessions_session").on(table.sessionId),
  ],
);

export const artifactComments = sqliteTable(
  "artifact_comments",
  {
    artifactId: text("artifact_id").notNull(),
    artifactCommentId: text("artifact_comment_id").notNull(),
    rev: integer("rev").notNull(),
    body: text("body").notNull(),
    authorUserId: text("author_user_id").notNull(),
    authorEmail: text("author_email").notNull(),
    authorDevice: text("author_device").notNull(),
    status: text("status", { enum: ["Open", "Resolved"] }).notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.artifactId, table.artifactCommentId] })],
);

export const artifactCommentAnchors = sqliteTable(
  "artifact_comment_anchors",
  {
    artifactId: text("artifact_id").notNull(),
    artifactCommentId: text("artifact_comment_id").notNull(),
    path: text("path").notNull(),
    exact: text("exact").notNull(),
    prefix: text("prefix").notNull(),
    suffix: text("suffix").notNull(),
  },
  (table) => [primaryKey({ columns: [table.artifactId, table.artifactCommentId] })],
);

export const artifactCommentReplies = sqliteTable(
  "artifact_comment_replies",
  {
    artifactId: text("artifact_id").notNull(),
    artifactCommentReplyId: text("artifact_comment_reply_id").notNull(),
    artifactCommentId: text("artifact_comment_id").notNull(),
    body: text("body").notNull(),
    authorUserId: text("author_user_id").notNull(),
    authorEmail: text("author_email").notNull(),
    authorDevice: text("author_device").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.artifactId, table.artifactCommentReplyId] })],
);

// An unpublish in flight: the row is gone and these exact R2 keys are still to delete. Only the
// owner's next unpublish of the name finishes one.
export const artifactDeletions = sqliteTable("artifact_deletions", {
  artifactId: text("artifact_id").primaryKey(),
  userId: text("user_id").notNull(),
  name: text("name").notNull(),
  keys: text("keys").notNull(),
  createdAt: integer("created_at").notNull(),
  // Whether the account store has let go of the name. A retry that finds it set touches no claim
  // and no share, which by then can belong to a recreated artifact.
  released: integer("released", { mode: "boolean" }).notNull(),
});

// Which revision the next publish of a name owns, claimed before a byte of it lands, so two
// publishes racing under one name stream into prefixes of their own. The counter never goes back.
// WITHOUT ROWID in `migrations/tenant/0002_artifacts.sql`.
export const artifactRevisions = sqliteTable(
  "artifact_revisions",
  {
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    revNext: integer("rev_next").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.name] })],
);

// What this account remembers. `memory_seq` is `memories_fts`'s `content_rowid`, so it is an
// INTEGER PRIMARY KEY and the copy out of D1 preserves it: bm25 scores two rows of one query
// alike and leaves the rowid to settle them, so a re-numbered corpus answers the same query in
// another order with nothing failing anywhere.
//
// `embedding` is a quantized int8 vector bound as a blob and read back byte for byte. A vector
// re-encoded on the way across would shift every score a search computes from it.
export const memories = sqliteTable(
  "memories",
  {
    memorySeq: integer("memory_seq").primaryKey(),
    memoryId: text("memory_id").notNull().unique(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    type: text("type", { enum: ["user", "feedback", "project", "reference"] }).notNull(),
    body: text("body").notNull(),
    embedding: vector("embedding").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    recallCount: integer("recall_count").notNull(),
    lastRecalledAt: integer("last_recalled_at").notNull(),
  },
  // `memories_by_user_memory` is what a hydration and the recall count seek on. A set of memory
  // ids comes in as one JSON parameter, and with no index leading on both columns SQLite reaches
  // for `memories_by_recall_count (user_id=?)` and walks the account's whole range testing each
  // row: measured on a corpus of four hundred, reading five memories costs 405 rows without this
  // index and 20 with it, and the recall count's update 415 against 30.
  (table) => [unique().on(table.userId, table.name), index("memories_by_user_memory").on(table.userId, table.memoryId)],
);

// `memory_tags_by_tag` reads the primary key backwards: the key answers "what does this memory
// carry", and narrowing by scope asks "what carries this tag". Without it the planner scans the
// whole table whatever the scope holds, so a search narrowed to one tag costs the same as one
// narrowed to nothing — 1167 rows on a corpus of four hundred, against 84 with it.
export const memoryTags = sqliteTable(
  "memory_tags",
  {
    memoryId: text("memory_id")
      .notNull()
      .references(() => memories.memoryId, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.memoryId, table.tag] }),
    index("memory_tags_by_tag").on(table.tag, table.memoryId),
  ],
);

// WITHOUT ROWID likewise. The primary key is the whole of the single-taker guarantee.
export const boardPickups = sqliteTable(
  "board_pickups",
  {
    userId: text("user_id").notNull(),
    messageId: text("message_id").notNull(),
    sessionId: text("session_id").notNull(),
    deviceId: text("device_id").notNull(),
    host: text("host").notNull(),
    pickedUpAt: integer("picked_up_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.messageId] })],
);

// Kept independently of retained rows so expiry and eviction never reuse an id.
export const inboxCounters = sqliteTable("inbox_counters", {
  userId: text("user_id").primaryKey(),
  highWater: integer("high_water").notNull(),
});

export const inboxMessages = sqliteTable(
  "inbox_messages",
  {
    userId: text("user_id").notNull(),
    id: integer("id").notNull(),
    sender: text("sender").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    link: text("link"),
    kind: text("kind", { enum: ["message", "question"] })
      .notNull()
      .default("message"),
    // The retained parent at posting time. Replies in a question thread follow its root's
    // retention deadline and eviction.
    replyTo: integer("reply_to"),
    // The asking session, a caller-supplied label like `sender` and never checked.
    sessionId: text("session_id"),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    readAt: integer("read_at"),
    answerId: integer("answer_id").notNull().default(0),
    partyKind: text("party_kind").notNull().default(""),
    partyId: text("party_id").notNull().default(""),
    targetKind: text("target_kind", { enum: ["you", "session", "chat_agent"] })
      .notNull()
      .default("you"),
    targetId: text("target_id").notNull().default(""),
    aboutItemId: text("about_item_id").notNull().default(""),
    withdrawnAt: integer("withdrawn_at").notNull().default(0),
    options: text("options", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

export const inboxThreadReads = sqliteTable(
  "inbox_thread_reads",
  {
    userId: text("user_id").notNull(),
    questionId: integer("question_id").notNull(),
    readerKind: text("reader_kind").notNull(),
    readerId: text("reader_id").notNull(),
    readThrough: integer("read_through").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questionId, table.readerKind, table.readerId] })],
);

export const inboxThreadArchives = sqliteTable(
  "inbox_thread_archives",
  {
    userId: text("user_id").notNull(),
    questionId: integer("question_id").notNull(),
    readerKind: text("reader_kind").notNull(),
    readerId: text("reader_id").notNull(),
    archivedAt: integer("archived_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.questionId, table.readerKind, table.readerId] })],
);

// Where an inbox event is POSTed. The secret signs every delivery, so it is kept as it was handed
// out rather than as the digest a device or OAuth token is kept as: a digest can check a secret,
// not sign with one. `events` is a JSON array of event types.
export const webhooks = sqliteTable(
  "webhooks",
  {
    userId: text("user_id").notNull(),
    id: text("id").notNull(),
    url: text("url").notNull(),
    events: text("events").notNull(),
    secret: text("secret").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

type WebhookDelivery = components["schemas"]["WebhookDelivery"];

// Every delivery recall made, with the outcome of its latest attempt. The id is the `webhook-id`
// it went out with, and the body is kept byte for byte, so a redelivery is the same message a
// receiver's duplicate guard recognises. Rows go after the inbox's retention, with the answer.
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    userId: text("user_id").notNull(),
    id: text("id").notNull(),
    webhookId: text("webhook_id").notNull(),
    event: text("event").$type<WebhookDelivery["event"]>().notNull(),
    body: text("body").notNull(),
    status: text("status").$type<WebhookDelivery["status"]>().notNull(),
    responseCode: integer("response_code"),
    createdAt: integer("created_at").notNull(),
    attemptedAt: integer("attempted_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("webhook_deliveries_by_webhook").on(table.userId, table.webhookId, table.createdAt),
  ],
);
