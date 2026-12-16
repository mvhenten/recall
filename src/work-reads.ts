import { and, eq, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { components, operations } from "../typespec/generated/paths";
import type { AccountDb, TenantDb } from "./db";
import { sessionHandle } from "./model";
import { partiesOf } from "./oauth";
import { ftsQuery } from "./rank";
import { inboxMessages } from "./schema/tenant";
import { type Cursor, encodeCursor, openInboxQuestion } from "./store";
import { isoOf } from "./v2";
import {
  boundOutcomes,
  type ItemRow,
  itemColumn,
  itemUrl,
  itemView,
  listBoardColumns,
  needsAssignment,
  projectUrl,
  referenceRollup,
  resolveTargets,
  workAncestry,
  workContent,
  workSessionIsLive,
} from "./work";

type ItemCard = components["schemas"]["ItemCard"];
type ItemDetail = components["schemas"]["ItemDetail"];
type ItemQuestion = components["schemas"]["ItemQuestion"];
type ItemPage = components["schemas"]["ItemPage"];
type ItemRef = components["schemas"]["ItemRef"];
type BoundSession = components["schemas"]["BoundSession"];
type ProjectMembership = components["schemas"]["ProjectMembership"];
type StoredMembership =
  | Omit<components["schemas"]["DirectMembership"], "url">
  | Omit<components["schemas"]["InheritedMembership"], "url">;
type StoredItemRef = Omit<ItemRef, "url">;
type ListFilters = NonNullable<operations["listItems"]["parameters"]["query"]>;

type CardRow = Omit<ItemRow, "assignee"> & {
  assigneeKind: "you" | "session" | null;
  assigneeId: string | null;
  lastMovementAt: number;
  allTasks: number;
  metTasks: number;
  openQuestions: number;
  stalledDescendants: number;
  column: string;
  memberships: string;
};

type SessionRow = Pick<BoundSession, "sessionId" | "host" | "boundAt"> & {
  label: string | null;
  agentName: string;
  deviceName: string;
  liveActivityAt: number | null;
};

type UpcomingStall = components["schemas"]["UpcomingStall"];
type ReadCard = CardRow & {
  aggregateMovementAt: number;
  question: string | null;
  stall: UpcomingStall["stall"]["reason"] | null;
  needsAssignment: 0 | 1;
} & (
    | { waitingId: null; waitingSince: null; waitingTargetKind: null }
    | { waitingId: number; waitingSince: number; waitingTargetKind: typeof inboxMessages.$inferSelect.targetKind }
  );
type Blockers = { count: number; items: StoredItemRef[] };
type DetailRow = ReadCard & { ancestors: string; boundSessions: string };
type DetailKey = { itemId: string };

const ITEM_PAGE = 100;
const QUESTION_LIMIT = 100;
const BLOCKER_LIMIT = 100;
const STALL_MS = 60 * 60 * 1000;

export const cardMetrics = (userId: string, now: number, metricMembers: SQL, scope?: SQL) => sql`
    open_questions AS (
      SELECT id, about_item_id, created_at, party_kind, party_id, target_kind
      FROM inbox_messages
      WHERE user_id = ${userId} AND ${openInboxQuestion}
        AND about_item_id <> ''
        ${scope === undefined ? sql`` : sql`AND about_item_id IN ${scope}`}
    ),
    question_counts AS (
      SELECT about_item_id, COUNT(*) AS n FROM open_questions GROUP BY about_item_id
    ),
    session_activity AS (
      SELECT b.item_id, MAX(MAX(COALESCE(s.last_activity_at, 0), COALESCE(h.last_activity_at, 0))) AS at
      FROM work_session_bindings b
      LEFT JOIN sessions s USING (user_id, session_id)
      LEFT JOIN session_history h USING (user_id, session_id)
      WHERE b.user_id = ${userId} AND b.outcome IN ${boundOutcomes}
        ${scope === undefined ? sql`` : sql`AND b.item_id IN ${scope}`}
      GROUP BY b.item_id
    ),
    facts AS (
      SELECT
        i.item_seq AS itemSeq, i.user_id AS userId, i.item_id AS itemId,
        i.kind, i.title, i.statement, i.state, i.reason, i.item_version AS itemVersion, i.created_at AS createdAt,
        i.last_movement_at AS lastMovementAt, p.parent_item_id AS parentItemId, e.epic_item_id AS epicItemId,
        o.party_kind AS assigneeKind, o.party_id AS assigneeId,
        waiting.id AS waitingId, waiting.created_at AS waitingSince, waiting.target_kind AS waitingTargetKind,
        MAX(i.last_movement_at, COALESCE(a.at, 0)) AS movement,
        COALESCE(q.n, 0) AS questions
      FROM work_items i
      LEFT JOIN work_task_parents p USING (user_id, item_id)
      LEFT JOIN work_story_epics e USING (user_id, item_id)
      LEFT JOIN work_assignees o USING (user_id, item_id)
      LEFT JOIN session_activity a ON a.item_id = i.item_id
      LEFT JOIN question_counts q ON q.about_item_id = i.item_id
      LEFT JOIN open_questions waiting ON waiting.id = (
        SELECT id FROM open_questions
        WHERE about_item_id = i.item_id
          AND party_kind = o.party_kind
          AND party_id = o.party_id
        ORDER BY created_at, id
        LIMIT 1
      )
      WHERE i.user_id = ${userId}
        ${scope === undefined ? sql`` : sql`AND i.item_id IN ${scope}`}
    ),
    metrics AS (
      SELECT members.root_id, MAX(items.movement) AS lastMovementAt, SUM(items.questions) AS openQuestions,
        COUNT(*) FILTER (WHERE items.kind = 'Task' AND items.state = 'DoneMet') AS metTasks,
        COUNT(*) FILTER (WHERE items.kind = 'Task' AND items.state <> 'DoneDropped') AS allTasks
      FROM (${metricMembers}) members JOIN facts items ON items.itemId = members.item_id
      GROUP BY members.root_id
    ),
    stalls AS (
      SELECT f.itemId,
        CASE WHEN f.state = 'Open' THEN
          CASE
            WHEN f.waitingSince <= ${now - STALL_MS} THEN 'WaitingOnQuestion'
            WHEN m.lastMovementAt <= ${now - STALL_MS} AND NOT EXISTS (
              SELECT 1 FROM work_references r
              JOIN work_items blocker ON blocker.user_id = r.user_id AND blocker.item_id = r.item_id
              WHERE r.user_id = ${userId} AND r.type = 'Blocks' AND r.target_id = f.itemId
                AND blocker.state NOT IN ('DoneMet', 'DoneDropped')
            ) THEN 'NoMovement'
          END
        END AS stall
      FROM facts f JOIN metrics m ON m.root_id = f.itemId
    )
`;

const blockers = (userId: string, limit: number) => sql`
  (SELECT json_object(
     'count', COALESCE(MAX(blocker_count), 0),
     'items', json_group_array(json_object('itemId', item_id, 'kind', kind, 'title', title) ORDER BY item_seq)
   )
   FROM (
     SELECT COUNT(*) OVER () AS blocker_count, i.item_seq, i.item_id, i.kind, i.title
     FROM work_references r
     JOIN work_items i ON i.user_id = r.user_id AND i.item_id = r.item_id
     WHERE r.user_id = ${userId} AND r.type = 'Blocks' AND r.target_id = page.itemId
       AND page.state NOT IN ('DoneMet', 'DoneDropped') AND i.state NOT IN ('DoneMet', 'DoneDropped')
     ORDER BY i.item_seq
     LIMIT ${limit}
   ))
`;

const readCards = <Row extends ReadCard>(
  db: TenantDb,
  userId: string,
  now: number,
  filters: Omit<ListFilters, "cursor">,
  before: Cursor | undefined,
  detail?: DetailKey,
): (Row & { blockers: Blockers })[] => {
  const { kind, q, parent, state, stalled, questions, project } = filters;
  const search = q?.trim() ?? "";
  const match = ftsQuery(search);
  const searchFilter =
    match === null
      ? search === ""
        ? sql``
        : sql`AND 0`
      : sql`AND f.itemSeq IN (SELECT rowid FROM work_items_fts WHERE work_items_fts MATCH ${match})`;
  const roots = sql`
    SELECT item_id, item_id FROM work_items WHERE user_id = ${userId}
      ${detail === undefined ? sql`` : sql`AND item_id = ${detail.itemId}`}
    ${
      project === undefined
        ? sql``
        : sql`
      UNION
      SELECT project_id, item_id FROM work_project_items WHERE user_id = ${userId} AND project_id = ${project}
    `
    }
  `;
  // Under S1 a path has at most two edges. In a detail read the walk already covers the
  // root's whole subtree, so each descendant needs only itself and its direct children.
  const metricMembers = sql`
    SELECT root_id, item_id FROM content
    ${
      detail === undefined
        ? sql``
        : sql`
      UNION
      SELECT itemId, itemId FROM facts
      UNION
      SELECT COALESCE(parentItemId, epicItemId), itemId FROM facts WHERE itemId <> ${detail.itemId}
    `
    }
  `;
  const { columns } = listBoardColumns(db, userId);
  const column = itemColumn(userId, sql`page.itemId`, sql`page.state`, columns);

  return db
    .all<Row & { blockers: string }>(sql`
    WITH RECURSIVE
    ${workContent(userId, roots)},
    ${cardMetrics(userId, now, metricMembers, detail === undefined ? undefined : sql`(SELECT item_id FROM content)`)},
    page AS (
      SELECT f.*, m.lastMovementAt AS aggregateMovementAt, m.allTasks, m.metTasks, m.openQuestions, s.stall
      FROM facts f
      JOIN metrics m ON m.root_id = f.itemId
      JOIN stalls s USING (itemId)
      WHERE 1
        ${detail === undefined ? sql`` : sql`AND f.itemId = ${detail.itemId}`}
        ${before === undefined ? sql`` : sql`AND (f.itemSeq, f.itemId) < (${before[0]}, ${before[1]})`}
        ${kind === undefined ? sql`` : sql`AND f.kind = ${kind}`}
        ${state === undefined ? sql`` : sql`AND f.state = ${state}`}
        ${stalled === undefined ? sql`` : sql`AND (s.stall IS NOT NULL) = ${Number(stalled)}`}
        ${questions === undefined ? sql`` : sql`AND (m.openQuestions > 0) = ${Number(questions)}`}
        ${searchFilter}
        ${
          parent === undefined
            ? sql``
            : kind === undefined
              ? sql`AND COALESCE(f.parentItemId, f.epicItemId) = ${parent}`
              : sql`AND f.itemId IN (SELECT item_id FROM content WHERE root_id = ${parent} AND item_id <> root_id)`
        }
        ${project === undefined ? sql`` : sql`AND f.itemId IN (SELECT item_id FROM content WHERE root_id = ${project})`}
      ORDER BY f.itemSeq DESC, f.itemId DESC
      LIMIT ${detail === undefined ? ITEM_PAGE + 1 : 1}
    ),
    ${workAncestry(userId, sql`(SELECT itemId FROM page)`)}
    SELECT page.*,
      ${column.id} AS column,
      ${needsAssignment(userId, sql`page.itemId`)} AS needsAssignment,
      ${blockers(userId, detail === undefined ? 1 : BLOCKER_LIMIT)} AS blockers,
      (SELECT json_object('questionId', id, 'askedAt', created_at, 'text', body)
       FROM inbox_messages
       WHERE user_id = ${userId} AND id = (
         SELECT id FROM open_questions WHERE about_item_id = page.itemId AND target_kind = 'you'
         ORDER BY created_at, id LIMIT 1
       )) AS question,
      (SELECT COUNT(*) FROM content JOIN stalls s ON s.itemId = content.item_id
        WHERE content.root_id = page.itemId AND content.item_id <> content.root_id AND s.stall IS NOT NULL) AS stalledDescendants,
      (SELECT json_group_array(
         CASE WHEN depth = 0 THEN json_object('kind', 'Direct', 'projectId', project_id, 'name', name, 'state', state)
         ELSE json_object('kind', 'Inherited', 'projectId', project_id, 'name', name, 'state', state, 'ancestorItemId', ancestor_id)
         END ORDER BY project_id)
       FROM (
         SELECT p.project_id, p.name, p.state, a.ancestor_id, a.depth,
           ROW_NUMBER() OVER (PARTITION BY p.project_id ORDER BY a.depth) AS nearest
         FROM ancestors a
         JOIN work_project_items m ON m.user_id = ${userId} AND m.item_id = a.ancestor_id
         JOIN work_projects p USING (user_id, project_id)
         WHERE a.item_id = page.itemId
       ) WHERE nearest = 1) AS memberships
      ${detail === undefined ? sql`` : itemDetailColumns(userId)}
    FROM page
    ${column.join}
    ORDER BY page.itemSeq DESC, page.itemId DESC
  `)
    .map((row) => ({ ...row, blockers: JSON.parse(row.blockers) as Blockers }));
};

const itemDetailColumns = (userId: string) => sql`
  , (SELECT json_group_array(json_object('itemId', i.item_id, 'kind', i.kind, 'title', i.title)
       ORDER BY a.depth)
     FROM ancestors a JOIN work_items i ON i.user_id = ${userId} AND i.item_id = a.ancestor_id
     WHERE a.depth > 0) AS ancestors
  , (SELECT json_group_array(json_object(
       'sessionId', session_id, 'label', label, 'agentName', agent_name, 'deviceName', device_name,
       'host', host, 'liveActivityAt', live_at, 'boundAt', bound_at
     ) ORDER BY bound_at DESC, session_id)
     FROM (
       SELECT b.session_id, b.bound_at, l.label, COALESCE(s.agent_name, h.agent_name, '') AS agent_name,
         COALESCE(s.device_name, h.device_name, '') AS device_name, COALESCE(s.host, h.host, '') AS host,
         s.last_activity_at AS live_at
       FROM work_session_bindings b
       LEFT JOIN sessions s USING (user_id, session_id)
       LEFT JOIN session_history h USING (user_id, session_id)
       LEFT JOIN labels l ON l.user_id = b.user_id AND l.kind = 'session' AND l.value = b.session_id
       WHERE b.user_id = ${userId} AND b.item_id = page.itemId AND b.outcome IN ${boundOutcomes}
       ORDER BY b.bound_at DESC, b.session_id
       LIMIT 20
     )) AS boundSessions
`;

const itemRef = (origin: string, ref: StoredItemRef): ItemRef => ({ ...ref, url: itemUrl(origin, ref.itemId) });

const cardOf = (
  row: ReadCard & { blockers: Blockers },
  now: number,
  links: ItemDetail["links"],
  origin: string,
): ItemCard => {
  const assignee =
    row.assigneeKind !== null && row.assigneeId !== null ? { kind: row.assigneeKind, id: row.assigneeId } : null;
  const item = itemView({ ...row, assignee }, origin);
  const { aggregateMovementAt, waitingId, waitingSince, waitingTargetKind } = row;
  const lastMovementAt = isoOf(aggregateMovementAt);

  let stall: ItemCard["stall"] = { reason: "None" };
  const upcoming: UpcomingStall[] = [];
  if (row.state === "Open") {
    const candidates: [number, UpcomingStall["stall"]][] = [];
    if (waitingId !== null) {
      candidates.push([
        waitingSince,
        {
          reason: "WaitingOnQuestion",
          since: isoOf(waitingSince),
          questionId: waitingId,
          toYou: waitingTargetKind === "you",
        },
      ]);
    }
    if (row.blockers.count === 0) {
      candidates.push([aggregateMovementAt, { reason: "NoMovement", since: lastMovementAt }]);
    }
    // Candidates are in priority order, so only those before the current stall can replace it.
    for (const [since, candidate] of candidates) {
      if (candidate.reason === row.stall) {
        stall = candidate;
        break;
      }
      const at = since + STALL_MS;
      if (at > now) upcoming.push({ at: isoOf(at), stall: candidate });
    }
  }

  const question: ItemCard["question"] = row.question === null ? null : JSON.parse(row.question);
  if (question !== null) {
    const firstLine = question.text.split(/\r\n?|\n/).find((line) => line.trim() !== "") ?? "";
    question.text = Array.from(firstLine).slice(0, 200).join("");
  }

  const [first] = row.blockers.items;
  return {
    item,
    rollup: { metTasks: row.metTasks, allTasks: row.allTasks },
    stall,
    upcoming,
    needsAssignment: row.needsAssignment === 1,
    openQuestions: row.openQuestions,
    question,
    stalledDescendants: row.stalledDescendants,
    lastMovementAt,
    references: referenceRollup(links, row.state),
    blockedBy: { count: row.blockers.count, first: first === undefined ? null : itemRef(origin, first) },
    memberships: (JSON.parse(row.memberships) as StoredMembership[]).map(
      (membership): ProjectMembership => ({ ...membership, url: projectUrl(origin, membership.projectId) }),
    ),
    column: row.column,
  };
};

export const listItems = (
  db: TenantDb,
  userId: string,
  filters: Omit<ListFilters, "cursor">,
  before: Cursor,
  now: number,
  origin: string,
): ItemPage => {
  const rows = readCards<ReadCard>(db, userId, now, filters, before);
  const page = rows.slice(0, ITEM_PAGE);
  const targets = resolveTargets(
    db,
    userId,
    page.map(({ itemId }) => itemId),
  );
  const last = page.at(-1);
  return {
    items: page.map((row) => cardOf(row, now, targets.get(row.itemId) ?? [], origin)),
    nextCursor: rows.length > ITEM_PAGE && last !== undefined ? encodeCursor(last.itemSeq, last.itemId) : "",
  };
};

export const itemQuestions = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  itemId: string,
  questionId: number | undefined,
): Promise<ItemQuestion[]> => {
  const question = inboxMessages;
  const answer = alias(inboxMessages, "answer");
  const rows = db
    .select({
      questionId: question.id,
      askedAt: question.createdAt,
      asker: { partyKind: question.partyKind, partyId: question.partyId },
      target: { partyKind: question.targetKind, partyId: question.targetId },
      sessionId: question.sessionId,
      text: question.body,
      options: question.options,
      answer: {
        answerId: answer.id,
        text: answer.body,
        at: answer.createdAt,
        partyKind: answer.partyKind,
        partyId: answer.partyId,
      },
    })
    .from(question)
    .leftJoin(answer, and(eq(answer.userId, question.userId), eq(answer.id, question.answerId)))
    .where(
      and(
        eq(question.userId, userId),
        eq(question.aboutItemId, itemId),
        eq(question.kind, "question"),
        questionId === undefined ? eq(question.withdrawnAt, 0) : eq(question.id, questionId),
      ),
    )
    .orderBy(
      sql`${question.answerId} <> 0`,
      sql`CASE WHEN ${question.answerId} = 0 THEN ${question.createdAt} ELSE -${question.createdAt} END`,
      sql`CASE WHEN ${question.answerId} = 0 THEN ${question.id} ELSE -${question.id} END`,
    )
    .limit(questionId === undefined ? QUESTION_LIMIT : 1)
    .all();

  const parties = await partiesOf(
    account,
    rows.flatMap(({ asker, target, answer }) => (answer === null ? [asker, target] : [asker, target, answer])),
  );
  const resolved = parties.values();
  const nextParty = () => {
    const party = resolved.next().value;
    if (party === undefined) throw new Error("missing party in item questions");
    return party;
  };
  return rows.map(({ asker: _asker, target: _target, answer, ...question }) => ({
    ...question,
    asker: nextParty(),
    target: nextParty(),
    answer: answer === null ? null : { answerId: answer.answerId, text: answer.text, at: answer.at, by: nextParty() },
  }));
};

export const getItem = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  itemId: string,
  now: number,
  origin: string,
  questionId?: number,
): Promise<ItemDetail | null> => {
  const [row] = readCards<DetailRow>(db, userId, now, {}, undefined, { itemId });
  if (row === undefined) return null;
  const sessions: SessionRow[] = JSON.parse(row.boundSessions);
  const links = resolveTargets(db, userId, [itemId]).get(itemId) ?? [];
  return {
    ...cardOf(row, now, links, origin),
    questions: await itemQuestions(db, account, userId, itemId, questionId),
    ancestors: (JSON.parse(row.ancestors) as StoredItemRef[]).map((ref) => itemRef(origin, ref)),
    waitingOn: row.blockers.items.map((ref) => itemRef(origin, ref)),
    sessions: sessions.map(({ sessionId, label, agentName, deviceName, host, liveActivityAt, boundAt }) => ({
      sessionId,
      label: label || agentName || sessionHandle(deviceName, sessionId),
      host,
      live: workSessionIsLive(liveActivityAt, now),
      boundAt,
    })),
    links,
  };
};
