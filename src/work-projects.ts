import { and, eq, type SQL, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb, TenantTx } from "./db";
import type { Caller } from "./device";
import { workItems, workProjectItems, workProjects, workStoryEpics, workTaskParents } from "./schema/work";
import { jsonEach } from "./store";
import { epochOf, isoOf } from "./v2";
import { bumpWorkChangeSeq, newId, resolveParty, type WorkWrite } from "./work";

type Project = components["schemas"]["Project"];
type ProjectLane = components["schemas"]["ProjectLane"];
type ProjectRow = typeof workProjects.$inferSelect;

const projectView = ({ projectId, name, startsAt, endsAt, state, createdAt }: ProjectRow): Project => ({
  projectId,
  name,
  startsAt: isoOf(startsAt),
  endsAt: isoOf(endsAt),
  state,
  createdAt,
});

// UNION gives the project's content set semantics even when a descendant is a direct member too.
export const projectContent = (userId: string, roots: SQL) => sql`
  content(root_id, item_id) AS (
    ${roots}
    UNION
    SELECT content.root_id, tasks.item_id
    FROM content JOIN ${workTaskParents} AS tasks ON tasks.parent_item_id = content.item_id
    WHERE tasks.user_id = ${userId}
    UNION
    SELECT content.root_id, stories.item_id
    FROM content JOIN ${workStoryEpics} AS stories ON stories.epic_item_id = content.item_id
    WHERE stories.user_id = ${userId}
  )
`;

export const rollupColumns = sql`
  COUNT(*) FILTER (WHERE items.kind = 'Task' AND items.state = 'DoneMet') AS metTasks,
  COUNT(*) FILTER (WHERE items.kind = 'Task' AND items.state <> 'DoneDropped') AS allTasks
`;

const contentOf = (tx: TenantTx, userId: string, roots: string[]): string[] =>
  tx
    .all<{ itemId: string }>(sql`
      WITH RECURSIVE ${projectContent(userId, sql`SELECT NULL, value FROM ${jsonEach(roots)}`)}
      SELECT item_id AS itemId FROM content
    `)
    .map((row) => row.itemId);

export const listProjects = (
  db: TenantDb | TenantTx,
  userId: string,
  filter: { state: Project["state"] } | { projectId: string },
): ProjectLane[] => {
  const projectFilter =
    "state" in filter ? eq(workProjects.state, filter.state) : eq(workProjects.projectId, filter.projectId);
  const roots = sql`
    SELECT members.project_id, members.item_id
    FROM ${workProjectItems} AS members
    JOIN projects ON projects.project_id = members.project_id
    WHERE members.user_id = ${userId}
  `;
  return db
    .all<ProjectRow & ProjectLane["rollup"]>(sql`
      WITH RECURSIVE projects AS (
        SELECT * FROM ${workProjects} WHERE user_id = ${userId} AND ${projectFilter}
        ORDER BY created_at DESC, project_id LIMIT 100
      ), ${projectContent(userId, roots)}
      SELECT projects.user_id AS userId, projects.project_id AS projectId, projects.name,
        projects.starts_at AS startsAt, projects.ends_at AS endsAt, projects.state, projects.created_at AS createdAt,
        ${rollupColumns}
      FROM projects
      LEFT JOIN content ON content.root_id = projects.project_id
      LEFT JOIN ${workItems} AS items ON items.user_id = ${userId} AND items.item_id = content.item_id
      GROUP BY projects.project_id
      ORDER BY projects.created_at DESC, projects.project_id
    `)
    .map((row) => ({
      project: projectView(row),
      rollup: { metTasks: row.metTasks, allTasks: row.allTasks },
      stalledCards: 0,
      openQuestions: 0,
      hiddenCards: 0,
    }));
};

const laneOf = (tx: TenantTx, { userId, projectId }: ProjectRow): ProjectLane => {
  const [lane] = listProjects(tx, userId, { projectId });
  if (lane === undefined) throw new Error(`project ${projectId} vanished inside its write`);
  return lane;
};

const projectKey = (userId: string, projectId: string) =>
  and(eq(workProjects.userId, userId), eq(workProjects.projectId, projectId));

const memberKey = (userId: string, projectId: string) =>
  and(eq(workProjectItems.userId, userId), eq(workProjectItems.projectId, projectId));

const sessionRefusal = (action: string) =>
  ({ ok: false, status: 403, error: `only You or a chat agent may ${action} (W1–W4)` }) as const;

export const createProject = (
  db: TenantDb,
  caller: Caller,
  input: components["schemas"]["CreateProjectRequest"],
  now: number,
): WorkWrite<Project> =>
  db.transaction((tx) => {
    if (resolveParty(tx, caller, input.sessionId).partyKind === "session") return sessionRefusal("create a project");
    const startsAt = epochOf(input.startsAt);
    const endsAt = epochOf(input.endsAt);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) {
      return { ok: false, status: 400, error: "invalid project dates" };
    }
    if (endsAt < startsAt) return { ok: false, status: 400, error: "project endsAt must be on or after startsAt" };

    const { userId } = caller;
    const project = tx
      .insert(workProjects)
      .values({
        userId,
        projectId: newId("prj_"),
        name: input.name,
        startsAt,
        endsAt,
        createdAt: now,
        state: "Open",
      })
      .returning()
      .get();
    return {
      ok: true,
      value: projectView(project),
      change: { seq: bumpWorkChangeSeq(tx, userId), items: [], threads: [] },
    };
  });

export const archiveProject = (
  db: TenantDb,
  caller: Caller,
  projectId: string,
  sessionId?: string,
): WorkWrite<Project> =>
  db.transaction((tx) => {
    if (resolveParty(tx, caller, sessionId).partyKind === "session") return sessionRefusal("archive a project");
    const { userId } = caller;
    const key = projectKey(userId, projectId);
    const project = tx.select().from(workProjects).where(key).get();
    if (project === undefined) return { ok: false, status: 404, error: `no project ${projectId}` };
    if (project.state === "Archived") return { ok: true, value: projectView(project), change: null };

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
      value: projectView(archived),
      change: { seq: bumpWorkChangeSeq(tx, userId), items, threads: [] },
    };
  });

const ancestryOf = (db: TenantDb, { userId, projectId }: ProjectRow, itemIds: string[]) =>
  db.all<{ itemId: string; ancestorId: string; title: string; direct: 0 | 1 }>(sql`
    WITH RECURSIVE ancestors(item_id, ancestor_id, depth) AS (
      SELECT item_id, item_id, 0 FROM ${workItems} WHERE user_id = ${userId} AND item_id IN ${jsonEach(itemIds)}
      UNION ALL
      SELECT ancestors.item_id, tasks.parent_item_id, ancestors.depth + 1
      FROM ancestors JOIN ${workTaskParents} AS tasks ON tasks.item_id = ancestors.ancestor_id
      WHERE tasks.user_id = ${userId}
      UNION ALL
      SELECT ancestors.item_id, stories.epic_item_id, ancestors.depth + 1
      FROM ancestors JOIN ${workStoryEpics} AS stories ON stories.item_id = ancestors.ancestor_id
      WHERE stories.user_id = ${userId}
    )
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
  edit: MembershipEdit,
  sessionId?: string,
): WorkWrite<ProjectLane> =>
  db.transaction((tx) => {
    if (resolveParty(tx, caller, sessionId).partyKind === "session") return sessionRefusal("edit project membership");
    const { userId } = caller;
    const project = tx.select().from(workProjects).where(projectKey(userId, projectId)).get();
    if (project === undefined) return { ok: false, status: 404, error: `no project ${projectId}` };
    if (project.state === "Archived") return { ok: false, status: 409, error: "project is archived" };

    const key = memberKey(userId, projectId);
    let editedIds: string[];
    if ("add" in edit) {
      const requested = new Set(edit.add);
      const ancestors = ancestryOf(tx, project, edit.add);
      const found = new Set(ancestors.map((row) => row.itemId));
      const missing = [...requested].find((itemId) => !found.has(itemId));
      if (missing !== undefined) return { ok: false, status: 404, error: `no item ${missing}` };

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
          return { ok: false, status: 409, error: "a project can have at most 200 direct members" };
        }
        tx.run(sql`
          INSERT INTO ${workProjectItems} (user_id, project_id, item_id)
          SELECT ${userId}, ${projectId}, value FROM json_each(${JSON.stringify(additions)})
        `);
      }
      editedIds = additions;
    } else {
      const held = ancestryOf(tx, project, [edit.remove]).find((row) => row.direct);
      if (held === undefined) return { ok: false, status: 404, error: `no project member ${edit.remove}` };
      if (held.ancestorId !== edit.remove) {
        return { ok: false, status: 409, error: `item is held through ancestor "${held.title}"` };
      }
      tx.delete(workProjectItems)
        .where(and(key, eq(workProjectItems.itemId, edit.remove)))
        .run();
      editedIds = [edit.remove];
    }

    const value = laneOf(tx, project);
    if (editedIds.length === 0) return { ok: true, value, change: null };
    const items = contentOf(tx, userId, editedIds);
    return { ok: true, value, change: { seq: bumpWorkChangeSeq(tx, userId), items, threads: [] } };
  });
