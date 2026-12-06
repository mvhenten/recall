import { sql } from "drizzle-orm";
import type { components, operations } from "../typespec/generated/paths";
import type { TenantDb } from "./db";
import { sessionHandle } from "./model";
import { ftsQuery } from "./rank";
import { isoOf } from "./v2";
import { type ItemRow, itemView, workSessionIsLive } from "./work";

type ItemCard = components["schemas"]["ItemCard"];
type ItemDetail = components["schemas"]["ItemDetail"];
type ItemPage = components["schemas"]["ItemPage"];
type ItemRef = components["schemas"]["ItemRef"];
type BoundSession = components["schemas"]["BoundSession"];
type ListFilters = NonNullable<operations["listItems"]["parameters"]["query"]>;

type CardRow = Omit<ItemRow, "owner"> & {
  ownerKind: "you" | "session" | null;
  ownerId: string | null;
  lastMovementAt: number;
  allTasks: number;
  metTasks: number;
  openQuestions: number;
  stalledDescendants: number;
  waitingId: number | null;
  waitingSince: number | null;
};

type SessionRow = Pick<BoundSession, "sessionId" | "host" | "boundAt"> & {
  label: string | null;
  agentName: string;
  deviceName: string;
  liveActivityAt: number | null;
};

type StallReason = Exclude<ItemCard["stall"]["reason"], "None">;
type ReadCard = CardRow & { aggregateMovementAt: number; stall: StallReason | null };
type DetailRow = ReadCard & { ancestors: string; waitingOn: string; boundSessions: string };

const ITEM_PAGE = 100;
const STALL_MS = 60 * 60 * 1000;
const boundOutcomes = sql`('Owner', 'Foreman', 'Bound')`;

const readCards = <Row extends ReadCard>(
  db: TenantDb,
  userId: string,
  now: number,
  filters: Omit<ListFilters, "cursor">,
  before: number | undefined,
  itemId?: string,
): Row[] => {
  const { kind, q, parent, state, stalled, questions, project } = filters;
  const search = q?.trim() ?? "";
  const match = ftsQuery(search);
  const searchFilter =
    match === null
      ? search === ""
        ? sql``
        : sql`AND 0`
      : sql`AND f.itemSeq IN (SELECT rowid FROM work_items_fts WHERE work_items_fts MATCH ${match})`;
  return db.all<Row>(sql`
    WITH RECURSIVE
    parents(item_id, parent_id) AS (
      SELECT item_id, parent_item_id FROM work_task_parents WHERE user_id = ${userId}
      UNION ALL
      SELECT item_id, epic_item_id FROM work_story_epics WHERE user_id = ${userId}
    ),
    tree(root, item_id, depth) AS (
      SELECT item_id, item_id, 0 FROM work_items WHERE user_id = ${userId}
      UNION ALL
      SELECT tree.root, parents.item_id, tree.depth + 1
      FROM tree JOIN parents ON parents.parent_id = tree.item_id
    ),
    open_questions AS (
      SELECT id, about_item_id, created_at, party_kind, party_id
      FROM inbox_messages
      WHERE user_id = ${userId} AND kind = 'question' AND answer_id = 0 AND withdrawn_at = 0
        AND about_item_id <> ''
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
      GROUP BY b.item_id
    ),
    facts AS (
      SELECT
        i.item_seq AS itemSeq, i.user_id AS userId, i.item_id AS itemId,
        i.kind, i.title, i.statement, i.state, i.reason, i.item_version AS itemVersion, i.created_at AS createdAt,
        i.last_movement_at AS lastMovementAt, p.parent_item_id AS parentItemId, e.epic_item_id AS epicItemId,
        r.review_at AS reviewAt, o.party_kind AS ownerKind, o.party_id AS ownerId,
        f.session_id AS foremanId, s.last_activity_at AS foremanActivityAt,
        waiting.id AS waitingId, waiting.created_at AS waitingSince,
        MAX(i.last_movement_at, COALESCE(a.at, 0)) AS movement,
        COALESCE(q.n, 0) AS questions
      FROM work_items i
      LEFT JOIN work_task_parents p USING (user_id, item_id)
      LEFT JOIN work_story_epics e USING (user_id, item_id)
      LEFT JOIN work_epic_reviews r USING (user_id, item_id)
      LEFT JOIN work_owners o USING (user_id, item_id)
      LEFT JOIN work_foremen f USING (user_id, item_id)
      LEFT JOIN sessions s ON s.user_id = i.user_id AND s.session_id = f.session_id
      LEFT JOIN session_activity a ON a.item_id = i.item_id
      LEFT JOIN question_counts q ON q.about_item_id = i.item_id
      LEFT JOIN open_questions waiting ON waiting.id = (
        SELECT id FROM open_questions
        WHERE about_item_id = i.item_id
          AND party_kind = CASE WHEN i.kind = 'Story' THEN 'session' ELSE o.party_kind END
          AND party_id = CASE WHEN i.kind = 'Story' THEN f.session_id ELSE o.party_id END
        ORDER BY created_at, id
        LIMIT 1
      )
      WHERE i.user_id = ${userId}
    ),
    metrics AS (
      SELECT tree.root,
        MAX(f.movement) AS lastMovementAt,
        SUM(f.questions) AS openQuestions,
        COUNT(*) FILTER (WHERE f.kind = 'Task' AND f.state <> 'DoneDropped') AS allTasks,
        COUNT(*) FILTER (WHERE f.kind = 'Task' AND f.state = 'DoneMet') AS metTasks
      FROM tree JOIN facts f ON f.itemId = tree.item_id
      GROUP BY tree.root
    ),
    stalls AS (
      SELECT f.itemId,
        CASE WHEN f.state = 'Open' THEN
          CASE
            WHEN f.waitingSince <= ${now - STALL_MS} THEN 'WaitingOnQuestion'
            WHEN f.reviewAt <= ${now} THEN 'PastReviewDate'
            WHEN m.lastMovementAt <= ${now - STALL_MS} THEN 'NoMovement'
          END
        END AS stall
      FROM facts f JOIN metrics m ON m.root = f.itemId
    ),
    page AS (
      SELECT f.*, m.lastMovementAt AS aggregateMovementAt, m.allTasks, m.metTasks, m.openQuestions, s.stall
      FROM facts f
      JOIN metrics m ON m.root = f.itemId
      JOIN stalls s USING (itemId)
      WHERE 1
        ${itemId === undefined ? sql`` : sql`AND f.itemId = ${itemId}`}
        ${before === undefined ? sql`` : sql`AND f.itemSeq < ${before}`}
        ${kind === undefined ? sql`` : sql`AND f.kind = ${kind}`}
        ${state === undefined ? sql`` : sql`AND f.state = ${state}`}
        ${stalled === undefined ? sql`` : sql`AND (s.stall IS NOT NULL) = ${Number(stalled)}`}
        ${questions === undefined ? sql`` : sql`AND (m.openQuestions > 0) = ${Number(questions)}`}
        ${searchFilter}
        ${
          parent === undefined
            ? sql``
            : sql`AND f.itemId IN (
          SELECT item_id FROM tree WHERE root = ${parent} AND ${kind === undefined ? sql`depth = 1` : sql`depth > 0`}
        )`
        }
        ${
          project === undefined
            ? sql``
            : sql`AND f.itemId IN (
          SELECT tree.item_id FROM work_project_items p JOIN tree ON tree.root = p.item_id
          WHERE p.user_id = ${userId} AND p.project_id = ${project}
        )`
        }
      ORDER BY f.itemSeq DESC
      LIMIT ${itemId === undefined ? ITEM_PAGE + 1 : 1}
    )
    SELECT page.*,
      (SELECT COUNT(*) FROM tree JOIN stalls s ON s.itemId = tree.item_id
        WHERE tree.root = page.itemId AND tree.depth > 0 AND s.stall IS NOT NULL) AS stalledDescendants
      ${itemId === undefined ? sql`` : itemDetailColumns(userId)}
    FROM page
    ORDER BY page.itemSeq DESC
  `);
};

const itemDetailColumns = (userId: string) => sql`
  , (SELECT json_group_array(json_object('itemId', f.itemId, 'kind', f.kind, 'title', f.title) ORDER BY tree.depth)
     FROM tree JOIN facts f ON f.itemId = tree.root
     WHERE tree.item_id = page.itemId AND tree.depth > 0) AS ancestors
  , (SELECT json_group_array(json_object('itemId', f.itemId, 'kind', f.kind, 'title', f.title) ORDER BY f.itemSeq)
     FROM facts f
     WHERE page.state NOT IN ('DoneMet', 'DoneDropped') AND f.state NOT IN ('DoneMet', 'DoneDropped')
       AND EXISTS (
         SELECT 1 FROM work_references r
         JOIN work_reference_targets t USING (user_id, target_id)
         WHERE r.user_id = ${userId} AND r.item_id = f.itemId AND r.type = 'blocks' AND t.target = 'Item'
           AND substr(t.uri, -length('/dashboard/work/items/' || page.itemId)) = '/dashboard/work/items/' || page.itemId
       )) AS waitingOn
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

const cardOf = (row: ReadCard, now: number): ItemCard => {
  const owner = row.ownerKind !== null && row.ownerId !== null ? { kind: row.ownerKind, id: row.ownerId } : null;
  const item = itemView({ ...row, owner }, now);
  const done = row.state === "DoneMet" || row.state === "DoneDropped";
  const { aggregateMovementAt, waitingSince, waitingId, reviewAt } = row;

  let stall: ItemCard["stall"] = { reason: "None" };
  if (row.stall === "WaitingOnQuestion" && waitingSince !== null && waitingId !== null)
    stall = { reason: row.stall, since: isoOf(waitingSince), questionId: waitingId };
  if (row.stall === "PastReviewDate" && reviewAt !== null) stall = { reason: row.stall, since: isoOf(reviewAt) };
  if (row.stall === "NoMovement") stall = { reason: row.stall, since: isoOf(aggregateMovementAt) };

  const upcoming: [StallReason, number | null][] = [
    ["WaitingOnQuestion", waitingSince === null ? null : waitingSince + STALL_MS],
    ["PastReviewDate", reviewAt],
    ["NoMovement", aggregateMovementAt + STALL_MS],
  ];
  let nextStall: ItemCard["nextStall"] = { kind: "None" };
  if (row.state === "Open") {
    let nextAt = Infinity;
    // Once a higher-priority reason holds, lower-priority deadlines cannot change the badge.
    for (const [reason, at] of upcoming) {
      if (reason === row.stall) break;
      if (at !== null && at > now && at < nextAt) {
        nextAt = at;
        nextStall = { kind: "At", at: isoOf(at), reason };
      }
    }
  }

  return {
    item,
    rollup: { metTasks: row.metTasks, allTasks: row.allTasks },
    stall,
    nextStall,
    needsAssignment:
      !done && (item.kind === "Story" ? item.direction.kind !== "Active" : item.owner.kind === "Unowned"),
    openQuestions: row.openQuestions,
    stalledDescendants: row.stalledDescendants,
    lastMovementAt: isoOf(aggregateMovementAt),
    references: { blocks: 0 },
    memberships: [],
    column: done ? "done" : "todo",
  };
};

export const listItems = (
  db: TenantDb,
  userId: string,
  filters: Omit<ListFilters, "cursor">,
  before: number | undefined,
  now: number,
): ItemPage => {
  const rows = readCards<ReadCard>(db, userId, now, filters, before);
  const page = rows.slice(0, ITEM_PAGE);
  const last = page.at(-1);
  return {
    items: page.map((row) => cardOf(row, now)),
    nextCursor: rows.length > ITEM_PAGE && last !== undefined ? btoa(String(last.itemSeq)) : "",
  };
};

export const getItem = (db: TenantDb, userId: string, itemId: string, now: number): ItemDetail | null => {
  const [row] = readCards<DetailRow>(db, userId, now, {}, undefined, itemId);
  if (row === undefined) return null;
  const sessions: SessionRow[] = JSON.parse(row.boundSessions);
  return {
    ...cardOf(row, now),
    ancestors: JSON.parse(row.ancestors) as ItemRef[],
    waitingOn: JSON.parse(row.waitingOn) as ItemRef[],
    sessions: sessions.map(({ sessionId, label, agentName, deviceName, host, liveActivityAt, boundAt }) => ({
      sessionId,
      label: label || agentName || sessionHandle(deviceName, sessionId),
      host,
      live: workSessionIsLive(liveActivityAt, now),
      boundAt,
    })),
    links: [],
  };
};
