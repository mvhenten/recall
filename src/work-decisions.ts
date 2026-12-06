import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { AccountDb, TenantDb } from "./db";
import { DAY_MS, SESSION_TTL_MS } from "./model";
import { partiesOf } from "./oauth";
import { workDecisions } from "./schema/work";
import { openInboxQuestion } from "./store";
import { resolveTargets } from "./work";

type Decision = components["schemas"]["Decision"];
type DecisionRow = typeof workDecisions.$inferSelect;
type ItemRef = components["schemas"]["ItemRef"];
type QueueEntry = components["schemas"]["QueueEntry"];
type QueueRow = ItemRef & { enteredAt: number } & (
    | { questionId: number; partyKind: string; partyId: string }
    | { questionId: null; partyKind: null; partyId: null }
  );

const QUEUE_LIMIT = 100;

const decisionView = (
  { questionId, answerId, noteSeq, text, decidedAt }: DecisionRow,
  decidedBy: Decision["decidedBy"],
): Decision => ({ questionId, answerId, noteSeq, text, decidedAt, decidedBy });

const authorOf = ({ authorKind: partyKind, authorId: partyId }: DecisionRow) => ({ partyKind, partyId });

export const viewDecision = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  questionId: number,
): Promise<Decision> => {
  // The legacy route answers only questions to You, whose answers commit with a decision.
  const row = db
    .select()
    .from(workDecisions)
    .where(and(eq(workDecisions.userId, userId), eq(workDecisions.questionId, questionId)))
    .get() as DecisionRow;
  const [author] = await partiesOf(account, [authorOf(row)]);
  return decisionView(row, author);
};

export const readDecisionQueue = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  now: number,
): Promise<components["schemas"]["DecisionQueue"]> => {
  // Both assignment kinds share the item sequence. Inbox ids have their own sequence.
  const rows = db.all<QueueRow>(sql`
    SELECT q.id AS questionId, q.created_at AS enteredAt, q.party_kind AS partyKind, q.party_id AS partyId,
      i.item_id AS itemId, i.kind, i.title, 0 AS source, q.id AS seq
    FROM (
      SELECT * FROM inbox_messages
      WHERE user_id = ${userId} AND target_kind = 'you' AND ${openInboxQuestion}
    ) q
    JOIN work_items i ON i.user_id = q.user_id AND i.item_id = q.about_item_id

    UNION ALL

    SELECT NULL, COALESCE((
        SELECT t.at FROM work_timeline t
        WHERE t.user_id = i.user_id AND t.item_id = i.item_id AND t.entry = 'Transition'
          AND json_extract(t.detail, '$.to.state') = 'Open'
        ORDER BY t.seq DESC LIMIT 1
      ), i.created_at),
      NULL, NULL, i.item_id, i.kind, i.title, 1, i.item_seq
    FROM work_items i
    LEFT JOIN work_owners o USING (user_id, item_id)
    WHERE i.user_id = ${userId} AND i.kind IN ('Task', 'Epic') AND i.state = 'Open' AND o.item_id IS NULL

    UNION ALL

    SELECT NULL, MAX(
        COALESCE((
          SELECT t.at FROM work_timeline t
          WHERE t.user_id = i.user_id AND t.item_id = i.item_id
            AND (t.entry = 'Assignment' OR (t.entry = 'Bind' AND json_extract(t.detail, '$.became') = 'Foreman'))
          ORDER BY t.seq DESC LIMIT 1
        ), i.created_at),
        COALESCE(COALESCE(s.last_activity_at, h.last_activity_at) + ${SESSION_TTL_MS}, i.created_at)
      ),
      NULL, NULL, i.item_id, i.kind, i.title, 1, i.item_seq
    FROM work_items i
    LEFT JOIN work_foremen f USING (user_id, item_id)
    LEFT JOIN sessions s ON s.user_id = i.user_id AND s.session_id = f.session_id
    LEFT JOIN session_history h ON h.user_id = i.user_id AND h.session_id = f.session_id
    WHERE i.user_id = ${userId} AND i.kind = 'Story' AND i.state IN ('Open', 'Blocked')
      AND (s.last_activity_at IS NULL OR s.last_activity_at <= ${now - SESSION_TTL_MS})
    ORDER BY enteredAt, source, seq
    LIMIT ${QUEUE_LIMIT}
  `);
  const history = db
    .select()
    .from(workDecisions)
    .where(and(eq(workDecisions.userId, userId), gte(workDecisions.decidedAt, now - 7 * DAY_MS)))
    .orderBy(desc(workDecisions.decidedAt), desc(workDecisions.answerId))
    .limit(QUEUE_LIMIT)
    .all();

  const questions = rows.flatMap((row) => (row.questionId === null ? [] : [row]));
  const targets = resolveTargets(
    db,
    userId,
    questions.map(({ itemId }) => itemId),
  );
  const [askers, authors] = await Promise.all([
    partiesOf(account, questions),
    partiesOf(account, history.map(authorOf)),
  ]);
  const questionAskers = askers.values();
  return {
    entries: rows.map(({ questionId, enteredAt, itemId, kind, title }): QueueEntry => {
      const item = { itemId, kind, title };
      if (questionId === null) {
        return { kind: kind === "Story" ? "AssignForeman" : "AssignOwner", enteredAt, item };
      }
      const { value: asker } = questionAskers.next();
      if (!asker) throw new Error(`missing asker for question ${questionId}`);
      return { kind: "Question", questionId, enteredAt, asker, about: item, links: targets.get(itemId) ?? [] };
    }),
    history: history.map((row, index) => {
      const author = authors[index];
      if (!author) throw new Error(`missing author for decision ${row.questionId}`);
      return decisionView(row, author);
    }),
  };
};
