import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { describe, expect, it } from "vitest";
import retireInbox from "../migrations/tenant/pending/0016_retire_inbox.sql";
import { accountStoreOf, type TenantDb, tenantStoreOf } from "../src/db";
import { migrateDurableObject } from "../src/durable-migrate";
import { type HistoryInput, PEEK_HISTORY } from "../src/model";
import * as tenant from "../src/schema/tenant";
import { labels, webhookDeliveries, webhooks } from "../src/schema/tenant";
import { workEvents, workOwners, workSessionBindings, workSessionCredentials } from "../src/schema/work";
import {
  chunkMatches,
  createArtifact,
  decideInboxQuestion,
  deleteThreads,
  endSession,
  getMemory,
  listPeeks,
  postInbox,
  purgeInbox,
  putSession,
  requestPeek,
  saveMemory,
  searchArtifacts,
  searchSessionHistory,
  startCursor,
  textCandidates,
  unreadInbox,
  vectorCandidates,
  writePeek,
} from "../src/store";
import { TENANT_MIGRATIONS } from "../src/tenant-migrations";
import { addReference, createItem, recordWorkEvent, resolveParty, transitionItem, writeNote } from "../src/work";
import { getItem, listItems } from "../src/work-reads";
import { tenantRows } from "./harness";

const storeOf = (userId: string) => env.TENANT.get(env.TENANT.idFromName(userId));

// One account's own store, handed to the shipped reader as the tenant object hands it over.
const inStore = <T>(userId: string, read: (db: TenantDb) => Promise<T>): Promise<T> =>
  runInDurableObject(storeOf(userId), (_instance, state) => read(tenantStoreOf(state.storage)));

const value = <T>(result: import("../src/inbox").InboxResult<T>): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const caller = (userId: string) => ({
  userId,
  deviceId: "device-1",
  name: "laptop",
  host: "laptop",
  via: { kind: "device" as const },
});

const session = {
  host: "laptop",
  cwd: "/home/you/src/recall",
  repo: "repo:github.com/mvhenten/recall",
  branch: "main",
  commit: "feat(store): serve a tenant's rows from its own object",
  startedAt: 1_700_000_000_000,
  lastActivityAt: 1_700_000_060_000,
  prompts: 3,
  focus: { first: "move the tenant half", latest: "move the tenant half" },
  mode: "interactive" as const,
  permissionMode: "default",
  pid: 4242,
};

// What a history row carries that the index reads, for one fixed corpus. The ranking the shipped
// reader returns is held against the ranking the hand-written query below produces over the same
// rows of the same object, so what is proved is the reader's query and not the store under it.
const CORPUS: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ["s-1", "rank the chunks a search reads", "bound the vector scan", "feat(search): bound the vector scan", "cobalt"],
  ["s-2", "bound the vector scan", "rank the history rows", "fix(rank): rank the history rows", "nimbus"],
  ["s-3", "move the board into the object", "rank the board", "feat(board): rank the board", "cobalt"],
  ["s-4", "write the migration", "write the migration once", "chore(store): write the migration", "slate"],
  ["s-5", "scan the archive", "scan the archive twice", "fix(index): scan the archive", "nimbus"],
];

const QUERIES = ["rank", "scan", "cobalt", "board OR migration", "vector AND scan"];

const HISTORY_INSERT = `INSERT INTO session_history (user_id, session_id, device_id, device_name, host, cwd, repo,
   branch, commit_subject, started_at, last_activity_at, prompts, focus_first, focus_latest, mode, agent_name)
 VALUES (?1, ?2, 'device-1', 'laptop', 'laptop', '/x', 'repo', 'main', ?5, 1, 2, 3, ?3, ?4, 'interactive', ?6)`;

const HISTORY_RANKING = `SELECT h.session_id FROM session_history h
   JOIN session_history_fts f ON f.session_id = h.session_id AND f.user_id = h.user_id
   WHERE session_history_fts MATCH ?2 AND h.user_id = ?1
   ORDER BY bm25(session_history_fts) LIMIT 10`;

const FILTER: HistoryInput = { host: "", repo: "", cursor: "", limit: 10, sort: "", query: "" };

const NOW = 1_700_000_120_000;

// The prose one session's chunks hold. `session_chunks_fts` is an external-content table: it holds
// no copy of a chunk and its terms are the insert trigger's to write, so a store that carried the
// table and lost the trigger ranks nothing at all.
const CHUNKS: ReadonlyArray<readonly [number, string, string, string]> = [
  [1, "s-1", "user", "rank the chunks a search reads before it bounds the vector scan"],
  [2, "s-1", "model", "the vector scan is bounded by the chunks the search ranks"],
  [3, "s-2", "user", "move the board into the object and rank the board"],
  [4, "s-3", "model", "write the migration once and scan the archive twice"],
  [5, "s-3", "user", "scan the archive for a migration it never wrote"],
];

const CHUNK_QUERIES = ["rank", "scan", "board OR migration", "vector AND scan", "archive"];

const CHUNK_INSERT = `INSERT INTO session_chunks (chunk_seq, user_id, session_id, ordinal, speaker, text, embedding, at)
 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)`;

const CHUNK_RANKING = `SELECT c.chunk_seq FROM session_chunks_fts f
   JOIN session_chunks c ON c.chunk_seq = f.rowid
   WHERE session_chunks_fts MATCH ?2 AND c.user_id = ?1
   ORDER BY bm25(session_chunks_fts) LIMIT 10`;

const EMBEDDING = new ArrayBuffer(4);

// What an artifact carries that the shelf's index reads. `artifacts_fts` is external-content over
// `artifacts` and its terms are the insert trigger's to write, so the corpus is laid down by the
// shipped writer and the ranking below is held against what the shelf's own reader returns.
const ARTIFACTS: ReadonlyArray<readonly [string, string, string]> = [
  ["rank-the-shelf", "bound the vector scan", "a shelf ranks the artifacts it holds"],
  ["bound-the-shelf", "rank the shelf rows", "the shelf is bounded before it is drawn"],
  ["board-deck", "rank the board", "the board deck moves into the object"],
  ["migration-notes", "write it once", "the migration is written once"],
  ["archive-report", "scan the shelf", "the archive is scanned and ranked"],
];

// name heaviest, then title, then description — the column order `artifacts_fts` was created in.
const ARTIFACT_RANKING = `SELECT a.name FROM artifacts_fts f
   JOIN artifacts a ON a.artifact_seq = f.rowid
   WHERE artifacts_fts MATCH ?2 AND a.user_id = ?1
   ORDER BY bm25(artifacts_fts, 5.0, 2.0, 1.0) LIMIT 51`;

const ARTIFACT_QUERIES = ["rank", "scan", "archive", "board OR migration", "vector AND scan"];

// What a memory carries that the index reads, for one fixed corpus. `in_scope` orders ahead of the
// ranking, so every row is written with a tag and the scoped read asks for one of them.
const MEMORIES: ReadonlyArray<readonly [string, string, string, string]> = [
  ["rank-the-chunks", "bound the vector scan", "a search ranks the chunks it reads", "search"],
  ["bound-the-scan", "rank the history rows", "the vector scan is bounded before it runs", "search"],
  ["move-the-board", "rank the board", "the board moves into the object it belongs to", "board"],
  ["write-the-migration", "write it once", "the migration is written once and applied once", "store"],
  ["scan-the-archive", "scan it twice", "the archive is scanned twice and ranked once", "search"],
];

// name heaviest, then description, then body — the column order `memories_fts` was created in.
const MEMORY_RANKING = `SELECT m.memory_id FROM memories_fts f
   JOIN memories m ON m.memory_seq = f.rowid
   WHERE memories_fts MATCH ?2 AND m.user_id = ?1
   ORDER BY bm25(memories_fts, 5.0, 2.0, 1.0)`;

const MEMORY_QUERIES = ["rank", "scan", "archive", "board OR migration", "vector AND scan"];

const SAVED_AT = 1_700_000_000_000;

const embeddingFor = (name: string): Uint8Array =>
  Uint8Array.from({ length: 16 }, (_, index) => (name.charCodeAt(index % name.length) + index) % 256);

const withMemories = async (): Promise<string> => {
  const userId = `user-${crypto.randomUUID()}`;
  for (const [name, description, body, tag] of MEMORIES) {
    await inStore(userId, (db) =>
      saveMemory(db, userId, name, { description, type: "project", body, tags: [tag] }, embeddingFor(name), SAVED_AT),
    );
  }
  return userId;
};

describe("the tenant store", () => {
  it("uses the reverse reference index and bounds blocker previews and detail", async () => {
    const userId = "work-blockers";
    const author = caller(userId);
    const account = accountStoreOf(env.DB);
    await runInDurableObject(storeOf(userId), async (_instance, { storage }) => {
      const db = tenantStoreOf(storage);
      const createEpic = (title: string) =>
        value(createItem(db, author, { item: { kind: "Epic", title, endCondition: "Done" } }, NOW));
      const { itemId } = createEpic("Release");
      for (let i = 1; i < 100; i++) createEpic(`Unblocked ${i}`);
      const createBlocker = (title: string) => {
        const task = value(
          createItem(
            db,
            author,
            { item: { kind: "Task", title, definitionOfDone: "Done", parentItemId: itemId } },
            NOW,
          ),
        );
        return { itemId: task.itemId, kind: task.kind, title: task.title };
      };
      const met = createBlocker("Met");
      const dropped = createBlocker("Dropped");
      const open = Array.from({ length: 150 }, (_, i) => createBlocker(`Blocker ${i + 1}`));
      for (const blocker of [...open.toReversed(), met, dropped]) {
        value(
          await addReference(
            db,
            author,
            blocker.itemId,
            { type: "Blocks", target: { kind: "Item", itemId } },
            { hostname: "recall.test", artifactHostname: undefined },
            "",
            NOW,
          ),
        );
      }
      value(transitionItem(db, author, met.itemId, { to: "DoneMet" }, NOW));
      value(transitionItem(db, author, dropped.itemId, { to: "DoneDropped", reason: "Cancelled" }, NOW));

      const plan: string[] = [];
      const planner = drizzle(storage, {
        schema: tenant,
        logger: {
          logQuery(query, params) {
            for (const row of storage.sql.exec<{ detail: string }>(
              `EXPLAIN QUERY PLAN ${query}`,
              ...(params as SqlStorageValue[]),
            )) {
              plan.push(row.detail);
            }
          },
        },
      });
      const page = listItems(planner, userId, { kind: "Epic" }, startCursor("desc"), NOW);
      expect(page.items).toHaveLength(100);
      expect(page.nextCursor).toBe("");
      const summary = { count: 150, first: open[0] };
      expect(page.items.find((card) => card.item.itemId === itemId)?.blockedBy).toEqual(summary);
      for (const card of page.items.filter((card) => card.item.itemId !== itemId)) {
        expect(card.blockedBy).toEqual({ count: 0, first: null });
      }
      expect(plan.join("\n")).toMatch(
        /SEARCH r USING COVERING INDEX work_references_by_target \(user_id=\? AND type=\? AND target_id=\?\)/,
      );
      expect(plan.join("\n")).not.toMatch(/\bSCAN (?:r|work_references)\b/);

      const detail = await getItem(db, account, userId, itemId, NOW);
      expect(detail?.blockedBy).toEqual(summary);
      expect(detail?.waitingOn).toEqual(open.slice(0, 100));
    });
  });

  it("takes a whole batch back when one statement of it fails", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    const outcome = await runInDurableObject(storeOf(userId), async (_instance, state) => {
      const db = tenantStoreOf(state.storage);
      const write = (): void => {
        db.transaction((tx) => {
          // The third statement collides with the first on the primary key, which is how a batch
          // is made to fail past its opening statement.
          for (const value of ["laptop", "tower", "laptop"]) {
            tx.insert(labels)
              .values({ userId, kind: "host", value, label: `label-${value}` })
              .run();
          }
        });
      };
      const refused = await Promise.resolve()
        .then(write)
        .then(() => "")
        .catch((failure: unknown) => (failure instanceof Error ? failure.message : String(failure)));
      return { refused, left: db.select().from(labels).where(eq(labels.userId, userId)).all().length };
    });
    expect(outcome.refused).toContain("UNIQUE constraint failed");
    expect(outcome.left).toBe(0);
  });

  it("counts the rows a write changed, so a session ends exactly once", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    const answered = await runInDurableObject(storeOf(userId), async (_instance, state) => {
      const db = tenantStoreOf(state.storage);
      await putSession(db, caller(userId), "s-1", session, 1_700_000_060_000);
      const first = await endSession(db, userId, "s-1");
      const again = await endSession(db, userId, "s-1");
      const missing = await endSession(db, userId, "s-never");
      return { first, again, missing };
    });
    expect(answered).toEqual({ first: true, again: false, missing: false });
  });

  it("writes a digest onto the session the peek was asked of, once", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    const written = await inStore(userId, async (db) => {
      await requestPeek(db, userId, "s-1", "peek-1", NOW);
      await requestPeek(db, userId, "s-2", "peek-2", NOW);
      const onItsOwn = await writePeek(db, userId, "s-1", "peek-1", "rebasing the branch");
      const onAnother = await writePeek(db, userId, "s-2", "peek-1", "rebasing the branch");
      const again = await writePeek(db, userId, "s-1", "peek-1", "running the tests");
      return { onItsOwn, onAnother, again };
    });
    expect(written).toEqual({ onItsOwn: "written", onAnother: "missing", again: "held" });
    expect(await inStore(userId, (db) => listPeeks(db, userId, "s-1"))).toEqual([
      { peekId: "peek-1", digest: "rebasing the branch", requestedAt: NOW },
    ]);
    expect(await inStore(userId, (db) => listPeeks(db, userId, "s-2"))).toEqual([
      { peekId: "peek-2", digest: "", requestedAt: NOW },
    ]);
  });

  // Two peeks asked for in the same millisecond, which is the one case the instant cannot order.
  it("settles two peeks of one instant on the peek id", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    await inStore(userId, async (db) => {
      for (const peekId of ["peek-a", "peek-b"]) await requestPeek(db, userId, "s-1", peekId, NOW);
    });
    const history = await inStore(userId, (db) => listPeeks(db, userId, "s-1"));
    expect(history.map((peek) => peek.peekId)).toEqual(["peek-b", "peek-a"]);
  });

  it("drops the oldest peek where the twenty-first is written", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    await inStore(userId, async (db) => {
      for (let index = 0; index <= PEEK_HISTORY; index += 1) {
        await requestPeek(db, userId, "s-1", `peek-${index}`, NOW + index * 1000);
      }
    });
    const history = await inStore(userId, (db) => listPeeks(db, userId, "s-1"));
    expect(history).toHaveLength(PEEK_HISTORY);
    expect(history.at(0)?.peekId).toBe(`peek-${PEEK_HISTORY}`);
    expect(history.at(-1)?.peekId).toBe("peek-1");
  });

  it("lays its schema down once however many requests reach it", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    const first = await tenantRows<{ name: string; applied_at: number }>(
      userId,
      "SELECT name, applied_at FROM __migrations ORDER BY name",
    );
    expect(first.map((row) => row.name)).toEqual(TENANT_MIGRATIONS.map((migration) => migration.name));
    await tenantRows(
      userId,
      "INSERT INTO labels (user_id, kind, value, label) VALUES (?, 'host', ?, ?)",
      userId,
      "a",
      "b",
    );
    // The object is torn down and built again, so the constructor runs its migration a second time
    // against a store that is already current. A migration that ran again would fail outright on
    // `CREATE TABLE sessions`, and one that ran as a no-op would still stamp a new row.
    await evictDurableObject(storeOf(userId));
    const second = await tenantRows<{ name: string; applied_at: number }>(
      userId,
      "SELECT name, applied_at FROM __migrations ORDER BY name",
    );
    expect(second).toEqual(first);
    expect(await tenantRows(userId, "SELECT value FROM labels")).toEqual([{ value: "a" }]);
  });

  it("keeps item questions and their named answers when retiring the inbox", async () => {
    await runInDurableObject(storeOf("retire-inbox"), (_instance, { storage }) => {
      const read = (query: string) => storage.sql.exec(query).toArray();
      storage.sql.exec(`
        INSERT INTO inbox_messages
          (user_id, id, kind, about_item_id, answer_id, withdrawn_at, reply_to,
           sender, subject, body, created_at, expires_at)
        VALUES
          ('retire-inbox', 1, 'question', 'item', 0, 0, NULL, 'Asker', 'Work', 'Open?', 1, 100),
          ('retire-inbox', 2, 'question', 'item', 3, 0, NULL, 'Asker', 'Work', 'Answered?', 1, 100),
          ('retire-inbox', 3, 'message', '', 0, 0, 2, 'You', 'Work', 'Answer', 1, 100),
          ('retire-inbox', 4, 'message', '', 0, 0, 2, 'You', 'Work', 'Ordinary reply', 1, 100),
          ('retire-inbox', 5, 'question', 'item', 0, 2, NULL, 'Asker', 'Work', 'Withdrawn?', 1, 100),
          ('retire-inbox', 6, 'question', '', 7, 0, NULL, 'Asker', 'Work', 'No item?', 1, 100),
          ('retire-inbox', 7, 'message', '', 0, 0, 6, 'You', 'Work', 'Answer without item', 1, 100),
          ('retire-inbox', 8, 'message', '', 0, 0, NULL, 'Asker', 'Work', 'Plain message', 1, 100),
          ('other', 4, 'question', 'item', 0, 0, NULL, 'Asker', 'Work', 'Other open?', 1, 100);

        INSERT INTO inbox_counters (user_id, high_water) VALUES ('retire-inbox', 8), ('other', 4);
        INSERT INTO work_change_seq (user_id, seq) VALUES ('retire-inbox', 12), ('other', 8);

        WITH seed(user_id, seq, type, data) AS (VALUES
          ('retire-inbox', 2, 'answer.posted', '{"sessionId":"asker","questionId":2,"answerId":3}'),
          ('retire-inbox', 4, 'answer.posted', '{"sessionId":"asker","questionId":2,"answerId":4}'),
          ('retire-inbox', 6, 'answer.posted', '{"sessionId":"asker","questionId":6,"answerId":7}'),
          ('retire-inbox', 7, 'reply.posted', '{"seq":7}'),
          ('retire-inbox', 8, 'thread.archived', '{"seq":8}'),
          ('retire-inbox', 9, 'question.asked', '{"seq":9}'),
          ('retire-inbox', 12, 'thread.deleted', '{"seq":12}'),
          ('other', 7, 'question.asked', '{"seq":7}'),
          ('other', 8, 'answer.posted', '{"sessionId":"asker","questionId":2,"answerId":3}')
        )
        INSERT INTO work_events
          (user_id, seq, type, data, actor_kind, actor_id, items, threads, sessions, created_at)
        SELECT user_id, seq, type, json(data), 'you', '', '[]', '[]', '[]', 1
        FROM seed;

        INSERT INTO webhooks (user_id, id, events, url, secret, created_at) VALUES
          ('retire-inbox', 'mixed', '["answer.posted","reply.posted"]', 'https://example.com', 'secret', 1),
          ('retire-inbox', 'emptied', '["thread.deleted"]', 'https://example.com', 'secret', 1),
          ('other', 'emptied', '["question.asked"]', 'https://example.com', 'secret', 1);

        INSERT INTO webhook_deliveries
          (user_id, id, webhook_id, event, body, status, response_code, created_at, attempted_at)
        SELECT user_id, 'msg_' || webhook_id || '_' || seq, webhook_id, type,
          json_object('type', type, 'timestamp', '1970-01-01T00:00:00.001Z', 'data', json(data)),
          'delivered', 200, 1, 1
        FROM (
          SELECT user_id, seq, type, data, 'mixed' AS webhook_id
          FROM work_events WHERE user_id = 'retire-inbox' AND seq IN (2, 4, 6, 7, 8)
          UNION ALL
          SELECT user_id, seq, type, data, 'emptied'
          FROM work_events WHERE (user_id = 'retire-inbox' AND seq IN (2, 12)) OR (user_id = 'other' AND seq = 7)
        );
      `);

      const workSequence = read("SELECT * FROM work_change_seq ORDER BY user_id");
      const inboxCounters = read("SELECT * FROM inbox_counters ORDER BY user_id");
      const keptDeliveries = read(
        "SELECT * FROM webhook_deliveries WHERE id IN ('msg_mixed_2', 'msg_emptied_7') ORDER BY id",
      );
      const columns = () =>
        storage.sql
          .exec<{ name: string }>("SELECT name FROM pragma_table_info('inbox_messages') ORDER BY cid")
          .toArray();
      const keptColumns = columns().filter(
        ({ name }) => !["sender", "subject", "link", "read_at", "expires_at"].includes(name),
      );

      migrateDurableObject(storage, [{ name: "0016_retire_inbox", sql: retireInbox }]);

      expect(read("SELECT user_id, id, answer_id, body FROM inbox_messages ORDER BY user_id, id")).toEqual([
        { user_id: "other", id: 4, answer_id: 0, body: "Other open?" },
        { user_id: "retire-inbox", id: 1, answer_id: 0, body: "Open?" },
        { user_id: "retire-inbox", id: 2, answer_id: 3, body: "Answered?" },
        { user_id: "retire-inbox", id: 3, answer_id: 0, body: "Answer" },
      ]);
      expect(read("SELECT user_id, seq, type FROM work_events ORDER BY user_id, seq")).toEqual([
        { user_id: "other", seq: 7, type: "question.asked" },
        { user_id: "retire-inbox", seq: 2, type: "answer.posted" },
        { user_id: "retire-inbox", seq: 9, type: "question.asked" },
      ]);
      expect(read("SELECT user_id, id, events FROM webhooks ORDER BY user_id, id")).toEqual([
        { user_id: "other", id: "emptied", events: '["question.asked"]' },
        { user_id: "retire-inbox", id: "mixed", events: '["answer.posted"]' },
      ]);
      expect(read("SELECT * FROM webhook_deliveries ORDER BY id")).toEqual(keptDeliveries);
      expect(read("SELECT * FROM work_change_seq ORDER BY user_id")).toEqual(workSequence);
      expect(read("SELECT * FROM inbox_counters ORDER BY user_id")).toEqual(inboxCounters);
      expect(columns()).toEqual(keptColumns);
      expect(
        read("SELECT name FROM sqlite_master WHERE name IN ('inbox_thread_reads', 'inbox_thread_archives')"),
      ).toEqual([]);
    });
  });

  it("records one note event and one pending delivery per subscribing webhook", async () => {
    const userId = "work-event-note";
    const writer = caller(userId);
    const key = { userId, itemId: "itm_0123456789abcdef0123456789abcdef" };
    await inStore(userId, async (db) => {
      db.insert(workSessionCredentials)
        .values(
          ["writer", "owner"].map((sessionId) => ({
            userId,
            sessionId,
            viaKind: writer.via.kind,
            credentialId: writer.deviceId,
            providerSessionId: `provider-${sessionId}`,
          })),
        )
        .run();
      db.insert(workSessionBindings)
        .values([
          { ...key, sessionId: "writer", outcome: "Bound", boundAt: NOW },
          { ...key, sessionId: "owner", outcome: "Owner", boundAt: NOW },
          { ...key, sessionId: "bound", outcome: "Bound", boundAt: NOW },
          { ...key, sessionId: "unbound", outcome: "Done", boundAt: NOW },
        ])
        .run();
      db.insert(workOwners)
        .values({ ...key, partyKind: "session", partyId: "owner" })
        .run();
      db.insert(webhooks)
        .values(
          [
            { id: "whk_first", events: '["item.noted"]' },
            { id: "whk_second", events: '["item.created","item.noted"]' },
            { id: "whk_other", events: '["item.created"]' },
          ].map((hook) => ({ ...hook, userId, url: "https://hooks.example.com", secret: "unused", createdAt: NOW })),
        )
        .run();

      const change = db.transaction((tx) => {
        const actor = resolveParty(tx, writer, "writer");
        writeNote(tx, key, { party: actor }, { kind: "Supervisor", text: "The note" }, NOW);
        return recordWorkEvent(
          tx,
          userId,
          { type: "item.noted", actor, change: { items: [key.itemId], threads: [] }, sessions: [] },
          NOW,
        );
      });

      expect(change).toEqual({ seq: 1, items: [key.itemId], threads: [] });
      expect(db.select().from(workEvents).all()).toEqual([
        {
          ...change,
          userId,
          type: "item.noted",
          actorKind: "session",
          actorId: "writer",
          projectId: null,
          data: { seq: 1 },
          sessions: [{ sessionId: "bound" }, { sessionId: "owner", providerSessionId: "provider-owner" }],
          createdAt: NOW,
        },
      ]);
      const deliveries = db.select().from(webhookDeliveries).orderBy(webhookDeliveries.id).all();
      expect(deliveries).toEqual(
        ["whk_first", "whk_second"].map((webhookId) => ({
          userId,
          webhookId,
          id: `msg_${webhookId}_1`,
          event: "item.noted",
          status: "pending",
          responseCode: null,
          body: JSON.stringify({ type: "item.noted", timestamp: new Date(NOW).toISOString(), data: { seq: 1 } }),
          createdAt: NOW,
          attemptedAt: NOW,
        })),
      );
    });
  });

  it("ranks a history search the way bm25 ranks it", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    for (const [sessionId, first, latest, subject, agent] of CORPUS) {
      await tenantRows(userId, HISTORY_INSERT, userId, sessionId, first, latest, subject, agent);
    }
    for (const query of QUERIES) {
      const ranked = (await tenantRows<{ session_id: string }>(userId, HISTORY_RANKING, userId, query)).map(
        (row) => row.session_id,
      );
      const object = await inStore(userId, (db) => searchSessionHistory(db, userId, FILTER, query, FILTER.limit, NOW));
      expect(ranked).not.toEqual([]);
      expect(object.sessions.map((found) => found.sessionId)).toEqual(ranked);
    }
  });

  it("ranks an artifact search the way bm25 weights it", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    for (const [name, title, description] of ARTIFACTS) {
      const written = await inStore(userId, (db) =>
        createArtifact(db, {
          userId,
          name,
          rev: 1,
          type: "document",
          title,
          description,
          read: "private",
          write: "owner",
          files: [{ path: "index.md", bytes: 12, contentType: "text/markdown" }],
          at: NOW,
          writer: "someone@example.com",
          sessionId: null,
        }),
      );
      expect(written).toMatchObject({ name, artifactId: expect.stringMatching(/^[0-9a-f]{32}$/) });
    }
    for (const query of ARTIFACT_QUERIES) {
      const ranked = (await tenantRows<{ name: string }>(userId, ARTIFACT_RANKING, userId, query)).map(
        (row) => row.name,
      );
      expect(ranked).not.toEqual([]);
      const found = await inStore(userId, (db) => searchArtifacts(db, userId, "", "", query, 50));
      expect(found.artifacts.map((artifact) => artifact.name)).toEqual(ranked);
    }
  });

  it("ranks a memory search the way bm25 weights it", async () => {
    const userId = await withMemories();
    for (const query of MEMORY_QUERIES) {
      const ranked = (await tenantRows<{ memory_id: string }>(userId, MEMORY_RANKING, userId, query)).map(
        (row) => row.memory_id,
      );
      expect(ranked, query).not.toEqual([]);
      const found = await inStore(userId, (db) => textCandidates(db, userId, [], [], query));
      expect(found).toEqual(ranked);
    }
  });

  // The object's SQLite hands a blob back as an ArrayBuffer and a miniflare build of D1 as a
  // number array, so this is the one read that proves a vector survives the round trip byte for
  // byte whichever of the two the driver gives.
  it("hands an embedding back as the bytes it was saved with", async () => {
    const userId = await withMemories();
    const candidates = await inStore(userId, (db) => vectorCandidates(db, userId, [], []));
    expect(candidates).toHaveLength(MEMORIES.length);
    const byId = new Map(candidates.map((candidate) => [candidate.memoryId, [...candidate.embedding]]));
    for (const [name] of MEMORIES) {
      const saved = await inStore(userId, (db) => getMemory(db, userId, name));
      expect(saved).not.toBeNull();
      expect(byId.get(saved?.memoryId ?? "")).toEqual([...embeddingFor(name)]);
    }
  });

  it("ranks a chunk search the way bm25 ranks it", async () => {
    const userId = `user-${crypto.randomUUID()}`;
    for (const [chunkSeq, sessionId, speaker, text] of CHUNKS) {
      await tenantRows(userId, CHUNK_INSERT, chunkSeq, userId, sessionId, chunkSeq, speaker, text, EMBEDDING);
    }
    for (const query of CHUNK_QUERIES) {
      const ranked = (await tenantRows<{ chunk_seq: number }>(userId, CHUNK_RANKING, userId, query)).map(
        (row) => row.chunk_seq,
      );
      const object = await inStore(userId, (db) => chunkMatches(db, userId, query, 10));
      expect(ranked).not.toEqual([]);
      expect(object.map((found) => found.chunkSeq)).toEqual(ranked);
    }
  });
});

describe("the user inbox", () => {
  const post = { sender: "builder", subject: "Done", body: "Ready for review" };
  const unread = (userId: string, query: unknown) => inStore(userId, (db) => unreadInbox(db, userId, query));

  it("predicts both stall transitions from the same item read", async () => {
    const userId = "work-stall-parity";
    const author = caller(userId);
    const sessionId = "owner";
    const minute = 60_000;
    const askedAt = NOW + 30 * minute;
    const account = accountStoreOf(env.DB);
    await inStore(userId, async (db) => {
      await putSession(db, author, sessionId, session, NOW);
      const parent = value(
        createItem(db, author, { item: { kind: "Epic", title: "Work", endCondition: "Done" } }, NOW),
      );
      const { itemId } = value(
        createItem(
          db,
          author,
          {
            item: { kind: "Task", title: "Publish", definitionOfDone: "Published", parentItemId: parent.itemId },
            assignment: { kind: "Owner", owner: { kind: "Session", sessionId } },
          },
          NOW,
        ),
      );
      const { message } = value(
        await postInbox(
          db,
          author,
          { ...post, kind: "question", about: itemId, session_id: sessionId, target: { kind: "You" } },
          askedAt,
        ),
      );

      const iso = (at: number) => new Date(at).toISOString();
      const waiting = {
        at: iso(NOW + 90 * minute),
        stall: { reason: "WaitingOnQuestion", since: iso(askedAt), questionId: message.id, toYou: true },
      };
      const idle = { at: iso(NOW + 60 * minute), stall: { reason: "NoMovement", since: iso(NOW) } };
      const read = async (minutes: number) => {
        const detail = await getItem(db, account, userId, itemId, NOW + minutes * minute);
        if (detail === null) throw new Error("Missing task");
        return detail;
      };

      const before = await read(59);
      expect(before.stall).toEqual({ reason: "None" });
      expect(before.upcoming).toEqual([waiting, idle]);

      const noMovement = await read(60);
      expect(noMovement.stall).toEqual(before.upcoming[1]?.stall);
      expect(noMovement.upcoming).toEqual([waiting]);

      const waitingOnQuestion = await read(90);
      expect(waitingOnQuestion.stall).toEqual(noMovement.upcoming[0]?.stall);
      expect(waitingOnQuestion.upcoming).toEqual([]);
    });
  });

  it("routes a reply to an answer to the nearest question's asker and session target", async () => {
    const userId = "work-event-reply";
    const author = caller(userId);
    await inStore(userId, async (db) => {
      const send = async (input: Record<string, unknown>) =>
        value(await postInbox(db, author, { ...post, ...input }, NOW));
      const item = value(createItem(db, author, { item: { kind: "Epic", title: "Work", endCondition: "Done" } }, NOW));
      const outer = await send({});
      const question = await send({
        kind: "question",
        reply_to: outer.message.id,
        about: item.itemId,
        session_id: "asker",
        target: { kind: "Session", sessionId: "target" },
      });
      const answer = await send({ reply_to: question.message.id, as: "answer" });
      await send({ reply_to: answer.message.id });

      const events = db.select().from(workEvents).orderBy(workEvents.seq).all();
      const change = { items: [item.itemId], threads: [question.message.id] };
      expect(events.map(({ type, items, threads, sessions }) => ({ type, items, threads, sessions }))).toEqual([
        { type: "item.created", items: change.items, threads: [], sessions: [] },
        { type: "question.asked", ...change, sessions: [{ sessionId: "target" }] },
        { type: "answer.posted", ...change, sessions: [{ sessionId: "asker" }, { sessionId: "target" }] },
        { type: "reply.posted", ...change, sessions: [{ sessionId: "asker" }, { sessionId: "target" }] },
      ]);
    });
  });

  it("records one event for a decision with or without a wake", async () => {
    const userId = "work-event-decision";
    const author = caller(userId);
    await inStore(userId, async (db) => {
      const item = value(createItem(db, author, { item: { kind: "Epic", title: "Work", endCondition: "Done" } }, NOW));
      for (const session_id of [undefined, "asker"]) {
        const { message } = value(
          await postInbox(db, author, { ...post, kind: "question", about: item.itemId, session_id }, NOW),
        );
        const { answer } = value(
          decideInboxQuestion(db, author, {
            questionId: message.id,
            text: "Approved",
            clientName: "",
            now: NOW,
          }),
        );
        const events = db.select().from(workEvents).orderBy(workEvents.seq).all();
        expect(events.at(-1)?.data).toEqual(
          session_id === undefined
            ? { seq: events.length }
            : { sessionId: session_id, questionId: message.id, answerId: answer.id },
        );
      }
      const events = db.select({ type: workEvents.type }).from(workEvents).orderBy(workEvents.seq).all();
      expect(events.map(({ type }) => type)).toEqual([
        "item.created",
        "question.asked",
        "item.decided",
        "question.asked",
        "answer.posted",
      ]);
    });
  });

  it("routes deletion of a closed question without an item to its asker and session target", async () => {
    const userId = "work-event-delete";
    const author = caller(userId);
    await inStore(userId, async (db) => {
      const { message } = value(
        await postInbox(
          db,
          author,
          {
            ...post,
            kind: "question",
            session_id: "asker",
            target: { kind: "Session", sessionId: "target" },
          },
          NOW,
        ),
      );
      value(await postInbox(db, author, { ...post, reply_to: message.id, as: "answer" }, NOW));
      value(deleteThreads(db, author, { ids: [message.id] }, NOW));
      const events = db.select().from(workEvents).where(eq(workEvents.type, "thread.deleted")).all();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        items: [],
        threads: [message.id],
        sessions: [{ sessionId: "asker" }, { sessionId: "target" }],
      });
    });
  });

  it("orders pages, shares acknowledgements, and keeps newer messages unread", async () => {
    const userId = crypto.randomUUID();
    const tenant = storeOf(userId);
    for (let n = 0; n < 4; n++) value(await tenant.inboxPost(caller(userId), post, NOW));
    const first = value(await unread(userId, { limit: 2 }));
    expect(first.messages.map((m) => m.id)).toEqual([1, 2]);
    expect(first.nextCursor).toBe(2);
    expect(value(await unread(userId, { after: 2 })).messages.map((m) => m.id)).toEqual([3, 4]);
    expect(value(await unread(userId, {})).messages).toHaveLength(4);
    const [a, b] = await Promise.all([
      tenant.inboxMarkRead(userId, { up_to: 2 }, NOW + 1),
      tenant.inboxMarkRead(userId, { up_to: 2 }, NOW + 1),
    ]);
    expect(value(a).updated + value(b).updated).toBe(2);
    expect(value(await tenant.inboxMarkRead(userId, { id: 2 }, NOW + 2))).toEqual({ updated: 0 });
    expect(value(await unread(userId, {})).messages.map((m) => m.id)).toEqual([3, 4]);
    expect(value(await unread(userId, { after: 4 }))).toEqual({ messages: [], nextCursor: 4 });
    expect(await unread(userId, { after: 5 })).toMatchObject({ ok: false, status: 400 });
    expect(await tenant.inboxMarkRead(userId, { up_to: 5 }, NOW)).toMatchObject({ ok: false, status: 400 });
    expect(await tenant.inboxMarkRead(userId, { id: 5 }, NOW)).toMatchObject({ ok: false, status: 404 });
  });

  it("validates closed inputs and UTF-8 byte bounds before allocating", async () => {
    const userId = crypto.randomUUID();
    const tenant = storeOf(userId);
    for (const invalid of [
      { ...post, sender: " " },
      { ...post, subject: "\n" },
      { ...post, body: "" },
      { ...post, sender: "é".repeat(33) },
      { ...post, subject: "é".repeat(81) },
      { ...post, body: "é".repeat(2049) },
      { ...post, link: "http://example.com" },
      { ...post, link: "/relative" },
      { ...post, link: `https://example.com/${"é".repeat(1024)}` },
      { ...post, userId: "other" },
    ])
      expect(await tenant.inboxPost(caller(userId), invalid, NOW)).toMatchObject({ ok: false, status: 400 });
    expect(
      value(
        await tenant.inboxPost(
          caller(userId),
          { sender: "é".repeat(32), subject: "é".repeat(80), body: "é".repeat(2048), link: "https://example.com" },
          NOW,
        ),
      ).message.id,
    ).toBe(1);
    for (const query of [
      { after: -1 },
      { after: 0.1 },
      { after: Number.MAX_SAFE_INTEGER + 1 },
      { limit: 0 },
      { limit: 21 },
      { extra: true },
    ]) {
      expect(await unread(userId, query)).toMatchObject({ ok: false, status: 400 });
    }
    for (const read of [{}, { id: 1, up_to: 1 }, { id: 0 }, { up_to: -1 }, { id: 1.5 }]) {
      expect(await tenant.inboxMarkRead(userId, read, NOW)).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("bounds serialized pages including JSON escapes", async () => {
    const userId = crypto.randomUUID();
    const tenant = storeOf(userId);
    for (let n = 0; n < 20; n++)
      value(await tenant.inboxPost(caller(userId), { ...post, body: `${"\u0001".repeat(4095)}x` }, NOW));
    const page = value(await unread(userId, { limit: 20 }));
    expect(page.messages.length).toBeGreaterThan(0);
    expect(page.messages.length).toBeLessThan(20);
    expect(new TextEncoder().encode(JSON.stringify(page)).length).toBeLessThanOrEqual(96 * 1024);
    expect(page.nextCursor).toBe(page.messages.at(-1)?.id);
  });

  it("purges expiry, retains allocation across eviction and deletion, and isolates users", async () => {
    const userId = crypto.randomUUID();
    const tenant = storeOf(userId);
    value(await tenant.inboxPost(caller(userId), post, NOW));
    const expiredAt = NOW + 30 * 86400000;
    await inStore(userId, async (db) => purgeInbox(db, userId, expiredAt));
    expect(value(await unread(userId, {})).messages).toEqual([]);
    expect(await tenant.inboxMarkRead(userId, { id: 1 }, expiredAt)).toMatchObject({ ok: false, status: 404 });
    await evictDurableObject(tenant);
    expect(value(await storeOf(userId).inboxPost(caller(userId), post, expiredAt)).message.id).toBe(2);
    await tenantRows(userId, "DELETE FROM inbox_messages WHERE user_id = ?1", userId);
    expect(value(await storeOf(userId).inboxPost(caller(userId), post, expiredAt)).message.id).toBe(3);
    await inStore(userId, async (db) => {
      const { postInbox, markInboxRead } = await import("../src/store");
      expect(value(await unreadInbox(db, "other", {})).messages).toEqual([]);
      expect(await markInboxRead(db, "other", { id: 3 }, NOW)).toMatchObject({ ok: false, status: 404 });
      expect(value(await postInbox(db, caller("other"), post, NOW)).message.id).toBe(1);
    });
  });

  it("evicts oldest read rows at capacity, refuses unread loss and safe-integer overflow", async () => {
    const userId = crypto.randomUUID();
    await inStore(userId, async (db) => {
      const { postInbox, markInboxRead } = await import("../src/store");
      for (let n = 0; n < 1000; n++) value(await postInbox(db, caller(userId), post, NOW));
      expect(await postInbox(db, caller(userId), post, NOW)).toMatchObject({ ok: false, status: 429 });
      value(await markInboxRead(db, userId, { id: 2 }, NOW));
      expect(value(await postInbox(db, caller(userId), post, NOW)).message.id).toBe(1001);
      expect(await markInboxRead(db, userId, { id: 2 }, NOW)).toMatchObject({ ok: false, status: 404 });
      expect(value(await unreadInbox(db, userId, {})).messages[0]?.id).toBe(1);
    });
    await tenantRows(
      userId,
      "UPDATE inbox_counters SET high_water = ?1 WHERE user_id = ?2",
      Number.MAX_SAFE_INTEGER - 1,
      userId,
    );
    const expiredAt = NOW + 30 * 86400000;
    await inStore(userId, async (db) => purgeInbox(db, userId, expiredAt));
    expect(value(await storeOf(userId).inboxPost(caller(userId), post, expiredAt)).message.id).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(await storeOf(userId).inboxPost(caller(userId), post, expiredAt)).toMatchObject({ ok: false, status: 429 });
  });
});
