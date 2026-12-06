import { and, desc, eq, getTableColumns, inArray, lte, max, ne, notExists, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { components } from "../typespec/generated/paths";
import { artifactReferenceState, getArtifact } from "./artifact-store";
import type { TenantDb, TenantTx } from "./db";
import { type Caller, sha256Hex } from "./device";
import { parseName, SESSION_TTL_MS } from "./model";
import { type Refusal, refusal } from "./refusal";
import { sessionHistory, sessions } from "./schema/tenant";
import {
  workBoardColumns,
  workChangeSeq,
  workDriverGrants,
  workDriverSeat,
  workEpicReviews,
  workForemen,
  workHarnessSignIns,
  workItemColumns,
  workItems,
  workOwners,
  workReferences,
  workReferenceTargets,
  workSessionBindings,
  workSessionCredentials,
  workStoryEpics,
  workTaskParents,
  workTimeline,
} from "./schema/work";
import { artifactBase } from "./shares";
import { type Cursor, encodeCursor, jsonEach } from "./store";
import { epochOf, isoOf } from "./v2";

type ResolvedParty =
  | { partyKind: "session"; partyId: string }
  | { partyKind: "you"; partyId: "" }
  | { partyKind: "chat_agent"; partyId: string };

const sessionCredential = ({ via, deviceId }: Caller) => {
  switch (via.kind) {
    case "dashboard":
      return undefined;
    case "device":
      return { viaKind: via.kind, credentialId: deviceId };
    case "connector":
      return { viaKind: via.kind, credentialId: via.signInId };
  }
};

export const tieSession = (tx: TenantTx, caller: Caller, sessionId: string): void => {
  const credential = sessionCredential(caller);
  if (credential === undefined) return;
  const { userId } = caller;
  const prior = tx
    .select({ sessionId: sessionHistory.sessionId })
    .from(sessionHistory)
    .where(and(eq(sessionHistory.userId, userId), eq(sessionHistory.sessionId, sessionId)))
    .get();
  if (prior === undefined)
    tx.insert(workSessionCredentials)
      .values({ userId, sessionId, ...credential })
      .run();
};

export const resolveParty = (tx: TenantTx, caller: Caller, sessionId?: string): ResolvedParty => {
  const { userId, via } = caller;
  const credential = sessionCredential(caller);
  if (sessionId !== undefined && credential !== undefined) {
    const tied = tx
      .select({ sessionId: workSessionCredentials.sessionId })
      .from(workSessionCredentials)
      .where(
        and(
          eq(workSessionCredentials.userId, userId),
          eq(workSessionCredentials.sessionId, sessionId),
          eq(workSessionCredentials.viaKind, credential.viaKind),
          eq(workSessionCredentials.credentialId, credential.credentialId),
        ),
      )
      .get();
    if (tied) return { partyKind: "session", partyId: tied.sessionId };
  }

  return via.kind === "connector"
    ? { partyKind: "chat_agent", partyId: via.clientId }
    : { partyKind: "you", partyId: "" };
};

export const checkDriver = (tx: TenantTx, caller: Caller, sessionId?: string): Refusal | null => {
  const seat = readDriverSeat(tx, caller.userId);
  const { via } = caller;
  if (sessionId === undefined) {
    if (via.kind === "dashboard" && seat === undefined) return null;
    if (
      via.kind === "connector" &&
      seat?.signInId === via.signInId &&
      eligibleDriverGrant(tx, caller.userId, via.signInId)
    )
      return null;
  }

  const holder = seat?.clientName ?? "You";
  return refusal(403, `Driver action: the Driver seat is held by ${holder}`);
};

export const bumpWorkChangeSeq = (tx: TenantTx, userId: string): number =>
  tx
    .insert(workChangeSeq)
    .values({ userId, seq: 1 })
    .onConflictDoUpdate({ target: workChangeSeq.userId, set: { seq: sql`${workChangeSeq.seq} + 1` } })
    .returning({ seq: workChangeSeq.seq })
    .get().seq;

const grantKey = (userId: string, signInId: string) =>
  and(eq(workDriverGrants.userId, userId), eq(workDriverGrants.signInId, signInId));

export const readDriverSeat = (tx: TenantDb | TenantTx, userId: string) =>
  tx
    .select({
      signInId: workDriverSeat.signInId,
      clientId: workDriverGrants.clientId,
      clientName: workDriverGrants.clientName,
      since: workDriverSeat.since,
    })
    .from(workDriverSeat)
    .innerJoin(
      workDriverGrants,
      and(eq(workDriverGrants.userId, workDriverSeat.userId), eq(workDriverGrants.signInId, workDriverSeat.signInId)),
    )
    .where(eq(workDriverSeat.userId, userId))
    .get();

export const eligibleDriverGrant = (tx: TenantTx, userId: string, signInId: string) =>
  tx
    .select({ clientId: workDriverGrants.clientId })
    .from(workDriverGrants)
    .where(
      and(
        grantKey(userId, signInId),
        notExists(
          tx
            .select()
            .from(workSessionCredentials)
            .where(
              and(
                eq(workSessionCredentials.userId, userId),
                eq(workSessionCredentials.viaKind, "connector"),
                eq(workSessionCredentials.credentialId, signInId),
              ),
            ),
        ),
        notExists(
          tx
            .select()
            .from(workHarnessSignIns)
            .where(and(eq(workHarnessSignIns.userId, userId), eq(workHarnessSignIns.signInId, signInId))),
        ),
      ),
    )
    .get();

export const removeDriverGrant = (tx: TenantTx, userId: string, signInId: string): number | undefined => {
  const removed = tx
    .delete(workDriverGrants)
    .where(grantKey(userId, signInId))
    .returning({
      signInId: workDriverGrants.signInId,
    })
    .get();
  if (removed === undefined) return undefined;
  tx.delete(workDriverSeat)
    .where(and(eq(workDriverSeat.userId, userId), eq(workDriverSeat.signInId, signInId)))
    .run();
  return bumpWorkChangeSeq(tx, userId);
};

export const recordHarnessEvidence = (
  tx: TenantTx,
  { userId, via }: Caller,
  sessionId: string | undefined,
): number | undefined => {
  if (sessionId === undefined || via.kind !== "connector") return undefined;
  tx.insert(workHarnessSignIns).values({ userId, signInId: via.signInId }).onConflictDoNothing().run();
  return removeDriverGrant(tx, userId, via.signInId);
};

type Item = components["schemas"]["Item"];
type ItemState = components["schemas"]["ItemState"];
type CreateItemRequest = components["schemas"]["CreateItemRequest"];
type ItemPatch = components["schemas"]["ItemPatch"];
type ItemTransition = components["schemas"]["ItemTransition"];
type ItemAssignment = components["schemas"]["ItemAssignment"];
type AssignItemRequest = components["schemas"]["AssignItemRequest"];
type Note = components["schemas"]["Note"];
type NoteCreate = components["schemas"]["NoteCreate"];
type Brief = components["schemas"]["Brief"];
type Reference = components["schemas"]["Reference"];
type ReferenceAdd = components["schemas"]["ReferenceAdd"];
type ReferencePick = ReferenceAdd["target"];
type ReferenceTarget = Reference["target"];
type ReferenceType = Reference["type"];
type ReferenceView = components["schemas"]["ReferenceView"];
type TargetState = ReferenceView["state"];
type KnownTargetState = Exclude<TargetState, { kind: "Unknown" }>;
type GitHubTarget = Extract<ReferenceTarget, { target: "Issue" | "PullRequest" }>;

type WorkChange = Omit<components["schemas"]["WorkChanged"], "event">;
export type WorkWrite<T> =
  | { ok: true; value: T; change: WorkChange | null }
  | Refusal
  | (Refusal & { change: WorkChange });

const withEvidence = (denied: Refusal, evidence: number | undefined) =>
  evidence === undefined ? denied : { ...denied, change: { seq: evidence, items: [], threads: [] } };

type ItemKey = { userId: string; itemId: string };

// UNION gives the project's content set semantics even when a descendant is a direct member too.
export const workContent = (userId: string, roots: SQL) => sql`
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

const forItem = (table: { userId: SQLiteColumn; itemId: SQLiteColumn }, key: ItemKey) =>
  and(eq(table.userId, key.userId), eq(table.itemId, key.itemId));

const readItem = (tx: TenantDb | TenantTx, key: ItemKey) =>
  tx
    .select({
      ...getTableColumns(workItems),
      parentItemId: workTaskParents.parentItemId,
      epicItemId: workStoryEpics.epicItemId,
      reviewAt: workEpicReviews.reviewAt,
      owner: { kind: workOwners.partyKind, id: workOwners.partyId },
      foremanId: workForemen.sessionId,
      foremanActivityAt: sessions.lastActivityAt,
    })
    .from(workItems)
    .leftJoin(workTaskParents, forItem(workTaskParents, key))
    .leftJoin(workStoryEpics, forItem(workStoryEpics, key))
    .leftJoin(workEpicReviews, forItem(workEpicReviews, key))
    .leftJoin(workOwners, forItem(workOwners, key))
    .leftJoin(workForemen, forItem(workForemen, key))
    .leftJoin(sessions, and(eq(sessions.userId, key.userId), eq(sessions.sessionId, workForemen.sessionId)))
    .where(forItem(workItems, key))
    .get();

export type ItemRow = NonNullable<ReturnType<typeof readItem>>;
type ItemRoles = Pick<ItemRow, "kind" | "owner" | "foremanId">;

const stateOf = ({ state, reason }: Pick<ItemRow, "state" | "reason">): ItemState =>
  state === "Blocked" || state === "DoneDropped" ? { state, reason } : { state };

const ownerParty = ({ kind, id }: NonNullable<ItemRow["owner"]>): components["schemas"]["AssignOwner"]["owner"] =>
  kind === "you" ? { kind: "You" } : { kind: "Session", sessionId: id };

export const workSessionIsLive = (lastActivityAt: number | null, now: number): boolean =>
  lastActivityAt !== null && lastActivityAt > now - SESSION_TTL_MS;

export const itemView = (row: ItemRow, now: number): Item => {
  const { itemId, kind, title, statement, itemVersion, createdAt, foremanId, foremanActivityAt } = row;
  const common = { itemId, title, itemVersion, createdAt, state: stateOf(row) };
  if (kind === "Story") {
    return {
      ...common,
      kind,
      outcome: statement,
      parent: row.epicItemId === null ? { kind: "None" } : { kind: "Epic", epicItemId: row.epicItemId },
      direction:
        foremanId === null
          ? { kind: "None" }
          : {
              kind: workSessionIsLive(foremanActivityAt, now) ? "Active" : "Inactive",
              sessionId: foremanId,
            },
    };
  }
  const owner: components["schemas"]["Ownership"] =
    row.owner === null ? { kind: "Unowned" } : { kind: "Owned", owner: ownerParty(row.owner) };
  if (kind === "Task") {
    if (row.parentItemId === null) throw new Error(`task ${itemId} has no parent`);
    return { ...common, kind, definitionOfDone: statement, parentItemId: row.parentItemId, owner };
  }
  if (row.reviewAt === null) throw new Error(`epic ${itemId} has no review date`);
  return { ...common, kind, endCondition: statement, reviewAt: isoOf(row.reviewAt), owner };
};

const ownsOrDirects = (item: ItemRoles | undefined, party: ResolvedParty): boolean =>
  item !== undefined &&
  (item.kind === "Story"
    ? party.partyKind === "session" && item.foremanId === party.partyId
    : item.owner?.kind === party.partyKind && item.owner.id === party.partyId);

export const workAncestry = (userId: string, itemIds: string[]) => sql`
  ancestors(item_id, ancestor_id, depth) AS (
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
`;

const ancestorsOf = (tx: TenantTx, { userId, itemId }: ItemKey) =>
  tx
    .all<
      Pick<ItemRow, "itemId" | "kind" | "title" | "statement" | "foremanId"> & {
        ownerKind: NonNullable<ItemRow["owner"]>["kind"] | null;
        ownerId: string | null;
      }
    >(sql`
      WITH RECURSIVE ${workAncestry(userId, [itemId])}
      SELECT items.item_id AS itemId, items.kind, items.title, items.statement,
        owners.party_kind AS ownerKind, owners.party_id AS ownerId, foremen.session_id AS foremanId
      FROM ancestors
      JOIN ${workItems} AS items ON items.user_id = ${userId} AND items.item_id = ancestors.ancestor_id
      LEFT JOIN ${workOwners} AS owners ON owners.user_id = ${userId} AND owners.item_id = items.item_id
      LEFT JOIN ${workForemen} AS foremen ON foremen.user_id = ${userId} AND foremen.item_id = items.item_id
      WHERE ancestors.depth > 0
      ORDER BY ancestors.depth
    `)
    .map(({ ownerKind, ownerId, ...row }) => ({
      ...row,
      owner: ownerKind === null || ownerId === null ? null : { kind: ownerKind, id: ownerId },
    }));

const setTaskParent = (tx: TenantTx, key: ItemKey, parentItemId: string): void => {
  tx.insert(workTaskParents)
    .values({ ...key, parentItemId })
    .onConflictDoUpdate({ target: [workTaskParents.userId, workTaskParents.itemId], set: { parentItemId } })
    .run();
};

const setStoryParent = (tx: TenantTx, key: ItemKey, epicItemId: string | null): void => {
  if (epicItemId === null) {
    tx.delete(workStoryEpics).where(forItem(workStoryEpics, key)).run();
    return;
  }
  tx.insert(workStoryEpics)
    .values({ ...key, epicItemId })
    .onConflictDoUpdate({ target: [workStoryEpics.userId, workStoryEpics.itemId], set: { epicItemId } })
    .run();
};

type Actor = { party: ResolvedParty; asDriver: boolean; sessionId?: string };
type Edit = Pick<components["schemas"]["EditEntry"], "field" | "oldValue" | "newValue">;
type Transition = Pick<components["schemas"]["TransitionEntry"], "from" | "to">;
type Assignment = Pick<components["schemas"]["AssignmentEntry"], "from" | "to">;
type Binding = Pick<components["schemas"]["BindEntry"], "sessionId" | "became">;
type TimelineWrite =
  | { entry: "Edit"; detail: Edit }
  | { entry: "Transition"; detail: Transition }
  | { entry: "Assignment"; detail: Assignment }
  | { entry: "Note"; kind: Note["kind"]; text: string }
  | { entry: "Bind"; detail: Binding }
  | { entry: "Reference"; detail: { change: "Added" | "Removed"; reference: Reference } };

const appendTimeline = (tx: TenantTx, key: ItemKey, actor: Actor, at: number, entries: TimelineWrite[]): number => {
  const sessionLabel = actor.party.partyKind === "session" ? undefined : actor.sessionId;
  const seq =
    tx
      .select({ seq: max(workTimeline.seq) })
      .from(workTimeline)
      .where(forItem(workTimeline, key))
      .get()?.seq ?? 0;
  tx.insert(workTimeline)
    .values(
      entries.map((entry, index) => ({
        ...key,
        seq: seq + index + 1,
        entry: entry.entry,
        kind: entry.entry === "Note" ? entry.kind : "",
        text: entry.entry === "Note" ? entry.text : "",
        actorKind: actor.party.partyKind,
        actorId: actor.party.partyId,
        asDriver: actor.asDriver,
        detail: JSON.stringify(entry.entry === "Note" ? { sessionLabel } : { ...entry.detail, sessionLabel }),
        at,
      })),
    )
    .run();
  return seq + entries.length;
};

const writtenItem = (tx: TenantTx, key: ItemKey, now: number): WorkWrite<Item> => {
  const row = readItem(tx, key);
  if (row === undefined) throw new Error(`item ${key.itemId} vanished inside its write`);
  return {
    ok: true,
    value: itemView(row, now),
    change: { seq: bumpWorkChangeSeq(tx, key.userId), items: [key.itemId], threads: [] },
  };
};

export const newId = (prefix: string): string => {
  let id = prefix;
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) id += byte.toString(16).padStart(2, "0");
  return id;
};

const done = (item: ItemRow): boolean => item.state === "DoneMet" || item.state === "DoneDropped";

export const settleBinding = (
  tx: TenantTx,
  { userId }: Caller,
  sessionId: string,
  spineItem: string,
  now: number,
): string | undefined => {
  const settled = tx
    .select({ sessionId: workSessionBindings.sessionId })
    .from(workSessionBindings)
    .where(and(eq(workSessionBindings.userId, userId), eq(workSessionBindings.sessionId, sessionId)))
    .get();
  if (settled !== undefined) return;

  const itemId = spineItem.slice(spineItem.lastIndexOf("/") + 1);
  const key = { userId, itemId };
  const item = readItem(tx, key);
  let outcome: (typeof workSessionBindings.$inferInsert)["outcome"] = "Bound";
  if (item === undefined) {
    outcome = "Unknown";
  } else if (done(item)) {
    outcome = "Done";
  } else if (item.state === "Open") {
    if (item.kind === "Story" && item.foremanId === null) {
      outcome = "Foreman";
      tx.insert(workForemen)
        .values({ ...key, sessionId })
        .run();
    } else if (item.kind !== "Story" && item.owner === null) {
      outcome = "Owner";
      tx.insert(workOwners)
        .values({ ...key, partyKind: "session", partyId: sessionId })
        .run();
    }
  }

  tx.insert(workSessionBindings)
    .values({ ...key, sessionId, outcome, boundAt: now })
    .run();
  if (outcome === "Unknown" || outcome === "Done") return;

  tx.update(workItems)
    .set({ itemVersion: sql`${workItems.itemVersion} + 1`, lastMovementAt: now })
    .where(forItem(workItems, key))
    .run();
  appendTimeline(tx, key, { party: { partyKind: "session", partyId: sessionId }, asDriver: false }, now, [
    { entry: "Bind", detail: { sessionId, became: outcome } },
  ]);
  return itemId;
};

type ItemActorRule = {
  allows: (item: ItemRoles, parent: ItemRoles | undefined, party: ResolvedParty) => boolean;
  s5: Record<Item["kind"], string>;
  checkKind?: (kind: Item["kind"]) => Refusal | null;
};

const assignmentS5 = {
  Task: "only the task's owner, its parent's owner or foreman, or the Driver assigns its owner (S5)",
  Epic: "only the epic's owner or the Driver assigns its owner (S5)",
  Story: "only the Driver assigns a story's foreman (S5)",
};

const assignmentRule = (assignment: ItemAssignment): ItemActorRule => ({
  allows: (item, parent, party) =>
    item.kind !== "Story" && (ownsOrDirects(item, party) || (item.kind === "Task" && ownsOrDirects(parent, party))),
  s5: assignmentS5,
  checkKind: (kind) =>
    (assignment.kind === "Foreman") === (kind === "Story")
      ? null
      : refusal(400, "a story takes a foreman and a task or epic takes an owner (S2)"),
});

const checkItemRule = (
  tx: TenantTx,
  caller: Caller,
  actor: Actor,
  kind: Item["kind"],
  rule?: ItemActorRule,
): Refusal | null => {
  const wrongKind = rule?.checkKind?.(kind);
  if (wrongKind) return wrongKind;
  if (!actor.asDriver) return null;
  const denied = checkDriver(tx, caller, actor.sessionId);
  return denied && rule ? refusal(denied.status, `${denied.error}; ${rule.s5[kind]}`) : denied;
};

const assign = (
  tx: TenantTx,
  key: ItemKey,
  item: ItemRoles,
  actor: Actor,
  assignment: ItemAssignment,
  now: number,
): void => {
  let from: ItemAssignment | null;
  if (assignment.kind === "Foreman") {
    from = item.foremanId === null ? null : { kind: "Foreman", sessionId: item.foremanId };
    const { sessionId } = assignment;
    tx.insert(workForemen)
      .values({ ...key, sessionId })
      .onConflictDoUpdate({ target: [workForemen.userId, workForemen.itemId], set: { sessionId } })
      .run();
  } else {
    from = item.owner === null ? null : { kind: "Owner", owner: ownerParty(item.owner) };
    const { owner } = assignment;
    const assigned =
      owner.kind === "You"
        ? ({ partyKind: "you", partyId: "" } as const)
        : ({ partyKind: "session", partyId: owner.sessionId } as const);
    tx.insert(workOwners)
      .values({ ...key, ...assigned })
      .onConflictDoUpdate({ target: [workOwners.userId, workOwners.itemId], set: assigned })
      .run();
  }
  appendTimeline(tx, key, actor, now, [{ entry: "Assignment", detail: { from, to: assignment } }]);
};

const editableItem = (
  tx: TenantTx,
  caller: Caller,
  key: ItemKey,
  sessionId?: string,
  { rule, allowDone = false }: { rule?: ItemActorRule; allowDone?: boolean } = {},
) => {
  const item = readItem(tx, key);
  if (item === undefined) return refusal(404, `no item ${key.itemId}`);
  if (!allowDone && done(item)) return refusal(409, "item is done (S7)");
  const party = resolveParty(tx, caller, sessionId);
  const parent =
    rule && item.kind === "Task" && item.parentItemId !== null
      ? readItem(tx, { ...key, itemId: item.parentItemId })
      : undefined;
  const asDriver = !(rule?.allows(item, parent, party) ?? ownsOrDirects(item, party));
  const actor = { party, asDriver, sessionId };
  const denied = checkItemRule(tx, caller, actor, item.kind, rule);
  return denied === null ? ({ ok: true, item, actor } as const) : denied;
};

export const createItem = (db: TenantDb, caller: Caller, input: CreateItemRequest, now: number): WorkWrite<Item> =>
  db.transaction((tx): WorkWrite<Item> => {
    const { item, assignment, sessionId } = input;
    const { kind } = item;
    const { userId } = caller;
    const statement = kind === "Task" ? item.definitionOfDone : kind === "Story" ? item.outcome : item.endCondition;
    const parentId =
      kind === "Task"
        ? item.parentItemId
        : kind === "Story" && item.parent.kind === "Epic"
          ? item.parent.epicItemId
          : null;
    const parent = parentId === null ? undefined : readItem(tx, { userId, itemId: parentId });
    if (kind === "Task" && parent?.kind !== "Story" && parent?.kind !== "Epic") {
      return refusal(400, "a task's parent must be a story or an epic (S1)");
    }
    if (kind === "Story" && parentId !== null && parent?.kind !== "Epic") {
      return refusal(400, "a story's parent must be an epic or absent (S1)");
    }

    const reviewAt = kind === "Epic" ? epochOf(item.reviewAt) : null;
    if (reviewAt !== null && !(reviewAt > now)) {
      return refusal(400, "reviewAt must be in the future (K10)");
    }

    const party = resolveParty(tx, caller, sessionId);
    const parentAuthority = ownsOrDirects(parent, party);
    if (party.partyKind === "session" && (kind === "Epic" || !parentAuthority)) {
      const rule =
        kind === "Epic"
          ? "only You or a chat agent creates an epic"
          : kind === "Story"
            ? "a session creates a story only under an epic it owns"
            : "a session creates a task only under an item it owns or directs";
      return refusal(403, rule);
    }

    const roles = { kind, owner: null, foremanId: null };
    const rule = assignment === undefined ? undefined : assignmentRule(assignment);
    const assignmentActor = { party, asDriver: rule !== undefined && !rule.allows(roles, parent, party), sessionId };
    if (rule) {
      const refused = checkItemRule(tx, caller, assignmentActor, kind, rule);
      if (refused) return refused;
    }

    const key = { userId, itemId: newId("itm_") };
    tx.insert(workItems)
      .values({
        ...key,
        kind,
        title: item.title,
        statement,
        state: "Open",
        reason: "",
        itemVersion: 1,
        lastMovementAt: now,
        createdAt: now,
      })
      .run();
    if (kind === "Task") setTaskParent(tx, key, item.parentItemId);
    if (kind === "Story" && parentId !== null) setStoryParent(tx, key, parentId);
    if (reviewAt !== null)
      tx.insert(workEpicReviews)
        .values({ ...key, reviewAt })
        .run();

    const actor = { party, asDriver: false, sessionId };
    appendTimeline(tx, key, actor, now, [
      { entry: "Edit", detail: { field: "title", oldValue: null, newValue: item.title } },
    ]);
    if (assignment !== undefined) assign(tx, key, roles, assignmentActor, assignment, now);
    return writtenItem(tx, key, now);
  });

export const assignItem = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  input: AssignItemRequest,
  now: number,
): WorkWrite<Item> =>
  db.transaction((tx): WorkWrite<Item> => {
    const key = { userId: caller.userId, itemId };
    const { assignment, sessionId } = input;
    const editable = editableItem(tx, caller, key, sessionId, { rule: assignmentRule(assignment) });
    if (!editable.ok) return editable;
    const { item, actor } = editable;
    assign(tx, key, item, actor, assignment, now);
    tx.update(workItems)
      .set({ itemVersion: item.itemVersion + 1, lastMovementAt: now })
      .where(forItem(workItems, key))
      .run();
    return writtenItem(tx, key, now);
  });

export const patchItem = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  patch: ItemPatch,
  now: number,
): WorkWrite<Item> =>
  db.transaction((tx): WorkWrite<Item> => {
    const key = { userId: caller.userId, itemId };
    const editable = editableItem(tx, caller, key, patch.sessionId);
    if (!editable.ok) return editable;
    const { item, actor } = editable;
    if (patch.kind !== item.kind) return refusal(400, `patch kind must be ${item.kind} (K10)`);
    if (patch.itemVersion !== item.itemVersion) {
      return refusal(409, `stale itemVersion: current version is ${item.itemVersion} (K10)`);
    }

    const edits: TimelineWrite[] = [];
    const edit = (field: string, oldValue: string | null, newValue: string | null): void => {
      if (oldValue !== newValue) edits.push({ entry: "Edit", detail: { field, oldValue, newValue } });
    };
    const { kind } = patch;
    const statement = kind === "Task" ? patch.definitionOfDone : kind === "Story" ? patch.outcome : patch.endCondition;
    if (patch.title !== undefined) edit("title", item.title, patch.title);
    if (statement !== undefined) {
      edit(
        kind === "Task" ? "definitionOfDone" : kind === "Story" ? "outcome" : "endCondition",
        item.statement,
        statement,
      );
    }

    if (kind === "Task" && patch.parentItemId !== undefined) {
      const parent = readItem(tx, { ...key, itemId: patch.parentItemId });
      if (parent?.kind !== "Story" && parent?.kind !== "Epic") {
        return refusal(400, "a task's parent must be a story or an epic (S1)");
      }
      edit("parentItemId", item.parentItemId, patch.parentItemId);
      if (item.parentItemId !== patch.parentItemId) setTaskParent(tx, key, patch.parentItemId);
    }
    if (kind === "Story" && patch.parent !== undefined) {
      const epicId = patch.parent.kind === "Epic" ? patch.parent.epicItemId : null;
      if (epicId !== null && readItem(tx, { ...key, itemId: epicId })?.kind !== "Epic") {
        return refusal(400, "a story's parent must be an epic or absent (S1)");
      }
      edit("parent", item.epicItemId, epicId);
      if (item.epicItemId !== epicId) setStoryParent(tx, key, epicId);
    }
    if (kind === "Epic" && patch.reviewAt !== undefined) {
      const reviewAt = epochOf(patch.reviewAt);
      if (!(reviewAt > now)) return refusal(400, "reviewAt must be in the future (K10)");
      edit("reviewAt", item.reviewAt === null ? null : isoOf(item.reviewAt), isoOf(reviewAt));
      if (item.reviewAt !== reviewAt)
        tx.update(workEpicReviews).set({ reviewAt }).where(forItem(workEpicReviews, key)).run();
    }

    if (edits.length === 0) return { ok: true, value: itemView(item, now), change: null };
    tx.update(workItems)
      .set({ title: patch.title, statement, itemVersion: item.itemVersion + 1, lastMovementAt: now })
      .where(forItem(workItems, key))
      .run();
    appendTimeline(tx, key, actor, now, edits);
    return writtenItem(tx, key, now);
  });

const transitions: Partial<Record<ItemState["state"], readonly ItemTransition["to"][]>> = {
  Open: ["Blocked", "DoneMet", "DoneDropped"],
  Blocked: ["Open", "DoneDropped"],
};

const applyTransition = (
  tx: TenantTx,
  key: ItemKey,
  item: ItemRow,
  actor: Actor,
  transition: ItemTransition,
  now: number,
): Refusal | undefined => {
  const { to } = transition;
  if (!transitions[item.state]?.includes(to)) {
    return refusal(409, `cannot transition from ${item.state} to ${to} (K11)`);
  }
  const reason = "reason" in transition ? transition.reason : "";
  tx.update(workItems)
    .set({ state: to, reason, itemVersion: item.itemVersion + 1, lastMovementAt: now })
    .where(forItem(workItems, key))
    .run();
  appendTimeline(tx, key, actor, now, [
    { entry: "Transition", detail: { from: stateOf(item), to: stateOf({ state: to, reason }) } },
  ]);
};

export const transitionItem = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  transition: ItemTransition,
  now: number,
): WorkWrite<Item> =>
  db.transaction((tx): WorkWrite<Item> => {
    const key = { userId: caller.userId, itemId };
    const editable = editableItem(tx, caller, key, transition.sessionId);
    if (!editable.ok) return editable;
    const refused = applyTransition(tx, key, editable.item, editable.actor, transition, now);
    if (refused) return refused;
    if (transition.to === "DoneMet" || transition.to === "DoneDropped") {
      tx.delete(workItemColumns).where(forItem(workItemColumns, key)).run();
    }
    return writtenItem(tx, key, now);
  });

type BoardColumn = components["schemas"]["BoardColumn"];
type BoardColumns = components["schemas"]["BoardColumns"];
type ColumnEdit =
  | ({ kind: "create" } & components["schemas"]["ColumnCreate"])
  | ({ kind: "rename"; columnId: string } & components["schemas"]["ColumnRename"])
  | ({ kind: "reorder" } & components["schemas"]["ColumnOrder"])
  | ({ kind: "hide"; columnId: string } & components["schemas"]["ColumnVisibility"]);

const defaultColumns: readonly BoardColumn[] = [
  { columnId: "todo", name: "To do", holds: "Open", hidden: false },
  { columnId: "planned", name: "Planned", holds: "Open", hidden: false },
  { columnId: "in-progress", name: "In progress", holds: "Open", hidden: false },
  { columnId: "review", name: "Review", holds: "Open", hidden: false },
  { columnId: "done", name: "Done", holds: "Done", hidden: false },
];

export const listBoardColumns = (db: TenantDb | TenantTx, userId: string): BoardColumns => {
  const { columnId, name, holds, hidden, position } = workBoardColumns;
  const columns = db
    .select({ columnId, name, holds, hidden })
    .from(workBoardColumns)
    .where(eq(workBoardColumns.userId, userId))
    .orderBy(position)
    .all();
  return { columns: columns.length ? columns : [...defaultColumns] };
};

export const itemColumn = (userId: string, itemId: SQL, state: SQL, columns: readonly BoardColumn[]) => {
  const holds = sql`CASE WHEN ${state} IN ('DoneMet', 'DoneDropped') THEN 'Done' ELSE 'Open' END`;
  const open = columns.find((column) => column.holds === "Open" && !column.hidden);
  const done = columns.find((column) => column.holds === "Done" && !column.hidden);
  if (open === undefined || done === undefined) throw new Error("each column class needs a visible column");
  return {
    join: sql`
      LEFT JOIN work_item_columns placement ON placement.user_id = ${userId} AND placement.item_id = ${itemId}
      LEFT JOIN json_each(${JSON.stringify(columns)}) placed_column
        ON placed_column.value ->> 'columnId' = placement.column_id AND placed_column.value ->> 'holds' = ${holds}
    `,
    id: sql`COALESCE(placed_column.value ->> 'columnId', CASE ${holds} WHEN 'Done' THEN ${done.columnId} ELSE ${open.columnId} END)`,
    hidden: sql`placed_column.value ->> 'hidden' = 1`,
  };
};

export const editBoardColumns = (
  db: TenantDb,
  caller: Caller,
  edit: ColumnEdit,
  now: number,
): WorkWrite<BoardColumn | BoardColumns> =>
  db.transaction((tx): WorkWrite<BoardColumn | BoardColumns> => {
    const refused = checkDriver(tx, caller, edit.sessionId);
    if (refused) return refused;
    const { userId } = caller;
    let { columns } = listBoardColumns(tx, userId);
    const byId = new Map(columns.map((column) => [column.columnId, column]));
    const unknownColumn = (columnId: string) => refusal(404, `no column ${columnId}`);

    let column: BoardColumn | undefined;
    if (edit.kind === "create") {
      const afterIndex = edit.after === undefined ? -1 : columns.findIndex((column) => column.columnId === edit.after);
      if (edit.after !== undefined && afterIndex === -1) return unknownColumn(edit.after);
      if (columns.length >= 12) return refusal(409, "a board may have at most 12 columns (F4)");
      column = { columnId: newId("col_"), name: edit.name, holds: edit.holds, hidden: false };
      columns.splice(afterIndex + 1, 0, column);
    } else if (edit.kind === "reorder") {
      const { columnIds } = edit;
      if (columnIds.length !== columns.length || new Set(columnIds).size !== columns.length) {
        return refusal(400, "columnIds must list every column exactly once (K35)");
      }
      const ordered: BoardColumn[] = [];
      for (const columnId of columnIds) {
        const found = byId.get(columnId);
        if (found === undefined) return unknownColumn(columnId);
        ordered.push(found);
      }
      columns = ordered;
    } else {
      const current = byId.get(edit.columnId);
      if (current === undefined) return unknownColumn(edit.columnId);
      column = edit.kind === "rename" ? { ...current, name: edit.name } : { ...current, hidden: edit.hidden };
      columns[columns.indexOf(current)] = column;
      if (!columns.some(({ holds, hidden }) => holds === current.holds && !hidden)) {
        return refusal(409, `cannot hide the last visible ${current.holds} column (F4)`);
      }
    }

    const changed = column;
    if (changed && columns.some((other) => other.columnId !== changed.columnId && other.name === changed.name)) {
      return refusal(409, `column name "${changed.name}" is already in use (F4)`);
    }
    tx.insert(workBoardColumns)
      .values(columns.map((value, position) => ({ ...value, userId, position, createdAt: now })))
      .onConflictDoUpdate({
        target: [workBoardColumns.userId, workBoardColumns.columnId],
        set: { name: sql`excluded.name`, position: sql`excluded.position`, hidden: sql`excluded.hidden` },
      })
      .run();
    return {
      ok: true,
      value: column ?? { columns },
      change: { seq: bumpWorkChangeSeq(tx, userId), items: [], threads: [] },
    };
  });

export const placeItem = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  input: components["schemas"]["ItemPlacement"],
  now: number,
): WorkWrite<Item> =>
  db.transaction((tx): WorkWrite<Item> => {
    const key = { userId: caller.userId, itemId };
    const editable = editableItem(tx, caller, key, input.sessionId, { allowDone: true });
    if (!editable.ok) return editable;
    const { item, actor } = editable;
    if (input.itemVersion !== item.itemVersion) {
      return refusal(409, `stale itemVersion: current version is ${item.itemVersion} (K10)`);
    }

    const { columns } = listBoardColumns(tx, key.userId);
    const { columnId } = input;
    const target = columns.find((column) => column.columnId === columnId);
    if (target === undefined) return refusal(404, `no column ${columnId}`);
    if (target.hidden) return refusal(409, "cannot place an item in a hidden column (F6)");
    if (target.holds === "Open" && done(item)) {
      return refusal(409, "item is done (S7)");
    }

    if (target.holds === "Done" && !done(item)) {
      const refused = applyTransition(tx, key, item, actor, { to: "DoneMet" }, now);
      if (refused) return refused;
    } else {
      const column = itemColumn(key.userId, sql`items.item_id`, sql`items.state`, columns);
      const { columnId: oldValue } = tx.get<{ columnId: string }>(sql`
        SELECT ${column.id} AS columnId FROM work_items items
        ${column.join}
        WHERE items.user_id = ${key.userId} AND items.item_id = ${itemId}
      `);
      if (oldValue === columnId) return { ok: true, value: itemView(item, now), change: null };
      tx.update(workItems)
        .set({ itemVersion: item.itemVersion + 1, lastMovementAt: now })
        .where(forItem(workItems, key))
        .run();
      appendTimeline(tx, key, actor, now, [
        { entry: "Edit", detail: { field: "column", oldValue, newValue: columnId } },
      ]);
    }

    tx.insert(workItemColumns)
      .values({ ...key, columnId })
      .onConflictDoUpdate({ target: [workItemColumns.userId, workItemColumns.itemId], set: { columnId } })
      .run();
    return writtenItem(tx, key, now);
  });

type StoredNote = Omit<Note, "author"> & { author: ResolvedParty };

export const appendNote = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  { kind, text, sessionId }: NoteCreate,
  now: number,
): WorkWrite<StoredNote> =>
  db.transaction((tx): WorkWrite<StoredNote> => {
    const { userId } = caller;
    const key = { userId, itemId };
    const evidence = recordHarnessEvidence(tx, caller, sessionId);
    const item = readItem(tx, key);
    if (item === undefined) return withEvidence(refusal(404, `no item ${itemId}`), evidence);

    const party = resolveParty(tx, caller, sessionId);
    const driverChoice = kind === "Choice" && item.owner?.kind === "you";
    if (kind === "Choice" && !driverChoice && !ownsOrDirects(item, party)) {
      return withEvidence(refusal(403, "only the item's owner or foreman writes Choice notes (N3)"), evidence);
    }
    const sessionLed = item.kind === "Story" ? item.foremanId !== null : item.owner?.kind === "session";
    const ancestorAuthority =
      kind === "Supervisor" &&
      (sessionLed || party.partyKind === "session") &&
      ancestorsOf(tx, key).some((ancestor) => ownsOrDirects(ancestor, party));
    if (kind === "Supervisor" && !ancestorAuthority && !sessionLed && party.partyKind === "session") {
      return withEvidence(
        refusal(403, "only You, a chat agent, or an ancestor's owner or foreman writes Supervisor notes (N3)"),
        evidence,
      );
    }
    const asDriver = kind === "Decision" || driverChoice || (kind === "Supervisor" && sessionLed && !ancestorAuthority);
    if (asDriver) {
      const denied = checkDriver(tx, caller, sessionId);
      if (denied !== null) return withEvidence(denied, evidence);
    }
    const seq = appendTimeline(tx, key, { party, asDriver, sessionId }, now, [{ entry: "Note", kind, text }]);
    return {
      ok: true,
      value: { itemId, seq, kind, text, author: party, asDriver, createdAt: now },
      change: { seq: evidence ?? bumpWorkChangeSeq(tx, userId), items: [itemId], threads: [] },
    };
  });

const TIMELINE_PAGE_SIZE = 50;
type TimelineFilter = {
  entry?: components["schemas"]["TimelineEntryKind"];
  kind?: Note["kind"];
};

export const listTimeline = (
  db: TenantDb,
  userId: string,
  itemId: string,
  { entry, kind }: TimelineFilter,
  [at]: Cursor,
) => {
  const key = { userId, itemId };
  if (db.select({ itemId: workItems.itemId }).from(workItems).where(forItem(workItems, key)).get() === undefined)
    return undefined;
  const rows = db
    .select()
    .from(workTimeline)
    .where(
      and(
        forItem(workTimeline, key),
        entry === undefined ? undefined : eq(workTimeline.entry, entry),
        kind === undefined ? undefined : and(eq(workTimeline.entry, "Note"), eq(workTimeline.kind, kind)),
        sql`${workTimeline.seq} < ${at}`,
      ),
    )
    .orderBy(desc(workTimeline.seq))
    .limit(TIMELINE_PAGE_SIZE + 1)
    .all();
  const entries = rows.slice(0, TIMELINE_PAGE_SIZE);
  const last = entries.at(-1);
  const nextCursor = rows.length > TIMELINE_PAGE_SIZE && last ? encodeCursor(last.seq, itemId) : "";
  return { entries, nextCursor };
};

const BRIEF_LIMIT = 32_768;
const utf8 = new TextEncoder();
const bytes = (text: string): number => utf8.encode(text).byteLength;
const noteMarkdown = (kind: string, text: string): string => `**${kind}**\n\n${text}\n\n`;
const omittedNotice = (count: number): string => (count === 0 ? "" : `Choice notes omitted: ${count}.\n\n`);

const reviewLabel = ({ state, review }: components["schemas"]["PullRequestState"]): string =>
  state === "Open" && review !== "None" ? review : state;

const targetLabel = (state: TargetState): string => {
  switch (state.kind) {
    case "Unknown":
      return state.lastKnown === undefined ? "Unknown" : `Unknown (last known: ${targetLabel(state.lastKnown)})`;
    case "PullRequest":
      return reviewLabel(state);
    case "Issue":
      return state.state;
    case "Item":
      return "reason" in state.state ? `${state.state.state} (${state.state.reason})` : state.state.state;
    case "Artifact":
      return `version ${state.version}, ${state.openComments} open comments`;
    case "File":
      return "File";
  }
};

const briefReferences = (links: readonly ReferenceView[]): string =>
  links.length === 0
    ? ""
    : `References\n\n${links
        .map(({ reference, state }) => {
          const uri = reference.target.uri.replace(/[<>\s]/g, (char) => encodeURIComponent(char));
          const read = "readAt" in state && state.readAt !== 0 ? ` (read ${isoOf(state.readAt)})` : "";
          return `- ${reference.type}: <${uri}> — ${targetLabel(state)}${read}\n`;
        })
        .join("")}\n`;

export const referenceRollup = (links: readonly ReferenceView[], itemState: ItemState["state"]) => {
  const done = itemState === "DoneMet" || itemState === "DoneDropped";
  let total = 0;
  let implemented = 0;
  let blocks = 0;
  const reviews: string[] = [];
  for (const { reference, state } of links) {
    switch (reference.type) {
      case "Implements":
        total++;
        if (
          (state.kind === "Issue" && state.state === "Completed") ||
          (state.kind === "PullRequest" && state.state === "Merged") ||
          (state.kind === "Item" && state.state.state === "DoneMet")
        )
          implemented++;
        break;
      case "Blocks":
        if (
          !done &&
          (state.kind === "Unknown" ||
            (state.kind === "Issue" && state.state === "Open") ||
            (state.kind === "PullRequest" && (state.state === "Open" || state.state === "Draft")) ||
            (state.kind === "Item" && (state.state.state === "Open" || state.state.state === "Blocked")))
        )
          blocks++;
        break;
      case "Reviews":
        reviews.push(targetLabel(state));
        break;
    }
  }
  return {
    implements:
      total === 0 ? undefined : { total, implemented, readyToClose: itemState === "Open" && total === implemented },
    blocks,
    review: reviews.length === 0 ? undefined : reviews.join(", "),
  };
};

export const buildBrief = async (db: TenantDb, userId: string, itemId: string, now: number) => {
  const key = { userId, itemId };
  const row = readItem(db, key);
  if (row === undefined) return { ok: false, status: 404, error: `no item ${itemId}` } as const;
  const links = (await resolveTargets(db, userId, [itemId], now)).get(itemId) ?? [];

  return db.transaction((tx): { ok: true; value: Brief } | { ok: false; status: 413; error: string } => {
    const item = itemView(row, now);
    const state = "reason" in item.state ? `${item.state.state} (${item.state.reason})` : item.state.state;
    const assignment =
      item.kind === "Story"
        ? `Foreman: ${item.direction.kind === "None" ? "None" : `${item.direction.sessionId} (${item.direction.kind})`}`
        : `Owner: ${item.owner.kind === "Unowned" ? "Unowned" : item.owner.owner.kind === "You" ? "You" : item.owner.owner.sessionId}`;
    const sections = [
      {
        id: itemId,
        heading: `# ${row.kind}: ${row.title}\n\n${row.statement}\n\nState: ${state}\n\n${assignment}\n\n${briefReferences(links)}`,
      },
      ...ancestorsOf(tx, key).map((ancestor) => ({
        id: ancestor.itemId,
        heading: `## ${ancestor.kind}: ${ancestor.title}\n\n${ancestor.statement}\n\n`,
      })),
    ];
    const choices = and(forItem(workTimeline, key), eq(workTimeline.entry, "Note"), eq(workTimeline.kind, "Choice"));
    const required = and(
      eq(workTimeline.userId, userId),
      inArray(
        workTimeline.itemId,
        sections.map(({ id }) => id),
      ),
      eq(workTimeline.entry, "Note"),
      ne(workTimeline.kind, "Choice"),
    );
    // SQLite counts bytes on a BLOB, so this also handles multibyte text and embedded NULs.
    const noteBytes = sql<number>`length(cast(${workTimeline.kind} as blob)) + length(cast(${workTimeline.text} as blob)) + ${bytes(noteMarkdown("", ""))}`;
    const totalChoices =
      tx.select({ count: sql<number>`count(*)` }).from(workTimeline).where(choices).get()?.count ?? 0;
    const requiredSize =
      sections.reduce((total, { heading }) => total + bytes(heading), 0) +
      bytes(omittedNotice(totalChoices)) +
      (tx
        .select({ size: sql<number>`coalesce(sum(${noteBytes}), 0)` })
        .from(workTimeline)
        .where(required)
        .get()?.size ?? 0);
    if (requiredSize > BRIEF_LIMIT) {
      return { ok: false, status: 413, error: `brief is ${requiredSize} bytes; the limit is ${BRIEF_LIMIT} bytes` };
    }
    // Reserve room for the largest omission notice, then keep the newest Choice notes that fit.
    const newest = tx
      .select({
        seq: workTimeline.seq,
        total: sql<number>`sum(${noteBytes}) over (order by ${workTimeline.seq} desc)`.as("total"),
      })
      .from(workTimeline)
      .where(choices)
      .as("newest");
    const kept = tx
      .select({ seq: newest.seq })
      .from(newest)
      .where(sql`${newest.total} <= ${BRIEF_LIMIT - requiredSize}`);
    const included = tx
      .select({
        itemId: workTimeline.itemId,
        kind: workTimeline.kind,
        text: workTimeline.text,
      })
      .from(workTimeline)
      .where(or(required, and(choices, inArray(workTimeline.seq, kept))))
      .orderBy(workTimeline.seq)
      .all();
    const omittedChoiceNotes = totalChoices - included.filter(({ kind }) => kind === "Choice").length;
    const text = sections
      .map(
        ({ id, heading }) =>
          heading +
          included
            .filter((note) => note.itemId === id)
            .map((note) => noteMarkdown(note.kind, note.text))
            .join("") +
          (id === itemId ? omittedNotice(omittedChoiceNotes) : ""),
      )
      .join("");
    return { ok: true, value: { itemId, text, omittedChoiceNotes } };
  });
};

type TargetRead<T> = { ok: true; value: T } | Refusal;

export const acceptsReferenceKind = (type: ReferenceType | undefined, kind: ReferencePick["kind"]): boolean => {
  if (type === undefined || type === "Mentions") return true;
  if (type === "Reviews") return kind === "PullRequest" || kind === "Artifact";
  return kind === "Issue" || kind === "PullRequest" || kind === "Item";
};

type ReferenceSite = {
  hostname: string;
  artifactHostname: string | undefined;
};

export const itemUri = (hostname: string, itemId: string): string =>
  `https://${hostname}/dashboard/work/items/${itemId}`;

const referenceTarget = (
  type: ReferenceType,
  pick: ReferencePick,
  site: ReferenceSite,
): TargetRead<ReferenceTarget> => {
  const { kind } = pick;
  if (!acceptsReferenceKind(type, kind)) return refusal(400, `${type} does not accept a ${kind} target (R1)`);
  if (kind === "Item") {
    return {
      ok: true,
      value: { target: kind, itemId: pick.itemId, uri: itemUri(site.hostname, pick.itemId) },
    };
  }
  if (kind === "Artifact") {
    const name = parseName(pick.name);
    if (!name.ok) return refusal(400, name.error);
    if (site.artifactHostname === undefined) return refusal(404, "this recall publishes no artifacts");
    return {
      ok: true,
      value: { target: kind, name: name.value, uri: `https://${site.artifactHostname}${artifactBase(name.value)}` },
    };
  }
  if (kind === "Issue" || kind === "PullRequest") {
    const [, repository, resource, id] =
      /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+)\/(issues|pull)\/([1-9][0-9]*)$/i.exec(pick.url) ?? [];
    const number = Number(id);
    const segment = kind === "Issue" ? "issues" : "pull";
    if (repository === undefined || resource !== segment || number > 2_147_483_647) {
      return refusal(400, `a ${kind} target must be https://github.com/<owner>/<repo>/${segment}/<n> (K27)`);
    }
    return { ok: true, value: { target: kind, uri: pick.url, repository, number } };
  }
  const url = URL.parse(pick.url);
  if (url === null || url.protocol !== "https:") return refusal(400, "a reference URL must use https (K27)");
  const hostname = url.hostname.replace(/\.$/, "");
  if (
    hostname === site.hostname.replace(/\.$/, "") ||
    hostname === site.artifactHostname?.toLowerCase().replace(/\.$/, "")
  ) {
    return refusal(400, "a Doc or File cannot point at recall or its artifact hostname (K27)");
  }
  return { ok: true, value: { target: kind, uri: pick.url } };
};

const referenceActor = (tx: TenantTx, caller: Caller, key: ItemKey, sessionId: string | undefined) => {
  const item = readItem(tx, key);
  if (item === undefined) return refusal(404, `no item ${key.itemId}`);
  const party = resolveParty(tx, caller, sessionId);
  if (party.partyKind === "session" && !ownsOrDirects(item, party)) {
    return refusal(403, "only You, a chat agent, or the item's owner or foreman may add or remove a reference (R6)");
  }
  return { ok: true, actor: { party, asDriver: false, sessionId } } as const;
};

const referenceKey = (key: ItemKey, referenceId: string) =>
  and(forItem(workReferences, key), eq(workReferences.referenceId, referenceId));

const referenceChanged = (
  tx: TenantTx,
  key: ItemKey,
  actor: Actor,
  at: number,
  change: "Added" | "Removed",
  reference: Reference,
  evidenceSeq: number | undefined,
): WorkChange => {
  tx.update(workItems)
    .set({ lastMovementAt: sql`max(${workItems.lastMovementAt}, ${at})` })
    .where(forItem(workItems, key))
    .run();
  appendTimeline(tx, key, actor, at, [{ entry: "Reference", detail: { change, reference } }]);
  const items = [key.itemId];
  const { target } = reference;
  if (reference.type === "Blocks" && target.target === "Item" && target.itemId !== key.itemId) {
    items.push(target.itemId);
  }
  return { seq: evidenceSeq ?? bumpWorkChangeSeq(tx, key.userId), items, threads: [] };
};

const targetOf = (stored: string): ReferenceTarget => JSON.parse(stored);

const referenceView = (
  { referenceId, itemId, type, createdByKind, createdById, clientName, createdAt }: typeof workReferences.$inferSelect,
  target: ReferenceTarget,
): Reference => {
  let createdBy: Reference["createdBy"];
  switch (createdByKind) {
    case "you":
      createdBy = { kind: "You" };
      break;
    case "session":
      createdBy = { kind: "Session", sessionId: createdById };
      break;
    case "chat_agent":
      createdBy = { kind: "ChatAgent", clientId: createdById, clientName };
      break;
    default:
      throw new Error(`unknown reference creator ${createdByKind}`);
  }
  return { referenceId, itemId, type: type as ReferenceType, target, createdBy, createdAt };
};

const readReference = (tx: TenantTx, key: ItemKey, referenceId: string): Reference | undefined => {
  const row = tx
    .select({ reference: getTableColumns(workReferences), target: workReferenceTargets.target })
    .from(workReferences)
    .innerJoin(
      workReferenceTargets,
      and(
        eq(workReferenceTargets.userId, workReferences.userId),
        eq(workReferenceTargets.targetId, workReferences.targetId),
      ),
    )
    .where(referenceKey(key, referenceId))
    .get();
  return row === undefined ? undefined : referenceView(row.reference, targetOf(row.target));
};

const GITHUB_FRESH_MS = 5 * 60 * 1000;
const GITHUB_READ_LIMIT = 20;

const readGitHub = async (target: GitHubTarget, readAt: number): Promise<KnownTargetState | undefined> => {
  const resource = target.target === "Issue" ? "issues" : "pulls";
  const response = await fetch(`https://api.github.com/repos/${target.repository}/${resource}/${target.number}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "recall" },
    redirect: "manual",
  }).catch(() => undefined);
  if (response === undefined) return undefined;
  if (!response.ok) {
    await response.body?.cancel();
    return undefined;
  }
  const data = await response.json<{
    state: "open" | "closed";
    state_reason?: string | null;
    draft?: boolean;
    merged?: boolean;
  }>();
  if (target.target === "Issue") {
    const state = data.state === "open" ? "Open" : data.state_reason === "completed" ? "Completed" : "NotPlanned";
    return { kind: "Issue", state, readAt };
  }
  const state = data.merged ? "Merged" : data.state === "closed" ? "Closed" : data.draft ? "Draft" : "Open";
  return { kind: "PullRequest", state, review: "None", readAt };
};

const cachedTargetState = (row: Pick<typeof workReferenceTargets.$inferSelect, "state" | "readAt" | "readable">) => {
  const state: TargetState = JSON.parse(row.state);
  if (row.readable) return state;
  return {
    kind: "Unknown",
    readAt: row.readAt,
    lastKnown: state.kind === "Unknown" ? state.lastKnown : state,
  } satisfies TargetState;
};

export const resolveTargets = async (
  db: TenantDb,
  userId: string,
  itemIds: readonly string[],
  now: number,
): Promise<Map<string, ReferenceView[]>> => {
  const views = new Map<string, ReferenceView[]>();
  if (itemIds.length === 0) return views;
  const references = db
    .select()
    .from(workReferences)
    .where(and(eq(workReferences.userId, userId), sql`${workReferences.itemId} IN ${jsonEach(itemIds)}`))
    .orderBy(workReferences.createdAt, workReferences.referenceId)
    .all();
  if (references.length === 0) return views;

  const { targetId, target, readAt, readable, state } = workReferenceTargets;
  const targetKind = sql`json_extract(${target}, '$.target')`;
  const targetIds = [...new Set(references.map((reference) => reference.targetId))];
  const rows = db
    .select({
      id: targetId,
      target,
      readAt,
      readable,
      state,
      item: { state: workItems.state, reason: workItems.reason },
      artifact: sql<string | null>`CASE WHEN ${targetKind} = 'Artifact' THEN
        ${artifactReferenceState(userId, sql`json_extract(${target}, '$.name')`)} END`,
    })
    .from(workReferenceTargets)
    .leftJoin(
      workItems,
      and(
        eq(workItems.userId, workReferenceTargets.userId),
        sql`${targetKind} = 'Item' AND ${workItems.itemId} = json_extract(${target}, '$.itemId')`,
      ),
    )
    .where(and(eq(workReferenceTargets.userId, userId), sql`${targetId} IN ${jsonEach(targetIds)}`))
    .orderBy(targetId)
    .all();

  const targets = new Map<string, { target: ReferenceTarget; state: TargetState }>();
  const stale: { id: string; target: GitHubTarget; readAt: number }[] = [];
  for (const row of rows) {
    const { id } = row;
    const target = targetOf(row.target);
    let state: TargetState = { kind: "Unknown", readAt: now };
    switch (target.target) {
      case "Item":
        if (row.item !== null) state = { kind: "Item", state: stateOf(row.item) };
        break;
      case "Artifact":
        if (row.artifact !== null) state = JSON.parse(row.artifact);
        break;
      case "Doc":
      case "File":
        state = { kind: "File" };
        break;
      case "Issue":
      case "PullRequest":
        state = cachedTargetState(row);
        if (row.readAt === 0 || now - row.readAt >= GITHUB_FRESH_MS) stale.push({ id, target, readAt: row.readAt });
        break;
    }
    targets.set(id, { target, state });
  }

  const fetched = await Promise.all(
    stale
      .sort((a, b) => a.readAt - b.readAt)
      .slice(0, GITHUB_READ_LIMIT)
      .map(async ({ id, target }) => ({ id, target, state: await readGitHub(target, now) })),
  );
  for (const result of fetched) {
    const key = and(eq(workReferenceTargets.userId, userId), eq(targetId, result.id));
    // Keep the last successful state when GitHub does not answer, and preserve a newer concurrent read.
    const cached =
      db
        .update(workReferenceTargets)
        .set({
          state: result.state === undefined ? undefined : JSON.stringify(result.state),
          readAt: now,
          readable: result.state !== undefined,
        })
        .where(and(key, lte(readAt, now)))
        .returning({ state, readAt, readable })
        .get() ?? db.select({ state, readAt, readable }).from(workReferenceTargets).where(key).get();
    if (cached === undefined) throw new Error(`missing reference target ${result.id}`);
    targets.set(result.id, { target: result.target, state: cachedTargetState(cached) });
  }

  for (const reference of references) {
    const resolved = targets.get(reference.targetId);
    if (resolved === undefined) throw new Error(`missing reference target ${reference.targetId}`);
    const link = { reference: referenceView(reference, resolved.target), state: resolved.state };
    const links = views.get(reference.itemId);
    if (links === undefined) views.set(reference.itemId, [link]);
    else links.push(link);
  }
  return views;
};

const prepareReference = async (
  itemId: string,
  { type, target: pick }: ReferenceAdd,
  site: ReferenceSite,
): Promise<TargetRead<{ referenceId: string; targetId: string; target: ReferenceTarget }>> => {
  const resolved = referenceTarget(type, pick, site);
  if (!resolved.ok) return resolved;
  const { value: target } = resolved;
  const id = target.target === "Item" ? target.itemId : target.target === "Artifact" ? target.name : target.uri;
  const [referenceId, targetId] = await Promise.all([
    sha256Hex(JSON.stringify([itemId, type, target.target, id])),
    sha256Hex(target.uri),
  ]);
  return { ok: true, value: { referenceId, targetId, target } };
};

export const addReference = async (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  input: ReferenceAdd,
  site: ReferenceSite,
  clientName: string,
  now: number,
): Promise<WorkWrite<Reference>> => {
  const { type, sessionId } = input;
  const prepared = await prepareReference(itemId, input, site);
  const key = { userId: caller.userId, itemId };
  return db.transaction((tx): WorkWrite<Reference> => {
    const evidence = recordHarnessEvidence(tx, caller, sessionId);
    if (!prepared.ok) return withEvidence(prepared, evidence);
    const { referenceId, targetId, target } = prepared.value;
    const allowed = referenceActor(tx, caller, key, sessionId);
    if (!allowed.ok) return withEvidence(allowed, evidence);
    if (target.target === "Item" && readItem(tx, { userId: key.userId, itemId: target.itemId }) === undefined) {
      return withEvidence(refusal(404, `no target item ${target.itemId} (K27)`), evidence);
    }
    if (target.target === "Artifact" && getArtifact(tx, key.userId, target.name) === null) {
      return withEvidence(refusal(404, `no artifact named ${target.name} in this account (K27)`), evidence);
    }
    const existing = readReference(tx, key, referenceId);
    if (existing !== undefined) {
      return {
        ok: true,
        value: existing,
        change: evidence === undefined ? null : { seq: evidence, items: [], threads: [] },
      };
    }
    const targetKey = and(eq(workReferenceTargets.userId, key.userId), eq(workReferenceTargets.targetId, targetId));
    const stored = tx.select({ target: workReferenceTargets.target }).from(workReferenceTargets).where(targetKey).get();
    if (stored !== undefined && targetOf(stored.target).target !== target.target) {
      return withEvidence(
        refusal(409, "this URI already has a reference target of another kind in this account"),
        evidence,
      );
    }
    const full = tx
      .select({ id: workReferences.referenceId })
      .from(workReferences)
      .where(forItem(workReferences, key))
      .limit(1)
      .offset(99)
      .get();
    if (full !== undefined) return withEvidence(refusal(409, "an item holds at most 100 references (K27)"), evidence);

    if (stored === undefined) {
      tx.insert(workReferenceTargets)
        .values({
          userId: key.userId,
          targetId,
          uri: target.uri,
          target: JSON.stringify(target),
          state: JSON.stringify({ kind: "Unknown", readAt: 0 }),
          readAt: 0,
          readable:
            target.target === "Item" ||
            target.target === "Artifact" ||
            target.target === "Doc" ||
            target.target === "File",
        })
        .run();
    }
    const { actor } = allowed;
    const row = {
      ...key,
      referenceId,
      type,
      targetId,
      createdByKind: actor.party.partyKind,
      createdById: actor.party.partyId,
      clientName: actor.party.partyKind === "chat_agent" ? clientName : "",
      createdAt: now,
    };
    tx.insert(workReferences).values(row).run();
    const value = referenceView(row, target);
    return { ok: true, value, change: referenceChanged(tx, key, actor, now, "Added", value, evidence) };
  });
};

export const removeReference = (
  db: TenantDb,
  caller: Caller,
  itemId: string,
  referenceId: string,
  sessionId: string | undefined,
  now: number,
): WorkWrite<null> =>
  db.transaction((tx) => {
    const key = { userId: caller.userId, itemId };
    const evidence = recordHarnessEvidence(tx, caller, sessionId);
    const allowed = referenceActor(tx, caller, key, sessionId);
    if (!allowed.ok) return withEvidence(allowed, evidence);
    const reference = readReference(tx, key, referenceId);
    if (reference === undefined) {
      return withEvidence(refusal(404, `no reference ${referenceId} on item ${itemId}`), evidence);
    }
    tx.delete(workReferences).where(referenceKey(key, referenceId)).run();
    return {
      ok: true,
      value: null,
      change: referenceChanged(tx, key, allowed.actor, now, "Removed", reference, evidence),
    };
  });
