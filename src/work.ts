import { and, eq, getTableColumns, max, notExists, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { components } from "../typespec/generated/paths";
import type { TenantDb, TenantTx } from "./db";
import type { Caller } from "./device";
import { SESSION_TTL_MS } from "./model";
import { type Refusal, refusal } from "./refusal";
import { sessions } from "./schema/tenant";
import {
  workChangeSeq,
  workDriverGrants,
  workDriverSeat,
  workEpicReviews,
  workForemen,
  workHarnessSignIns,
  workItems,
  workOwners,
  workSessionCredentials,
  workStoryEpics,
  workTaskParents,
  workTimeline,
} from "./schema/work";
import { epochOf, isoOf } from "./v2";

type ResolvedParty =
  | { partyKind: "session"; partyId: string }
  | { partyKind: "you"; partyId: "" }
  | { partyKind: "chat_agent"; partyId: string };

export const resolveParty = (tx: TenantTx, caller: Caller, sessionId?: string): ResolvedParty => {
  const { userId, via } = caller;
  if (sessionId !== undefined && via.kind !== "dashboard") {
    const credentialId = via.kind === "connector" ? via.signInId : caller.deviceId;
    const tied = tx
      .select({ sessionId: workSessionCredentials.sessionId })
      .from(workSessionCredentials)
      .where(
        and(
          eq(workSessionCredentials.userId, userId),
          eq(workSessionCredentials.sessionId, sessionId),
          eq(workSessionCredentials.viaKind, via.kind),
          eq(workSessionCredentials.credentialId, credentialId),
        ),
      )
      .get();
    if (tied) return { partyKind: "session", partyId: tied.sessionId };
  }

  return via.kind === "connector"
    ? { partyKind: "chat_agent", partyId: via.clientId }
    : { partyKind: "you", partyId: "" };
};

export const checkDriver = (
  tx: TenantTx,
  caller: Caller,
  sessionId?: string,
): { ok: false; status: 403; error: string } | null => {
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
  return { ok: false, status: 403, error: `Driver action: the Driver seat is held by ${holder}` };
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

type WorkChange = Omit<components["schemas"]["WorkChanged"], "event">;
export type WorkWrite<T> = { ok: true; value: T; change: WorkChange | null } | Refusal;

type ItemKey = { userId: string; itemId: string };

const forItem = (table: { userId: SQLiteColumn; itemId: SQLiteColumn }, key: ItemKey) =>
  and(eq(table.userId, key.userId), eq(table.itemId, key.itemId));

const readItem = (tx: TenantTx, key: ItemKey) =>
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

type ItemRow = NonNullable<ReturnType<typeof readItem>>;

const stateOf = ({ state, reason }: Pick<ItemRow, "state" | "reason">): ItemState =>
  state === "Blocked" || state === "DoneDropped" ? { state, reason } : { state };

const ownerParty = ({ kind, id }: NonNullable<ItemRow["owner"]>): components["schemas"]["AssignOwner"]["owner"] =>
  kind === "you" ? { kind: "You" } : { kind: "Session", sessionId: id };

const itemView = (row: ItemRow, now: number): Item => {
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
              kind: foremanActivityAt !== null && foremanActivityAt > now - SESSION_TTL_MS ? "Active" : "Inactive",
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

const ownsOrDirects = (item: ItemRow | undefined, party: ResolvedParty): boolean =>
  item !== undefined &&
  (item.kind === "Story"
    ? party.partyKind === "session" && item.foremanId === party.partyId
    : item.owner?.kind === party.partyKind && item.owner.id === party.partyId);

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
type TimelineWrite =
  | { entry: "Edit"; detail: Edit }
  | { entry: "Transition"; detail: Transition }
  | { entry: "Assignment"; detail: Assignment };

const appendTimeline = (tx: TenantTx, key: ItemKey, actor: Actor, at: number, entries: TimelineWrite[]): void => {
  const sessionLabel = actor.party.partyKind === "session" ? undefined : actor.sessionId;
  const seq =
    tx
      .select({ seq: max(workTimeline.seq) })
      .from(workTimeline)
      .where(forItem(workTimeline, key))
      .get()?.seq ?? 0;
  tx.insert(workTimeline)
    .values(
      entries.map(({ entry, detail }, index) => ({
        ...key,
        seq: seq + index + 1,
        entry,
        kind: "",
        text: "",
        actorKind: actor.party.partyKind,
        actorId: actor.party.partyId,
        asDriver: actor.asDriver,
        detail: JSON.stringify({ ...detail, sessionLabel }),
        at,
      })),
    )
    .run();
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

const assign = (
  tx: TenantTx,
  key: ItemKey,
  actor: { caller: Caller; party: ResolvedParty; sessionId?: string; now: number; creating: boolean },
  assignment: ItemAssignment,
): WorkWrite<Item> => {
  const item = readItem(tx, key);
  if (item === undefined) return refusal(404, `no item ${key.itemId}`);
  if (done(item)) return refusal(409, "item is done (S7)");
  const { kind } = item;
  if ((assignment.kind === "Foreman") !== (kind === "Story")) {
    return refusal(400, "a story takes a foreman and a task or epic takes an owner (S2)");
  }

  const { caller, party, sessionId, now } = actor;
  const parent =
    kind === "Task" && item.parentItemId !== null ? readItem(tx, { ...key, itemId: item.parentItemId }) : undefined;
  const asDriver = kind === "Story" || !(ownsOrDirects(item, party) || ownsOrDirects(parent, party));
  if (asDriver) {
    const refused = checkDriver(tx, caller, sessionId);
    if (refused !== null) {
      const rule =
        kind === "Task"
          ? "only the task's owner, its parent's owner or foreman, or the Driver assigns its owner (S5)"
          : kind === "Epic"
            ? "only the epic's owner or the Driver assigns its owner (S5)"
            : "only the Driver assigns a story's foreman (S5)";
      return refusal(403, `${refused.error}. ${rule}`);
    }
  }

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
  appendTimeline(tx, key, { party, asDriver, sessionId }, now, [
    { entry: "Assignment", detail: { from, to: assignment } },
  ]);
  if (!actor.creating) {
    tx.update(workItems)
      .set({ itemVersion: item.itemVersion + 1, lastMovementAt: now })
      .where(forItem(workItems, key))
      .run();
  }
  return writtenItem(tx, key, now);
};

const editableItem = (tx: TenantTx, caller: Caller, key: ItemKey, sessionId?: string) => {
  const item = readItem(tx, key);
  if (item === undefined) return { ok: false, status: 404, error: `no item ${key.itemId}` } as const;
  if (done(item)) return { ok: false, status: 409, error: "item is done (S7)" } as const;
  const party = resolveParty(tx, caller, sessionId);
  const asDriver = !ownsOrDirects(item, party);
  if (asDriver) {
    const refused = checkDriver(tx, caller, sessionId);
    if (refused !== null) return refused;
  }
  return { ok: true, item, actor: { party, asDriver, sessionId } } as const;
};

export const createItem = (db: TenantDb, caller: Caller, input: CreateItemRequest, now: number): WorkWrite<Item> => {
  let assignmentRefusal: Refusal | null = null;
  try {
    return db.transaction((tx): WorkWrite<Item> => {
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
        return { ok: false, status: 400, error: "a task's parent must be a story or an epic (S1)" };
      }
      if (kind === "Story" && parentId !== null && parent?.kind !== "Epic") {
        return { ok: false, status: 400, error: "a story's parent must be an epic or absent (S1)" };
      }

      const reviewAt = kind === "Epic" ? epochOf(item.reviewAt) : null;
      if (reviewAt !== null && !(reviewAt > now)) {
        return { ok: false, status: 400, error: "reviewAt must be in the future (K10)" };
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
        return { ok: false, status: 403, error: rule };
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
      if (assignment === undefined) return writtenItem(tx, key, now);
      const write = assign(tx, key, { caller, party, sessionId, now, creating: true }, assignment);
      if (!write.ok) {
        // A refusal rolls back the item and its creation entry with the assignment.
        assignmentRefusal = write;
        throw write;
      }
      return write;
    });
  } catch (error) {
    if (assignmentRefusal === null || error !== assignmentRefusal) throw error;
    return assignmentRefusal;
  }
};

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
    const party = resolveParty(tx, caller, sessionId);
    return assign(tx, key, { caller, party, sessionId, now, creating: false }, assignment);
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
    if (patch.kind !== item.kind) return { ok: false, status: 400, error: `patch kind must be ${item.kind} (K10)` };
    if (patch.itemVersion !== item.itemVersion) {
      return { ok: false, status: 409, error: `stale itemVersion: current version is ${item.itemVersion} (K10)` };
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
        return { ok: false, status: 400, error: "a task's parent must be a story or an epic (S1)" };
      }
      edit("parentItemId", item.parentItemId, patch.parentItemId);
      if (item.parentItemId !== patch.parentItemId) setTaskParent(tx, key, patch.parentItemId);
    }
    if (kind === "Story" && patch.parent !== undefined) {
      const epicId = patch.parent.kind === "Epic" ? patch.parent.epicItemId : null;
      if (epicId !== null && readItem(tx, { ...key, itemId: epicId })?.kind !== "Epic") {
        return { ok: false, status: 400, error: "a story's parent must be an epic or absent (S1)" };
      }
      edit("parent", item.epicItemId, epicId);
      if (item.epicItemId !== epicId) setStoryParent(tx, key, epicId);
    }
    if (kind === "Epic" && patch.reviewAt !== undefined) {
      const reviewAt = epochOf(patch.reviewAt);
      if (!(reviewAt > now)) return { ok: false, status: 400, error: "reviewAt must be in the future (K10)" };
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
    const { item, actor } = editable;
    const { to } = transition;
    if (!transitions[item.state]?.includes(to)) {
      return { ok: false, status: 409, error: `cannot transition from ${item.state} to ${to} (K11)` };
    }
    const reason = "reason" in transition ? transition.reason : "";
    tx.update(workItems)
      .set({ state: to, reason, itemVersion: item.itemVersion + 1, lastMovementAt: now })
      .where(forItem(workItems, key))
      .run();
    appendTimeline(tx, key, actor, now, [
      { entry: "Transition", detail: { from: stateOf(item), to: stateOf({ state: to, reason }) } },
    ]);
    return writtenItem(tx, key, now);
  });
