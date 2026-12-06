import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { AccountDb, TenantDb } from "./db";
import { DAY_MS, SESSION_TTL_MS } from "./model";
import { partiesOf } from "./oauth";
import { workDecisions } from "./schema/work";
import { openInboxQuestion } from "./store";
import { workSessionIsLive } from "./work";

type Decision = components["schemas"]["Decision"];
type DecisionRow = typeof workDecisions.$inferSelect;
type ItemRef = components["schemas"]["ItemRef"];
type QueueEntry = components["schemas"]["QueueEntry"];
type QuestionRow = {
  questionId: number;
  enteredAt: number;
  partyKind: string;
  partyId: string;
  itemId: string;
  kind: ItemRef["kind"];
  title: string;
};
type AssignmentRow = ItemRef & {
  enteredAt: number;
  foremanActivityAt: number | null;
};

const QUEUE_LIMIT = 100;

const decisionView = (
  { questionId, answerId, noteSeq, text, decidedAt }: DecisionRow,
  decidedBy: Decision["decidedBy"],
): Decision => ({ questionId, answerId, noteSeq, text, decidedAt, decidedBy });

const authorOf = ({ authorKind: partyKind, authorId: partyId }: DecisionRow) => ({ partyKind, partyId });

export const viewDecision = async (account: AccountDb, row: DecisionRow): Promise<Decision> => {
  const [author] = await partiesOf(account, [authorOf(row)]);
  return decisionView(row, author);
};

export const readDecisionQueue = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  now: number,
): Promise<Omit<components["schemas"]["DecisionQueue"], "seat">> => {
  const questions = db.all<QuestionRow>(sql`
    SELECT q.id AS questionId, q.created_at AS enteredAt, q.party_kind AS partyKind, q.party_id AS partyId,
      i.item_id AS itemId, i.kind, i.title
    FROM (
      SELECT * FROM inbox_messages
      WHERE user_id = ${userId} AND target_kind = 'driver_seat' AND ${openInboxQuestion}
    ) q
    JOIN work_items i ON i.user_id = q.user_id AND i.item_id = q.about_item_id
    ORDER BY q.created_at, q.id
    LIMIT ${QUEUE_LIMIT}
  `);
  const assignments = db.all<AssignmentRow>(sql`
    SELECT i.item_id AS itemId, i.kind, i.title,
      s.last_activity_at AS foremanActivityAt,
      CASE WHEN i.kind = 'Story' THEN MAX(
        COALESCE((
          SELECT t.at FROM work_timeline t
          WHERE t.user_id = i.user_id AND t.item_id = i.item_id
            AND (t.entry = 'Assignment' OR (t.entry = 'Bind' AND json_extract(t.detail, '$.became') = 'Foreman'))
          ORDER BY t.seq DESC LIMIT 1
        ), i.created_at),
        COALESCE(COALESCE(s.last_activity_at, h.last_activity_at) + ${SESSION_TTL_MS}, i.created_at)
      ) ELSE COALESCE((
        SELECT t.at FROM work_timeline t
        WHERE t.user_id = i.user_id AND t.item_id = i.item_id AND t.entry = 'Transition'
          AND json_extract(t.detail, '$.to.state') = 'Open'
        ORDER BY t.seq DESC LIMIT 1
      ), i.created_at) END AS enteredAt
    FROM work_items i
    LEFT JOIN work_owners o USING (user_id, item_id)
    LEFT JOIN work_foremen f USING (user_id, item_id)
    LEFT JOIN sessions s ON s.user_id = i.user_id AND s.session_id = f.session_id
    LEFT JOIN session_history h ON h.user_id = i.user_id AND h.session_id = f.session_id
    WHERE i.user_id = ${userId} AND (
      (i.kind = 'Story' AND i.state IN ('Open', 'Blocked'))
      OR (i.kind <> 'Story' AND i.state = 'Open' AND o.item_id IS NULL)
    )
    ORDER BY i.item_seq
  `);
  const history = db
    .select()
    .from(workDecisions)
    .where(and(eq(workDecisions.userId, userId), gte(workDecisions.decidedAt, now - 7 * DAY_MS)))
    .orderBy(desc(workDecisions.decidedAt), desc(workDecisions.answerId))
    .limit(QUEUE_LIMIT)
    .all();

  const [askers, authors] = await Promise.all([
    partiesOf(
      account,
      questions.map(({ partyKind, partyId }) => ({ partyKind, partyId })),
    ),
    partiesOf(account, history.map(authorOf)),
  ]);
  const entries: QueueEntry[] = [
    ...questions.map(({ questionId, enteredAt, itemId, kind, title }, index): QueueEntry => {
      const asker = askers[index];
      if (!asker) throw new Error(`missing asker for question ${questionId}`);
      return { kind: "Question", questionId, enteredAt, asker, about: { itemId, kind, title }, links: [] };
    }),
    ...assignments
      .filter(({ foremanActivityAt }) => !workSessionIsLive(foremanActivityAt, now))
      .map(
        ({ enteredAt, itemId, kind, title }): QueueEntry => ({
          kind: kind === "Story" ? "AssignForeman" : "AssignOwner",
          enteredAt,
          item: { itemId, kind, title },
        }),
      ),
  ];
  entries.sort((a, b) => a.enteredAt - b.enteredAt);
  return {
    entries: entries.slice(0, QUEUE_LIMIT),
    history: history.map((row, index) => {
      const author = authors[index];
      if (!author) throw new Error(`missing author for decision ${row.questionId}`);
      return decisionView(row, author);
    }),
  };
};
