import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableName,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias, type SQLiteColumn, type SQLiteTable, union, unionAll } from "drizzle-orm/sqlite-core";
import type { z } from "zod";
import type { components } from "../typespec/generated/paths";
import type {
  ArtifactCommentAnchorSchema,
  ArtifactCommentPageSchema,
  ArtifactCommentPostedSchema,
  ArtifactCommentReplyPageSchema,
  ArtifactCommentReplySchema,
  ArtifactCommentSchema,
  ArtifactCommentStatusSchema,
  ArtifactInviteSchema,
  ArtifactQuoteSchema,
} from "../typespec/generated/schemas";
import { ARTIFACT_FIELDS, type ArtifactRow, toArtifact } from "./artifact-store";
import {
  type ArtifactFile,
  type ArtifactListInput,
  type ArtifactRecord,
  type ArtifactType,
  type ArtifactVersionRecord,
  artifactTypes,
  contentTypeFor,
  type ReadPermission,
  type WritePermission,
} from "./artifacts";
import {
  BOARD_WINDOW_MS,
  type BoardEntry,
  type BoardInput,
  type BoardMessage,
  type BoardScope,
  type BoardTaker,
  MAX_PICKUP_BYTES,
} from "./board";
import type { OpenChunk } from "./chunks";
import type { AccountDb, TenantDb, TenantTx } from "./db";
import type { Caller } from "./device";
import {
  INBOX_CAPACITY,
  INBOX_PAGE_BYTES,
  INBOX_RETENTION_MS,
  type InboxChange,
  type InboxMessage,
  type InboxPage,
  type InboxPost,
  type InboxResult,
  type InboxThread,
  type InboxThreadPage,
  inboxRefusal,
  inboxTargetKinds,
  parseInboxPost,
  parseInboxQuery,
  parseInboxRead,
  parseInboxThread,
  type ThreadArchive,
  type ThreadDelete,
  type ThreadListQuery,
} from "./inbox";
import {
  DAY_MS,
  type DayBounds,
  type DayWindow,
  type HistoryFilters,
  type HistoryInput,
  IDLE_AFTER_MS,
  type Insights,
  type Label,
  type LabelKind,
  type Labels,
  type LabelTargets,
  LIVE_WITHIN_MS,
  type ListInput,
  type Live,
  type Memory,
  type MemoryCounts,
  type MemoryType,
  type ModelTotals,
  NEVER_RECALLED_AFTER_DAYS,
  type PastSession,
  PEEK_HISTORY,
  type Peek,
  type RepoHours,
  type SaveInput,
  SESSION_TTL_MS,
  type Session,
  type SessionHours,
  type SessionInput,
  type SessionSpend,
  type SessionTime,
  type SessionUsage,
  type SessionUsageQuery,
  STALE_AFTER_DAYS,
  type Stats,
  type StatsWindows,
  sessionHandle,
  type TokenCounts,
  TURN_GAP_MS,
  USAGE_MONTH_DAYS,
  USAGE_RETENTION_MS,
  type UsageInput,
  type UsagePeriod,
  type UsageQuery,
  type UsageReading,
  type UsageSplitField,
  usageDay,
  usageDayStart,
} from "./model";
import { partiesOf } from "./oauth";
import { type Refusal, refusal } from "./refusal";
import { artifactInvites, artifactNames, artifactShares } from "./schema/account";
import { blobOf, toBytes } from "./schema/columns";
import { artifactsFts, memoriesFts, sessionChunksFts, sessionHistoryFts } from "./schema/fts";
import {
  artifactCommentAnchors,
  artifactCommentReplies,
  artifactComments,
  artifactDeletions,
  artifactRevisions,
  artifacts,
  artifactVersionSessions,
  artifactVersions,
  boardMessages,
  boardPickups,
  countedFiles as countedFilesTable,
  inboxCounters,
  inboxMessages,
  inboxThreadArchives,
  inboxThreadReads,
  labels as labelsTable,
  memories,
  memoryTags,
  sessionChunks,
  sessionHistory,
  sessionIndex,
  sessionOpenChunks,
  sessionPeeks,
  sessionRecords,
  sessions,
  usageDaily,
  usageEvents,
  webhookDeliveries,
  webhooks as webhooksTable,
} from "./schema/tenant";
import { workDecisions, workEvents, workForemen, workItems, workOwners } from "./schema/work";
import type { ShareMode, ShareRecord } from "./shares";
import type { Speaker } from "./turns";
import type { AnswerPosted, Webhook, WebhookCreate, WebhookDelivery, WebhookTarget } from "./webhooks";
import {
  bumpWorkChangeSeq,
  editableItem,
  newId,
  recordWorkEvent,
  resolveParty,
  settleBinding,
  tieSession,
  type WorkChange,
  type WorkWrite,
  writeNote,
} from "./work";

// The most deliveries one listing returns, which is the contract's bound on it.
const DELIVERY_PAGE = 100;

// A list of values goes in as one JSON parameter and is unpacked by `json_each`, because SQLite
// binds at most a hundred parameters to a statement and both stores hold it to that.
export const jsonEach = (values: readonly unknown[]): SQL =>
  sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;

// A column written with the table it belongs to. Drizzle drops the table from a column it puts in
// the select list of a single-table query, and an unqualified name inside a correlated subquery
// binds to the inner table instead of the outer one — which reads every row rather than the one.
const qualified = (column: SQLiteColumn): SQL =>
  sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`;

interface MemoryRow {
  memoryId: string;
  userId: string;
  name: string;
  description: string;
  type: MemoryType;
  body: string;
  createdAt: number;
  updatedAt: number;
  recallCount: number;
  lastRecalledAt: number;
  tags: string;
}

// A page of a listing is one read however many tags the memories on it hold.
const MEMORY_FIELDS = {
  memoryId: memories.memoryId,
  userId: memories.userId,
  name: memories.name,
  description: memories.description,
  type: memories.type,
  body: memories.body,
  createdAt: memories.createdAt,
  updatedAt: memories.updatedAt,
  recallCount: memories.recallCount,
  lastRecalledAt: memories.lastRecalledAt,
  tags: sql<string>`(SELECT json_group_array(tag) FROM
    (SELECT ${qualified(memoryTags.tag)} FROM ${memoryTags}
     WHERE ${qualified(memoryTags.memoryId)} = ${qualified(memories.memoryId)}
     ORDER BY ${qualified(memoryTags.tag)}))`,
};

// Which memories carry one of these tags, as one seek per tag rather than a scan of the table.
//
// An empty scope narrows nothing and drops out of the `AND` entirely rather than going in as the
// `json_array_length(?) = 0 OR …` it used to, and that is most of the cost: the planner cannot
// see through the OR to the comparison under it, so it fell back to a plan whose price was the
// same however narrow the scope — 423 rows for one tag where the same filter without the OR reads
// 86. The tags then bind one placeholder each rather than going through `json_each`, which takes
// those 86 to 84; a scope holds at most fifty tags, well inside the hundred parameters a
// statement may bind.
const tagFilter = (tags: readonly string[]): SQL | undefined =>
  tags.length === 0
    ? undefined
    : sql`${qualified(memories.memoryId)} IN (
        SELECT ${qualified(memoryTags.memoryId)} FROM ${memoryTags}
        WHERE ${qualified(memoryTags.tag)} IN (${sql.join(
          tags.map((tag) => sql`${tag}`),
          sql`, `,
        )}))`;

const typeFilter = (types: readonly MemoryType[]): SQL =>
  sql`(json_array_length(${JSON.stringify(types)}) = 0 OR ${qualified(memories.type)} IN ${jsonEach(types)})`;

const toMemory = (row: MemoryRow): Memory => ({
  memoryId: row.memoryId,
  userId: row.userId,
  name: row.name,
  description: row.description,
  type: row.type,
  body: row.body,
  tags: JSON.parse(row.tags),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  recallCount: row.recallCount,
  lastRecalledAt: row.lastRecalledAt,
});

export const getMemory = async (db: TenantDb, userId: string, name: string): Promise<Memory | null> => {
  const row = db
    .select(MEMORY_FIELDS)
    .from(memories)
    .where(and(eq(memories.userId, userId), eq(memories.name, name)))
    .get();
  return row === undefined ? null : toMemory(row);
};

export const saveMemory = async (
  db: TenantDb,
  userId: string,
  name: string,
  input: SaveInput,
  embedding: Uint8Array,
  now: number,
): Promise<{ memory: Memory; created: boolean }> => {
  const candidateId = crypto.randomUUID();
  const ownedId = sql`(SELECT ${memories.memoryId} FROM ${memories}
    WHERE ${memories.userId} = ${userId} AND ${memories.name} = ${name})`;
  const created = db.transaction((tx) => {
    const [upsert] = tx
      .insert(memories)
      .values({
        memoryId: candidateId,
        userId,
        name,
        description: input.description,
        type: input.type,
        body: input.body,
        embedding,
        createdAt: now,
        updatedAt: now,
        recallCount: 0,
        lastRecalledAt: 0,
      })
      .onConflictDoUpdate({
        target: [memories.userId, memories.name],
        set: {
          description: sql`excluded.description`,
          type: sql`excluded.type`,
          body: sql`excluded.body`,
          embedding: sql`excluded.embedding`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
      .returning({ memoryId: memories.memoryId })
      .all();
    tx.delete(memoryTags).where(eq(memoryTags.memoryId, ownedId)).run();
    tx.insert(memoryTags)
      .select(sql`SELECT ${ownedId}, value FROM json_each(${JSON.stringify(input.tags)})`)
      .run();
    return upsert?.memoryId === candidateId;
  });
  const memory = await getMemory(db, userId, name);
  if (!memory) throw new Error(`memory ${name} vanished right after it was saved`);
  return { memory, created };
};

export const deleteMemory = async (db: TenantDb, userId: string, memoryId: string): Promise<void> => {
  db.delete(memories)
    .where(and(eq(memories.userId, userId), eq(memories.memoryId, memoryId)))
    .run();
};

// Where a page of a list stops: the value the order is keyed on, and the row id that breaks a tie
// on it. The value is a string where the order is a name, which is why it is not a number alone.
export type Cursor = [number | string, string];

export const encodeCursor = (at: number | string, id: string): string => btoa(JSON.stringify([at, id]));

const readCursorJson = (cursor: string): unknown => {
  try {
    return JSON.parse(atob(cursor));
  } catch {
    return null;
  }
};

// Page one: for a descending order a value no row can be above, for an ascending one a value no
// row can be below.
export const startCursor = (direction: "desc" | "asc"): Cursor =>
  direction === "desc" ? [Number.MAX_SAFE_INTEGER, ""] : ["", ""];

// The empty cursor is page one. The two-element shape is the one the dashboard has always issued,
// so a bookmarked page link from before this still decodes and pages.
export const decodeCursor = (cursor: string, direction: "desc" | "asc"): Cursor | null => {
  if (cursor === "") return startCursor(direction);
  const parsed = readCursorJson(cursor);
  if (!Array.isArray(parsed) || typeof parsed[1] !== "string") return null;
  const at = parsed[0];
  if (typeof at !== "number" && typeof at !== "string") return null;
  return [at, parsed[1]];
};

// Nothing is ordered in the Worker, so a list grows an order by growing this table and nothing
// else. The keyset is written out rather than built from comparisons because a cursor is a number
// on one order and a name on the next, and SQLite compares the bound value against the column
// either way.
interface Order<Row> {
  keyset: (at: number | string, id: string) => SQL;
  by: SQL[];
  direction: "desc" | "asc";
  cursorOf: (row: Row) => Cursor;
}

const orderFor = <Row>(orders: Record<string, Order<Row>>, sort: string): Order<Row> => {
  const order = orders[sort];
  if (order === undefined) throw new Error(`no order named ${sort}`);
  return order;
};

// memories_by_user_created, memories (user_id, name) and memories_by_recall_count in that order.
const MEMORY_ORDERS: Record<string, Order<Memory>> = {
  newest: {
    keyset: (at, id) =>
      sql`(${memories.createdAt} < ${at} OR (${memories.createdAt} = ${at} AND ${memories.memoryId} < ${id}))`,
    by: [desc(memories.createdAt), desc(memories.memoryId)],
    direction: "desc",
    cursorOf: (memory) => [memory.createdAt, memory.memoryId],
  },
  name: {
    keyset: (at) => sql`${memories.name} > ${at}`,
    by: [asc(memories.name)],
    direction: "asc",
    cursorOf: (memory) => [memory.name, memory.name],
  },
  recalled: {
    keyset: (at, id) =>
      sql`(${memories.recallCount} < ${at} OR (${memories.recallCount} = ${at} AND ${memories.name} > ${id}))`,
    by: [desc(memories.recallCount), asc(memories.name)],
    direction: "desc",
    cursorOf: (memory) => [memory.recallCount, memory.name],
  },
};

export const memoryCursorDirection = (sort: string): "desc" | "asc" => orderFor(MEMORY_ORDERS, sort).direction;

export const listMemories = async (
  db: TenantDb,
  userId: string,
  input: ListInput,
  [cursorAt, cursorId]: Cursor,
): Promise<{ memories: Memory[]; nextCursor: string }> => {
  const order = orderFor(MEMORY_ORDERS, input.sort);
  const results = db
    .select(MEMORY_FIELDS)
    .from(memories)
    .where(
      and(
        eq(memories.userId, userId),
        tagFilter(input.tags),
        typeFilter(input.types),
        gte(memories.createdAt, input.since),
        order.keyset(cursorAt, cursorId),
      ),
    )
    .orderBy(...order.by)
    .limit(input.limit + 1)
    .all();
  const found = results.slice(0, input.limit).map(toMemory);
  const last = found.at(-1);
  const nextCursor = results.length > input.limit && last ? encodeCursor(...order.cursorOf(last)) : "";
  return { memories: found, nextCursor };
};

export const memoryCounts = async (db: TenantDb, userId: string, since: number): Promise<MemoryCounts> => {
  const results = db
    .select({
      type: memories.type,
      total: count(),
      recalled: sql<number>`SUM(CASE WHEN ${memories.recallCount} > 0 THEN 1 ELSE 0 END)`,
      fresh: sql<number>`SUM(CASE WHEN ${memories.createdAt} >= ${since} THEN 1 ELSE 0 END)`,
    })
    .from(memories)
    .where(eq(memories.userId, userId))
    .groupBy(memories.type)
    .orderBy(desc(count()), asc(memories.type))
    .all();
  const sum = (pick: (row: { total: number; recalled: number; fresh: number }) => number): number =>
    results.reduce((running, row) => running + pick(row), 0);
  return {
    total: sum((row) => row.total),
    recalled: sum((row) => row.recalled),
    fresh: sum((row) => row.fresh),
    byType: results.map((row) => ({ type: row.type, count: row.total })),
  };
};

export interface VectorCandidate {
  memoryId: string;
  embedding: Uint8Array;
}

// Every vector the account holds, read as positional rows rather than objects: naming a column per
// row costs more than the scoring does. Without a vector index this read is the floor of a search
// and there is nothing to narrow it with, so nothing tries; scope is settled afterwards, over the
// handful that clear the floor, rather than per row here.
export const vectorCandidates = async (
  db: TenantDb,
  userId: string,
  scope: readonly string[],
  types: readonly MemoryType[],
): Promise<VectorCandidate[]> => {
  const rows = db.values<[string, unknown]>(
    sql.join(
      [
        sql`SELECT ${memories.memoryId}, ${memories.embedding} FROM ${memories}`,
        sql`WHERE ${and(eq(memories.userId, userId), tagFilter(scope), typeFilter(types))}`,
      ],
      sql` `,
    ),
  );
  return rows.map(([memoryId, embedding]) => ({ memoryId, embedding: toBytes(embedding) }));
};

// Every memory whose text answers the query, best first. The caller counts them and keeps the head,
// so this returns the whole match set rather than a page of it: the count a search answers with is
// over every match and not over what it shows.
export const textCandidates = async (
  db: TenantDb,
  userId: string,
  scope: readonly string[],
  types: readonly MemoryType[],
  query: string,
): Promise<string[]> =>
  db
    .select({ memoryId: memories.memoryId })
    .from(memoriesFts)
    .innerJoin(memories, eq(memories.memorySeq, memoriesFts.rowid))
    .where(and(sql`${memoriesFts} MATCH ${query}`, eq(memories.userId, userId), tagFilter(scope), typeFilter(types)))
    .orderBy(sql`bm25(${memoriesFts}, 5.0, 2.0, 1.0)`)
    .all()
    .map((row) => row.memoryId);

// The tags a set of memories carries, one seek per memory. Both things a ranking needs of a tag
// come off this one read: which memories are in scope, and how the match set divides by scope.
export const tagsOfMemories = async (db: TenantDb, memoryIds: readonly string[]): Promise<[string, string][]> =>
  db
    .values<[string, string]>(
      sql`SELECT ${qualified(memoryTags.memoryId)}, ${qualified(memoryTags.tag)} FROM ${memoryTags}
        WHERE ${qualified(memoryTags.memoryId)} IN ${jsonEach(memoryIds)}`,
    )
    .map(([memoryId, tag]) => [memoryId, tag]);

export const describeMemories = async (db: TenantDb, userId: string, memoryIds: string[]): Promise<Memory[]> => {
  const results = db
    .select(MEMORY_FIELDS)
    .from(memories)
    .where(and(eq(memories.userId, userId), sql`${memories.memoryId} IN ${jsonEach(memoryIds)}`))
    .all();
  return results.map(toMemory);
};

const SESSION_FIELDS = {
  sessionId: sessions.sessionId,
  deviceName: sessions.deviceName,
  agentName: sessions.agentName,
  deviceId: sessions.deviceId,
  host: sessions.host,
  cwd: sessions.cwd,
  repo: sessions.repo,
  branch: sessions.branch,
  commitSubject: sessions.commitSubject,
  startedAt: sessions.startedAt,
  lastActivityAt: sessions.lastActivityAt,
  seenAt: sessions.seenAt,
  prompts: sessions.prompts,
  focusFirst: sessions.focusFirst,
  focusLatest: sessions.focusLatest,
  mode: sessions.mode,
  permissionMode: sessions.permissionMode,
  pid: sessions.pid,
};

type SessionRow = { [Field in keyof typeof SESSION_FIELDS]: (typeof SESSION_FIELDS)[Field]["_"]["data"] };

const toSession = (row: SessionRow): Session => ({
  sessionId: row.sessionId,
  name: sessionHandle(row.deviceName, row.sessionId),
  agentName: row.agentName,
  deviceId: row.deviceId,
  host: row.host,
  cwd: row.cwd,
  repo: row.repo,
  branch: row.branch,
  commit: row.commitSubject,
  startedAt: row.startedAt,
  lastActivityAt: row.lastActivityAt,
  seenAt: row.seenAt,
  prompts: row.prompts,
  focus: { first: row.focusFirst, latest: row.focusLatest },
  mode: row.mode,
  permissionMode: row.permissionMode,
  pid: row.pid,
});

const onRecord = (now: number) =>
  or(gt(sessions.lastActivityAt, now - SESSION_TTL_MS), gt(sessions.seenAt, now - LIVE_WITHIN_MS));

const expireSessions = (db: TenantTx, userId: string, now: number): void => {
  db.delete(sessions)
    .where(and(eq(sessions.userId, userId), sql`NOT ${onRecord(now)}`))
    .run();
};

export const putSession = (
  db: TenantDb,
  caller: Caller,
  sessionId: string,
  input: SessionInput,
  now: number,
  spineItem?: string,
  providerSessionId?: string,
): WorkWrite<null> =>
  db.transaction((tx) => {
    const { userId } = caller;
    tieSession(tx, caller, sessionId, providerSessionId);
    expireSessions(tx, userId, now);
    tx.insert(sessions)
      .values({
        userId: caller.userId,
        sessionId,
        deviceId: caller.deviceId,
        deviceName: caller.name,
        agentName: sql`COALESCE(NULLIF(${input.agentName ?? ""}, ''), (
          SELECT ${sessionHistory.agentName} FROM ${sessionHistory}
          WHERE ${sessionHistory.userId} = ${userId} AND ${sessionHistory.sessionId} = ${sessionId}
        ), '')`,
        host: input.host,
        cwd: input.cwd,
        repo: input.repo,
        branch: input.branch,
        commitSubject: input.commit,
        startedAt: input.startedAt,
        lastActivityAt: input.lastActivityAt,
        seenAt: input.pid > 0 ? now : 0,
        prompts: input.prompts,
        focusFirst: input.focus.first,
        focusLatest: input.focus.latest,
        mode: input.mode,
        permissionMode: input.permissionMode,
        pid: input.pid,
      })
      .onConflictDoUpdate({
        target: [sessions.userId, sessions.sessionId],
        set: {
          deviceId: sql`excluded.device_id`,
          deviceName: sql`excluded.device_name`,
          agentName: sql`COALESCE(NULLIF(excluded.agent_name, ''), ${sessions.agentName})`,
          host: sql`excluded.host`,
          cwd: sql`excluded.cwd`,
          repo: sql`excluded.repo`,
          branch: sql`excluded.branch`,
          commitSubject: sql`excluded.commit_subject`,
          startedAt: sql`excluded.started_at`,
          lastActivityAt: sql`excluded.last_activity_at`,
          seenAt: sql`excluded.seen_at`,
          prompts: sql`excluded.prompts`,
          focusFirst: sql`excluded.focus_first`,
          focusLatest: sql`excluded.focus_latest`,
          mode: sql`excluded.mode`,
          permissionMode: sql`excluded.permission_mode`,
          pid: sql`excluded.pid`,
        },
      })
      .run();
    // The history row is copied out of the session the statement above just wrote, so the two can
    // never disagree, and `INSERT OR REPLACE` is what keeps one row per session however often it
    // syncs. Neither is a shape drizzle's insert builder can take.
    tx.run(sql`INSERT OR REPLACE INTO ${sessionHistory} (user_id, session_id, device_id, device_name, host, cwd,
        repo, branch, commit_subject, started_at, last_activity_at, prompts, focus_first, focus_latest, mode,
        agent_name)
      SELECT ${sessions.userId}, ${sessions.sessionId}, ${sessions.deviceId}, ${sessions.deviceName},
        ${sessions.host}, ${sessions.cwd}, ${sessions.repo}, ${sessions.branch}, ${sessions.commitSubject},
        ${sessions.startedAt}, ${sessions.lastActivityAt}, ${sessions.prompts}, ${sessions.focusFirst},
        ${sessions.focusLatest}, ${sessions.mode}, ${sessions.agentName}
      FROM ${sessions}
      WHERE ${sessions.userId} = ${caller.userId} AND ${sessions.sessionId} = ${sessionId}`);
    if (spineItem === undefined) return { ok: true, value: null, change: null };
    const actor = resolveParty(tx, caller, sessionId);
    const itemId = actor.partyKind === "session" ? settleBinding(tx, caller, sessionId, spineItem, now) : undefined;
    return {
      ok: true,
      value: null,
      change:
        itemId === undefined
          ? null
          : recordWorkEvent(
              tx,
              userId,
              {
                type: "session.bound",
                actor,
                change: { items: [itemId], threads: [] },
                sessions: [],
              },
              now,
            ),
    };
  });

// RETURNING is what counts the rows a delete reached, which a Durable Object's SQLite does not
// otherwise report through drizzle.
export const endSession = async (db: TenantDb, userId: string, sessionId: string): Promise<boolean> => {
  const ended = db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.sessionId, sessionId)))
    .returning({ sessionId: sessions.sessionId })
    .all();
  return ended.length === 1;
};

// The sessions on record, which a read only selects: a row past its time is hidden here and deleted by
// the next write, which is putSession.
export const listSessions = async (db: TenantDb, userId: string, now: number): Promise<Session[]> =>
  db
    .select(SESSION_FIELDS)
    .from(sessions)
    .where(and(eq(sessions.userId, userId), onRecord(now)))
    .orderBy(desc(sessions.lastActivityAt), asc(sessions.sessionId))
    .all()
    .map(toSession);

// What one session keeps of what it was asked, newest first: the ones past the twentieth go where
// the twenty-first is written. Trimming on the write is what keeps the history bounded without a
// pass of its own, and the peek id settles two asked for in the same millisecond.
const prunePeeks = (tx: TenantTx, userId: string, sessionId: string): void => {
  tx.delete(sessionPeeks)
    .where(
      and(
        eq(sessionPeeks.userId, userId),
        eq(sessionPeeks.sessionId, sessionId),
        notInArray(
          sessionPeeks.peekId,
          tx
            .select({ peekId: sessionPeeks.peekId })
            .from(sessionPeeks)
            .where(and(eq(sessionPeeks.userId, userId), eq(sessionPeeks.sessionId, sessionId)))
            .orderBy(desc(sessionPeeks.requestedAt), desc(sessionPeeks.peekId))
            .limit(PEEK_HISTORY),
        ),
      ),
    )
    .run();
};

// A peek asked for and not yet answered. The row is written before anything summarises the session,
// so the asker reads back the peek it is waiting on rather than nothing at all.
export const requestPeek = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  peekId: string,
  now: number,
): Promise<Peek> => {
  const peek: Peek = { peekId, digest: "", requestedAt: now };
  db.transaction((tx) => {
    tx.insert(sessionPeeks).values({ userId, sessionId, peekId, digest: peek.digest, requestedAt: now }).run();
    prunePeeks(tx, userId, sessionId);
  });
  return peek;
};

// What became of a digest a summariser wrote: it filled the peek it names, that peek already holds
// one, or the session holds no such peek at all.
export type PeekWrite = "written" | "held" | "missing";

// The digest lands on the row the request wrote, so a summariser naming a peek this session does
// not hold writes no row of its own. The empty digest in the predicate is what makes the first
// answer the one that stands: a session peeked at once is summarised by one run, and a second
// arriving late is told it lost rather than overwriting it. RETURNING is what counts the rows an
// update reached, as `endSession` says; the row is read back only where the update reached none,
// which is the one reading the predicate cannot tell apart on its own.
const PEEK_FIELDS = {
  peekId: sessionPeeks.peekId,
  digest: sessionPeeks.digest,
  requestedAt: sessionPeeks.requestedAt,
};

const peekNamed = (userId: string, sessionId: string, peekId: string) =>
  and(eq(sessionPeeks.userId, userId), eq(sessionPeeks.sessionId, sessionId), eq(sessionPeeks.peekId, peekId));

export const writePeek = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  peekId: string,
  digest: string,
): Promise<PeekWrite> => {
  const named = peekNamed(userId, sessionId, peekId);
  const written = db
    .update(sessionPeeks)
    .set({ digest })
    .where(and(named, eq(sessionPeeks.digest, "")))
    .returning({ peekId: sessionPeeks.peekId })
    .all();
  if (written.length === 1) return "written";
  const held = db.select({ peekId: sessionPeeks.peekId }).from(sessionPeeks).where(named).get();
  return held === undefined ? "missing" : "held";
};

export const listPeeks = async (db: TenantDb, userId: string, sessionId: string): Promise<Peek[]> =>
  db
    .select(PEEK_FIELDS)
    .from(sessionPeeks)
    .where(and(eq(sessionPeeks.userId, userId), eq(sessionPeeks.sessionId, sessionId)))
    .orderBy(desc(sessionPeeks.requestedAt), desc(sessionPeeks.peekId))
    .all();

// A peek no host took, taken off the session. Nothing is going to write a digest onto it, and a
// pending row is what the next ask waits on, so the refusal takes the row with it.
export const dropPeek = async (db: TenantDb, userId: string, sessionId: string, peekId: string): Promise<void> => {
  db.delete(sessionPeeks)
    .where(peekNamed(userId, sessionId, peekId))
    .run();
};

// The one peek a read back is waiting on, which is the row it already knows the id of.
export const readPeek = async (db: TenantDb, userId: string, sessionId: string, peekId: string): Promise<Peek | null> =>
  db
    .select(PEEK_FIELDS)
    .from(sessionPeeks)
    .where(peekNamed(userId, sessionId, peekId))
    .get() ?? null;

const pastSessionsFrom = (db: TenantDb, now: number) =>
  db
    .select({
      sessionId: sessionHistory.sessionId,
      deviceName: sessionHistory.deviceName,
      agentName: sessionHistory.agentName,
      host: sessionHistory.host,
      cwd: sessionHistory.cwd,
      repo: sessionHistory.repo,
      branch: sessionHistory.branch,
      startedAt: sessionHistory.startedAt,
      lastActivityAt: sessionHistory.lastActivityAt,
      prompts: sessionHistory.prompts,
      focusFirst: sessionHistory.focusFirst,
      focusLatest: sessionHistory.focusLatest,
      running: sql<number>`${sessions.sessionId} IS NOT NULL`.as("running"),
    })
    .from(sessionHistory)
    .leftJoin(
      sessions,
      and(eq(sessions.userId, sessionHistory.userId), eq(sessions.sessionId, sessionHistory.sessionId), onRecord(now)),
    );

interface PastSessionRow {
  sessionId: string;
  deviceName: string;
  agentName: string;
  host: string;
  cwd: string;
  repo: string;
  branch: string;
  startedAt: number;
  lastActivityAt: number;
  prompts: number;
  focusFirst: string;
  focusLatest: string;
  running: number;
}

const toPastSession = (row: PastSessionRow, { estimatedTurnMs, openMs }: SessionTime): PastSession => ({
  sessionId: row.sessionId,
  name: sessionHandle(row.deviceName, row.sessionId),
  agentName: row.agentName,
  host: row.host,
  cwd: row.cwd,
  repo: row.repo,
  branch: row.branch,
  startedAt: row.startedAt,
  lastActivityAt: row.lastActivityAt,
  prompts: row.prompts,
  focus: { first: row.focusFirst, latest: row.focusLatest },
  running: row.running === 1,
  estimatedTurnMs,
  openMs,
});

const timedSessions = (db: TenantDb, userId: string, rows: PastSessionRow[], window: TimeWindow): PastSession[] => {
  if (rows.length === 0) return [];
  const time = new Map(
    sessionTime(db, userId, { ids: rows.map((row) => row.sessionId) }, [window]).map((row) => [row.sessionId, row]),
  );
  return rows.map((row) => {
    const measured = time.get(row.sessionId);
    if (measured === undefined) throw new Error(`session ${row.sessionId} has no time row`);
    return toPastSession(row, measured);
  });
};

// session_history_by_activity and session_history_by_agent_name in that order.
const HISTORY_ORDERS: Record<string, Order<PastSession>> = {
  newest: {
    keyset: (at, id) =>
      sql`(${sessionHistory.lastActivityAt} < ${at}
        OR (${sessionHistory.lastActivityAt} = ${at} AND ${sessionHistory.sessionId} < ${id}))`,
    by: [desc(sessionHistory.lastActivityAt), desc(sessionHistory.sessionId)],
    direction: "desc",
    cursorOf: (session) => [session.lastActivityAt, session.sessionId],
  },
  agent: {
    keyset: (at, id) =>
      sql`(${sessionHistory.agentName} > ${at}
        OR (${sessionHistory.agentName} = ${at} AND ${sessionHistory.sessionId} > ${id}))`,
    by: [asc(sessionHistory.agentName), asc(sessionHistory.sessionId)],
    direction: "asc",
    cursorOf: (session) => [session.agentName, session.sessionId],
  },
};

export const historyCursorDirection = (sort: string): "desc" | "asc" => orderFor(HISTORY_ORDERS, sort).direction;

const hostAndRepo = (input: HistoryInput): SQL => {
  const host = input.host === "" ? sql`1 = 1` : eq(sessionHistory.host, input.host);
  const repo = input.repo === "" ? sql`1 = 1` : eq(sessionHistory.repo, input.repo);
  return sql`${host} AND ${repo}`;
};

export const listSessionHistory = async (
  db: TenantDb,
  userId: string,
  input: HistoryInput,
  [cursorAt, cursorSessionId]: Cursor,
  now: number,
): Promise<{ sessions: PastSession[]; nextCursor: string }> => {
  const order = orderFor(HISTORY_ORDERS, input.sort);
  const results = await pastSessionsFrom(db, now)
    .where(and(eq(sessionHistory.userId, userId), hostAndRepo(input), order.keyset(cursorAt, cursorSessionId)))
    .orderBy(...order.by)
    .limit(input.limit + 1)
    .all();
  const found = timedSessions(db, userId, results.slice(0, input.limit), { since: 0, until: now });
  const last = found.at(-1);
  const nextCursor = results.length > input.limit && last ? encodeCursor(...order.cursorOf(last)) : "";
  return { sessions: found, nextCursor };
};

// History by what a session was about. The index stores its own copy of the focus, the commit
// subject and the agent name, so one match is one read of the history row beside it. A relevance
// order has no keyset, so a search is one bounded page and never carries a cursor.
export const searchSessionHistory = async (
  db: TenantDb,
  userId: string,
  input: HistoryInput,
  match: string,
  limit: number,
  now: number,
): Promise<{ sessions: PastSession[]; cut: boolean }> => {
  const results = await pastSessionsFrom(db, now)
    .innerJoin(
      sessionHistoryFts,
      and(
        eq(sessionHistoryFts.sessionId, sessionHistory.sessionId),
        eq(sessionHistoryFts.userId, sessionHistory.userId),
      ),
    )
    .where(and(sql`${sessionHistoryFts} MATCH ${match}`, eq(sessionHistory.userId, userId), hostAndRepo(input)))
    .orderBy(sql`bm25(${sessionHistoryFts})`)
    .limit(limit + 1)
    .all();
  return {
    sessions: timedSessions(db, userId, results.slice(0, limit), { since: 0, until: now }),
    cut: results.length > limit,
  };
};

const SESSION_IDS_PAGE = 100;

// Which sessions the account has on record, and nothing else about them. A host reading its own
// past sessions back out of its transcripts needs only to know which ones are already here, and
// the ids alone page far cheaper than the rows the history tab draws.
//
// The page walks the session id and not the activity time the history tab orders by: a live session
// syncing while a caller pages rewrites its own last activity, and a row whose time moves under an
// ordering keyed on it hops across the cursor and is never read. An id never moves.
export const listSessionHistoryIds = async (
  db: TenantDb,
  userId: string,
  cursor: string,
): Promise<{ sessionIds: string[]; nextCursor: string }> => {
  const results = db
    .select({ sessionId: sessionHistory.sessionId })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), gt(sessionHistory.sessionId, cursor)))
    .orderBy(asc(sessionHistory.sessionId))
    .limit(SESSION_IDS_PAGE + 1)
    .all();
  const page = results.slice(0, SESSION_IDS_PAGE);
  const last = page.at(-1);
  return {
    sessionIds: page.map((row) => row.sessionId),
    nextCursor: results.length > SESSION_IDS_PAGE && last ? last.sessionId : "",
  };
};

// How many sessions a name answered for, beside the one returned. A name recurs — the harness
// hands the same word to a session resumed weeks later — and the most recently active wins, which
// is the one a caller typing a name from memory means. The count rides along because `--restore`
// writes to disk off that pick, and a caller choosing between two sessions should be told there
// were two.
export interface FoundSession {
  session: PastSession;
  matches: number;
}

// How many of a device's sessions the handle branch reads before giving up. A handle is a
// function of the session id that SQL cannot compute — `sessionHandle` strips the id of
// everything but letters and digits before taking its head — so the rows are narrowed to the one
// device and the handle is checked here. Newest first, since a handle is something a caller just
// read off a listing.
const HANDLE_SCAN = 500;

// One session, by any of the three things that name it: its Claude Code session id, the name the
// harness gave it, or the handle `recall send` addresses it by.
export const findSessionRow = (
  db: TenantDb,
  userId: string,
  target: string,
  now: number,
): { row: PastSessionRow; matches: number } | null => {
  const found = pastSessionsFrom(db, now)
    .where(
      and(
        eq(sessionHistory.userId, userId),
        or(eq(sessionHistory.sessionId, target), eq(sessionHistory.agentName, target)),
      ),
    )
    .as("found");
  const named = db
    .select({
      sessionId: found.sessionId,
      deviceName: found.deviceName,
      agentName: found.agentName,
      host: found.host,
      cwd: found.cwd,
      repo: found.repo,
      branch: found.branch,
      startedAt: found.startedAt,
      lastActivityAt: found.lastActivityAt,
      prompts: found.prompts,
      focusFirst: found.focusFirst,
      focusLatest: found.focusLatest,
      running: found.running,
      matches: sql<number>`COUNT(*) OVER ()`,
    })
    .from(found)
    .orderBy(desc(found.lastActivityAt), desc(found.sessionId))
    .limit(1)
    .get();
  if (named !== undefined) return { row: named, matches: named.matches };
  // A handle is a device name, a dash and the head of a session id, and the device name may hold
  // dashes of its own; the last dash is the one that splits them.
  const dash = target.lastIndexOf("-");
  if (dash <= 0) return null;
  const results = pastSessionsFrom(db, now)
    .where(and(eq(sessionHistory.userId, userId), eq(sessionHistory.deviceName, target.slice(0, dash))))
    .orderBy(desc(sessionHistory.lastActivityAt), desc(sessionHistory.sessionId))
    .limit(HANDLE_SCAN)
    .all();
  const matched = results.filter((row) => sessionHandle(row.deviceName, row.sessionId) === target);
  const row = matched[0];
  return row ? { row, matches: matched.length } : null;
};

export const findSession = async (
  db: TenantDb,
  userId: string,
  target: string,
  now: number,
): Promise<FoundSession | null> => {
  const found = findSessionRow(db, userId, target, now);
  if (found === null) return null;
  const [session] = timedSessions(db, userId, [found.row], { since: 0, until: now }) as [PastSession];
  return { session, matches: found.matches };
};

export const describeSessions = async (
  db: TenantDb,
  userId: string,
  sessionIds: string[],
  now: number,
): Promise<Map<string, PastSession>> => {
  const results = pastSessionsFrom(db, now)
    .where(and(eq(sessionHistory.userId, userId), sql`${sessionHistory.sessionId} IN ${jsonEach(sessionIds)}`))
    .all();
  return new Map(
    timedSessions(db, userId, results, { since: 0, until: now }).map((session) => [session.sessionId, session]),
  );
};

// The name the harness gave a session, learned from the head of its own transcript. It is written
// to both tables because the two carry a session at different points in its life: a live session
// has a row in each, and one already over has only the history row left.
export const nameSession = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  agentName: string,
): Promise<void> => {
  db.transaction((tx) => {
    tx.update(sessions)
      .set({ agentName })
      .where(and(eq(sessions.userId, userId), eq(sessions.sessionId, sessionId), eq(sessions.agentName, "")))
      .run();
    tx.update(sessionHistory)
      .set({ agentName })
      .where(
        and(
          eq(sessionHistory.userId, userId),
          eq(sessionHistory.sessionId, sessionId),
          eq(sessionHistory.agentName, ""),
        ),
      )
      .run();
  });
};

export const sessionHistoryFilters = async (db: TenantDb, userId: string): Promise<HistoryFilters> => {
  const hosts = db
    .selectDistinct({ field: sql<string>`'host'`.as("field"), value: sql<string>`${sessionHistory.host}`.as("value") })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), ne(sessionHistory.host, "")));
  const repos = db
    .selectDistinct({ field: sql<string>`'repo'`.as("field"), value: sql<string>`${sessionHistory.repo}`.as("value") })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), ne(sessionHistory.repo, "")));
  const results = unionAll(hosts, repos).orderBy(sql`field`, sql`value`).all();
  const values = (field: string): string[] => results.filter((row) => row.field === field).map((row) => row.value);
  return { hosts: values("host"), repos: values("repo") };
};

type LabelRow = { kind: LabelKind; value: string; label: string };

export const readLabels = async (db: TenantDb, userId: string): Promise<Labels> => {
  const results: LabelRow[] = db
    .select({ kind: labelsTable.kind, value: labelsTable.value, label: labelsTable.label })
    .from(labelsTable)
    .where(eq(labelsTable.userId, userId))
    .orderBy(asc(labelsTable.kind), asc(labelsTable.value))
    .all();
  const of = (kind: LabelKind): Map<string, string> =>
    new Map(results.filter((row) => row.kind === kind).map((row) => [row.value, row.label]));
  return { hosts: of("host"), accounts: of("account"), sessions: of("session") };
};

// Every host and account the user has on record, live or past, plus the ones already labelled, so a
// label survives on the page that set it even once its value stops appearing in the data.
export const labelTargets = async (db: TenantDb, userId: string): Promise<LabelTargets> => {
  const targets = (table: SQLiteTable, kind: SQL<string>, value: SQLiteColumn, where: SQL | undefined) =>
    db
      .selectDistinct({ kind: kind.as("kind"), value: sql<string>`${value}`.as("value") })
      .from(table)
      .where(where);
  const mine = (owner: SQLiteColumn, value: SQLiteColumn) => and(eq(owner, userId), ne(value, ""));
  const results = union(
    targets(sessions, sql`'host'`, sessions.host, mine(sessions.userId, sessions.host)),
    targets(sessionHistory, sql`'host'`, sessionHistory.host, mine(sessionHistory.userId, sessionHistory.host)),
    targets(usageDaily, sql`'host'`, usageDaily.host, mine(usageDaily.userId, usageDaily.host)),
    targets(usageDaily, sql`'account'`, usageDaily.account, mine(usageDaily.userId, usageDaily.account)),
    targets(labelsTable, sql`${labelsTable.kind}`, labelsTable.value, eq(labelsTable.userId, userId)),
  )
    .orderBy(sql`kind`, sql`value`)
    .all();
  const values = (kind: string): string[] => results.filter((row) => row.kind === kind).map((row) => row.value);
  return { hosts: values("host"), accounts: values("account") };
};

export const writeLabels = async (db: TenantDb, userId: string, labels: Label[]): Promise<void> => {
  if (labels.length === 0) return;
  db.transaction((tx) => {
    for (const entry of labels) {
      if (entry.label === "") {
        tx.delete(labelsTable)
          .where(
            and(eq(labelsTable.userId, userId), eq(labelsTable.kind, entry.kind), eq(labelsTable.value, entry.value)),
          )
          .run();
        continue;
      }
      tx.insert(labelsTable)
        .values({ userId, kind: entry.kind, value: entry.value, label: entry.label })
        .onConflictDoUpdate({
          target: [labelsTable.userId, labelsTable.kind, labelsTable.value],
          set: { label: sql`excluded.label` },
        })
        .run();
    }
  });
};

type CountRow = {
  prompts: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
};

type ModelRow = CountRow & { provider: string; model: string };

const countSums = (table: typeof usageDaily | typeof usageEvents) => ({
  prompts: sql<number>`COALESCE(SUM(${table.prompts}), 0)`,
  inputTokens: sql<number>`COALESCE(SUM(${table.inputTokens}), 0)`,
  outputTokens: sql<number>`COALESCE(SUM(${table.outputTokens}), 0)`,
  cacheWriteTokens: sql<number>`COALESCE(SUM(${table.cacheWriteTokens}), 0)`,
  cacheReadTokens: sql<number>`COALESCE(SUM(${table.cacheReadTokens}), 0)`,
});

const toCounts = (row: CountRow): TokenCounts => ({
  prompts: row.prompts,
  inputTokens: row.inputTokens,
  outputTokens: row.outputTokens,
  cacheWriteTokens: row.cacheWriteTokens,
  cacheReadTokens: row.cacheReadTokens,
});

const toModelTotals = (row: ModelRow): ModelTotals => ({
  provider: row.provider,
  model: row.model,
  ...toCounts(row),
});

// The bucket a reading falls in at each grain, written once and read by every usage query, so the
// day a page draws, the month the long horizon draws and the grain a tool asks for can never be
// spelled two ways. A month is the month of the UTC day the rollup already keyed the delta under,
// and a week is the Monday that day opens on.
const BUCKETS: Record<UsagePeriod, SQL<string>> = {
  day: sql<string>`${usageDaily.day}`,
  week: sql<string>`date(${usageDaily.day}, '-' || ((CAST(strftime('%w', ${usageDaily.day}) AS INTEGER) + 6) % 7) || ' days')`,
  month: sql<string>`substr(${usageDaily.day}, 1, 7)`,
};

// Every window the pages draw reads the daily rollup and nothing else: the counters land in
// usage_daily on the same write that records the raw event, so the current day is already live
// there and no window ever touches usage_events.
const usageDays = (db: TenantTx, userId: string, fromDay: string) =>
  db
    .select({
      bucket: BUCKETS.day,
      provider: usageDaily.provider,
      model: usageDaily.model,
      ...countSums(usageDaily),
    })
    .from(usageDaily)
    .where(and(eq(usageDaily.userId, userId), gte(usageDaily.day, fromDay)))
    .groupBy(BUCKETS.day, usageDaily.provider, usageDaily.model)
    .orderBy(asc(usageDaily.day), asc(usageDaily.provider), asc(usageDaily.model));

const usageMonths = (db: TenantTx, userId: string) =>
  db
    .select({ bucket: BUCKETS.month, provider: usageDaily.provider, model: usageDaily.model, ...countSums(usageDaily) })
    .from(usageDaily)
    .where(eq(usageDaily.userId, userId))
    .groupBy(BUCKETS.month, usageDaily.provider, usageDaily.model)
    .orderBy(BUCKETS.month, asc(usageDaily.provider), asc(usageDaily.model));

const usageSplit = (db: TenantTx, userId: string, fromDay: string, field: UsageSplitField, value: SQLiteColumn) =>
  db
    .select({
      field: sql<UsageSplitField>`${field}`.as("field"),
      value: sql<string>`${value}`.as("value"),
      provider: usageDaily.provider,
      model: usageDaily.model,
      ...countSums(usageDaily),
    })
    .from(usageDaily)
    .where(and(eq(usageDaily.userId, userId), gte(usageDaily.day, fromDay)))
    .groupBy(value, usageDaily.provider, usageDaily.model);

const usageSplits = (db: TenantTx, userId: string, fromDay: string) =>
  unionAll(
    usageSplit(db, userId, fromDay, "host", usageDaily.host),
    usageSplit(db, userId, fromDay, "repo", usageDaily.repo),
    usageSplit(db, userId, fromDay, "account", usageDaily.account),
  );

const sessionsPerDay = (db: TenantTx, userId: string, since: number) => {
  const day = sql<string>`date(${sessionHistory.startedAt} / 1000, 'unixepoch')`;
  return db
    .select({ day, sessions: count() })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), gte(sessionHistory.startedAt, since)))
    .groupBy(day)
    .orderBy(day);
};

type TimeWindow = Pick<DayBounds, "since" | "until">;
type TimeSessions = { ids: string[] } | { repo: string | null };
type SessionTimeRow = SessionTime & { sessionId: string; repo: string; window: number };

const widenedOverlap = (
  history: { lastActivityAt: SQLiteColumn; startedAt: SQLiteColumn },
  since: number | SQL,
  until: number | SQL,
) =>
  sql`${history.lastActivityAt} >= ${since} - ${TURN_GAP_MS}
    AND ${history.startedAt} <= ${until} + ${TURN_GAP_MS}`;

// Both chunk tables are probed once per selected session. The outer bounds keep every step
// that could overlap any window, and the sums share the resulting order of moments.
const sessionTime = (tx: TenantDb | TenantTx, userId: string, sessions: TimeSessions, windows: TimeWindow[]) => {
  const since = Math.min(...windows.map((window) => window.since));
  const until = Math.max(...windows.map((window) => window.until));
  const range = sql`${since - TURN_GAP_MS} AND ${until + TURN_GAP_MS}`;
  const byId = "ids" in sessions;
  const history = alias(sessionHistory, "h");
  const bounds = sql.join(
    windows.map((window, index) => sql`(${index}, ${window.since}, ${window.until})`),
    sql`, `,
  );
  return tx.all<SessionTimeRow>(sql`
    WITH windows (id, since, until) AS (VALUES ${bounds}),
    chosen AS MATERIALIZED (
      SELECT h.user_id, h.session_id, h.repo, h.started_at, h.last_activity_at,
             EXISTS (SELECT 1 FROM session_records AS r
                     WHERE r.user_id = h.user_id AND r.session_id = h.session_id
                       AND r.file = 'main' AND r.next_ordinal > 0) AS archived
      FROM session_history AS h ${byId ? sql`` : sql`INDEXED BY session_history_by_activity`}
      WHERE h.user_id = ${userId}
        AND ${
          byId
            ? sql`h.session_id IN ${jsonEach(sessions.ids)}`
            : sql`${widenedOverlap(history, since, until)}
                 ${sessions.repo === null ? sql`` : sql`AND h.repo = ${sessions.repo}`}`
        }
    ),
    moments AS (
      SELECT c.session_id, c.at, c.speaker
      FROM chosen AS h CROSS JOIN session_chunks AS c INDEXED BY session_chunks_by_time
      WHERE h.archived AND c.user_id = h.user_id AND c.session_id = h.session_id AND c.at BETWEEN ${range}
      UNION ALL
      SELECT c.session_id, c.at, c.speaker
      FROM chosen AS h CROSS JOIN session_open_chunks AS c
      WHERE h.archived AND c.user_id = h.user_id AND c.session_id = h.session_id AND c.at BETWEEN ${range}
    ),
    steps AS (
      SELECT session_id, at, speaker,
             LAG(at) OVER (PARTITION BY session_id ORDER BY at, speaker = 'model') AS prev
      FROM moments
    ),
    turn_time AS (
      SELECT s.session_id, w.id, SUM(MAX(MIN(s.at, w.until) - MAX(s.prev, w.since), 0)) AS ms
      FROM steps AS s CROSS JOIN windows AS w
      WHERE s.speaker = 'model' AND s.at - s.prev <= ${TURN_GAP_MS}
      GROUP BY s.session_id, w.id
    )
    SELECT h.session_id AS sessionId, h.repo, w.id AS window,
           CASE WHEN h.archived THEN COALESCE(t.ms, 0) END AS estimatedTurnMs,
           CASE WHEN NOT h.archived THEN MAX(MIN(h.last_activity_at, w.until) - MAX(h.started_at, w.since), 0)
           END AS openMs
    FROM chosen AS h CROSS JOIN windows AS w
    LEFT JOIN turn_time AS t ON t.session_id = h.session_id AND t.id = w.id
    ${byId ? sql`` : sql`WHERE ${widenedOverlap(history, sql`w.since`, sql`w.until`)}`}
  `);
};

const repoHours = (rows: SessionTimeRow[], window: number) => {
  const repos = new Map<string, RepoHours>();
  const total: SessionHours = { estimatedTurnMs: 0, openMs: 0, sessions: 0 };
  for (const row of rows) {
    if (row.window !== window) continue;
    const repo = repos.get(row.repo) ?? { repo: row.repo, estimatedTurnMs: 0, openMs: 0, sessions: 0 };
    const estimated = row.estimatedTurnMs ?? 0;
    const open = row.openMs ?? 0;
    repo.estimatedTurnMs += estimated;
    repo.openMs += open;
    repo.sessions++;
    repos.set(row.repo, repo);
    total.estimatedTurnMs += estimated;
    total.openMs += open;
    total.sessions++;
  }
  return { repos: [...repos.values()], total };
};

const topRepos = (repos: RepoHours[]): RepoHours[] =>
  repos.sort((a, b) => b.estimatedTurnMs - a.estimatedTurnMs || (a.repo < b.repo ? -1 : 1)).slice(0, REPO_BAR_COUNT);

const rhythm = (db: TenantTx, userId: string, since: number) => {
  const weekday = sql<number>`CAST(strftime('%w', ${sessionHistory.startedAt} / 1000, 'unixepoch') AS INTEGER)`;
  const hour = sql<number>`CAST(strftime('%H', ${sessionHistory.startedAt} / 1000, 'unixepoch') AS INTEGER)`;
  return db
    .select({ weekday, hour, sessions: count() })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), gte(sessionHistory.startedAt, since)))
    .groupBy(weekday, hour)
    .orderBy(desc(count()), weekday, hour);
};

const workingSet = (db: TenantTx, userId: string, since: number, limit: number) =>
  db
    .select({
      name: memories.name,
      recallCount: memories.recallCount,
      totalRecalls: sql<number>`SUM(${memories.recallCount}) OVER ()`,
    })
    .from(memories)
    .where(and(eq(memories.userId, userId), gt(memories.recallCount, 0), gte(memories.lastRecalledAt, since)))
    .orderBy(desc(memories.recallCount), asc(memories.name))
    .limit(limit);

const staleMemories = (db: TenantTx, userId: string, staleBefore: number, savedBefore: number, limit: number) =>
  db
    .select({
      name: memories.name,
      recallCount: memories.recallCount,
      lastRecalledAt: memories.lastRecalledAt,
      createdAt: memories.createdAt,
      atRisk: sql<number>`COUNT(*) OVER ()`,
    })
    .from(memories)
    .where(
      and(
        eq(memories.userId, userId),
        or(
          and(gt(memories.recallCount, 0), lt(memories.lastRecalledAt, staleBefore)),
          and(eq(memories.recallCount, 0), lt(memories.createdAt, savedBefore)),
        ),
      ),
    )
    .orderBy(
      sql`(CASE WHEN ${memories.recallCount} = 0 THEN ${memories.createdAt} ELSE ${memories.lastRecalledAt} END)`,
      asc(memories.name),
    )
    .limit(limit);

const WORKING_SET_SIZE = 5;
const STALE_LIST_SIZE = 5;
const REPO_BAR_COUNT = 5;

// The sidebar's live summary, on every dashboard page: one transaction for the live and busy
// counts, today's sessions and today's tokens, which the page prices on render.
export const liveTally = async (db: TenantDb, userId: string, now: number): Promise<Live> =>
  db.transaction((tx) => {
    const idle = now - IDLE_AFTER_MS;
    const live = now - LIVE_WITHIN_MS;
    const tally = tx.get<{ sessions: number; busy: number; sessions_today: number }>(sql`
      SELECT
        (SELECT COUNT(*) FROM ${sessions}
           WHERE ${sessions.userId} = ${userId} AND ${sessions.seenAt} > ${live}) AS sessions,
        (SELECT COALESCE(SUM(${sessions.lastActivityAt} > ${idle}), 0) FROM ${sessions}
           WHERE ${sessions.userId} = ${userId} AND ${sessions.seenAt} > ${live}) AS busy,
        (SELECT COUNT(*) FROM ${sessionHistory}
           WHERE ${sessionHistory.userId} = ${userId}
             AND ${sessionHistory.startedAt} >= ${usageDayStart(now)}) AS sessions_today`);
    const today = tx
      .select({ provider: usageDaily.provider, model: usageDaily.model, ...countSums(usageDaily) })
      .from(usageDaily)
      .where(and(eq(usageDaily.userId, userId), eq(usageDaily.day, usageDay(now))))
      .groupBy(usageDaily.provider, usageDaily.model)
      .all();
    return {
      sessions: tally?.sessions ?? 0,
      busy: tally?.busy ?? 0,
      sessionsToday: tally?.sessions_today ?? 0,
      today: today.map(toModelTotals),
    };
  });

export const readStats = async (db: TenantDb, userId: string, windows: StatsWindows): Promise<Stats> =>
  db.transaction((tx) => {
    const usage = usageDays(tx, userId, windows.month.from).all();
    const splits = usageSplits(tx, userId, windows.month.from).all();
    const perDay = sessionsPerDay(tx, userId, windows.month.since).all();
    return {
      windows,
      usage: usage.map((row) => ({ bucket: row.bucket, ...toModelTotals(row) })),
      splits: splits.map((row) => ({ field: row.field, value: row.value, ...toModelTotals(row) })),
      sessions: perDay.map((row) => ({ day: row.day, sessions: row.sessions })),
    };
  });

// A repo can have transcript or open time without a token rollup.
export const usageRepos = async (db: TenantDb, userId: string): Promise<string[]> =>
  union(
    db.select({ repo: usageDaily.repo }).from(usageDaily).where(eq(usageDaily.userId, userId)),
    db.select({ repo: sessionHistory.repo }).from(sessionHistory).where(eq(sessionHistory.userId, userId)),
  )
    .orderBy(sql`repo`)
    .all()
    .map((row) => row.repo);

// The usage tools read the same rollup the stats page draws, under a window, a grain and a repo
// the caller names rather than the fixed windows the page holds. The rows come back per bucket,
// repo and model, and the caller folds them into whichever breakdown it is answering.
export const readUsage = async (db: TenantDb, userId: string, query: UsageQuery): Promise<UsageReading> =>
  db.transaction((tx) => {
    const bucket = BUCKETS[query.period];
    const results = tx
      .select({
        bucket,
        repo: usageDaily.repo,
        provider: usageDaily.provider,
        model: usageDaily.model,
        ...countSums(usageDaily),
      })
      .from(usageDaily)
      .where(
        and(
          eq(usageDaily.userId, userId),
          gte(usageDaily.day, query.window.from),
          lte(usageDaily.day, query.window.to),
          query.repo === null ? undefined : eq(usageDaily.repo, query.repo),
        ),
      )
      .groupBy(bucket, usageDaily.repo, usageDaily.provider, usageDaily.model)
      .orderBy(bucket, asc(usageDaily.repo), asc(usageDaily.provider), asc(usageDaily.model))
      .all();
    return {
      rows: results.map((row) => ({ bucket: row.bucket, repo: row.repo, ...toModelTotals(row) })),
      ...repoHours(sessionTime(tx, userId, { repo: query.repo }, [query.window]), 0),
    };
  });

// What each session in a window spent. The sessions are read the way the history tab reads them
// and the spend off the raw events; a session whose events have been swept comes back with no
// spend rather than being left out, so a caller sees the session and the gap rather than a silent
// short list.
export const readSessionUsage = async (
  db: TenantDb,
  userId: string,
  query: SessionUsageQuery,
  now: number,
): Promise<SessionUsage[]> => {
  const window = query.window ?? { since: 0, until: now };
  const found = pastSessionsFrom(db, now)
    .where(
      and(
        eq(sessionHistory.userId, userId),
        query.repo === null ? undefined : eq(sessionHistory.repo, query.repo),
        query.sessionId === "" ? undefined : eq(sessionHistory.sessionId, query.sessionId),
        query.window === null ? undefined : widenedOverlap(sessionHistory, window.since, window.until),
      ),
    )
    .orderBy(desc(sessionHistory.lastActivityAt), desc(sessionHistory.sessionId))
    .limit(query.limit)
    .all();
  const sessions = timedSessions(db, userId, found, window);
  if (sessions.length === 0) return [];
  const spend = await sessionSpend(
    db,
    userId,
    sessions.map((session) => session.sessionId),
    query.window,
  );
  return sessions.map((session) => ({ session, spend: spend.get(session.sessionId) ?? [] }));
};

// The Insights page, off one round trip. The sessions, the usage, the repositories and the memory
// counters are all this account's own rows, so the whole page is one transaction against its own
// object and nothing on it joins across the split.
export const readInsights = async (
  db: TenantDb,
  userId: string,
  fortnight: DayWindow,
  now: number,
): Promise<Insights> => {
  const read = db.transaction((tx) => ({
    usage: usageDays(tx, userId, fortnight.from).all(),
    monthly: usageMonths(tx, userId).all(),
    time: sessionTime(tx, userId, { repo: null }, [fortnight, { since: 0, until: now }]),
    rhythm: rhythm(tx, userId, fortnight.since).all(),
    recalls: workingSet(tx, userId, usageDayStart(now) - (USAGE_MONTH_DAYS - 1) * DAY_MS, WORKING_SET_SIZE).all(),
    stale: staleMemories(
      tx,
      userId,
      now - STALE_AFTER_DAYS * DAY_MS,
      now - NEVER_RECALLED_AFTER_DAYS * DAY_MS,
      STALE_LIST_SIZE,
    ).all(),
    total: tx.select({ memories: count() }).from(memories).where(eq(memories.userId, userId)).all(),
  }));
  const recent = repoHours(read.time, 0);
  const all = repoHours(read.time, 1);
  return {
    fortnight,
    usage: read.usage.map((row) => ({ bucket: row.bucket, ...toModelTotals(row) })),
    monthly: read.monthly.map((row) => ({ bucket: row.bucket, ...toModelTotals(row) })),
    working: {
      entries: read.recalls.map((row) => ({ name: row.name, recalls: row.recallCount })),
      recalls: read.recalls[0]?.totalRecalls ?? 0,
    },
    stale: {
      entries: read.stale.map((row) => ({
        name: row.name,
        recalled: row.recallCount > 0,
        lastRecalledAt: row.lastRecalledAt,
        createdAt: row.createdAt,
      })),
      atRisk: read.stale[0]?.atRisk ?? 0,
      total: read.total[0]?.memories ?? 0,
    },
    repos: topRepos(recent.repos),
    allTime: topRepos(all.repos),
    fortnightTotal: recent.total,
    allTimeTotal: all.total,
    rhythm: read.rhythm.map((row) => ({ weekday: row.weekday, hour: row.hour, sessions: row.sessions })),
  };
};

// The device one session is live on, which is the only address a message to it can carry. A
// session the account no longer has running has none, and saying so is what stops the dashboard
// queueing a message no host will ever read.
export const liveSessionDevice = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  now: number,
): Promise<string | null> => {
  const row = db
    .select({ deviceId: sessions.deviceId })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.sessionId, sessionId), onRecord(now)))
    .get();
  return row === undefined ? null : row.deviceId;
};

export const sessionOnDevice = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  deviceId: string,
  now: number,
): Promise<boolean> => (await liveSessionDevice(db, userId, sessionId, now)) === deviceId;

// What these sessions spent, and on whose account. The rollup cannot answer either: it is keyed
// by day, host, repo and account and never by session, so the raw events are the only reading
// that holds a session together. They are swept at two weeks unless the reading was taken from
// the transcript, and the page says that rather than printing an old session's spend as nothing.
//
// `window` bounds the readings to the days it covers, so a session picked for overlapping a
// window reports what it spent inside it and reconciles with the rollup over the same days.
// Naming none takes a session's whole life, which is what the session page shows.
export const sessionSpend = async (
  db: TenantDb,
  userId: string,
  sessionIds: string[],
  window: DayBounds | null,
): Promise<Map<string, SessionSpend[]>> => {
  if (sessionIds.length === 0) return new Map();
  const results = db
    .select({
      sessionId: usageEvents.sessionId,
      account: usageEvents.account,
      provider: usageEvents.provider,
      model: usageEvents.model,
      ...countSums(usageEvents),
    })
    .from(usageEvents)
    .where(
      and(
        eq(usageEvents.userId, userId),
        sql`${usageEvents.sessionId} IN ${jsonEach(sessionIds)}`,
        window === null ? undefined : gte(usageEvents.at, window.since),
        window === null ? undefined : lte(usageEvents.at, window.until),
      ),
    )
    .groupBy(usageEvents.sessionId, usageEvents.account, usageEvents.provider, usageEvents.model)
    .orderBy(asc(usageEvents.account), asc(usageEvents.provider), asc(usageEvents.model))
    .all();
  const spend = new Map<string, SessionSpend[]>();
  for (const row of results) {
    const held = spend.get(row.sessionId) ?? [];
    held.push({ account: row.account, ...toModelTotals(row) });
    spend.set(row.sessionId, held);
  }
  return spend;
};

// Whether this account has the session at all, running or long over. A transcript outlives the
// device that wrote it — a host signs in again and carries a new device id — so what a stretch is
// checked against is the account, and the object key it lands under is the caller's own.
export const sessionOnRecord = async (db: TenantDb, userId: string, sessionId: string): Promise<boolean> => {
  const live = db
    .select({ sessionId: sessions.sessionId })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.sessionId, sessionId)));
  const past = db
    .select({ sessionId: sessionHistory.sessionId })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), eq(sessionHistory.sessionId, sessionId)));
  return unionAll(live, past).limit(1).all().length === 1;
};

export const recordUsage = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  input: UsageInput,
  now: number,
): Promise<void> => {
  const counters = {
    prompts: input.prompts,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    cacheWriteTokens: input.cacheWriteTokens,
    cacheReadTokens: input.cacheReadTokens,
  };
  db.transaction((tx) => {
    // The rollup moves only where the raw event is new, which is what makes a redelivered delta
    // count once: a guard on another table is a shape the insert builder's `values` cannot take.
    tx.insert(usageDaily)
      .select(
        sql`SELECT ${userId}, ${usageDay(input.at)}, ${input.host}, ${input.repo}, ${input.account},
          ${input.provider}, ${input.model}, ${counters.prompts}, ${counters.inputTokens},
          ${counters.outputTokens}, ${counters.cacheWriteTokens}, ${counters.cacheReadTokens}
        WHERE NOT EXISTS (SELECT 1 FROM ${usageEvents}
          WHERE ${usageEvents.userId} = ${userId} AND ${usageEvents.sessionId} = ${sessionId}
            AND ${usageEvents.seq} = ${input.seq})`,
      )
      .onConflictDoUpdate({
        target: [
          usageDaily.userId,
          usageDaily.day,
          usageDaily.host,
          usageDaily.repo,
          usageDaily.account,
          usageDaily.provider,
          usageDaily.model,
        ],
        set: {
          prompts: sql`usage_daily.prompts + excluded.prompts`,
          inputTokens: sql`usage_daily.input_tokens + excluded.input_tokens`,
          outputTokens: sql`usage_daily.output_tokens + excluded.output_tokens`,
          cacheWriteTokens: sql`usage_daily.cache_write_tokens + excluded.cache_write_tokens`,
          cacheReadTokens: sql`usage_daily.cache_read_tokens + excluded.cache_read_tokens`,
        },
      })
      .run();
    tx.insert(usageEvents)
      .values({
        userId,
        sessionId,
        seq: input.seq,
        provider: input.provider,
        account: input.account,
        model: input.model,
        ...counters,
        at: input.at,
        recordedAt: now,
        durable: input.durable ? 1 : 0,
      })
      .onConflictDoNothing()
      .run();
    tx.delete(usageEvents)
      .where(
        and(
          eq(usageEvents.userId, userId),
          lt(usageEvents.recordedAt, now - USAGE_RETENTION_MS),
          eq(usageEvents.durable, 0),
        ),
      )
      .run();
    // One statement per file, never one insert of many rows: SQLite binds at most a hundred
    // parameters to a statement, and a session can carry more files than that.
    for (const file of input.files) {
      tx.insert(countedFilesTable).values({ userId, sessionId, file }).onConflictDoNothing().run();
    }
  });
};

export interface IndexedChunk {
  speaker: Speaker;
  text: string;
  at: number;
  embedding: Uint8Array;
}

export interface ChunkCandidate {
  chunkSeq: number;
  sessionId: string;
  speaker: string;
  embedding: Uint8Array;
}

// The chunks a search scores, without their text: the ones the full-text pass already named, and
// the newest `recent` the account holds whatever the query was. A vector is 388 bytes, so the set
// is tens of kilobytes and its cost stays flat as the archive grows, where reading every row made
// a search cost more every week. `chunk_seq` only ever climbs, so the newest are the highest and
// the floor is one scalar read. The prose is read back only for the chunks that win, since
// carrying it here would be ten times the bytes.
export const chunkVectors = async (
  db: TenantDb,
  userId: string,
  chunkSeqs: readonly number[],
  recent: number,
): Promise<ChunkCandidate[]> => {
  const rows = db.values<[number, string, string, unknown]>(sql`
    SELECT ${sessionChunks.chunkSeq}, ${sessionChunks.sessionId}, ${sessionChunks.speaker}, ${sessionChunks.embedding}
    FROM ${sessionChunks}
    WHERE ${sessionChunks.userId} = ${userId}
      AND (${sessionChunks.chunkSeq} IN ${jsonEach(chunkSeqs)} OR ${sessionChunks.chunkSeq} >= (
        SELECT MIN(chunk_seq) FROM (
          SELECT ${sessionChunks.chunkSeq} FROM ${sessionChunks}
          WHERE ${sessionChunks.userId} = ${userId}
          ORDER BY ${sessionChunks.chunkSeq} DESC LIMIT ${recent})))`);
  return rows.map(([chunkSeq, sessionId, speaker, embedding]) => ({
    chunkSeq,
    sessionId,
    speaker,
    embedding: toBytes(embedding),
  }));
};

export interface ChunkMatch {
  chunkSeq: number;
  sessionId: string;
  speaker: string;
}

export const chunkMatches = async (db: TenantDb, userId: string, match: string, limit: number): Promise<ChunkMatch[]> =>
  db
    .select({
      chunkSeq: sessionChunks.chunkSeq,
      sessionId: sessionChunks.sessionId,
      speaker: sessionChunks.speaker,
    })
    .from(sessionChunksFts)
    .innerJoin(sessionChunks, eq(sessionChunks.chunkSeq, sessionChunksFts.rowid))
    .where(and(sql`${sessionChunksFts} MATCH ${match}`, eq(sessionChunks.userId, userId)))
    .orderBy(sql`bm25(${sessionChunksFts})`)
    .limit(limit)
    .all();

export interface Excerpt {
  speaker: Speaker;
  text: string;
  at: number;
}

export const chunkExcerpts = async (
  db: TenantDb,
  userId: string,
  chunkSeqs: number[],
): Promise<Map<number, Excerpt>> => {
  const results = db
    .select({
      chunkSeq: sessionChunks.chunkSeq,
      speaker: sessionChunks.speaker,
      text: sessionChunks.text,
      at: sessionChunks.at,
    })
    .from(sessionChunks)
    .where(and(eq(sessionChunks.userId, userId), sql`${sessionChunks.chunkSeq} IN ${jsonEach(chunkSeqs)}`))
    .all();
  return new Map(results.map((row) => [row.chunkSeq, { speaker: row.speaker, text: row.text, at: row.at }]));
};

// The transcript files of one session whose tokens have been counted, whoever counted them: the
// hooks as the session ran, or a run reading the file back long after. It is the only thing a
// later reading can ask, since the raw events are swept at two weeks and never said which file
// they read.
export const countedFiles = async (db: TenantDb, userId: string, sessionId: string): Promise<string[]> =>
  db
    .select({ file: countedFilesTable.file })
    .from(countedFilesTable)
    .where(and(eq(countedFilesTable.userId, userId), eq(countedFilesTable.sessionId, sessionId)))
    .orderBy(asc(countedFilesTable.file))
    .all()
    .map((row) => row.file);

// artifacts_by_updated, the unique (user_id, name) and artifacts_by_bytes in that order.
const ARTIFACT_ORDERS: Record<string, Order<ArtifactRecord>> = {
  newest: {
    keyset: (at, name) =>
      sql`(${artifacts.updatedAt} < ${at} OR (${artifacts.updatedAt} = ${at} AND ${artifacts.name} > ${name}))`,
    by: [desc(artifacts.updatedAt), asc(artifacts.name)],
    direction: "desc",
    cursorOf: (artifact) => [artifact.updatedAt, artifact.name],
  },
  name: {
    keyset: (at) => sql`${artifacts.name} > ${at}`,
    by: [asc(artifacts.name)],
    direction: "asc",
    cursorOf: (artifact) => [artifact.name, artifact.name],
  },
  largest: {
    keyset: (at, name) =>
      sql`(${artifacts.bytes} < ${at} OR (${artifacts.bytes} = ${at} AND ${artifacts.name} > ${name}))`,
    by: [desc(artifacts.bytes), asc(artifacts.name)],
    direction: "desc",
    cursorOf: (artifact) => [artifact.bytes, artifact.name],
  },
};

export const artifactCursorDirection = (sort: string): "desc" | "asc" => orderFor(ARTIFACT_ORDERS, sort).direction;

export interface ArtifactPage {
  artifacts: ArtifactRecord[];
  nextCursor: string;
}

export interface ArtifactMatches {
  artifacts: ArtifactRecord[];
  cut: boolean;
}

// What reading an artifact asks of a store. Every member names the account whose rows it wants,
// because the Worker hands this to a reader that reaches whichever object a name resolved to
// while the tenant object hands over its own; neither can read a row it was not asked for.
export interface ArtifactReads {
  artifact(userId: string, name: string): Promise<ArtifactRecord | null>;
  artifactPage(userId: string, input: ArtifactListInput, cursor: Cursor): Promise<ArtifactPage>;
  artifactMatches(
    userId: string,
    type: string,
    sessionId: string,
    match: string,
    limit: number,
  ): Promise<ArtifactMatches>;
  artifactTally(userId: string): Promise<ArtifactCounts>;
}

// The writes beside them, which only the Worker's collection makes, and the review rows that hang
// off one incarnation of an artifact. Every member names the owner whose object holds the rows.
export interface ArtifactStore extends ArtifactReads {
  claimArtifactRevision(userId: string, name: string): Promise<number>;
  createArtifact(commit: ArtifactCommit): Promise<ArtifactRecord | null>;
  replaceArtifact(commit: ArtifactCommit, from: ArtifactRecord): Promise<ReplaceOutcome>;

  beginUnpublish(userId: string, name: string, artifactId: string, rev: number, at: number): Promise<number[] | null>;
  pendingDeletion(userId: string, name: string): Promise<PendingDeletion | null>;
  markReleased(userId: string, artifactId: string): Promise<void>;
  retainRevisions(userId: string, artifactId: string, revs: number[]): Promise<void>;
  finishDeletion(userId: string, artifactId: string): Promise<void>;
  adoptArtifacts(userId: string): Promise<number>;
  artifactVersions(target: ReviewTarget): Promise<ArtifactVersionRecord[] | null>;
  artifactVersion(target: ReviewTarget, rev: number): Promise<ArtifactVersionRecord | null>;
  postComment(input: CommentInput): Promise<ReviewOutcome<ArtifactCommentPosted>>;
  postReply(input: ReplyInput): Promise<ReviewOutcome<ArtifactCommentReply>>;
  setCommentStatus(input: StatusInput): Promise<ReviewOutcome<ArtifactComment>>;
  commentPage(input: CommentPageInput): Promise<ReviewOutcome<ArtifactCommentPage>>;
  replyPage(input: ReplyPageInput): Promise<ReviewOutcome<ArtifactCommentReplyPage>>;
}

const ofType = (type: string): SQL => (type === "" ? sql`1 = 1` : eq(artifacts.type, sql`${type}`));

const publishedBy = (sessionId: string): SQL =>
  sessionId === ""
    ? sql`1 = 1`
    : sql`${artifacts.artifactId} IN (SELECT ${artifactVersionSessions.artifactId} FROM ${artifactVersionSessions} WHERE ${artifactVersionSessions.sessionId} = ${sessionId})`;

export const listArtifactPage = async (
  db: TenantDb,
  userId: string,
  input: ArtifactListInput,
  [cursorAt, cursorName]: Cursor,
): Promise<{ artifacts: ArtifactRecord[]; nextCursor: string }> => {
  const order = orderFor(ARTIFACT_ORDERS, input.sort);
  const results = db
    .select(ARTIFACT_FIELDS)
    .from(artifacts)
    .where(
      and(
        eq(artifacts.userId, userId),
        ofType(input.type),
        publishedBy(input.sessionId),
        order.keyset(cursorAt, cursorName),
      ),
    )
    .orderBy(...order.by)
    .limit(input.limit + 1)
    .all();
  const page = results.slice(0, input.limit).map(toArtifact);
  const last = page.at(-1);
  const nextCursor = results.length > input.limit && last ? encodeCursor(...order.cursorOf(last)) : "";
  return { artifacts: page, nextCursor };
};

// The shelf by what a reader typed, name heaviest, then title, then description — the weights the
// memory search already uses over the same three fields.
export const searchArtifacts = async (
  db: TenantDb,
  userId: string,
  type: string,
  sessionId: string,
  match: string,
  limit: number,
): Promise<{ artifacts: ArtifactRecord[]; cut: boolean }> => {
  const results = db
    .select(ARTIFACT_FIELDS)
    .from(artifactsFts)
    .innerJoin(artifacts, eq(artifacts.artifactSeq, artifactsFts.rowid))
    .where(and(sql`${artifactsFts} MATCH ${match}`, eq(artifacts.userId, userId), ofType(type), publishedBy(sessionId)))
    .orderBy(sql`bm25(${artifactsFts}, 5.0, 2.0, 1.0)`)
    .limit(limit + 1)
    .all();
  return { artifacts: results.slice(0, limit).map(toArtifact), cut: results.length > limit };
};

export interface ArtifactCounts {
  total: number;
  byType: Array<{ type: ArtifactType; count: number }>;
}

// The second read a page of the shelf costs: the total for the heading and a count per type for
// the chips. It walks the account's own rows, which is what the memory counts already do.
export const artifactCounts = async (db: TenantDb, userId: string): Promise<ArtifactCounts> => {
  const results = db
    .select({ type: artifacts.type, n: count() })
    .from(artifacts)
    .where(eq(artifacts.userId, userId))
    .groupBy(artifacts.type)
    .all();
  const counted = new Map(results.map((row) => [row.type, row.n]));
  return {
    total: results.reduce((running, row) => running + row.n, 0),
    byType: artifactTypes.filter((type) => counted.has(type)).map((type) => ({ type, count: counted.get(type) ?? 0 })),
  };
};

export interface ArtifactCommit {
  userId: string;
  name: string;
  rev: number;
  type: ArtifactType;
  title: string;
  description: string;
  read: ReadPermission;
  write: WritePermission;
  files: ArtifactFile[];
  at: number;
  writer: string;
  // The session the publish came from, which a comment on this version wakes.
  sessionId: string | null;
}

const recordVersionSession = (tx: TenantTx, artifactId: string, commit: ArtifactCommit): void => {
  if (commit.sessionId === null) return;
  tx.insert(artifactVersionSessions).values({ artifactId, rev: commit.rev, sessionId: commit.sessionId }).run();
};

// The revision the caller owns, claimed before a byte of it is written. The upsert is what makes
// the claim exclusive: two publishes of one name read the same live revision and each is handed a
// different number here, so neither streams into the prefix the other will commit.
export const claimRevision = async (db: TenantDb, userId: string, name: string): Promise<number> => {
  const row = db
    .insert(artifactRevisions)
    .values({ userId, name, revNext: 1 })
    .onConflictDoUpdate({
      target: [artifactRevisions.userId, artifactRevisions.name],
      set: { revNext: sql`${artifactRevisions.revNext} + 1` },
    })
    .returning({ revNext: artifactRevisions.revNext })
    .get();
  if (row === undefined) throw new Error(`claiming a revision of ${name} returned no row`);
  return row.revNext;
};

const entryOf = (commit: ArtifactCommit): ArtifactFile => {
  const entry = commit.files[0];
  if (entry === undefined) throw new Error(`a publish of ${commit.name} named no file`);
  return entry;
};

const bytesOf = (commit: ArtifactCommit): number => commit.files.reduce((running, file) => running + file.bytes, 0);

const artifactValues = (commit: ArtifactCommit) => ({
  userId: commit.userId,
  name: commit.name,
  rev: commit.rev,
  type: commit.type,
  title: commit.title,
  description: commit.description,
  readPerm: commit.read,
  writePerm: commit.write,
  entryPath: entryOf(commit).path,
  files: JSON.stringify(commit.files),
  fileCount: commit.files.length,
  bytes: bytesOf(commit),
  updatedAt: commit.at,
  lastWriter: commit.writer,
});

// The publish of a name that held nothing when the gates ran. `UNIQUE (user_id, name)` is what
// decides a race between two first publishes: the second writes no row and is told the name is
// taken rather than replacing what the first one just committed.
export const createArtifact = async (db: TenantDb, commit: ArtifactCommit): Promise<ArtifactRecord | null> =>
  db.transaction((tx) => {
    const written = tx
      .insert(artifacts)
      .values({ ...artifactValues(commit), createdAt: commit.at, artifactId: newArtifactId() })
      .onConflictDoNothing({ target: [artifacts.userId, artifacts.name] })
      .returning(ARTIFACT_FIELDS)
      .get();
    if (written === undefined) return null;
    recordVersionSession(tx, written.artifactId, commit);
    return toArtifact(written);
  });

// The publish of a name that held an artifact, as a compare-and-swap on the revision and the
// incarnation read before the write: of two publishes racing under one name, one moves the row
// forward and the other changes nothing and is told so. A row that has since been unpublished
// matches nothing. The replaced revision becomes a kept version in the same transaction, and every
// version stays until the artifact is unpublished.
export const replaceArtifact = async (
  db: TenantDb,
  commit: ArtifactCommit,
  from: ArtifactRecord,
): Promise<ReplaceOutcome> =>
  db.transaction((tx): ReplaceOutcome => {
    const matches = and(
      eq(artifacts.userId, commit.userId),
      eq(artifacts.name, commit.name),
      eq(artifacts.rev, from.rev),
      eq(artifacts.artifactId, from.artifactId),
    );
    const row = tx.select(ARTIFACT_FIELDS).from(artifacts).where(matches).get();
    if (row === undefined) return { kind: "raced" };
    tx.insert(artifactVersions)
      .values({
        artifactId: row.artifactId,
        rev: row.rev,
        userId: row.userId,
        name: row.name,
        type: row.type,
        files: row.files,
        bytes: row.bytes,
        lastWriter: row.lastWriter,
        createdAt: row.updatedAt,
      })
      .onConflictDoNothing()
      .run();
    const written = tx.update(artifacts).set(artifactValues(commit)).where(matches).returning(ARTIFACT_FIELDS).get();
    if (written === undefined) throw new Error(`replacing ${commit.name} matched a row and updated none`);
    recordVersionSession(tx, row.artifactId, commit);
    return { kind: "replaced", record: toArtifact(written) };
  });

// What the account store holds of a name once the artifact itself is gone: every share keyed to it,
// the claim on the name and the invites to that incarnation. One batch, because a failure between
// them would leave shares keyed to a name no artifact holds and a later publish of that name would
// revive them.
export const releaseArtifactName = async (
  db: AccountDb,
  userId: string,
  name: string,
  artifactId: string,
): Promise<void> => {
  await db.batch([
    db.delete(artifactShares).where(and(eq(artifactShares.userId, userId), eq(artifactShares.name, name))),
    db.delete(artifactNames).where(and(eq(artifactNames.name, name), eq(artifactNames.userId, userId))),
    db
      .delete(artifactInvites)
      .where(and(eq(artifactInvites.userId, userId), eq(artifactInvites.artifactId, artifactId))),
  ]);
};

// The invites to one incarnation and nothing keyed by name, for a retry that finds the name
// already released or held by a recreated artifact.
export const releaseInvites = async (db: AccountDb, userId: string, artifactId: string): Promise<void> => {
  await db
    .delete(artifactInvites)
    .where(and(eq(artifactInvites.userId, userId), eq(artifactInvites.artifactId, artifactId)))
    .run();
};

export interface ArtifactRoute {
  userId: string;
  readPerm: ReadPermission;
}

// Which account a name on the artifact hostname belongs to. One read, and the only read that
// crosses accounts: what the name holds is then read out of that account's own object.
export const artifactRoute = async (db: AccountDb, name: string): Promise<ArtifactRoute | null> => {
  const row = await db
    .select({ userId: artifactNames.userId, readPerm: artifactNames.readPerm })
    .from(artifactNames)
    .where(eq(artifactNames.name, name))
    .get();
  return row ?? null;
};

// The claim on a name, which is the whole of what makes a publish's address unambiguous. A name
// nobody holds is taken outright; a name this account already holds has its permission moved; and
// a name another account holds is taken only where that account published it privately and this
// publish is for the whole account to read. Anything else writes nothing and is refused.
export const claimArtifactName = async (
  db: AccountDb,
  userId: string,
  name: string,
  readPerm: ReadPermission,
): Promise<boolean> => {
  const claimed = await db
    .insert(artifactNames)
    .values({ name, userId, readPerm })
    .onConflictDoUpdate({
      target: artifactNames.name,
      set: { userId: sql`excluded.user_id`, readPerm: sql`excluded.read_perm` },
      setWhere: or(
        eq(artifactNames.userId, sql`excluded.user_id`),
        and(eq(artifactNames.readPerm, "private"), eq(sql`excluded.read_perm`, "account")),
      ),
    })
    .returning({ name: artifactNames.name })
    .all();
  return claimed.length > 0;
};

// Whether another account already publishes this name for the account to read, read before a byte
// of a publish is streamed. The hostname has no user segment, so two account-readable artifacts
// under one name would be two artifacts at one address; the claim refuses the second outright
// rather than resolving it by an arbitrary tie-break.
export const accountReadableElsewhere = async (db: AccountDb, userId: string, name: string): Promise<boolean> => {
  const route = await artifactRoute(db, name);
  return route !== null && route.readPerm === "account" && route.userId !== userId;
};

// Which artifact a name on the artifact hostname means. The reader's own comes first and is
// served whatever its read permission says. Otherwise one read of the account store says which
// account claims the name, and that account's own object is asked for it; a name nothing claims,
// one claimed privately, and one whose owner no longer publishes it for the account to read are
// all the caller's 404.
export const resolveArtifact = async (
  account: AccountDb,
  store: ArtifactReads,
  readerUserId: string,
  name: string,
): Promise<ArtifactRecord | null> => {
  const own = await store.artifact(readerUserId, name);
  if (own !== null) return own;
  const route = await artifactRoute(account, name);
  if (route === null || route.userId === readerUserId || route.readPerm !== "account") return null;
  const shared = await store.artifact(route.userId, name);
  return shared !== null && shared.read === "account" ? shared : null;
};

interface ShareRow {
  shareId: string;
  userId: string;
  name: string;
  mode: ShareMode;
  subject: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number;
  uses: number;
}

const SHARE_FIELDS = {
  shareId: artifactShares.shareId,
  userId: artifactShares.userId,
  name: artifactShares.name,
  mode: artifactShares.mode,
  subject: artifactShares.subject,
  createdAt: artifactShares.createdAt,
  expiresAt: artifactShares.expiresAt,
  lastUsedAt: artifactShares.lastUsedAt,
  uses: artifactShares.uses,
};

const toShare = (row: ShareRow): ShareRecord => ({
  shareId: row.shareId,
  userId: row.userId,
  name: row.name,
  mode: row.mode,
  subject: row.subject,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
  lastUsedAt: row.lastUsedAt,
  uses: row.uses,
});

// What one create or one replacement writes. The expiry is the caller's, so the window the share
// opens is named in one place rather than once per statement here.
export interface ShareInput {
  shareId: string;
  userId: string;
  name: string;
  subject: string;
  at: number;
  expiresAt: number;
}

// The two reads that resolve a credential, and the only two that do not filter on the expiry: a
// read of a share's own address is what finds it dead and deletes it, so the row has to come back
// before the window is compared. Both are one read by a unique key, which is what keeps a guess at
// an unauthenticated address to one read and no write.
export const shareByToken = async (db: AccountDb, hash: string): Promise<ShareRecord | null> => {
  const row = await db
    .select(SHARE_FIELDS)
    .from(artifactShares)
    .where(and(eq(artifactShares.mode, "link"), eq(artifactShares.subject, hash)))
    .get();
  return row === undefined ? null : toShare(row);
};

export const shareById = async (db: AccountDb, shareId: string): Promise<ShareRecord | null> => {
  const row = await db
    .select(SHARE_FIELDS)
    .from(artifactShares)
    .where(and(eq(artifactShares.shareId, shareId), eq(artifactShares.mode, "email")))
    .get();
  return row === undefined ? null : toShare(row);
};

// A share of either mode by its id, which a view token minted through a share names.
export const viewShare = async (db: AccountDb, shareId: string): Promise<ShareRecord | null> => {
  const row = await db.select(SHARE_FIELDS).from(artifactShares).where(eq(artifactShares.shareId, shareId)).get();
  return row === undefined ? null : toShare(row);
};

// One artifact's live shares, link row first. `'link'` sorts after `'email'`, so the descending

// mode puts it there and artifact_shares_by_artifact supplies the order; nothing is sorted here.
export const artifactShareList = async (
  db: AccountDb,
  userId: string,
  name: string,
  now: number,
): Promise<ShareRecord[]> => {
  const results = await db
    .select(SHARE_FIELDS)
    .from(artifactShares)
    .where(and(eq(artifactShares.userId, userId), eq(artifactShares.name, name), gt(artifactShares.expiresAt, now)))
    .orderBy(desc(artifactShares.mode), asc(artifactShares.createdAt))
    .all();
  return results.map(toShare);
};

// The live shares of the artifacts on one page of a listing, grouped rather than read per row.
// The names go in as one JSON parameter: SQLite binds at most a hundred per statement, and a page
// of a hundred rows plus the account and the clock is two over.
export const sharesFor = async (
  db: AccountDb,
  userId: string,
  names: readonly string[],
  now: number,
): Promise<Map<string, ShareRecord[]>> => {
  const held = new Map<string, ShareRecord[]>();
  if (names.length === 0) return held;
  const results = await db
    .select(SHARE_FIELDS)
    .from(artifactShares)
    .where(
      and(
        eq(artifactShares.userId, userId),
        gt(artifactShares.expiresAt, now),
        sql`${artifactShares.name} IN ${jsonEach(names)}`,
      ),
    )
    .orderBy(asc(artifactShares.name), desc(artifactShares.mode), asc(artifactShares.createdAt))
    .all();
  for (const row of results) {
    const share = toShare(row);
    const already = held.get(share.name);
    if (already === undefined) held.set(share.name, [share]);
    else already.push(share);
  }
  return held;
};

// The same read with the counts returned instead of the rows, which is what the Artifacts tab's
// third read costs and what the owner's bar prints.
export const shareCountsFor = async (
  db: AccountDb,
  userId: string,
  names: readonly string[],
  now: number,
): Promise<Map<string, number>> => {
  if (names.length === 0) return new Map();
  const results = await db
    .select({ name: artifactShares.name, n: count() })
    .from(artifactShares)
    .where(
      and(
        eq(artifactShares.userId, userId),
        gt(artifactShares.expiresAt, now),
        sql`${artifactShares.name} IN ${jsonEach(names)}`,
      ),
    )
    .groupBy(artifactShares.name)
    .all();
  return new Map(results.map((row) => [row.name, row.n]));
};

export const shareCount = async (db: AccountDb, userId: string, name: string, now: number): Promise<number> => {
  const row = await db
    .select({ n: count() })
    .from(artifactShares)
    .where(and(eq(artifactShares.userId, userId), eq(artifactShares.name, name), gt(artifactShares.expiresAt, now)))
    .get();
  return row?.n ?? 0;
};

// The one write a page view under a share prefix costs. A file read and the player's script cost
// none, so a reader seeking through a track does not write a row per range request.
export const recordShareUse = async (db: AccountDb, shareId: string, at: number): Promise<void> => {
  await db
    .update(artifactShares)
    .set({ uses: sql`${artifactShares.uses} + 1`, lastUsedAt: at })
    .where(eq(artifactShares.shareId, shareId))
    .run();
};

// The row a read of its own address found past its expiry, named by its primary key. It is the
// request the reader made that deletes it, and the window is compared again in the statement so a
// renewal that landed in between is not thrown away.
export const deleteExpiredShare = async (db: AccountDb, shareId: string, at: number): Promise<void> => {
  await db
    .delete(artifactShares)
    .where(and(eq(artifactShares.shareId, shareId), lte(artifactShares.expiresAt, at)))
    .run();
};

// A dead share for the address about to be shared again, named by its full key. Without it the
// upsert below would revive the dead row and carry its use count into the new share.
export const deleteDeadEmailShare = async (
  db: AccountDb,
  userId: string,
  name: string,
  address: string,
  at: number,
): Promise<void> => {
  await db
    .delete(artifactShares)
    .where(
      and(
        eq(artifactShares.userId, userId),
        eq(artifactShares.name, name),
        eq(artifactShares.mode, "email"),
        eq(artifactShares.subject, address),
        lte(artifactShares.expiresAt, at),
      ),
    )
    .run();
};

// One statement for a first share and a renewal both: the returned id differing from the one
// generated is what says the address already held a live share and its expiry moved instead.
export const createEmailShare = async (
  db: AccountDb,
  input: ShareInput,
): Promise<{ share: ShareRecord; renewed: boolean }> => {
  const row = await db
    .insert(artifactShares)
    .values({
      shareId: input.shareId,
      userId: input.userId,
      name: input.name,
      mode: "email",
      subject: input.subject,
      createdAt: input.at,
      expiresAt: input.expiresAt,
      lastUsedAt: input.at,
      uses: 0,
    })
    .onConflictDoUpdate({
      target: [artifactShares.userId, artifactShares.name, artifactShares.mode, artifactShares.subject],
      set: { expiresAt: sql`excluded.expires_at` },
    })
    .returning(SHARE_FIELDS)
    .get();
  if (row === undefined) throw new Error(`sharing ${input.name} with an address wrote no row`);
  return { share: toShare(row), renewed: row.shareId !== input.shareId };
};

const linkUpsert = (db: AccountDb, input: ShareInput, setWhere: SQL | undefined) =>
  db
    .insert(artifactShares)
    .values({
      shareId: input.shareId,
      userId: input.userId,
      name: input.name,
      mode: "link",
      subject: input.subject,
      createdAt: input.at,
      expiresAt: input.expiresAt,
      lastUsedAt: input.at,
      uses: 0,
    })
    .onConflictDoUpdate({
      target: [artifactShares.userId, artifactShares.name],
      // The predicate is written out rather than bound, because SQLite matches a conflict target
      // against the partial index's own text and a parameter matches nothing.
      targetWhere: sql`${sql.identifier(artifactShares.mode.name)} = 'link'`,
      set: {
        shareId: sql`excluded.share_id`,
        subject: sql`excluded.subject`,
        createdAt: sql`excluded.created_at`,
        expiresAt: sql`excluded.expires_at`,
        lastUsedAt: sql`excluded.last_used_at`,
        uses: 0,
      },
      setWhere,
    })
    .returning(SHARE_FIELDS);

// The first link share on an artifact. artifact_shares_one_link is what makes a second one
// impossible even under a race: a live row refuses the update and no row comes back, which is the
// answer that asks the owner whether to replace the address already in use. A dead row is
// overwritten, because it opens nothing.
export const createLinkShare = async (db: AccountDb, input: ShareInput): Promise<ShareRecord | null> => {
  const row = await linkUpsert(db, input, sql`${artifactShares.expiresAt} <= excluded.created_at`).get();
  return row === undefined ? null : toShare(row);
};

// The replacement the owner asked for. It retires the old token the moment the new hash lands,
// because one row holds both and the hash is the credential.
export const replaceLinkShare = async (db: AccountDb, input: ShareInput): Promise<ShareRecord> => {
  const row = await linkUpsert(db, input, undefined).get();
  if (row === undefined) throw new Error(`replacing the link share on ${input.name} wrote no row`);
  return toShare(row);
};

// The window moved forward on a live link share. A row that is already gone changes nothing and
// answers null, which the page draws as the share having been revoked by another request.
// One live share's expiry moved, named by its id and scoped to the owner and the artifact, so a
// share revoked or replaced since the caller read it is left alone and answers null.
export const extendShare = async (
  db: AccountDb,
  userId: string,
  name: string,
  shareId: string,
  now: number,
  expiresAt: number,
): Promise<ShareRecord | null> => {
  const row = await db
    .update(artifactShares)
    .set({ expiresAt })
    .where(
      and(
        eq(artifactShares.userId, userId),
        eq(artifactShares.name, name),
        eq(artifactShares.shareId, shareId),
        gt(artifactShares.expiresAt, now),
      ),
    )
    .returning(SHARE_FIELDS)
    .get();
  return row === undefined ? null : toShare(row);
};

// What a revoke names. Every member is scoped to the owner and the artifact, so a share id from
// another artifact deletes nothing even where a caller names one.
export type RevokeScope =
  | { kind: "one"; shareId: string }
  | { kind: "link" }
  | { kind: "email"; address: string }
  | { kind: "all" };

const revokeFilter = (scope: RevokeScope): SQL | undefined => {
  if (scope.kind === "one") return eq(artifactShares.shareId, scope.shareId);
  if (scope.kind === "link") return eq(artifactShares.mode, "link");
  if (scope.kind === "email") {
    return and(eq(artifactShares.mode, "email"), eq(artifactShares.subject, scope.address));
  }
  return undefined;
};

export const revokeShares = async (
  db: AccountDb,
  userId: string,
  name: string,
  scope: RevokeScope,
): Promise<number> => {
  const revoked = await db
    .delete(artifactShares)
    .where(and(eq(artifactShares.userId, userId), eq(artifactShares.name, name), revokeFilter(scope)))
    .returning({ shareId: artifactShares.shareId })
    .all();
  return revoked.length;
};

// How many comments one version of an artifact holds.
export const MAX_COMMENTS = 1_000;
export const MAX_REPLIES = 100;
export const MAX_INVITES = 20;
const REPLIES_PER_COMMENT = 10;

export const newArtifactId = (): string => crypto.randomUUID().replaceAll("-", "");

export type ReplaceOutcome = { kind: "replaced"; record: ArtifactRecord } | { kind: "raced" };

// An unpublish left to finish: the revisions whose prefixes R2 still holds, the bare revision 0
// first, and the exact keys a journal written before revisions were recorded names.
export interface PendingDeletion {
  artifactId: string;
  revs: number[];
  keys: string[];
  released: boolean;
}

export type ArtifactComment = z.infer<typeof ArtifactCommentSchema>;
export type ArtifactCommentAnchor = z.infer<typeof ArtifactCommentAnchorSchema>;
export type ArtifactCommentReply = z.infer<typeof ArtifactCommentReplySchema>;
export type ArtifactCommentPage = z.infer<typeof ArtifactCommentPageSchema>;
export type ArtifactCommentReplyPage = z.infer<typeof ArtifactCommentReplyPageSchema>;
export type ArtifactCommentPosted = z.infer<typeof ArtifactCommentPostedSchema>;
export type ArtifactCommentStatus = z.infer<typeof ArtifactCommentStatusSchema>;
export type ArtifactQuote = z.infer<typeof ArtifactQuoteSchema>;
export type ArtifactInvite = z.infer<typeof ArtifactInviteSchema>;

export type ReviewOutcome<T> = { ok: true; value: T } | Refusal;

export interface CommentAuthor {
  userId: string;
  email: string;
  device: string;
}

// The incarnation a review call was authorized against. Every write and read below checks it on
// the owner's live row inside its own transaction.
export interface ReviewTarget {
  userId: string;
  name: string;
  artifactId: string;
  // The caller reads this artifact only because it is published for the account to read, so every
  // tenant read checks that it still is.
  accountOnly: boolean;
}

export interface CommentInput extends ReviewTarget {
  artifactVersion: number | null;
  body: string;
  quote: ArtifactQuote | null;
  author: CommentAuthor;
  // The commenter's own session, which a comment never wakes.
  sessionId: string | null;
  at: number;
}

export interface ReplyInput extends ReviewTarget {
  artifactCommentId: string;
  body: string;
  author: CommentAuthor;
  sessionId: string | null;
  at: number;
}

// A comment or a reply, and the work event it recorded for the session that published the version.
export interface Commented<T> {
  posted: T;
  change: WorkChange | null;
}

export interface StatusInput extends ReviewTarget {
  artifactCommentId: string;
  status: ArtifactCommentStatus;
  callerUserId: string;
  at: number;
}

export interface CommentPageInput extends ReviewTarget {
  artifactVersion: number | null;
  status: ArtifactCommentStatus | null;
  limit: number;
  cursor: string;
}

export interface ReplyPageInput extends ReviewTarget {
  artifactCommentId: string;
  limit: number;
  cursor: string;
}

const versionColumns = {
  rev: artifactVersions.rev,
  name: artifactVersions.name,
  type: artifactVersions.type,
  files: artifactVersions.files,
  bytes: artifactVersions.bytes,
  lastWriter: artifactVersions.lastWriter,
  createdAt: artifactVersions.createdAt,
};

type VersionRow = {
  rev: number;
  name: string;
  type: ArtifactType;
  files: string;
  bytes: number;
  lastWriter: string;
  createdAt: number;
};

const toVersion = (row: VersionRow): ArtifactVersionRecord => ({
  name: row.name,
  rev: row.rev,
  type: row.type,
  files: JSON.parse(row.files) as ArtifactFile[],
  bytes: row.bytes,
  lastWriter: row.lastWriter,
  createdAt: row.createdAt,
});

const currentVersion = (row: ArtifactRow): ArtifactVersionRecord => ({
  name: row.name,
  rev: row.rev,
  type: row.type,
  files: JSON.parse(row.files) as ArtifactFile[],
  bytes: row.bytes,
  lastWriter: row.lastWriter,
  createdAt: row.updatedAt,
});

// The previous versions, newest first.
const keptVersions = (tx: TenantTx | TenantDb, artifactId: string): VersionRow[] =>
  tx
    .select(versionColumns)
    .from(artifactVersions)
    .where(eq(artifactVersions.artifactId, artifactId))
    .orderBy(desc(artifactVersions.rev))
    .all();

const liveRow = (tx: TenantTx | TenantDb, target: ReviewTarget): ArtifactRow | undefined =>
  tx
    .select(ARTIFACT_FIELDS)
    .from(artifacts)
    .where(
      and(
        eq(artifacts.userId, target.userId),
        eq(artifacts.name, target.name),
        eq(artifacts.artifactId, target.artifactId),
        target.accountOnly ? eq(artifacts.readPerm, "account") : undefined,
      ),
    )
    .get();

// Every version stays until unpublish, so a comment on the live incarnation is on a version it
// keeps, and a version named outright is checked by its key rather than against a list of them.
const keepsVersion = (tx: TenantTx | TenantDb, row: ArtifactRow, rev: number): boolean =>
  rev === row.rev ||
  tx
    .select({ rev: artifactVersions.rev })
    .from(artifactVersions)
    .where(and(eq(artifactVersions.artifactId, row.artifactId), eq(artifactVersions.rev, rev)))
    .get() !== undefined;

// The first half of an unpublish. The row, its versions and its review history go in one
// transaction, conditioned on the incarnation and revision the caller was authorized against, and
// the exact keys left to delete are written down before any of them is touched.
export const beginUnpublish = async (
  db: TenantDb,
  userId: string,
  name: string,
  artifactId: string,
  rev: number,
  at: number,
): Promise<number[] | null> =>
  db.transaction((tx) => {
    const row = liveRow(tx, { userId, name, artifactId, accountOnly: false });
    if (row === undefined || row.rev !== rev) return null;
    const kept = tx
      .select({ rev: artifactVersions.rev })
      .from(artifactVersions)
      .where(eq(artifactVersions.artifactId, artifactId))
      .all()
      .map((version) => version.rev);
    // The journal names revisions rather than keys, so its row stays small however many versions
    // the artifact kept. Revision 0 is the bare key, and it goes first whatever the incarnation
    // holds: an unadopted legacy object under the name would otherwise answer on the hostname again
    // once the row is gone.
    const revs = [
      0,
      ...[...new Set([row.rev, ...kept])].filter((one) => one !== 0).sort((left, right) => left - right),
    ];
    tx.delete(artifactCommentReplies).where(eq(artifactCommentReplies.artifactId, artifactId)).run();
    tx.delete(artifactCommentAnchors).where(eq(artifactCommentAnchors.artifactId, artifactId)).run();
    tx.delete(artifactComments).where(eq(artifactComments.artifactId, artifactId)).run();
    tx.delete(artifactVersions).where(eq(artifactVersions.artifactId, artifactId)).run();
    tx.delete(artifactVersionSessions).where(eq(artifactVersionSessions.artifactId, artifactId)).run();
    tx.delete(artifacts)
      .where(and(eq(artifacts.userId, userId), eq(artifacts.name, name), eq(artifacts.artifactId, artifactId)))
      .run();
    tx.insert(artifactDeletions)
      .values({ artifactId, userId, name, keys: JSON.stringify(revs), createdAt: at, released: false })
      .run();
    return revs;
  });

export const pendingDeletion = async (db: TenantDb, userId: string, name: string): Promise<PendingDeletion | null> => {
  const row = db
    .select({
      artifactId: artifactDeletions.artifactId,
      keys: artifactDeletions.keys,
      released: artifactDeletions.released,
    })
    .from(artifactDeletions)
    .where(and(eq(artifactDeletions.userId, userId), eq(artifactDeletions.name, name)))
    .orderBy(asc(artifactDeletions.createdAt), asc(artifactDeletions.artifactId))
    .limit(1)
    .get();
  if (row === undefined) return null;
  const journal = JSON.parse(row.keys) as Array<number | string>;
  return {
    artifactId: row.artifactId,
    revs: journal.filter((entry): entry is number => typeof entry === "number"),
    keys: journal.filter((entry): entry is string => typeof entry === "string"),
    released: row.released,
  };
};

// The revisions an unpublish still has to delete, written back after each batch it finished.
export const retainRevisions = async (
  db: TenantDb,
  userId: string,
  artifactId: string,
  revs: number[],
): Promise<void> => {
  db.update(artifactDeletions)
    .set({ keys: JSON.stringify(revs) })
    .where(and(eq(artifactDeletions.userId, userId), eq(artifactDeletions.artifactId, artifactId)))
    .run();
};

export const markReleased = async (db: TenantDb, userId: string, artifactId: string): Promise<void> => {
  db.update(artifactDeletions)
    .set({ released: true })
    .where(and(eq(artifactDeletions.userId, userId), eq(artifactDeletions.artifactId, artifactId)))
    .run();
};

export const finishDeletion = async (db: TenantDb, userId: string, artifactId: string): Promise<void> => {
  db.delete(artifactDeletions)
    .where(and(eq(artifactDeletions.userId, userId), eq(artifactDeletions.artifactId, artifactId)))
    .run();
};

export const listArtifactVersions = async (
  db: TenantDb,
  target: ReviewTarget,
): Promise<ArtifactVersionRecord[] | null> =>
  db.transaction((tx) => {
    const row = liveRow(tx, target);
    if (row === undefined) return null;
    return [currentVersion(row), ...keptVersions(tx, row.artifactId).map(toVersion)];
  });

// One version of the live incarnation, current or kept.
export const readArtifactVersion = async (
  db: TenantDb,
  target: ReviewTarget,
  rev: number,
): Promise<ArtifactVersionRecord | null> =>
  db.transaction((tx) => {
    const row = liveRow(tx, target);
    if (row === undefined) return null;
    if (row.rev === rev) return currentVersion(row);
    const kept = keptVersions(tx, row.artifactId).find((version) => version.rev === rev);
    return kept === undefined ? null : toVersion(kept);
  });

type CommentRow = typeof artifactComments.$inferSelect;
type ReplyRow = typeof artifactCommentReplies.$inferSelect;

const replyOf = (row: ReplyRow): ArtifactCommentReply => ({
  artifactCommentReplyId: row.artifactCommentReplyId,
  artifactCommentId: row.artifactCommentId,
  body: row.body,
  authorUserId: row.authorUserId,
  authorEmail: row.authorEmail,
  authorDevice: row.authorDevice,
  createdAt: row.createdAt,
});

const commentOf = (name: string, row: CommentRow, replyCount: number, replyCursor: string): ArtifactComment => ({
  artifactCommentId: row.artifactCommentId,
  name,
  artifactVersion: row.rev,
  body: row.body,
  authorUserId: row.authorUserId,
  authorEmail: row.authorEmail,
  authorDevice: row.authorDevice,
  status: row.status,
  replyCount,
  replyCursor,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

// Oldest first, by creation time and then id, which is what both pages walk.
const keysetAfter = (createdAt: SQLiteColumn, id: SQLiteColumn, cursor: string): SQL | null | undefined => {
  if (cursor === "") return undefined;
  const parsed = decodeCursor(cursor, "asc");
  if (parsed === null || typeof parsed[0] !== "number") return null;
  const [at, after] = parsed;
  return or(gt(createdAt, at), and(eq(createdAt, at), gt(id, after)));
};

const BAD_CURSOR = "cursor is malformed; pass the nextCursor of a previous page";

// The first replies of each comment on a page, with each comment's reply count, in one read.
const firstReplies = (
  tx: TenantTx,
  artifactId: string,
  commentIds: string[],
): { replies: ArtifactCommentReply[]; counts: Map<string, number> } => {
  if (commentIds.length === 0) return { replies: [], counts: new Map() };
  const rows = tx.all<{
    artifact_comment_reply_id: string;
    artifact_comment_id: string;
    body: string;
    author_user_id: string;
    author_email: string;
    author_device: string;
    created_at: number;
    replies: number;
  }>(sql`
    SELECT * FROM
      (SELECT ${artifactCommentReplies.artifactCommentReplyId}, ${artifactCommentReplies.artifactCommentId},
         ${artifactCommentReplies.body}, ${artifactCommentReplies.authorUserId}, ${artifactCommentReplies.authorEmail},
         ${artifactCommentReplies.authorDevice}, ${artifactCommentReplies.createdAt},
         ROW_NUMBER() OVER (PARTITION BY ${artifactCommentReplies.artifactCommentId}
           ORDER BY ${artifactCommentReplies.createdAt}, ${artifactCommentReplies.artifactCommentReplyId}) AS ordinal,
         COUNT(*) OVER (PARTITION BY ${artifactCommentReplies.artifactCommentId}) AS replies
       FROM ${artifactCommentReplies}
       WHERE ${artifactCommentReplies.artifactId} = ${artifactId}
         AND ${artifactCommentReplies.artifactCommentId} IN ${jsonEach(commentIds)})
    WHERE ordinal <= ${REPLIES_PER_COMMENT}
    ORDER BY artifact_comment_id, ordinal`);
  const counts = new Map<string, number>();
  const replies = rows.map((row) => {
    counts.set(row.artifact_comment_id, row.replies);
    return replyOf({
      artifactId,
      artifactCommentReplyId: row.artifact_comment_reply_id,
      artifactCommentId: row.artifact_comment_id,
      body: row.body,
      authorUserId: row.author_user_id,
      authorEmail: row.author_email,
      authorDevice: row.author_device,
      createdAt: row.created_at,
    });
  });
  return { replies, counts };
};

const commentViews = (
  tx: TenantTx,
  name: string,
  artifactId: string,
  rows: CommentRow[],
): { comments: ArtifactComment[]; replies: ArtifactCommentReply[] } => {
  const { replies, counts } = firstReplies(
    tx,
    artifactId,
    rows.map((row) => row.artifactCommentId),
  );
  const comments = rows.map((row) => {
    const replyCount = counts.get(row.artifactCommentId) ?? 0;
    const last = replies.filter((reply) => reply.artifactCommentId === row.artifactCommentId).at(-1);
    const replyCursor =
      replyCount > REPLIES_PER_COMMENT && last !== undefined
        ? encodeCursor(last.createdAt, last.artifactCommentReplyId)
        : "";
    return commentOf(name, row, replyCount, replyCursor);
  });
  return { comments, replies };
};

const anchorsOf = (tx: TenantTx, artifactId: string, commentIds: string[]): ArtifactCommentAnchor[] =>
  commentIds.length === 0
    ? []
    : tx
        .select({
          artifactCommentId: artifactCommentAnchors.artifactCommentId,
          path: artifactCommentAnchors.path,
          exact: artifactCommentAnchors.exact,
          prefix: artifactCommentAnchors.prefix,
          suffix: artifactCommentAnchors.suffix,
        })
        .from(artifactCommentAnchors)
        .where(
          and(
            eq(artifactCommentAnchors.artifactId, artifactId),
            inArray(artifactCommentAnchors.artifactCommentId, commentIds),
          ),
        )
        .all();

const visibleComment = (tx: TenantTx, row: ArtifactRow, artifactCommentId: string): CommentRow | undefined =>
  tx
    .select()
    .from(artifactComments)
    .where(
      and(eq(artifactComments.artifactId, row.artifactId), eq(artifactComments.artifactCommentId, artifactCommentId)),
    )
    .get();

const noArtifact = <T>(name: string): ReviewOutcome<T> => refusal(404, `no artifact named ${name}`);

// What a comment or a reply on a version a session published tells that session, in the
// transaction that writes it. A commenter writing from the publishing session wakes nobody.
const wakePublisher = (
  tx: TenantTx,
  row: ArtifactRow,
  rev: number,
  type: "comment.posted" | "comment.replied",
  artifactCommentId: string,
  commenter: string | null,
  at: number,
): WorkChange | null => {
  const published = tx
    .select({ sessionId: artifactVersionSessions.sessionId })
    .from(artifactVersionSessions)
    .where(and(eq(artifactVersionSessions.artifactId, row.artifactId), eq(artifactVersionSessions.rev, rev)))
    .get();
  if (published === undefined || published.sessionId === commenter) return null;
  return recordWorkEvent(
    tx,
    row.userId,
    {
      type,
      data: { sessionId: published.sessionId, name: row.name, artifactVersion: rev, artifactCommentId },
      actor: commenter === null ? { partyKind: "you", partyId: "" } : { partyKind: "session", partyId: commenter },
      change: { items: [], threads: [] },
      sessions: [published.sessionId],
    },
    at,
  );
};

export const postComment = async (
  db: TenantDb,
  input: CommentInput,
): Promise<ReviewOutcome<Commented<ArtifactCommentPosted>>> =>
  db.transaction((tx): ReviewOutcome<Commented<ArtifactCommentPosted>> => {
    const row = liveRow(tx, input);
    if (row === undefined) return noArtifact(input.name);
    const kept = keptVersions(tx, row.artifactId);
    const rev = input.artifactVersion ?? row.rev;
    const version = rev === row.rev ? currentVersion(row) : kept.map(toVersion).find((one) => one.rev === rev);
    if (version === undefined) return refusal(404, `${input.name} keeps no version ${rev}`);
    const { quote } = input;
    if (quote !== null && !version.files.some((file) => file.path === quote.path)) {
      return refusal(400, `${quote.path} is no file of version ${rev} of ${input.name}`);
    }
    const held = tx
      .select({ n: count() })
      .from(artifactComments)
      .where(and(eq(artifactComments.artifactId, row.artifactId), eq(artifactComments.rev, rev)))
      .get();
    if ((held?.n ?? 0) >= MAX_COMMENTS) {
      return refusal(409, `version ${rev} of ${input.name} holds ${MAX_COMMENTS} comments, the most one version takes`);
    }
    const comment: CommentRow = {
      artifactId: row.artifactId,
      artifactCommentId: crypto.randomUUID(),
      rev,
      body: input.body,
      authorUserId: input.author.userId,
      authorEmail: input.author.email,
      authorDevice: input.author.device,
      status: "Open",
      createdAt: input.at,
      updatedAt: input.at,
    };
    tx.insert(artifactComments).values(comment).run();
    const anchors: ArtifactCommentAnchor[] = [];
    if (quote !== null) {
      const anchor = { artifactCommentId: comment.artifactCommentId, ...quote };
      tx.insert(artifactCommentAnchors)
        .values({ artifactId: row.artifactId, ...anchor })
        .run();
      anchors.push(anchor);
    }
    const change = wakePublisher(tx, row, rev, "comment.posted", comment.artifactCommentId, input.sessionId, input.at);
    return { ok: true, value: { posted: { comment: commentOf(input.name, comment, 0, ""), anchors }, change } };
  });

export const postReply = async (
  db: TenantDb,
  input: ReplyInput,
): Promise<ReviewOutcome<Commented<ArtifactCommentReply>>> =>
  db.transaction((tx): ReviewOutcome<Commented<ArtifactCommentReply>> => {
    const row = liveRow(tx, input);
    if (row === undefined) return noArtifact(input.name);
    const comment = visibleComment(tx, row, input.artifactCommentId);
    if (comment === undefined) return refusal(404, `no comment ${input.artifactCommentId} on ${input.name}`);
    const held = tx
      .select({ n: count() })
      .from(artifactCommentReplies)
      .where(
        and(
          eq(artifactCommentReplies.artifactId, row.artifactId),
          eq(artifactCommentReplies.artifactCommentId, comment.artifactCommentId),
        ),
      )
      .get();
    if ((held?.n ?? 0) >= MAX_REPLIES) {
      return refusal(
        409,
        `comment ${input.artifactCommentId} holds ${MAX_REPLIES} replies, the most one comment takes`,
      );
    }
    const reply: ReplyRow = {
      artifactId: row.artifactId,
      artifactCommentReplyId: crypto.randomUUID(),
      artifactCommentId: comment.artifactCommentId,
      body: input.body,
      authorUserId: input.author.userId,
      authorEmail: input.author.email,
      authorDevice: input.author.device,
      createdAt: input.at,
    };
    tx.insert(artifactCommentReplies).values(reply).run();
    const change = wakePublisher(
      tx,
      row,
      comment.rev,
      "comment.replied",
      comment.artifactCommentId,
      input.sessionId,
      input.at,
    );
    return { ok: true, value: { posted: replyOf(reply), change } };
  });

// Only the account that wrote the comment or the artifact's owner moves it between open and
// resolved, matched on the user id the comment was written with.
export const setCommentStatus = async (db: TenantDb, input: StatusInput): Promise<ReviewOutcome<ArtifactComment>> =>
  db.transaction((tx): ReviewOutcome<ArtifactComment> => {
    const row = liveRow(tx, input);
    if (row === undefined) return noArtifact(input.name);
    const comment = visibleComment(tx, row, input.artifactCommentId);
    if (comment === undefined) return refusal(404, `no comment ${input.artifactCommentId} on ${input.name}`);
    if (input.callerUserId !== comment.authorUserId && input.callerUserId !== row.userId) {
      return refusal(403, "only the comment's author or the artifact's owner resolves or reopens it");
    }
    const changed = { ...comment, status: input.status, updatedAt: input.at };
    tx.update(artifactComments)
      .set({ status: changed.status, updatedAt: changed.updatedAt })
      .where(
        and(
          eq(artifactComments.artifactId, row.artifactId),
          eq(artifactComments.artifactCommentId, comment.artifactCommentId),
        ),
      )
      .run();
    const [view] = commentViews(tx, input.name, row.artifactId, [changed]).comments;
    if (view === undefined) throw new Error(`comment ${comment.artifactCommentId} vanished inside its own update`);
    return { ok: true, value: view };
  });

export const commentPage = async (db: TenantDb, input: CommentPageInput): Promise<ReviewOutcome<ArtifactCommentPage>> =>
  db.transaction((tx): ReviewOutcome<ArtifactCommentPage> => {
    const row = liveRow(tx, input);
    if (row === undefined) return noArtifact(input.name);
    if (input.artifactVersion !== null && !keepsVersion(tx, row, input.artifactVersion)) {
      return refusal(404, `${input.name} keeps no version ${input.artifactVersion}`);
    }
    const after = keysetAfter(artifactComments.createdAt, artifactComments.artifactCommentId, input.cursor);
    if (after === null) return refusal(400, BAD_CURSOR);
    const filters = and(
      eq(artifactComments.artifactId, row.artifactId),
      input.artifactVersion === null ? undefined : eq(artifactComments.rev, input.artifactVersion),

      input.status === null ? undefined : eq(artifactComments.status, input.status),
    );
    const rows = tx
      .select()
      .from(artifactComments)
      .where(and(filters, after))
      .orderBy(asc(artifactComments.createdAt), asc(artifactComments.artifactCommentId))
      .limit(input.limit + 1)
      .all();
    const page = rows.slice(0, input.limit);
    const total = tx.select({ n: count() }).from(artifactComments).where(filters).get()?.n ?? 0;
    const last = page.at(-1);
    const ids = page.map((one) => one.artifactCommentId);
    const { comments, replies } = commentViews(tx, input.name, row.artifactId, page);
    return {
      ok: true,
      value: {
        comments,
        anchors: anchorsOf(tx, row.artifactId, ids),
        replies,
        nextCursor:
          rows.length > input.limit && last !== undefined ? encodeCursor(last.createdAt, last.artifactCommentId) : "",
        total,
      },
    };
  });

export const replyPage = async (
  db: TenantDb,
  input: ReplyPageInput,
): Promise<ReviewOutcome<ArtifactCommentReplyPage>> =>
  db.transaction((tx): ReviewOutcome<ArtifactCommentReplyPage> => {
    const row = liveRow(tx, input);
    if (row === undefined) return noArtifact(input.name);
    const comment = visibleComment(tx, row, input.artifactCommentId);
    if (comment === undefined) return refusal(404, `no comment ${input.artifactCommentId} on ${input.name}`);
    const after = keysetAfter(
      artifactCommentReplies.createdAt,
      artifactCommentReplies.artifactCommentReplyId,
      input.cursor,
    );
    if (after === null) return refusal(400, BAD_CURSOR);
    const rows = tx
      .select()
      .from(artifactCommentReplies)
      .where(
        and(
          eq(artifactCommentReplies.artifactId, row.artifactId),
          eq(artifactCommentReplies.artifactCommentId, comment.artifactCommentId),
          after,
        ),
      )
      .orderBy(asc(artifactCommentReplies.createdAt), asc(artifactCommentReplies.artifactCommentReplyId))
      .limit(input.limit + 1)
      .all();
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    return {
      ok: true,
      value: {
        replies: page.map(replyOf),
        nextCursor:
          rows.length > input.limit && last !== undefined
            ? encodeCursor(last.createdAt, last.artifactCommentReplyId)
            : "",
      },
    };
  });

const INVITE_FIELDS = {
  artifactInviteId: artifactInvites.artifactInviteId,
  name: artifactInvites.name,
  address: artifactInvites.address,
  createdAt: artifactInvites.createdAt,
  expiresAt: artifactInvites.expiresAt,
};

// The live invites on one incarnation, oldest first, with the account each one admits.
export const listInvites = async (
  db: AccountDb,
  userId: string,
  artifactId: string,
  now: number,
): Promise<Array<ArtifactInvite & { inviteeUserId: string }>> =>
  db
    .select({ ...INVITE_FIELDS, inviteeUserId: artifactInvites.inviteeUserId })
    .from(artifactInvites)
    .where(
      and(
        eq(artifactInvites.userId, userId),
        eq(artifactInvites.artifactId, artifactId),
        gt(artifactInvites.expiresAt, now),
      ),
    )
    .orderBy(asc(artifactInvites.createdAt), asc(artifactInvites.artifactInviteId))
    .all();

export interface InviteInput {
  userId: string;
  name: string;
  artifactId: string;
  address: string;
  inviteeUserId: string;
  at: number;
  expiresAt: number;
}

// One statement for a first invite and a renewal: inviting the same account to the same
// incarnation again moves the expiry of the row it already holds. The cap is counted inside the
// statement, over every other account's live invite, so two new invites racing at the limit cannot
// both land and a renewal at the limit still does. Null means the cap refused it.
export const writeInvite = async (
  db: AccountDb,
  input: InviteInput,
): Promise<{ invite: ArtifactInvite; renewed: boolean } | null> => {
  const artifactInviteId = crypto.randomUUID();
  const row = await db.get<{
    artifact_invite_id: string;
    name: string;
    address: string;
    created_at: number;
    expires_at: number;
  }>(sql`
    INSERT INTO ${artifactInvites}
      (artifact_invite_id, user_id, name, artifact_id, address, invitee_user_id, created_at, expires_at)
    SELECT ${artifactInviteId}, ${input.userId}, ${input.name}, ${input.artifactId}, ${input.address},
      ${input.inviteeUserId}, ${input.at}, ${input.expiresAt}
    WHERE (SELECT COUNT(*) FROM ${artifactInvites}
      WHERE artifact_id = ${input.artifactId} AND invitee_user_id <> ${input.inviteeUserId}
        AND expires_at > ${input.at}) < ${MAX_INVITES}
    ON CONFLICT (artifact_id, invitee_user_id)
      DO UPDATE SET address = excluded.address, expires_at = excluded.expires_at
    RETURNING artifact_invite_id, name, address, created_at, expires_at`);
  if (row === undefined || row === null) return null;
  const invite = {
    artifactInviteId: row.artifact_invite_id,
    name: row.name,
    address: row.address,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
  return { invite, renewed: invite.artifactInviteId !== artifactInviteId };
};

// The invite to one incarnation stored under this address. Only where none is, the invite held by
// the account that signs in with the address now, so a moved address never revokes two invites.
export const revokeInvite = async (
  db: AccountDb,
  userId: string,
  artifactId: string,
  address: string,
  inviteeUserId: string | null,
): Promise<number> => {
  const owned = and(eq(artifactInvites.userId, userId), eq(artifactInvites.artifactId, artifactId));
  const revoked = await db
    .delete(artifactInvites)
    .where(and(owned, eq(artifactInvites.address, address)))
    .returning({ artifactInviteId: artifactInvites.artifactInviteId })
    .all();
  if (revoked.length > 0 || inviteeUserId === null) return revoked.length;
  const held = await db
    .delete(artifactInvites)
    .where(and(owned, eq(artifactInvites.inviteeUserId, inviteeUserId)))
    .returning({ artifactInviteId: artifactInvites.artifactInviteId })
    .all();
  return held.length;
};

const INVITES_READ = 3;

export type Readable =
  | { kind: "found"; record: ArtifactRecord; accountOnly: boolean }
  | { kind: "none" }
  | { kind: "ambiguous" };

// Which artifact a name means to a reader through the API: the reader's own, then one artifact a
// live invite names, then the account-readable claim. An invite is checked against its owner's
// live row on every use, and one whose incarnation is gone is deleted by its id and incarnation,
// so a renewal written in between survives. Two valid invites for one name answer ambiguous,
// because picking one would be a tie-break the reader never sees.
// Whether a reader still reads one owner's artifact under a name: as its owner, through a live
// invite to that incarnation, or through the account read permission that owner's claim holds. A
// view token names its owner, so another artifact the reader could open under the same name never
// stands in for it.
export const readsOwnersArtifact = async (
  account: AccountDb,
  store: ArtifactReads,
  readerUserId: string,
  ownerUserId: string,
  name: string,
  now: number,
): Promise<{ record: ArtifactRecord; accountOnly: boolean } | null> => {
  const record = await store.artifact(ownerUserId, name);
  if (record === null) return null;
  if (readerUserId === ownerUserId) return { record, accountOnly: false };
  const invite = await account
    .select({ artifactInviteId: artifactInvites.artifactInviteId })
    .from(artifactInvites)
    .where(
      and(
        eq(artifactInvites.name, name),
        eq(artifactInvites.userId, ownerUserId),
        eq(artifactInvites.artifactId, record.artifactId),
        eq(artifactInvites.inviteeUserId, readerUserId),
        gt(artifactInvites.expiresAt, now),
      ),
    )
    .get();
  if (invite !== undefined) return { record, accountOnly: false };
  const shared = await resolveArtifact(account, store, readerUserId, name);
  return shared?.ownerUserId === ownerUserId ? { record: shared, accountOnly: true } : null;
};

export const resolveReadable = async (
  account: AccountDb,
  store: ArtifactReads,
  readerUserId: string,
  name: string,
  now: number,
): Promise<Readable> => {
  const own = await store.artifact(readerUserId, name);
  if (own !== null) return { kind: "found", record: own, accountOnly: false };
  const invites = await account
    .select({
      artifactInviteId: artifactInvites.artifactInviteId,
      userId: artifactInvites.userId,
      artifactId: artifactInvites.artifactId,
    })
    .from(artifactInvites)
    .where(
      and(
        eq(artifactInvites.name, name),
        eq(artifactInvites.inviteeUserId, readerUserId),
        gt(artifactInvites.expiresAt, now),
      ),
    )
    .orderBy(desc(artifactInvites.expiresAt), desc(artifactInvites.artifactInviteId))
    .limit(INVITES_READ)
    .all();
  let invited: ArtifactRecord | null = null;
  for (const invite of invites) {
    const record = await store.artifact(invite.userId, name);
    if (record === null || record.artifactId !== invite.artifactId) {
      await account
        .delete(artifactInvites)
        .where(
          and(
            eq(artifactInvites.artifactInviteId, invite.artifactInviteId),
            eq(artifactInvites.artifactId, invite.artifactId),
          ),
        )
        .run();
      continue;
    }
    if (invited !== null) return { kind: "ambiguous" };
    invited = record;
  }
  if (invited !== null) return { kind: "found", record: invited, accountOnly: false };
  const shared = await resolveArtifact(account, store, readerUserId, name);
  return shared === null ? { kind: "none" } : { kind: "found", record: shared, accountOnly: true };
};

const LEGACY_PAGE = 1_000;

// The artifacts published before a row carried their type. The operator runs it once per
// deployment: a migration cannot read the bucket and nothing may scan on a schedule, so this is
// the one listing of a user's prefix in the feature and it is a request that asks for it.
//
// The delimiter leaves out everything under the container layout, so only the bare keys answer and
// a row that already exists is left exactly as it is.
export const adoptArtifacts = async (db: TenantDb, bucket: R2Bucket, userId: string): Promise<number> => {
  const prefix = `${userId}/`;
  const legacy: R2Object[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list({ prefix, delimiter: "/", cursor, limit: LEGACY_PAGE });
    legacy.push(...page.objects);
    if (!page.truncated) break;
    cursor = page.cursor;
  }
  // A name an unpublish is still deleting stays out too, or its bare key would come back to life.
  const known = new Set([
    ...db
      .select({ name: artifacts.name })
      .from(artifacts)
      .where(eq(artifacts.userId, userId))
      .all()
      .map((row) => row.name),
    ...db
      .select({ name: artifactDeletions.name })
      .from(artifactDeletions)
      .where(eq(artifactDeletions.userId, userId))
      .all()
      .map((row) => row.name),
  ]);
  const taking = legacy.filter((object) => !known.has(object.key.slice(prefix.length)));
  if (taking.length === 0) return 0;
  // One statement per object, never one insert of many rows, for the hundred-parameter ceiling.
  db.transaction((tx) => {
    for (const object of taking) {
      const name = object.key.slice(prefix.length);
      const files: ArtifactFile[] = [{ path: name, bytes: object.size, contentType: contentTypeFor(name) }];
      tx.insert(artifacts)
        .values({
          userId,
          name,
          rev: 0,
          type: "site",
          title: name,
          description: "",
          readPerm: "private",
          writePerm: "owner",
          entryPath: name,
          files: JSON.stringify(files),
          fileCount: 1,
          bytes: object.size,
          createdAt: object.uploaded.getTime(),
          updatedAt: object.uploaded.getTime(),
          lastWriter: "",
          artifactId: newArtifactId(),
        })
        .onConflictDoNothing({ target: [artifacts.userId, artifacts.name] })
        .run();
    }
  });
  return taking.length;
};

export const recall = async (db: TenantDb, userId: string, memoryIds: string[], now: number): Promise<Memory[]> => {
  const named = sql`${memories.memoryId} IN ${jsonEach(memoryIds)}`;
  return db
    .transaction((tx) => {
      tx.update(memories)
        .set({ recallCount: sql`${memories.recallCount} + 1`, lastRecalledAt: now })
        .where(and(eq(memories.userId, userId), named))
        .run();
      return tx
        .select(MEMORY_FIELDS)
        .from(memories)
        .where(and(eq(memories.userId, userId), named))
        .all();
    })
    .map(toMemory);
};

interface BoardRow {
  message_id: string;
  scope: BoardScope;
  target: string;
  from_device_id: string;
  from_host: string;
  from_name: string;
  body: string;
  created_at: number;
  expires_at: number;
}

const toBoardMessage = (row: BoardRow): BoardMessage => ({
  messageId: row.message_id,
  scope: row.scope,
  target: row.target,
  fromDeviceId: row.from_device_id,
  fromHost: row.from_host,
  fromName: row.from_name,
  body: row.body,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
});

// What has fallen out of the window, taken out where the board is posted to rather than on a
// schedule: nothing in this service makes a pass of its own. A read sweeps nothing, because every
// read already filters on the window and would be spending writes on rows it is ignoring anyway.
// The pickups go first, because a row there outliving its message would read as a message nobody
// can see having been taken.
const sweepBoard = (tx: TenantTx, userId: string, now: number): void => {
  tx.delete(boardPickups)
    .where(
      and(
        eq(boardPickups.userId, userId),
        inArray(
          boardPickups.messageId,
          tx
            .select({ messageId: boardMessages.messageId })
            .from(boardMessages)
            .where(and(eq(boardMessages.userId, userId), lte(boardMessages.expiresAt, now))),
        ),
      ),
    )
    .run();
  tx.delete(boardMessages)
    .where(and(eq(boardMessages.userId, userId), lte(boardMessages.expiresAt, now)))
    .run();
};

export const postBoardMessage = async (db: TenantDb, input: BoardInput): Promise<BoardMessage> => {
  const expiresAt = input.createdAt + BOARD_WINDOW_MS;
  db.transaction((tx) => {
    sweepBoard(tx, input.userId, input.createdAt);
    tx.insert(boardMessages)
      .values({
        userId: input.userId,
        messageId: input.messageId,
        scope: input.address.scope,
        target: input.address.target,
        fromDeviceId: input.fromDeviceId,
        fromHost: input.fromHost,
        fromName: input.fromName,
        body: input.body,
        createdAt: input.createdAt,
        expiresAt,
      })
      .run();
  });
  return {
    messageId: input.messageId,
    scope: input.address.scope,
    target: input.address.target,
    fromDeviceId: input.fromDeviceId,
    fromHost: input.fromHost,
    fromName: input.fromName,
    body: input.body,
    createdAt: input.createdAt,
    expiresAt,
  };
};

// How far down the oldest-first walk a pickup reaches: the running total of the bodies through each
// message, which the budget then cuts. One message always fits, because a post over the same
// ceiling is refused. A window function is not a shape drizzle's select builder can take.
const BOARD_THROUGH = sql`SUM(LENGTH(CAST(${boardMessages.body} AS BLOB)))
  OVER (ORDER BY ${boardMessages.createdAt}, ${boardMessages.messageId} ROWS UNBOUNDED PRECEDING) AS through`;

// The messages one session takes off the board, and takes for good: the claim is an insert against
// a primary key that is the message, so two sessions booting together both run it and only one
// writes a row. Writing the claim from the board itself is what keeps a pickup row from outliving
// the message it acknowledges, and the read that follows it in the same batch is handed what this
// session holds, which is what makes a fleet message run once instead of once per session.
//
// A session reads its own pickups again, because the start hook that takes them can be killed by
// its own timeout after the claim has been written. `SessionStart` fires again on resume and on
// compact under the same session id, so the message comes back to the one session that took it
// rather than being lost to the fleet.
//
// A session-addressed message is only ever picked up from the device that session runs on, so a
// caller naming a session id it does not hold is handed nothing. The device is checked inside the
// walk rather than ahead of it because `sessions --sync` is detached and races the pickup: a
// session not on record yet leaves its message waiting instead of having it refused.
export const claimBoardMessages = async (
  db: TenantDb,
  userId: string,
  taker: BoardTaker,
  now: number,
): Promise<BoardMessage[]> =>
  db
    .transaction((tx) => {
      tx.insert(boardPickups)
        .select(
          sql`SELECT ${userId}, message_id, ${taker.sessionId}, ${taker.deviceId}, ${taker.host},
            ${taker.pickedUpAt} FROM
            (SELECT ${boardMessages.messageId}, ${BOARD_THROUGH}
             FROM ${boardMessages}
             WHERE ${boardMessages.userId} = ${userId} AND ${boardMessages.expiresAt} > ${now}
               AND ((${boardMessages.scope} = 'fleet' AND ${boardMessages.target} = ${userId})
                 OR (${boardMessages.scope} = 'host' AND ${boardMessages.target} = ${taker.deviceId})
                 OR (${boardMessages.scope} = 'session' AND ${boardMessages.target} = ${taker.sessionId}
                   AND EXISTS (SELECT 1 FROM ${sessions}
                     WHERE ${sessions.userId} = ${boardMessages.userId}
                       AND ${sessions.sessionId} = ${boardMessages.target}
                       AND ${sessions.deviceId} = ${taker.deviceId})))
               AND NOT EXISTS (SELECT 1 FROM ${boardPickups}
                 WHERE ${boardPickups.userId} = ${boardMessages.userId}
                   AND ${boardPickups.messageId} = ${boardMessages.messageId}
                   AND (${boardPickups.sessionId} <> ${taker.sessionId}
                     OR ${boardPickups.deviceId} <> ${taker.deviceId})))
          WHERE through <= ${MAX_PICKUP_BYTES}`,
        )
        .onConflictDoNothing({ target: [boardPickups.userId, boardPickups.messageId] })
        .run();
      return tx.all<BoardRow>(sql`
        SELECT * FROM
          (SELECT ${boardMessages.messageId}, ${boardMessages.scope}, ${boardMessages.target},
             ${boardMessages.fromDeviceId}, ${boardMessages.fromHost}, ${boardMessages.fromName},
             ${boardMessages.body}, ${boardMessages.createdAt}, ${boardMessages.expiresAt}, ${BOARD_THROUGH}
           FROM ${boardMessages}
           JOIN ${boardPickups} ON ${boardPickups.userId} = ${boardMessages.userId}
             AND ${boardPickups.messageId} = ${boardMessages.messageId}
           WHERE ${boardMessages.userId} = ${userId} AND ${boardMessages.expiresAt} > ${now}
             AND ${boardPickups.sessionId} = ${taker.sessionId} AND ${boardPickups.deviceId} = ${taker.deviceId})
        WHERE through <= ${MAX_PICKUP_BYTES}
        ORDER BY created_at, message_id`);
    })
    .map(toBoardMessage);

export const listBoard = async (
  db: TenantDb,
  userId: string,
  limit: number,
  [cursorAt, cursorId]: Cursor,
  now: number,
): Promise<{ entries: BoardEntry[]; nextCursor: string }> => {
  const results = db
    .select({
      messageId: boardMessages.messageId,
      scope: boardMessages.scope,
      target: boardMessages.target,
      fromDeviceId: boardMessages.fromDeviceId,
      fromHost: boardMessages.fromHost,
      fromName: boardMessages.fromName,
      body: boardMessages.body,
      createdAt: boardMessages.createdAt,
      expiresAt: boardMessages.expiresAt,
      takerSessionId: boardPickups.sessionId,
      takerDeviceId: boardPickups.deviceId,
      takerHost: boardPickups.host,
      pickedUpAt: boardPickups.pickedUpAt,
    })
    .from(boardMessages)
    .leftJoin(
      boardPickups,
      and(eq(boardPickups.userId, boardMessages.userId), eq(boardPickups.messageId, boardMessages.messageId)),
    )
    .where(
      and(
        eq(boardMessages.userId, userId),
        gt(boardMessages.expiresAt, now),
        sql`(${boardMessages.createdAt} < ${cursorAt}
          OR (${boardMessages.createdAt} = ${cursorAt} AND ${boardMessages.messageId} < ${cursorId}))`,
      ),
    )
    .orderBy(desc(boardMessages.createdAt), desc(boardMessages.messageId))
    .limit(limit + 1)
    .all();
  const entries = results.slice(0, limit).map((row): BoardEntry => {
    const message: BoardMessage = {
      messageId: row.messageId,
      scope: row.scope,
      target: row.target,
      fromDeviceId: row.fromDeviceId,
      fromHost: row.fromHost,
      fromName: row.fromName,
      body: row.body,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
    if (row.pickedUpAt === null) return { state: "waiting", message };
    return {
      state: "taken",
      message,
      takenBy: {
        sessionId: row.takerSessionId ?? "",
        deviceId: row.takerDeviceId ?? "",
        host: row.takerHost ?? "",
        pickedUpAt: row.pickedUpAt,
      },
    };
  });
  const last = entries.at(-1);
  const nextCursor = results.length > limit && last ? encodeCursor(last.message.createdAt, last.message.messageId) : "";
  return { entries, nextCursor };
};

// Where the record path has reached in one file of one session, which is the ordinal the next
// record carries. It is the mark the endpoint weighs an append against; the objects are the
// arbiter and are read only where the two disagree.
export const recordReach = async (db: TenantDb, userId: string, sessionId: string, file: string): Promise<number> => {
  const row = db
    .select({ nextOrdinal: sessionRecords.nextOrdinal })
    .from(sessionRecords)
    .where(
      and(eq(sessionRecords.userId, userId), eq(sessionRecords.sessionId, sessionId), eq(sessionRecords.file, file)),
    )
    .get();
  return row === undefined ? 0 : row.nextOrdinal;
};

export const openChunks = async (
  db: TenantDb,
  userId: string,
  sessionId: string,
  file: string,
): Promise<OpenChunk[]> => {
  const results = db
    .select({ speaker: sessionOpenChunks.speaker, pieces: sessionOpenChunks.pieces, at: sessionOpenChunks.at })
    .from(sessionOpenChunks)
    .where(
      and(
        eq(sessionOpenChunks.userId, userId),
        eq(sessionOpenChunks.sessionId, sessionId),
        eq(sessionOpenChunks.file, file),
      ),
    )
    .all();
  return results.map((row) => {
    const held: unknown = JSON.parse(row.pieces);
    if (!Array.isArray(held) || held.some((piece) => typeof piece !== "string")) {
      throw new Error(`the open chunk of ${file} in session ${sessionId} holds no pieces`);
    }
    return { speaker: row.speaker, pieces: held as string[], at: row.at };
  });
};

// How many chunks a session already holds, which is the ordinal the next one takes.
export const chunkReach = async (db: TenantDb, userId: string, sessionId: string): Promise<number> => {
  const row = db
    .select({ chunks: sessionIndex.chunks })
    .from(sessionIndex)
    .where(and(eq(sessionIndex.userId, userId), eq(sessionIndex.sessionId, sessionId)))
    .get();
  return row === undefined ? 0 : row.chunks;
};

// The counter moved on, which only ever climbs: a reach that went backwards would have the next
// pass write over prose that is already indexed. The row is opened at nothing but the reach where
// the session has none.
//
// `guard` is what the write is weighed against — the mark a record append read, `undefined` where
// there is nothing to lose the row to.
export const raiseChunkReach = (tx: TenantTx, userId: string, sessionId: string, chunks: number, guard?: SQL): void => {
  const row = sql`SELECT ${userId}, ${sessionId}, 0, 0, ${chunks}`;
  tx.insert(sessionIndex)
    .select(guard === undefined ? row : sql`${row} WHERE ${guard}`)
    .onConflictDoUpdate({
      target: [sessionIndex.userId, sessionIndex.sessionId],
      set: { chunks: sql`MAX(session_index.chunks, excluded.chunks)` },
    })
    .run();
};

export interface RecordCommit {
  userId: string;
  sessionId: string;
  file: string;
  /// The mark the appending request read before it did any work. Everything below lands only
  /// while the mark still stands there, which is what makes one append of a file at a time.
  held: number;
  next: number;
  chunkFrom: number;
  chunks: IndexedChunk[];
  open: readonly OpenChunk[];
  /// Whether this commit is the first the session's own file ever carried over an index that
  /// already holds chunks. Only a session indexed before the record path took over can be in that
  /// state, and the prose those chunks hold is prose this commit indexes again from ordinal 0, so
  /// they go in the batch below, in front of the chunks that replace them.
  takeover: boolean;
}

// The mark the append was weighed against, still standing. Every statement of the commit carries
// it, so a second append that read the same mark and was beaten to it writes nothing at all rather
// than laying its chunks over the winner's.
const markStands = (commit: RecordCommit): SQL =>
  sql`${commit.held} = COALESCE((SELECT ${sessionRecords.nextOrdinal} FROM ${sessionRecords}
    WHERE ${sessionRecords.userId} = ${commit.userId} AND ${sessionRecords.sessionId} = ${commit.sessionId}
      AND ${sessionRecords.file} = ${commit.file}), 0)`;

// Everything one record append leaves behind, written in one batch: the chunks it closed, the
// chunk counter they take their ordinals from, how far the records of the file now reach, and the
// chunk the batch ran out before closing. They land together because a mark ahead of its chunks
// would have the next append open where this one's prose was never indexed.
//
// It answers whether the mark was still where the request read it. A caller told `false` lost the
// file to another append and nothing it carried was written; ordinals are implicit in position, so
// a host knows its next `from` without asking and pipelines two appends as a matter of course.
//
// Every insert here is guarded by a SELECT, which the insert builder's `values` cannot express, so
// the rows are written out and the builder supplies the column list from the schema.
export const commitRecords = async (db: TenantDb, commit: RecordCommit): Promise<boolean> => {
  const { userId, sessionId, file, chunkFrom, chunks, open, next, takeover } = commit;
  return db.transaction((tx) => {
    // The takeover first, so everything below it is written over an index holding nothing of the
    // session. It lands in the same batch as the mark at the foot, which is what leaves no instant
    // where the session is half indexed by each.
    //
    // The counter goes back to nothing beside the rows. Nothing reads a chunk ordinal — it is the
    // third column of the unique key and no more — so leaving it would break nothing visible, and
    // `MAX(old, new)` would simply open the next append past a gap. It is reset because the counter
    // is how many chunks the session holds, and a counter that counted rows this batch deleted is
    // not that.
    if (takeover) {
      tx.run(sql`DELETE FROM ${sessionChunks}
        WHERE ${sessionChunks.userId} = ${userId} AND ${sessionChunks.sessionId} = ${sessionId}
          AND ${markStands(commit)}`);
      tx.insert(sessionIndex)
        .select(sql`SELECT ${userId}, ${sessionId}, 0, 0, 0 WHERE ${markStands(commit)}`)
        .onConflictDoUpdate({ target: [sessionIndex.userId, sessionIndex.sessionId], set: { chunks: 0 } })
        .run();
    }
    chunks.forEach((chunk, index) => {
      tx.insert(sessionChunks)
        .select(
          sql`SELECT NULL, ${userId}, ${sessionId}, ${chunkFrom + index}, ${chunk.speaker}, ${chunk.text},
            ${blobOf(chunk.embedding)}, ${chunk.at}
          WHERE ${markStands(commit)}`,
        )
        .run();
    });
    if (chunks.length > 0) {
      raiseChunkReach(tx, userId, sessionId, chunkFrom + chunks.length, markStands(commit));
    }
    tx.run(sql`DELETE FROM ${sessionOpenChunks}
      WHERE ${sessionOpenChunks.userId} = ${userId} AND ${sessionOpenChunks.sessionId} = ${sessionId}
        AND ${sessionOpenChunks.file} = ${file} AND ${markStands(commit)}`);
    for (const chunk of open) {
      tx.insert(sessionOpenChunks)
        .select(
          sql`SELECT ${userId}, ${sessionId}, ${file}, ${chunk.speaker}, ${JSON.stringify(chunk.pieces)}, ${chunk.at}
          WHERE ${markStands(commit)}`,
        )
        .run();
    }
    const marked = tx
      .insert(sessionRecords)
      .select(sql`SELECT ${userId}, ${sessionId}, ${file}, ${next} WHERE ${markStands(commit)}`)
      .onConflictDoUpdate({
        target: [sessionRecords.userId, sessionRecords.sessionId, sessionRecords.file],
        set: { nextOrdinal: sql`excluded.next_ordinal` },
      })
      .returning({ file: sessionRecords.file })
      .all();
    return marked.length === 1;
  });
};

type InboxRow = typeof inboxMessages.$inferSelect;

const inboxHighWater = (tx: TenantTx, userId: string): number =>
  tx.select().from(inboxCounters).where(eq(inboxCounters.userId, userId)).get()?.highWater ?? 0;

type InboxThreadChange = Pick<InboxRow, "id" | "aboutItemId">;

export const openInboxQuestion = sql`kind = 'question' AND answer_id = 0 AND withdrawn_at = 0`;

// Find each question's root, then collect all its descendants. Ordinary messages
// outside those threads keep their individual deadlines and eviction order.
const inboxThreadMembers = (userId: string): SQL => sql`
  WITH RECURSIVE ancestors(id, reply_to) AS (
    SELECT id, reply_to FROM inbox_messages WHERE user_id = ${userId} AND kind = 'question'
    UNION
    SELECT parent.id, parent.reply_to FROM ancestors
    JOIN inbox_messages AS parent ON parent.user_id = ${userId} AND parent.id = ancestors.reply_to
  ),
  tree(root_id, id) AS (
    SELECT id, id FROM ancestors WHERE NOT EXISTS (
      SELECT 1 FROM inbox_messages AS parent WHERE parent.user_id = ${userId} AND parent.id = ancestors.reply_to
    )
    UNION ALL
    SELECT tree.root_id, reply.id FROM tree
    JOIN inbox_messages AS reply ON reply.user_id = ${userId} AND reply.reply_to = tree.id
  )
  SELECT root_id, id FROM tree
  UNION ALL
  SELECT message.id AS root_id, message.id FROM inbox_messages AS message
  WHERE message.user_id = ${userId} AND NOT EXISTS (SELECT 1 FROM tree WHERE tree.id = message.id)`;

const inboxThreads = (userId: string): SQL => sql`WITH thread_members AS (${inboxThreadMembers(userId)})`;

const threadMembers = (tx: TenantTx, userId: string) => tx.$with("thread_members", {}).as(inboxThreadMembers(userId));

const inboxRootId = (id: number): SQL => sql`(SELECT root_id FROM thread_members WHERE id = ${id})`;

const itemThreadRoots = (userId: string): SQL => sql`
  SELECT id FROM inbox_messages WHERE user_id = ${userId} AND kind = 'question' AND about_item_id <> ''`;

const removeInboxRoots = (tx: TenantTx, userId: string, roots: SQL): (InboxThreadChange & QuestionRoute)[] => {
  const removed = tx.all<InboxThreadChange & QuestionRoute & Pick<InboxRow, "kind">>(sql`
    ${inboxThreads(userId)}
    DELETE FROM inbox_messages
    WHERE user_id = ${userId} AND id IN (SELECT id FROM thread_members WHERE root_id IN (${roots}))
    RETURNING id, kind, about_item_id AS aboutItemId, session_id AS sessionId,
      target_kind AS targetKind, target_id AS targetId
  `);
  if (removed.length) {
    const ids = jsonEach(removed.map((row) => row.id));
    for (const table of [inboxThreadReads, inboxThreadArchives]) {
      tx.delete(table)
        .where(and(eq(table.userId, userId), sql`${table.questionId} IN ${ids}`))
        .run();
    }
  }
  return removed.filter((row) => row.kind === "question");
};

export const purgeInbox = (db: TenantDb, userId: string, now: number): InboxChange | undefined =>
  db.transaction((tx) =>
    inboxChange(
      tx,
      userId,
      removeInboxRoots(
        tx,
        userId,
        sql`
        SELECT thread_members.root_id
        FROM thread_members JOIN inbox_messages AS message ON message.user_id = ${userId} AND message.id = thread_members.id
        WHERE thread_members.root_id IN (
          SELECT id FROM inbox_messages WHERE user_id = ${userId} AND expires_at <= ${now}
        )
          AND thread_members.root_id NOT IN (${itemThreadRoots(userId)})
        GROUP BY thread_members.root_id
        HAVING count(*) FILTER (WHERE ${openInboxQuestion}) = 0
      `,
      ),
    ),
  );

const extendInboxThread = (tx: TenantTx, userId: string, questionId: number, now: number): void => {
  tx.run(sql`
    ${inboxThreads(userId)}
    UPDATE inbox_messages SET expires_at = max(expires_at, ${now + INBOX_RETENTION_MS})
    WHERE user_id = ${userId} AND id = ${inboxRootId(questionId)}
  `);
};

const admitInboxPost = (
  tx: TenantTx,
  {
    userId,
    kind = "message",
    replyTo,
    aboutItemId,
  }: Pick<typeof inboxMessages.$inferInsert, "userId" | "kind" | "replyTo" | "aboutItemId">,
  answers: boolean,
): InboxThreadChange[] | undefined => {
  if (answers || (kind === "question" && aboutItemId && replyTo == null)) return [];
  // K23: new questions reserve one answer slot. Questions open at migration can
  // all be answered without eviction, for a one-time ceiling of 2,000 messages.
  const { used, itemThread } = tx.get<{ used: number; itemThread: number }>(sql`
    ${inboxThreads(userId)},
    item_members AS (SELECT id FROM thread_members WHERE root_id IN (${itemThreadRoots(userId)}))
    SELECT count(*) + count(*) FILTER (WHERE ${openInboxQuestion}) AS used,
      EXISTS (SELECT 1 FROM item_members WHERE id = ${replyTo ?? null}) AS itemThread
    FROM inbox_messages WHERE user_id = ${userId}
      AND id NOT IN (SELECT id FROM item_members)
  `);
  if (itemThread) return [];
  let needed = used + (kind === "question" ? 2 : 1) - INBOX_CAPACITY;
  if (needed <= 0) return [];

  const readRoots = tx.all<{ id: number; size: number }>(sql`
    ${inboxThreads(userId)}
    SELECT thread_members.root_id AS id, count(*) AS size
    FROM thread_members JOIN inbox_messages AS message ON message.user_id = ${userId} AND message.id = thread_members.id
    WHERE thread_members.root_id NOT IN (${itemThreadRoots(userId)})
    GROUP BY thread_members.root_id
    HAVING count(*) FILTER (WHERE ${openInboxQuestion}) = 0
      AND count(message.read_at) = count(*)
      AND count(*) FILTER (WHERE message.id = ${replyTo ?? null}) = 0
    ORDER BY thread_members.root_id
  `);
  const evicted: number[] = [];
  for (const root of readRoots) {
    evicted.push(root.id);
    needed -= root.size;
    if (needed <= 0)
      return removeInboxRoots(tx, userId, sql`SELECT value AS id FROM json_each(${JSON.stringify(evicted)})`);
  }
  return undefined;
};

const inboxColumns = {
  id: inboxMessages.id,
  sender: inboxMessages.sender,
  subject: inboxMessages.subject,
  body: inboxMessages.body,
  link: inboxMessages.link,
  kind: inboxMessages.kind,
  replyTo: inboxMessages.replyTo,
  sessionId: inboxMessages.sessionId,
  createdAt: inboxMessages.createdAt,
  expiresAt: inboxMessages.expiresAt,
  readAt: inboxMessages.readAt,
};

const retainedInboxMessage = (tx: TenantTx, userId: string, id: number): InboxRow | undefined =>
  tx
    .select()
    .from(inboxMessages)
    .where(and(eq(inboxMessages.userId, userId), eq(inboxMessages.id, id)))
    .get();

const resolveInboxTarget = (
  tx: TenantTx,
  userId: string,
  target: Extract<InboxPost, { kind: "question" }>["target"],
  aboutItemId: string,
): InboxResult<Pick<InboxRow, "targetKind" | "targetId" | "aboutItemId">, Refusal["status"]> => {
  if (target?.kind === "ItemOwner") {
    const { itemId } = target;
    const foreman = tx
      .select({ sessionId: workForemen.sessionId })
      .from(workForemen)
      .where(and(eq(workForemen.userId, userId), eq(workForemen.itemId, itemId)))
      .get();
    if (foreman) return { ok: true, value: { targetKind: "session", targetId: foreman.sessionId, aboutItemId } };
    const owner = tx
      .select()
      .from(workOwners)
      .where(and(eq(workOwners.userId, userId), eq(workOwners.itemId, itemId)))
      .get();
    if (!owner) return refusal(404, "the item has no owner or foreman to ask");
    return { ok: true, value: { targetKind: owner.partyKind, targetId: owner.partyId, aboutItemId } };
  }
  const targetKind = inboxTargetKinds[target?.kind ?? "You"];
  let targetId = "";
  if (target?.kind === "Session") targetId = target.sessionId;
  if (target?.kind === "ChatAgent") targetId = target.clientId;
  return { ok: true, value: { targetKind, targetId, aboutItemId } };
};

export const inboxMessageOf = async (account: AccountDb, row: InboxRow, archived = false): Promise<InboxMessage> => {
  const { id, sender, subject, body, link, kind, replyTo, sessionId, createdAt, expiresAt, readAt } = row;
  const message = { id, sender, subject, body, link, kind, replyTo, sessionId, createdAt, expiresAt, readAt };
  if (kind === "message") return message;
  const { targetKind, targetId } = row;
  const [target] = await partiesOf(account, [{ partyKind: targetKind, partyId: targetId }]);
  return {
    ...message,
    answerId: row.answerId || null,
    withdrawnAt: row.withdrawnAt || null,
    target,
    about: row.aboutItemId || null,
    options: row.options,
    archived,
  };
};

type InboxTarget = Pick<InboxRow, "targetKind" | "targetId">;

// A chat agent speaks for You, so it takes part in a question to You.
const targetsParty = (question: InboxTarget, party: ReturnType<typeof resolveParty>): boolean =>
  (question.targetKind === party.partyKind && question.targetId === party.partyId) ||
  (question.targetKind === "you" && party.partyKind === "chat_agent");

const archiveKey = (userId: string, id: number | SQL, party: ReturnType<typeof resolveParty>) => {
  const archive = inboxThreadArchives;
  return and(
    eq(archive.userId, userId),
    eq(archive.questionId, id),
    eq(archive.readerKind, party.partyKind),
    eq(archive.readerId, party.partyId),
  );
};

const isThreadArchived = (tx: TenantTx, userId: string, id: number, party: ReturnType<typeof resolveParty>): boolean =>
  tx
    .with(threadMembers(tx, userId))
    .select({ id: inboxThreadArchives.questionId })
    .from(inboxThreadArchives)
    .where(archiveKey(userId, inboxRootId(id), party))
    .get() !== undefined;

const inboxChangeFields = (threads: InboxThreadChange[], evicted: InboxThreadChange[] = []) => ({
  items: [...new Set(threads.map((thread) => thread.aboutItemId).filter(Boolean))],
  threads: [...new Set([...evicted, ...threads].map((thread) => thread.id))],
});

const inboxChange = (tx: TenantTx, userId: string, threads: InboxThreadChange[]): InboxChange | undefined =>
  threads.length ? { seq: bumpWorkChangeSeq(tx, userId), ...inboxChangeFields(threads) } : undefined;

type QuestionRoute = Pick<InboxRow, "sessionId" | "targetKind" | "targetId">;

const targetSessions = ({ targetKind, targetId }: QuestionRoute): string[] =>
  targetKind === "session" ? [targetId] : [];

const questionSessions = (question: QuestionRoute): string[] => [
  ...(question.sessionId === null ? [] : [question.sessionId]),
  ...targetSessions(question),
];

const nearestInboxQuestion = (
  tx: TenantTx,
  userId: string,
  parentId: number,
): (InboxThreadChange & QuestionRoute) | undefined =>
  tx.get<(InboxThreadChange & QuestionRoute) | undefined>(sql`
    WITH RECURSIVE ancestors(id, about_item_id, kind, reply_to, session_id, target_kind, target_id) AS (
      SELECT id, about_item_id, kind, reply_to, session_id, target_kind, target_id
      FROM inbox_messages WHERE user_id = ${userId} AND id = ${parentId}
      UNION ALL
      SELECT parent.id, parent.about_item_id, parent.kind, parent.reply_to,
        parent.session_id, parent.target_kind, parent.target_id
      FROM ancestors
      JOIN inbox_messages AS parent ON parent.user_id = ${userId} AND parent.id = ancestors.reply_to
      WHERE ancestors.kind <> 'question'
    )
    SELECT id, about_item_id AS aboutItemId, session_id AS sessionId, target_kind AS targetKind, target_id AS targetId
    FROM ancestors WHERE kind = 'question'
  `);

export const postInbox = async (
  db: TenantDb,
  caller: Caller,
  input: unknown,
  now: number,
): Promise<InboxResult<InboxPostWrite>> => {
  const parsed = parseInboxPost(input);
  if (!parsed.ok) return parsed;
  const post = parsed.value;
  const { userId } = caller;
  const replyTo = "reply_to" in post ? post.reply_to : undefined;
  const sessionId = "session_id" in post ? post.session_id : undefined;
  const as = "as" in post ? post.as : undefined;
  return db.transaction((tx) => {
    const parent = replyTo === undefined ? undefined : retainedInboxMessage(tx, userId, replyTo);
    if (replyTo !== undefined && parent === undefined) return inboxRefusal(404, "no such inbox message to reply to");
    const question = parent?.kind === "question" ? parent : undefined;
    const party = resolveParty(tx, caller, sessionId);
    let answers = false;
    if (question) {
      if (question.withdrawnAt) return inboxRefusal(409, "this question was withdrawn");
      if (as === "answer" && question.answerId) return inboxRefusal(409, "this question already has an answer");
      const mayAnswer = targetsParty(question, party);
      answers = as === "answer" || (as === undefined && post.kind !== "question" && !question.answerId && mayAnswer);
      // A question to You about an item is answered by Decide alone, so its answer and note commit together.
      if (answers && question.targetKind === "you" && question.aboutItemId !== "") {
        return refusal(403, "answer it with Decide");
      }
    } else if (as === "answer") {
      return inboxRefusal(400, "an answer must reply to a question");
    }
    const about = post.kind === "question" ? post.about : undefined;
    if (
      about !== undefined &&
      !tx
        .select({ id: workItems.itemId })
        .from(workItems)
        .where(and(eq(workItems.userId, userId), eq(workItems.itemId, about)))
        .get()
    ) {
      return inboxRefusal(404, "no such subject item");
    }
    const target = post.kind === "question" ? resolveInboxTarget(tx, userId, post.target, about ?? "") : undefined;
    if (target && !target.ok) return target;
    return writeInboxPost(
      tx,
      {
        userId,
        ...target?.value,
        sender: post.sender,
        subject: post.subject,
        body: post.body,
        link: post.link,
        kind: post.kind,
        options: post.kind === "question" ? post.options : undefined,
        replyTo,
        sessionId: post.kind === "question" ? sessionId : undefined,
        createdAt: now,
      },
      party,
      { question, answers },
    );
  });
};

type InboxPostWrite = { message: InboxRow; change?: InboxChange };
export type InboxWorkWrite<T> = WorkWrite<T> | Extract<InboxResult<never>, { ok: false }>;

export const askItem = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  { text, options, sessionId, target }: components["schemas"]["AskInput"],
  now: number,
): InboxWorkWrite<InboxRow> =>
  db.transaction((tx): InboxWorkWrite<InboxRow> => {
    const { userId } = caller;
    const editable = editableItem(tx, caller, { userId, itemId }, sessionId);
    if (!editable.ok) return editable;
    const address = resolveInboxTarget(
      tx,
      userId,
      target?.kind === "ItemOwner" ? { ...target, itemId } : target,
      itemId,
    );
    if (!address.ok) return address;
    const { party } = editable.actor;
    const written = writeInboxPost(
      tx,
      {
        userId,
        ...address.value,
        sender: party.partyKind === "you" ? "You" : party.partyId,
        subject: editable.item.title,
        body: text,
        kind: "question",
        options,
        sessionId,
        createdAt: now,
      },
      party,
    );
    if (!written.ok) return written;
    const { message, change } = written.value;
    return { ok: true, value: message, change: change ?? null };
  });

const writeInboxPost = (
  tx: TenantTx,
  row: Omit<typeof inboxMessages.$inferInsert, "id" | "expiresAt" | "partyKind" | "partyId">,
  actor: ReturnType<typeof resolveParty>,
  {
    question,
    answers = false,
    otherwise = "reply.posted",
  }: {
    question?: InboxRow;
    answers?: boolean;
    otherwise?: "reply.posted" | "item.decided";
  } = {},
): InboxResult<InboxPostWrite> => {
  const { userId, createdAt } = row;
  const highWater = inboxHighWater(tx, userId);
  if (highWater === Number.MAX_SAFE_INTEGER) return inboxRefusal(429, "inbox ids exhausted");
  const evicted = admitInboxPost(tx, row, answers);
  if (!evicted) return inboxRefusal(429, "inbox is full of unread messages");
  const id = highWater + 1;
  tx.insert(inboxCounters)
    .values({ userId, highWater: id })
    .onConflictDoUpdate({ target: inboxCounters.userId, set: { highWater: id } })
    .run();
  const message = tx
    .insert(inboxMessages)
    .values({ ...row, ...actor, id, expiresAt: createdAt + INBOX_RETENTION_MS })
    .returning()
    .get();
  if (answers && question) {
    extendInboxThread(tx, userId, question.id, createdAt);
    tx.update(inboxMessages)
      .set({ answerId: id })
      .where(and(eq(inboxMessages.userId, userId), eq(inboxMessages.id, question.id)))
      .run();
  }
  const replyTo = row.replyTo ?? undefined;
  const root =
    replyTo === undefined
      ? undefined
      : tx
          .with(threadMembers(tx, userId))
          .select({ id: inboxMessages.id, aboutItemId: inboxMessages.aboutItemId })
          .from(inboxMessages)
          .where(
            and(
              eq(inboxMessages.userId, userId),
              eq(inboxMessages.kind, "question"),
              eq(inboxMessages.id, inboxRootId(replyTo)),
            ),
          )
          .get();
  if (root) {
    tx.delete(inboxThreadArchives)
      .where(and(eq(inboxThreadArchives.userId, userId), eq(inboxThreadArchives.questionId, root.id)))
      .run();
  }
  const selfReply = !answers && actor.partyKind === "session" && actor.partyId === question?.sessionId;
  const wake =
    question && question.sessionId !== null && !selfReply
      ? { sessionId: question.sessionId, questionId: question.id }
      : undefined;
  if (message.kind !== "question" && replyTo === undefined) {
    return { ok: true, value: { message, change: inboxChange(tx, userId, evicted) } };
  }

  const event = wake
    ? { type: "answer.posted" as const, data: { ...wake, answerId: id } }
    : { type: message.kind === "question" ? ("question.asked" as const) : otherwise };
  const ancestor =
    question ??
    (event.type !== "question.asked" && replyTo !== undefined ? nearestInboxQuestion(tx, userId, replyTo) : undefined);
  const threads = [root, ancestor, message.kind === "question" ? message : undefined].filter(
    (row): row is InboxThreadChange => row !== undefined,
  );
  const change = recordWorkEvent(
    tx,
    userId,
    {
      ...event,
      actor,
      change: inboxChangeFields(threads, evicted),
      sessions: event.type === "question.asked" ? targetSessions(message) : ancestor ? questionSessions(ancestor) : [],
    },
    createdAt,
  );
  return { ok: true, value: { message, change } };
};

type DecisionWrite = InboxWorkWrite<{ answer: InboxRow }>;
export type QuestionScope = { questionId: number; itemId?: string; now: number };

export const decideInboxQuestion = (
  db: TenantDb,
  caller: Caller,
  {
    questionId,
    itemId,
    now,
    text,
    sessionId,
    clientName,
    targetKind,
  }: QuestionScope & components["schemas"]["DecideInput"] & { clientName: string; targetKind?: "you" },
): DecisionWrite =>
  db.transaction((tx): DecisionWrite => {
    const { userId } = caller;
    const question = retainedInboxMessage(tx, userId, questionId);
    if (question?.kind !== "question" || (itemId !== undefined && question.aboutItemId !== itemId)) {
      return refusal(404, "no such inbox question");
    }
    if (targetKind !== undefined && question.targetKind !== targetKind) {
      return refusal(409, "this question does not target You");
    }
    const { aboutItemId } = question;
    if (!aboutItemId) return refusal(409, "this question has no subject item");
    if (question.withdrawnAt) return refusal(409, "this question was withdrawn");
    if (question.answerId) {
      // The answer is written atomically with answerId and retained with its question.
      const answer = retainedInboxMessage(tx, userId, question.answerId) as InboxRow;
      return { ok: true, value: { answer }, change: null };
    }

    const party = resolveParty(tx, caller, sessionId);
    const { partyKind: authorKind, partyId: authorId } = party;
    const written = writeInboxPost(
      tx,
      {
        userId,
        sender: authorKind === "session" ? authorId : authorKind === "chat_agent" ? clientName : "You",
        subject: question.subject,
        body: text,
        replyTo: questionId,
        createdAt: now,
      },
      party,
      { question, answers: true, otherwise: "item.decided" },
    );
    if (!written.ok) return written;
    const { message: answer, change } = written.value;
    if (question.targetKind === "you") {
      const note = writeNote(
        tx,
        { userId, itemId: aboutItemId },
        { party, sessionId },
        { kind: "Decision", text },
        now,
      );
      tx.insert(workDecisions)
        .values({
          userId,
          questionId,
          answerId: answer.id,
          itemId: aboutItemId,
          noteSeq: note.seq,
          text,
          authorKind,
          authorId,
          decidedAt: now,
        })
        .run();
    }
    return { ok: true, value: { answer }, change: change ?? null };
  });

export const withdrawInboxQuestion = (
  db: TenantDb,
  caller: Caller,
  { questionId: id, itemId, sessionId, now }: QuestionScope & { sessionId?: string },
): InboxResult<{ message: InboxRow; archived: boolean; change?: InboxChange }> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const question = retainedInboxMessage(tx, userId, id);
    if (question?.kind !== "question" || (itemId !== undefined && question.aboutItemId !== itemId)) {
      return inboxRefusal(404, "no such inbox question");
    }
    const party = resolveParty(tx, caller, sessionId);
    if (question.answerId) return inboxRefusal(409, "this question already has an answer");
    const archived = isThreadArchived(tx, userId, id, party);
    if (question.withdrawnAt) return { ok: true, value: { message: question, archived } };
    extendInboxThread(tx, userId, question.id, now);
    const message = tx
      .update(inboxMessages)
      .set({ withdrawnAt: now })
      .where(and(eq(inboxMessages.userId, userId), eq(inboxMessages.id, id)))
      .returning()
      .get();
    const change = recordWorkEvent(
      tx,
      userId,
      {
        type: "thread.withdrawn",
        actor: party,
        change: inboxChangeFields([message]),
        sessions: [],
      },
      now,
    );
    return { ok: true, value: { message, archived, change } };
  });

const inboxThreadReader = (tx: TenantTx, caller: Caller, sessionId?: string) => {
  const party = resolveParty(tx, caller, sessionId);
  const { partyKind, partyId } = party;
  const question = inboxMessages;
  const receipt = inboxThreadReads;
  const reply = alias(inboxMessages, "inbox_reply");
  const sender = and(eq(question.partyKind, partyKind), eq(question.partyId, partyId));
  const target = or(
    and(eq(question.targetKind, partyKind), eq(question.targetId, partyId)),
    partyKind === "chat_agent" ? eq(question.targetKind, "you") : undefined,
  );
  const readThrough = sql`max(coalesce(${receipt.readThrough}, 0), case when ${target} then ${question.answerId} else 0 end)`;
  const unreadReply = exists(
    tx
      .select({ id: reply.id })
      .from(reply)
      .where(
        and(
          eq(reply.userId, question.userId),
          sql`${reply.id} IN (SELECT id FROM thread_members WHERE root_id = ${qualified(question.id)} AND id <> root_id)`,
          gt(reply.id, readThrough),
          or(ne(reply.partyKind, partyKind), ne(reply.partyId, partyId)),
        ),
      ),
  );
  return {
    party,
    sender,
    target,
    unreadReply,
    readerRole: sql<InboxMessage["readerRole"]>`case when ${sender} then 'Sender' when ${target} then 'Target' end`,
    unread:
      sql`(${sender} or ${target}) and ((${target} and not (${sender}) and ${question.id} > ${readThrough}) or ${unreadReply})`.mapWith(
        Boolean,
      ),
    receiptKey: and(
      eq(receipt.userId, question.userId),
      eq(receipt.questionId, question.id),
      eq(receipt.readerKind, partyKind),
      eq(receipt.readerId, partyId),
    ),
  };
};

export const inboxThread = async (
  db: TenantDb,
  account: AccountDb,
  caller: Caller,
  input: unknown,
  sessionId?: string,
): Promise<InboxResult<InboxThread>> => {
  const parsed = parseInboxThread(input);
  if (!parsed.ok) return parsed;
  const id = parsed.value;
  const { userId } = caller;
  const thread = db.transaction((tx) => {
    const message = retainedInboxMessage(tx, userId, id);
    if (message === undefined) return inboxRefusal(404, "no such inbox message");
    const members = threadMembers(tx, userId);
    const replies = tx
      .with(members)
      .select()
      .from(inboxMessages)
      .where(
        and(
          eq(inboxMessages.userId, userId),
          or(
            eq(inboxMessages.replyTo, id),
            sql`${inboxMessages.id} IN (SELECT id FROM thread_members WHERE root_id = ${id} AND id <> ${id})`,
          ),
        ),
      )
      .orderBy(asc(inboxMessages.id))
      .all();
    const reader = inboxThreadReader(tx, caller, sessionId);
    const archive = inboxThreadArchives;
    const root = tx
      .with(members)
      .select({ readerRole: reader.readerRole, unread: reader.unread, archived: archive.archivedAt })
      .from(inboxMessages)
      .leftJoin(archive, archiveKey(userId, qualified(inboxMessages.id), reader.party))
      .leftJoin(inboxThreadReads, reader.receiptKey)
      .where(
        and(
          eq(inboxMessages.userId, userId),
          eq(inboxMessages.kind, "question"),
          eq(inboxMessages.id, inboxRootId(id)),
        ),
      )
      .get();
    return { ok: true, value: { message, replies, root } } as const;
  });
  if (!thread.ok) return thread;
  const { message, replies, root } = thread.value;
  const archived = root?.archived != null;
  return {
    ok: true,
    value: {
      message: {
        ...(await inboxMessageOf(account, message, archived)),
        ...(root && { readerRole: root.readerRole, unread: root.unread }),
      },
      replies: await Promise.all(replies.map((reply) => inboxMessageOf(account, reply, archived))),
    },
  };
};

export const listInboxThreads = async (
  db: TenantDb,
  account: AccountDb,
  caller: Caller,
  query: ThreadListQuery,
): Promise<InboxResult<InboxThreadPage>> => {
  const { box, about, targetKind, targetId, q, unread, session_id, cursor, limit = 50 } = query;
  const key = decodeCursor(cursor, "desc");
  if (key === null || typeof key[0] !== "number") return inboxRefusal(400, "invalid thread cursor");
  const [createdAt, after] = key;
  const { userId } = caller;
  const rows = db.transaction((tx) => {
    const {
      party,
      sender,
      target,
      unreadReply,
      readerRole,
      unread: hasUnread,
      receiptKey,
    } = inboxThreadReader(tx, caller, session_id);
    const question = inboxMessages;
    const receipt = inboxThreadReads;
    const archive = inboxThreadArchives;
    const reply = alias(inboxMessages, "inbox_reply");
    const members = threadMembers(tx, userId);
    const open = and(eq(question.answerId, 0), eq(question.withdrawnAt, 0));
    const contains = (column: SQLiteColumn) => sql`instr(lower(${qualified(column)}), lower(${q})) > 0`;
    const matchesText =
      q &&
      or(
        contains(question.subject),
        contains(question.body),
        contains(workItems.title),
        exists(
          tx
            .select({ id: reply.id })
            .from(reply)
            .where(
              and(
                eq(reply.userId, question.userId),
                sql`${reply.id} IN (SELECT id FROM thread_members WHERE root_id = ${qualified(question.id)} AND id <> root_id)`,
                or(contains(reply.subject), contains(reply.body)),
              ),
            ),
        ),
      );
    return tx
      .with(members)
      .select({ question, archived: archive.archivedAt, readerRole, unread: hasUnread })
      .from(question)
      .leftJoin(archive, archiveKey(userId, qualified(question.id), party))
      .leftJoin(workItems, and(eq(workItems.userId, question.userId), eq(workItems.itemId, question.aboutItemId)))
      .leftJoin(receipt, receiptKey)
      .where(
        and(
          eq(question.userId, userId),
          eq(question.kind, "question"),
          isNull(question.replyTo),
          or(sender, target, isNotNull(archive.questionId)),
          sql`case
            when ${archive.questionId} is not null then 'archived'
            when (${open} and ${target}) or ${unreadReply} then 'to-me'
            when ${open} and ${sender} then 'from-me'
            else 'answered'
          end = ${box}`,
          about === undefined ? undefined : eq(question.aboutItemId, about),
          targetKind === undefined ? undefined : eq(question.targetKind, targetKind),
          targetId === undefined ? undefined : eq(question.targetId, targetId),
          matchesText || undefined,
          unread === undefined ? undefined : sql`(${hasUnread}) = ${Number(unread)}`,
          or(lt(question.createdAt, createdAt), and(eq(question.createdAt, createdAt), lt(question.id, sql`${after}`))),
        ),
      )
      .orderBy(desc(question.createdAt), desc(question.id))
      .limit(limit + 1)
      .all();
  });
  const page = rows.slice(0, limit);
  const last = page.at(-1)?.question;
  return {
    ok: true,
    value: {
      threads: await Promise.all(
        page.map(async ({ question, archived, readerRole, unread }) => ({
          ...(await inboxMessageOf(account, question, archived !== null)),
          readerRole,
          unread,
        })),
      ),
      nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, String(last.id)) : "",
    },
  };
};

const writeThreadReceipt = (
  tx: TenantTx,
  userId: string,
  questionId: number,
  { partyKind: readerKind, partyId: readerId }: ReturnType<typeof resolveParty>,
  readThrough: number,
): boolean => {
  const receipt = inboxThreadReads;
  return (
    tx
      .insert(receipt)
      .values({ userId, questionId, readerKind, readerId, readThrough })
      .onConflictDoUpdate({
        target: [receipt.userId, receipt.questionId, receipt.readerKind, receipt.readerId],
        set: { readThrough },
        setWhere: lt(receipt.readThrough, readThrough),
      })
      .returning({ questionId: receipt.questionId })
      .get() !== undefined
  );
};

export const markThreadRead = (
  db: TenantDb,
  caller: Caller,
  id: number,
  sessionId?: string,
): InboxResult<{ change?: InboxChange }> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const question = retainedInboxMessage(tx, userId, id);
    if (question?.kind !== "question" || question.replyTo !== null) return inboxRefusal(404, "no such inbox thread");
    const party = resolveParty(tx, caller, sessionId);
    const { latest } = tx.get<{ latest: number }>(sql`
      ${inboxThreads(userId)} SELECT max(id) AS latest FROM thread_members WHERE root_id = ${id}
    `);
    const changed = writeThreadReceipt(tx, userId, id, party, latest);
    return { ok: true, value: { change: changed ? inboxChange(tx, userId, [question]) : undefined } };
  });

type InboxBatchThread = InboxThreadChange & {
  latest: number;
  openCount: number;
};

const readInboxBatch = (
  tx: TenantTx,
  userId: string,
  ids: number[],
  requireClosed: boolean,
): InboxResult<InboxBatchThread[], 404 | 409> => {
  const rows = tx.all<InboxBatchThread>(sql`
    ${inboxThreads(userId)},
    grouped AS (
      SELECT root_id, max(message.id) AS latest,
        count(*) FILTER (WHERE ${openInboxQuestion}) AS openCount
      FROM thread_members
      JOIN inbox_messages AS message ON message.user_id = ${userId} AND message.id = thread_members.id
      WHERE root_id IN ${jsonEach(ids)}
      GROUP BY root_id
    )
    SELECT root.id, root.about_item_id AS aboutItemId, grouped.latest, grouped.openCount
    FROM grouped
    JOIN inbox_messages AS root ON root.user_id = ${userId} AND root.id = grouped.root_id AND root.kind = 'question'
  `);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const refused: string[] = [];
  let status: 404 | 409 | undefined;
  const reject = (id: number, code: 404 | 409, reason: string) => {
    status ??= code;
    refused.push(`${id}: ${reason}`);
  };
  for (const id of ids) {
    const thread = byId.get(id);
    if (!thread) reject(id, 404, "no such inbox thread");
    else if (requireClosed && thread.openCount) reject(id, 409, "the thread contains an open question");
  }
  return status === undefined ? { ok: true, value: rows } : { ok: false, status, error: refused.join("; ") };
};

export const archiveThreads = (
  db: TenantDb,
  caller: Caller,
  { ids, archived, session_id }: ThreadArchive,
  now: number,
): InboxResult<{ change?: InboxChange }> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const party = resolveParty(tx, caller, session_id);
    const threads = readInboxBatch(tx, userId, ids, false);
    if (!threads.ok) return threads;
    const archive = inboxThreadArchives;
    for (const { id, latest } of threads.value) {
      if (archived) {
        tx.insert(archive)
          .values({ userId, questionId: id, readerKind: party.partyKind, readerId: party.partyId, archivedAt: now })
          .onConflictDoNothing()
          .run();
        writeThreadReceipt(tx, userId, id, party, latest);
      } else {
        tx.delete(archive)
          .where(archiveKey(userId, id, party))
          .run();
      }
    }
    const change = archived
      ? recordWorkEvent(
          tx,
          userId,
          {
            type: "thread.archived",
            actor: party,
            change: inboxChangeFields(threads.value),
            sessions: [],
          },
          now,
        )
      : inboxChange(tx, userId, threads.value);
    return { ok: true, value: { change } };
  });

export const deleteThreads = (
  db: TenantDb,
  caller: Caller,
  { ids, session_id }: ThreadDelete,
  now: number,
): InboxResult<{ change?: InboxChange }> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const threads = readInboxBatch(tx, userId, ids, true);
    if (!threads.ok) return threads;
    const removed = removeInboxRoots(tx, userId, sql`SELECT value FROM json_each(${JSON.stringify(ids)})`);
    const change = recordWorkEvent(
      tx,
      userId,
      {
        type: "thread.deleted",
        actor: resolveParty(tx, caller, session_id),
        change: inboxChangeFields(removed),
        sessions: removed.flatMap(questionSessions),
      },
      now,
    );
    return { ok: true, value: { change } };
  });

export const unreadInbox = async (db: TenantDb, userId: string, input: unknown): Promise<InboxResult<InboxPage>> => {
  const parsed = parseInboxQuery(input);
  if (!parsed.ok) return parsed;
  const { after, limit } = parsed.value;
  return db.transaction((tx) => {
    if (after > inboxHighWater(tx, userId)) return inboxRefusal(400, "after exceeds the allocated high-water mark");
    const rows = tx
      .select(inboxColumns)
      .from(inboxMessages)
      .where(and(eq(inboxMessages.userId, userId), gt(inboxMessages.id, after), isNull(inboxMessages.readAt)))
      .orderBy(asc(inboxMessages.id))
      .limit(limit)
      .all();
    const page: InboxPage = { messages: [], nextCursor: after };
    for (const row of rows) {
      const candidate = { messages: [...page.messages, row], nextCursor: row.id };
      if (new TextEncoder().encode(JSON.stringify(candidate)).length > INBOX_PAGE_BYTES) break;
      page.messages.push(row);
      page.nextCursor = row.id;
    }
    return { ok: true, value: page };
  });
};

export const markInboxRead = async (
  db: TenantDb,
  userId: string,
  input: unknown,
  now: number,
): Promise<InboxResult<{ updated: number }>> => {
  const parsed = parseInboxRead(input);
  if (!parsed.ok) return parsed;
  const { id, up_to } = parsed.value;
  return db.transaction((tx) => {
    if (up_to !== undefined && up_to > inboxHighWater(tx, userId))
      return inboxRefusal(400, "up_to exceeds the allocated high-water mark");
    if (id !== undefined && retainedInboxMessage(tx, userId, id) === undefined)
      return inboxRefusal(404, "no such inbox message");
    const updated = tx
      .update(inboxMessages)
      .set({ readAt: now })
      .where(
        and(
          eq(inboxMessages.userId, userId),
          isNull(inboxMessages.readAt),
          id !== undefined ? eq(inboxMessages.id, id) : lte(inboxMessages.id, up_to),
        ),
      )
      .returning({ id: inboxMessages.id })
      .all().length;
    return { ok: true, value: { updated } };
  });
};

const webhookOf = (row: typeof webhooksTable.$inferSelect): Webhook => ({
  id: row.id,
  url: row.url,
  events: JSON.parse(row.events),
  createdAt: row.createdAt,
});

export const createWebhook = (
  db: TenantDb,
  userId: string,
  input: WebhookCreate,
  secret: string,
  now: number,
): string => {
  const id = newId("whk_");
  db.insert(webhooksTable)
    .values({ userId, id, url: input.url, events: JSON.stringify(input.events), secret, createdAt: now })
    .run();
  return id;
};

export const listWebhooks = async (db: TenantDb, userId: string): Promise<Webhook[]> =>
  (
    await db.select().from(webhooksTable).where(eq(webhooksTable.userId, userId)).orderBy(asc(webhooksTable.createdAt))
  ).map(webhookOf);

// The registration and its log go together: a delivery of a webhook that is gone has nowhere to go.
export const deleteWebhook = async (db: TenantDb, userId: string, id: string): Promise<boolean> =>
  db.transaction((tx) => {
    tx.delete(webhookDeliveries)
      .where(and(eq(webhookDeliveries.userId, userId), eq(webhookDeliveries.webhookId, id)))
      .run();
    return (
      tx
        .delete(webhooksTable)
        .where(and(eq(webhooksTable.userId, userId), eq(webhooksTable.id, id)))
        .returning({ id: webhooksTable.id })
        .all().length === 1
    );
  });

const webhookTargetColumns = { id: webhooksTable.id, url: webhooksTable.url, secret: webhooksTable.secret };

const webhookSubscribesTo = (
  event: WebhookDelivery["event"] | typeof workEvents.type,
  subscriptions: string | typeof webhooksTable.events = webhooksTable.events,
) => sql`EXISTS (SELECT 1 FROM json_each(${subscriptions}) WHERE value = ${event})`;

export const webhookTargets = (
  db: TenantDb | TenantTx,
  userId: string,
  event: WebhookDelivery["event"],
): WebhookTarget[] =>
  db
    .select(webhookTargetColumns)
    .from(webhooksTable)
    .where(and(eq(webhooksTable.userId, userId), webhookSubscribesTo(event)))
    .all();

export const listWebhookEvents = (
  db: TenantDb,
  userId: string,
  webhookId: string,
  after: number,
): components["schemas"]["WorkEvent"][] | null => {
  const webhook = db
    .select({ events: webhooksTable.events })
    .from(webhooksTable)
    .where(and(eq(webhooksTable.userId, userId), eq(webhooksTable.id, webhookId)))
    .get();
  if (webhook === undefined) return null;
  return db
    .select({
      seq: workEvents.seq,
      type: workEvents.type,
      actor: { kind: workEvents.actorKind, id: workEvents.actorId },
      items: workEvents.items,
      threads: workEvents.threads,
      projectId: workEvents.projectId,
      sessions: workEvents.sessions,
    })
    .from(workEvents)
    .where(
      and(
        eq(workEvents.userId, userId),
        gt(workEvents.seq, after),
        webhookSubscribesTo(workEvents.type, webhook.events),
      ),
    )
    .orderBy(asc(workEvents.seq))
    .all()
    .map(({ projectId, ...event }) => ({ ...event, projectId: projectId ?? undefined }));
};

const deliveryColumns = {
  id: webhookDeliveries.id,
  event: webhookDeliveries.event,
  status: webhookDeliveries.status,
  responseCode: webhookDeliveries.responseCode,
  attemptedAt: webhookDeliveries.attemptedAt,
};

export interface DeliveryAttempt {
  id: string;
  webhookId: string;
  event: (typeof webhookDeliveries.$inferInsert)["event"];
  body: string;
  responseCode: number | null;
  createdAt: number;
  attemptedAt: number;
}

// Deliveries past the inbox's retention go, as their answers have.
const purgeDeliveries = (tx: TenantTx, userId: string, now: number): void => {
  tx.delete(webhookDeliveries)
    .where(and(eq(webhookDeliveries.userId, userId), lte(webhookDeliveries.createdAt, now - INBOX_RETENTION_MS)))
    .run();
};

// One delivery's latest attempt, written over any earlier one under the same id.
export const recordDelivery = async (
  db: TenantDb,
  userId: string,
  attempt: DeliveryAttempt,
): Promise<{ delivery: WebhookDelivery; change?: InboxChange } | null> =>
  db.transaction((tx) => {
    purgeDeliveries(tx, userId, attempt.attemptedAt);
    const { responseCode, attemptedAt } = attempt;
    const status = responseCode !== null && responseCode >= 200 && responseCode < 300 ? "delivered" : "failed";
    const [row] = tx
      .insert(webhookDeliveries)
      .select(sql`
        SELECT ${webhooksTable.userId}, ${attempt.id}, ${webhooksTable.id}, ${attempt.event},
          ${attempt.body}, ${status}, ${responseCode}, ${attempt.createdAt}, ${attemptedAt}
        FROM ${webhooksTable}
        WHERE ${webhooksTable.userId} = ${userId} AND ${webhooksTable.id} = ${attempt.webhookId}
      `)
      .onConflictDoUpdate({
        target: [webhookDeliveries.userId, webhookDeliveries.id],
        set: { status, responseCode, attemptedAt },
        setWhere: eq(webhookDeliveries.webhookId, attempt.webhookId),
      })
      .returning(deliveryColumns)
      .all();
    if (row === undefined) return null;
    if (status !== "delivered" || attempt.event !== "answer.posted") return { delivery: row };

    const { data } = JSON.parse(attempt.body) as AnswerPosted;
    const root = tx.get<InboxThreadChange>(sql`
      ${inboxThreads(userId)}
      SELECT root.id, root.about_item_id AS aboutItemId
      FROM inbox_messages AS question
      JOIN inbox_messages AS root ON root.user_id = question.user_id AND root.id = ${inboxRootId(data.questionId)}
      WHERE question.user_id = ${userId} AND question.id = ${data.questionId} AND question.kind = 'question'
        AND question.party_kind = 'session' AND question.party_id = ${data.sessionId}
    `);
    if (!root) return { delivery: row };
    const changed = writeThreadReceipt(
      tx,
      userId,
      root.id,
      { partyKind: "session", partyId: data.sessionId },
      data.answerId,
    );
    return { delivery: row, change: changed ? inboxChange(tx, userId, [root]) : undefined };
  });

// The newest deliveries of one webhook, or null where the account has no such webhook.
export const listDeliveries = async (
  db: TenantDb,
  userId: string,
  webhookId: string,
  now: number,
): Promise<WebhookDelivery[] | null> =>
  db.transaction((tx) => {
    purgeDeliveries(tx, userId, now);
    const hook = tx
      .select({ id: webhooksTable.id })
      .from(webhooksTable)
      .where(and(eq(webhooksTable.userId, userId), eq(webhooksTable.id, webhookId)))
      .get();
    if (hook === undefined) return null;
    return tx
      .select(deliveryColumns)
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.userId, userId), eq(webhookDeliveries.webhookId, webhookId)))
      .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
      .limit(DELIVERY_PAGE)
      .all();
  });

const deliveryRows = (db: TenantDb | TenantTx) =>
  db
    .select({
      target: webhookTargetColumns,
      delivery: webhookDeliveries,
    })
    .from(webhookDeliveries)
    .innerJoin(
      webhooksTable,
      and(eq(webhooksTable.userId, webhookDeliveries.userId), eq(webhooksTable.id, webhookDeliveries.webhookId)),
    );

export const workDeliveryId = (webhookId: string | typeof webhooksTable.id, seq: number) =>
  sql<string>`'msg_' || ${webhookId} || '_' || CAST(${seq} AS INTEGER)`;

export const workDeliveryBody = (
  type: WebhookDelivery["event"],
  createdAt: number,
  data: (typeof workEvents.$inferSelect)["data"],
): string => JSON.stringify({ type, timestamp: new Date(createdAt).toISOString(), data });

export const pendingWorkDeliveries = (db: TenantDb, userId: string, seq: number) =>
  deliveryRows(db)
    .where(
      and(
        eq(webhooksTable.userId, userId),
        eq(webhookDeliveries.id, workDeliveryId(webhooksTable.id, seq)),
        eq(webhookDeliveries.status, "pending"),
      ),
    )
    .all();

// What a redelivery sends: the webhook it goes to and the delivery as it was first sent.
export const deliveryOf = async (
  db: TenantDb,
  userId: string,
  webhookId: string,
  deliveryId: string,
  now: number,
): Promise<{ target: WebhookTarget; delivery: Pick<DeliveryAttempt, "event" | "body" | "createdAt"> } | null> =>
  db.transaction((tx) => {
    purgeDeliveries(tx, userId, now);
    const row = deliveryRows(tx)
      .where(
        and(
          eq(webhookDeliveries.userId, userId),
          eq(webhookDeliveries.webhookId, webhookId),
          eq(webhookDeliveries.id, deliveryId),
        ),
      )
      .get();
    if (row !== undefined) return row;

    const prefix = `msg_${webhookId}_`;
    const seq = Number(deliveryId.slice(prefix.length));
    if (!Number.isSafeInteger(seq) || seq < 1 || deliveryId !== `${prefix}${seq}`) return null;
    const stored = tx
      .select({
        target: webhookTargetColumns,
        event: workEvents.type,
        createdAt: workEvents.createdAt,
        data: workEvents.data,
      })
      .from(webhooksTable)
      .innerJoin(workEvents, and(eq(workEvents.userId, webhooksTable.userId), eq(workEvents.seq, seq)))
      .where(
        and(
          eq(webhooksTable.userId, userId),
          eq(webhooksTable.id, webhookId),
          gte(workEvents.createdAt, webhooksTable.createdAt),
          webhookSubscribesTo(workEvents.type),
        ),
      )
      .get();
    if (stored === undefined) return null;
    const { target, event, createdAt, data } = stored;
    return { target, delivery: { event, createdAt, body: workDeliveryBody(event, createdAt, data) } };
  });
