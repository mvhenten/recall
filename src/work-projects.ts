import { and, eq, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb, TenantTx } from "./db";
import type { Caller } from "./device";
import { refusal } from "./refusal";
import { workItems, workProjectItems, workProjects } from "./schema/work";
import { jsonEach } from "./store";
import {
  itemColumn,
  listBoardColumns,
  newId,
  projectUrl,
  recordWorkEvent,
  resolveParty,
  type WorkWrite,
  workAncestry,
  workContent,
} from "./work";
import { cardMetrics } from "./work-reads";

type Project = components["schemas"]["Project"];
type ProjectLane = components["schemas"]["ProjectLane"];
type ProjectRow = typeof workProjects.$inferSelect;

const projectView = ({ projectId, name, state, createdAt }: ProjectRow, origin: string): Project => ({
  projectId,
  name,
  state,
  createdAt,
  url: projectUrl(origin, projectId),
});

const contentOf = (tx: TenantTx, userId: string, roots: string[]): string[] =>
  tx
    .all<{ itemId: string }>(sql`
      WITH RECURSIVE ${workContent(userId, sql`SELECT NULL, value FROM ${jsonEach(roots)}`)}
      SELECT item_id AS itemId FROM content
    `)
    .map((row) => row.itemId);

export const listProjects = (
  db: TenantDb | TenantTx,
  userId: string,
  filter: { state: Project["state"] } | { projectId: string },
  now: number,
  origin: string,
  level?: components["schemas"]["ItemLevel"],
): ProjectLane[] => {
  const projectFilter =
    "state" in filter ? eq(workProjects.state, filter.state) : eq(workProjects.projectId, filter.projectId);
  const roots = sql`
    SELECT members.project_id, members.item_id
    FROM ${workProjectItems} AS members
    JOIN projects ON projects.project_id = members.project_id
    WHERE members.user_id = ${userId}
    UNION ALL
    SELECT item_id, item_id FROM work_items WHERE user_id = ${userId}
  `;
  const atLevel = level === undefined ? sql`1` : sql`items.kind = ${level}`;
  const { columns } = listBoardColumns(db, userId);
  const column = itemColumn(userId, sql`items.itemId`, sql`items.state`, columns);
  return db
    .all<ProjectRow & ProjectLane["rollup"] & Omit<ProjectLane, "project" | "rollup">>(sql`
      WITH RECURSIVE projects AS (
        SELECT * FROM ${workProjects} WHERE user_id = ${userId} AND ${projectFilter}
        ORDER BY created_at DESC, project_id LIMIT 100
      ), ${workContent(userId, roots)},
      ${cardMetrics(userId, now, sql`SELECT root_id, item_id FROM content`)}
      SELECT projects.user_id AS userId, projects.project_id AS projectId, projects.name,
        projects.state, projects.created_at AS createdAt,
        COALESCE(lane.metTasks, 0) AS metTasks, COALESCE(lane.allTasks, 0) AS allTasks,
        COALESCE(lane.openQuestions, 0) AS openQuestions,
        COUNT(*) FILTER (WHERE ${atLevel} AND stalls.stall IS NOT NULL) AS stalledCards,
        COUNT(*) FILTER (WHERE ${atLevel} AND ${column.hidden}) AS hiddenCards
      FROM projects
      LEFT JOIN metrics lane ON lane.root_id = projects.project_id
      LEFT JOIN content ON content.root_id = projects.project_id
      LEFT JOIN facts items ON items.itemId = content.item_id
      LEFT JOIN stalls ON stalls.itemId = items.itemId
      ${column.join}
      GROUP BY projects.project_id
      ORDER BY projects.created_at DESC, projects.project_id
    `)
    .map((row) => ({
      project: projectView(row, origin),
      rollup: { metTasks: row.metTasks, allTasks: row.allTasks },
      stalledCards: row.stalledCards,
      openQuestions: row.openQuestions,
      hiddenCards: row.hiddenCards,
    }));
};

const laneOf = (tx: TenantTx, { userId, projectId }: ProjectRow, now: number, origin: string): ProjectLane => {
  const [lane] = listProjects(tx, userId, { projectId }, now, origin);
  if (lane === undefined) throw new Error(`project ${projectId} vanished inside its write`);
  return lane;
};

const projectKey = (userId: string, projectId: string) =>
  and(eq(workProjects.userId, userId), eq(workProjects.projectId, projectId));

const memberKey = (userId: string, projectId: string) =>
  and(eq(workProjectItems.userId, userId), eq(workProjectItems.projectId, projectId));

export const createProject = (
  db: TenantDb,
  caller: Caller,
  input: components["schemas"]["CreateProjectRequest"],
  now: number,
  origin: string,
): WorkWrite<Project> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const project = tx
      .insert(workProjects)
      .values({
        userId,
        projectId: newId("prj_"),
        name: input.name,
        createdAt: now,
        state: "Open",
      })
      .returning()
      .get();
    return {
      ok: true,
      value: projectView(project, origin),
      change: recordWorkEvent(
        tx,
        userId,
        {
          type: "project.changed",
          actor: resolveParty(tx, caller, input.sessionId),
          projectId: project.projectId,
          change: { items: [], threads: [] },
          sessions: [],
        },
        now,
      ),
    };
  });

export const archiveProject = (
  db: TenantDb,
  caller: Caller,
  projectId: string,
  sessionId: string | undefined,
  now: number,
  origin: string,
): WorkWrite<Project> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const key = projectKey(userId, projectId);
    const project = tx.select().from(workProjects).where(key).get();
    if (project === undefined) return refusal(404, `no project ${projectId}`);
    if (project.state === "Archived") return { ok: true, value: projectView(project, origin), change: null };

    const archived = tx.update(workProjects).set({ state: "Archived" }).where(key).returning().get();
    const members = tx
      .select({ itemId: workProjectItems.itemId })
      .from(workProjectItems)
      .where(memberKey(userId, projectId))
      .all();
    const items = contentOf(
      tx,
      userId,
      members.map((member) => member.itemId),
    );
    return {
      ok: true,
      value: projectView(archived, origin),
      change: recordWorkEvent(
        tx,
        userId,
        {
          type: "project.changed",
          actor: resolveParty(tx, caller, sessionId),
          projectId,
          change: { items, threads: [] },
          sessions: [],
        },
        now,
      ),
    };
  });

export const setProjectState = (
  db: TenantDb,
  caller: Caller,
  projectId: string,
  input: components["schemas"]["ProjectStateRequest"],
  now: number,
  origin: string,
): WorkWrite<Project> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const key = projectKey(userId, projectId);
    const project = tx.select().from(workProjects).where(key).get();
    if (project === undefined) return refusal(404, `no project ${projectId}`);
    if (project.state === "Archived") return refusal(409, "project is archived");
    if (project.state === input.state) return { ok: true, value: projectView(project, origin), change: null };

    const changed = tx.update(workProjects).set({ state: input.state }).where(key).returning().get();
    return {
      ok: true,
      value: projectView(changed, origin),
      change: recordWorkEvent(
        tx,
        userId,
        {
          type: "project.changed",
          actor: resolveParty(tx, caller, input.sessionId),
          projectId,
          change: { items: [], threads: [] },
          sessions: [],
        },
        now,
      ),
    };
  });

const ancestryOf = (db: TenantTx, { userId, projectId }: ProjectRow, itemIds: string[]) =>
  db.all<{ itemId: string; ancestorId: string; title: string; direct: 0 | 1 }>(sql`
    WITH RECURSIVE ${workAncestry(userId, itemIds)}
    SELECT ancestors.item_id AS itemId, ancestors.ancestor_id AS ancestorId, items.title,
      members.item_id IS NOT NULL AS direct
    FROM ancestors
    JOIN ${workItems} AS items ON items.user_id = ${userId} AND items.item_id = ancestors.ancestor_id
    LEFT JOIN ${workProjectItems} AS members ON members.user_id = ${userId}
      AND members.project_id = ${projectId} AND members.item_id = ancestors.ancestor_id
    ORDER BY ancestors.depth
  `);

type MembershipEdit = { add: string[] } | { remove: string };

export const editProjectItems = (
  db: TenantDb,
  caller: Caller,
  projectId: string,
  edit: MembershipEdit & components["schemas"]["WorkWriteContext"],
  now: number,
  origin: string,
): WorkWrite<ProjectLane> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const project = tx.select().from(workProjects).where(projectKey(userId, projectId)).get();
    if (project === undefined) return refusal(404, `no project ${projectId}`);
    if (project.state === "Archived") return refusal(409, "project is archived");

    const key = memberKey(userId, projectId);
    let editedIds: string[];
    if ("add" in edit) {
      const requested = new Set(edit.add);
      const ancestors = ancestryOf(tx, project, edit.add);
      const found = new Set(ancestors.map((row) => row.itemId));
      const missing = [...requested].find((itemId) => !found.has(itemId));
      if (missing !== undefined) return refusal(404, `no item ${missing}`);

      const covered = new Set(
        ancestors
          .filter((row) => row.direct || (row.itemId !== row.ancestorId && requested.has(row.ancestorId)))
          .map((row) => row.itemId),
      );
      const additions = [...requested].filter((itemId) => !covered.has(itemId));
      if (additions.length > 0) {
        const { direct } = tx.get<{ direct: number }>(
          sql`SELECT COUNT(*) AS direct FROM ${workProjectItems} WHERE ${key}`,
        );
        if (direct + additions.length > 200) {
          return refusal(409, "a project can have at most 200 direct members");
        }
        tx.run(sql`
          INSERT INTO ${workProjectItems} (user_id, project_id, item_id)
          SELECT ${userId}, ${projectId}, value FROM json_each(${JSON.stringify(additions)})
        `);
      }
      editedIds = additions;
    } else {
      const held = ancestryOf(tx, project, [edit.remove]).find((row) => row.direct);
      if (held === undefined) return refusal(404, `no project member ${edit.remove}`);
      if (held.ancestorId !== edit.remove) {
        return refusal(409, `item is held through ancestor "${held.title}"`);
      }
      tx.delete(workProjectItems)
        .where(and(key, eq(workProjectItems.itemId, edit.remove)))
        .run();
      editedIds = [edit.remove];
    }

    const value = laneOf(tx, project, now, origin);
    if (editedIds.length === 0) return { ok: true, value, change: null };
    const items = contentOf(tx, userId, editedIds);
    return {
      ok: true,
      value,
      change: recordWorkEvent(
        tx,
        userId,
        {
          type: "project.changed",
          actor: resolveParty(tx, caller, edit.sessionId),
          projectId,
          change: { items, threads: [] },
          sessions: [],
        },
        now,
      ),
    };
  });
