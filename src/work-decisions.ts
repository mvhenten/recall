import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { AccountDb, TenantDb } from "./db";
import { DAY_MS } from "./model";
import { partiesOf } from "./oauth";
import { workDecisions } from "./schema/work";
import { openInboxQuestion } from "./store";
import { itemUrl, resolveTargets } from "./work";

type Decision = components["schemas"]["Decision"];
type DecisionRow = typeof workDecisions.$inferSelect;
type ItemRef = components["schemas"]["ItemRef"];
type QueueRow = Omit<ItemRef, "url"> & { questionId: number; enteredAt: number; partyKind: string; partyId: string };

const QUEUE_LIMIT = 100;

const decisionView = (
  { questionId, answerId, noteSeq, text, decidedAt }: DecisionRow,
  decidedBy: Decision["decidedBy"],
): Decision => ({ questionId, answerId, noteSeq, text, decidedAt, decidedBy });

const authorOf = ({ authorKind: partyKind, authorId: partyId }: DecisionRow) => ({ partyKind, partyId });

export const readDecisionQueue = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  now: number,
  origin: string,
): Promise<components["schemas"]["DecisionQueue"]> => {
  const rows = db.all<QueueRow>(sql`
    SELECT q.id AS questionId, q.created_at AS enteredAt, q.party_kind AS partyKind, q.party_id AS partyId,
      i.item_id AS itemId, i.kind, i.title
    FROM (
      SELECT * FROM inbox_messages
      WHERE user_id = ${userId} AND target_kind = 'you' AND ${openInboxQuestion}
    ) q
    JOIN work_items i ON i.user_id = q.user_id AND i.item_id = q.about_item_id
    ORDER BY q.created_at, q.id
    LIMIT ${QUEUE_LIMIT}
  `);
  const history = db
    .select()
    .from(workDecisions)
    .where(and(eq(workDecisions.userId, userId), gte(workDecisions.decidedAt, now - 7 * DAY_MS)))
    .orderBy(desc(workDecisions.decidedAt), desc(workDecisions.answerId))
    .limit(QUEUE_LIMIT)
    .all();

  const targets = resolveTargets(
    db,
    userId,
    rows.map(({ itemId }) => itemId),
  );
  const [askers, authors] = await Promise.all([partiesOf(account, rows), partiesOf(account, history.map(authorOf))]);
  return {
    entries: rows.map(({ questionId, enteredAt, itemId, kind, title }, index) => {
      const asker = askers[index];
      if (!asker) throw new Error(`missing asker for question ${questionId}`);
      return {
        kind: "Question",
        questionId,
        enteredAt,
        asker,
        about: { itemId, kind, title, url: itemUrl(origin, itemId) },
        links: targets.get(itemId) ?? [],
      };
    }),
    history: history.map((row, index) => {
      const author = authors[index];
      if (!author) throw new Error(`missing author for decision ${row.questionId}`);
      return decisionView(row, author);
    }),
  };
};
