import { and, eq, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb } from "./db";
import type { Caller } from "./device";
import { workItems, workProjectItems, workProjects, workStoryEpics, workTaskParents } from "./schema/work";
import { jsonEach } from "./store";
import { epochOf, isoOf } from "./v2";
import { bumpWorkChangeSeq, resolveParty } from "./work";

type Project = components["schemas"]["Project"];
type ProjectLane = components["schemas"]["ProjectLane"];
type ProjectRow = typeof workProjects.$inferSelect;
type WorkChange = Omit<components["schemas"]["WorkChanged"], "event">;

type ProjectWrite<T> =
  | { ok: true; value: T; change?: WorkChange }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string };

const refuse = (status: 400 | 403 | 404 | 409, error: string) => ({ ok: false as const, status, error });

const projectView = ({ projectId, name, startsAt, endsAt, state, createdAt }: ProjectRow): Project => ({
  projectId,
  name,
  startsAt: isoOf(startsAt),
  endsAt: isoOf(endsAt),
  state,
  createdAt,
});

const lane = (project: ProjectRow, metTasks: number, allTasks: number): ProjectLane => ({
  project: projectView(project),
  rollup: { metTasks, allTasks },
  stalledCards: 0,
  openQuestions: 0,
  hiddenCards: 0,
});

// UNION gives the project's content set semantics even when a descendant is a direct member too.
const projectContent = (userId: string) => sql`
  content(project_id, item_id) AS (
    SELECT members.project_id, members.item_id
    FROM ${workProjectItems} AS members
    JOIN projects ON projects.project_id = members.project_id
    WHERE members.user_id = ${userId}
    UNION
    SELECT content.project_id, tasks.item_id
    FROM content JOIN ${workTaskParents} AS tasks ON tasks.parent_item_id = content.item_id
    WHERE tasks.user_id = ${userId}
    UNION
    SELECT content.project_id, stories.item_id
    FROM content JOIN ${workStoryEpics} AS stories ON stories.epic_item_id = content.item_id
    WHERE stories.user_id = ${userId}
  )
`;

const contentOf = (db: TenantDb, { userId, projectId }: ProjectRow) =>
  db.all<Pick<typeof workItems.$inferSelect, "itemId" | "kind" | "state">>(sql`
    WITH RECURSIVE projects(project_id) AS (VALUES (${projectId})), ${projectContent(userId)}
    SELECT items.item_id AS itemId, items.kind, items.state
    FROM content
    JOIN ${workItems} AS items ON items.user_id = ${userId} AND items.item_id = content.item_id
  `);

export const listProjects = (db: TenantDb, userId: string, state: Project["state"]) => ({
  projects: db
    .all<ProjectRow & ProjectLane["rollup"]>(sql`
      WITH RECURSIVE projects AS (
        SELECT * FROM ${workProjects} WHERE user_id = ${userId} AND state = ${state}
        ORDER BY created_at DESC, project_id LIMIT 100
      ), ${projectContent(userId)}
      SELECT projects.user_id AS userId, projects.project_id AS projectId, projects.name,
        projects.starts_at AS startsAt, projects.ends_at AS endsAt, projects.state, projects.created_at AS createdAt,
        COUNT(*) FILTER (WHERE items.kind = 'Task' AND items.state = 'DoneMet') AS metTasks,
        COUNT(*) FILTER (WHERE items.kind = 'Task') AS allTasks
      FROM projects
      LEFT JOIN content ON content.project_id = projects.project_id
      LEFT JOIN ${workItems} AS items ON items.user_id = ${userId} AND items.item_id = content.item_id
      GROUP BY projects.project_id
      ORDER BY projects.created_at DESC, projects.project_id
    `)
    .map((row) => lane(row, row.metTasks, row.allTasks)),
});

const projectKey = (userId: string, projectId: string) =>
  and(eq(workProjects.userId, userId), eq(workProjects.projectId, projectId));

const sessionRefusal = (action: string) => refuse(403, `only You or a chat agent may ${action} (W1–W4)`);

export const createProject = (
  db: TenantDb,
  caller: Caller,
  input: components["schemas"]["CreateProjectRequest"],
  now: number,
): ProjectWrite<Project> =>
  db.transaction((tx) => {
    if (resolveParty(tx, caller, input.sessionId).partyKind === "session") return sessionRefusal("create a project");
    const startsAt = epochOf(input.startsAt);
    const endsAt = epochOf(input.endsAt);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return refuse(400, "invalid project dates");
    if (endsAt < startsAt) return refuse(400, "project endsAt must be on or after startsAt");

    const { userId } = caller;
    const project = tx
      .insert(workProjects)
      .values({
        userId,
        projectId: sql`'prj_' || lower(hex(randomblob(16)))`,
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
): ProjectWrite<Project> =>
  db.transaction((tx) => {
    if (resolveParty(tx, caller, sessionId).partyKind === "session") return sessionRefusal("archive a project");
    const { userId } = caller;
    const key = projectKey(userId, projectId);
    const project = tx.select().from(workProjects).where(key).get();
    if (project === undefined) return refuse(404, `no project ${projectId}`);
    if (project.state === "Archived") return { ok: true, value: projectView(project) };

    const archived = tx.update(workProjects).set({ state: "Archived" }).where(key).returning().get();
    const items = contentOf(tx, archived).map((item) => item.itemId);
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
): ProjectWrite<ProjectLane> =>
  db.transaction((tx) => {
    if (resolveParty(tx, caller, sessionId).partyKind === "session") return sessionRefusal("edit project membership");
    const { userId } = caller;
    const project = tx.select().from(workProjects).where(projectKey(userId, projectId)).get();
    if (project === undefined) return refuse(404, `no project ${projectId}`);
    if (project.state === "Archived") return refuse(409, "project is archived");

    const before = contentOf(tx, project);
    const memberKey = and(eq(workProjectItems.userId, userId), eq(workProjectItems.projectId, projectId));
    let changed = false;
    if ("add" in edit) {
      const requested = new Set(edit.add);
      const ancestors = ancestryOf(tx, project, edit.add);
      const found = new Set(ancestors.map((row) => row.itemId));
      const missing = [...requested].find((itemId) => !found.has(itemId));
      if (missing !== undefined) return refuse(404, `no item ${missing}`);

      const covered = new Set(
        ancestors
          .filter((row) => row.direct || (row.itemId !== row.ancestorId && requested.has(row.ancestorId)))
          .map((row) => row.itemId),
      );
      const additions = [...requested].filter((itemId) => !covered.has(itemId));
      if (additions.length > 0) {
        const { direct } = tx.get<{ direct: number }>(
          sql`SELECT COUNT(*) AS direct FROM ${workProjectItems} WHERE ${memberKey}`,
        );
        if (direct + additions.length > 200) return refuse(409, "a project can have at most 200 direct members");
        tx.run(sql`
          INSERT INTO ${workProjectItems} (user_id, project_id, item_id)
          SELECT ${userId}, ${projectId}, value FROM json_each(${JSON.stringify(additions)})
        `);
        changed = true;
      }
    } else {
      const held = ancestryOf(tx, project, [edit.remove]).find((row) => row.direct);
      if (held === undefined) return refuse(404, `no project member ${edit.remove}`);
      if (held.ancestorId !== edit.remove) return refuse(409, `item is held through ancestor "${held.title}"`);
      tx.delete(workProjectItems)
        .where(and(memberKey, eq(workProjectItems.itemId, edit.remove)))
        .run();
      changed = true;
    }

    const after = changed ? contentOf(tx, project) : before;
    const tasks = after.filter((item) => item.kind === "Task");
    const value = lane(project, tasks.filter((item) => item.state === "DoneMet").length, tasks.length);
    if (!changed) return { ok: true, value };

    const oldIds = new Set(before.map((item) => item.itemId));
    const newIds = new Set(after.map((item) => item.itemId));
    const items = [
      ...[...oldIds].filter((itemId) => !newIds.has(itemId)),
      ...[...newIds].filter((itemId) => !oldIds.has(itemId)),
    ];
    // Removing a direct member can leave it inherited through another direct member.
    if ("remove" in edit && newIds.has(edit.remove)) items.push(edit.remove);
    return { ok: true, value, change: { seq: bumpWorkChangeSeq(tx, userId), items, threads: [] } };
  });
