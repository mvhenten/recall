import { and, eq, getTableColumns, max, notExists, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { components } from "../typespec/generated/paths";
import type { AccountDb, TenantDb, TenantTx } from "./db";
import { type Caller, sha256Hex } from "./device";
import { SESSION_TTL_MS } from "./model";
import { clientFor } from "./oauth";
import { sessions } from "./schema/tenant";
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
type Reference = components["schemas"]["Reference"];
type ReferenceAdd = components["schemas"]["ReferenceAdd"];
type ReferencePick = ReferenceAdd["target"];
type ReferenceTarget = Reference["target"];
type ReferenceType = Reference["type"];

type WorkChange = Omit<components["schemas"]["WorkChanged"], "event">;
type WorkRefusal = { ok: false; status: 400 | 403 | 404 | 409; error: string; change?: WorkChange };
export type WorkWrite<T> = { ok: true; value: T; change: WorkChange | null } | WorkRefusal;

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
    row.owner === null
      ? { kind: "Unowned" }
      : {
          kind: "Owned",
          owner: row.owner.kind === "you" ? { kind: "You" } : { kind: "Session", sessionId: row.owner.id },
        };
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
type SavedReference = Omit<Reference, "createdBy"> & {
  createdByKind: string;
  createdById: string;
};
type TimelineWrite =
  | { entry: "Edit"; detail: Edit }
  | { entry: "Transition"; detail: Transition }
  | { entry: "Assignment"; detail: { from: null; to: ItemAssignment } }
  | { entry: "Reference"; detail: { change: "Added" | "Removed"; reference: Reference } };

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

const editableItem = (tx: TenantTx, caller: Caller, key: ItemKey, sessionId?: string, allowDone = false) => {
  const item = readItem(tx, key);
  if (item === undefined) return { ok: false, status: 404, error: `no item ${key.itemId}` } as const;
  if (!allowDone && done(item)) return { ok: false, status: 409, error: "item is done (S7)" } as const;
  const party = resolveParty(tx, caller, sessionId);
  const asDriver = !ownsOrDirects(item, party);
  if (asDriver) {
    const refused = checkDriver(tx, caller, sessionId);
    if (refused !== null) return refused;
  }
  return { ok: true, item, actor: { party, asDriver, sessionId } } as const;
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

    const assignmentAsDriver = assignment !== undefined && !(kind === "Task" && parentAuthority);
    if (assignment !== undefined && (assignment.kind === "Foreman") !== (kind === "Story")) {
      return { ok: false, status: 400, error: "a story takes a foreman and a task or epic takes an owner (S2)" };
    }
    if (assignmentAsDriver) {
      const refused = checkDriver(tx, caller, sessionId);
      if (refused !== null) return refused;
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
    if (assignment !== undefined) {
      if (assignment.kind === "Foreman") {
        tx.insert(workForemen)
          .values({ ...key, sessionId: assignment.sessionId })
          .run();
      } else {
        const { owner } = assignment;
        const assigned =
          owner.kind === "You"
            ? ({ partyKind: "you", partyId: "" } as const)
            : ({ partyKind: "session", partyId: owner.sessionId } as const);
        tx.insert(workOwners)
          .values({ ...key, ...assigned })
          .run();
      }
      appendTimeline(tx, key, { ...actor, asDriver: assignmentAsDriver }, now, [
        { entry: "Assignment", detail: { from: null, to: assignment } },
      ]);
    }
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

const applyTransition = (
  tx: TenantTx,
  key: ItemKey,
  item: ItemRow,
  actor: Actor,
  transition: ItemTransition,
  now: number,
): WorkRefusal | undefined => {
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

const columnClass = (state: ItemState["state"]): BoardColumn["holds"] =>
  state === "DoneMet" || state === "DoneDropped" ? "Done" : "Open";

export const columnOf = (
  columns: readonly BoardColumn[],
  state: ItemState["state"],
  placement: string | null | undefined,
): BoardColumn => {
  const holds = columnClass(state);
  const column =
    columns.find((column) => column.holds === holds && column.columnId === placement) ??
    columns.find((column) => column.holds === holds && !column.hidden);
  if (column === undefined) throw new Error(`no visible ${holds} column`);
  return column;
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
    const unknownColumn = (columnId: string): WorkRefusal => ({
      ok: false,
      status: 404,
      error: `no column ${columnId}`,
    });

    let column: BoardColumn | undefined;
    if (edit.kind === "create") {
      const afterIndex = edit.after === undefined ? -1 : columns.findIndex((column) => column.columnId === edit.after);
      if (edit.after !== undefined && afterIndex === -1) return unknownColumn(edit.after);
      if (columns.length >= 12) return { ok: false, status: 409, error: "a board may have at most 12 columns (F4)" };
      column = { columnId: newId("col_"), name: edit.name, holds: edit.holds, hidden: false };
      columns.splice(afterIndex + 1, 0, column);
    } else if (edit.kind === "reorder") {
      const { columnIds } = edit;
      if (columnIds.length !== columns.length || new Set(columnIds).size !== columns.length) {
        return { ok: false, status: 400, error: "columnIds must list every column exactly once (K35)" };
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
        return { ok: false, status: 409, error: `cannot hide the last visible ${current.holds} column (F4)` };
      }
    }

    const changed = column;
    if (changed && columns.some((other) => other.columnId !== changed.columnId && other.name === changed.name)) {
      return { ok: false, status: 409, error: `column name "${changed.name}" is already in use (F4)` };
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
    const editable = editableItem(tx, caller, key, input.sessionId, true);
    if (!editable.ok) return editable;
    const { item, actor } = editable;
    if (input.itemVersion !== item.itemVersion) {
      return { ok: false, status: 409, error: `stale itemVersion: current version is ${item.itemVersion} (K10)` };
    }

    const { columns } = listBoardColumns(tx, key.userId);
    const { columnId } = input;
    const target = columns.find((column) => column.columnId === columnId);
    if (target === undefined) return { ok: false, status: 404, error: `no column ${columnId}` };
    if (target.hidden) return { ok: false, status: 409, error: "cannot place an item in a hidden column (F6)" };
    if (target.holds === "Open" && done(item)) {
      return { ok: false, status: 409, error: "item is done (S7)" };
    }

    if (target.holds !== columnClass(item.state)) {
      const refused = applyTransition(tx, key, item, actor, { to: "DoneMet" }, now);
      if (refused) return refused;
    } else {
      const placement = tx
        .select({ columnId: workItemColumns.columnId })
        .from(workItemColumns)
        .where(forItem(workItemColumns, key))
        .get();
      const oldValue = columnOf(columns, item.state, placement?.columnId).columnId;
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

type TargetRefusal = { ok: false; status: 400 | 404 | 409; error: string };
type TargetRead<T> = { ok: true; value: T } | TargetRefusal;
const invalidTarget = (error: string): TargetRefusal => ({ ok: false, status: 400, error });

export const acceptsReferenceKind = (type: ReferenceType | undefined, kind: ReferencePick["kind"]): boolean => {
  if (type === undefined || type === "Mentions") return true;
  if (type === "Reviews") return kind === "PullRequest" || kind === "Artifact";
  return kind === "Issue" || kind === "PullRequest" || kind === "Item";
};

export type ReferenceSite = {
  origin: string;
  artifactHostname: string | undefined;
  artifactAddress(name: string): Promise<TargetRead<string>>;
};

export const referenceTarget = async (
  type: ReferenceType,
  pick: ReferencePick,
  site: ReferenceSite,
): Promise<TargetRead<ReferenceTarget>> => {
  const { kind } = pick;
  if (!acceptsReferenceKind(type, kind)) return invalidTarget(`${type} does not accept a ${kind} target (R1)`);
  if (kind === "Item") {
    return {
      ok: true,
      value: { target: kind, itemId: pick.itemId, uri: `${site.origin}/dashboard/work/items/${pick.itemId}` },
    };
  }
  if (kind === "Artifact") {
    const address = await site.artifactAddress(pick.name);
    return address.ok ? { ok: true, value: { target: kind, name: pick.name, uri: address.value } } : address;
  }
  if (kind === "Issue" || kind === "PullRequest") {
    const [, repository, resource, id] =
      /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9_.-]+)\/(issues|pull)\/([1-9][0-9]*)$/i.exec(pick.url) ?? [];
    const number = Number(id);
    const segment = kind === "Issue" ? "issues" : "pull";
    if (repository === undefined || resource !== segment || number > 2_147_483_647) {
      return invalidTarget(`a ${kind} target must be https://github.com/<owner>/<repo>/${segment}/<n> (K27)`);
    }
    return { ok: true, value: { target: kind, uri: pick.url, repository, number } };
  }
  const url = URL.parse(pick.url);
  if (url === null || url.protocol !== "https:") return invalidTarget("a reference URL must use https (K27)");
  const hostname = url.hostname.replace(/\.$/, "");
  if (
    hostname === new URL(site.origin).hostname.replace(/\.$/, "") ||
    hostname === site.artifactHostname?.toLowerCase().replace(/\.$/, "")
  ) {
    return invalidTarget("a Doc or File cannot point at recall or its artifact hostname (K27)");
  }
  return { ok: true, value: { target: kind, uri: pick.url } };
};

const referenceActor = (tx: TenantTx, caller: Caller, key: ItemKey, sessionId?: string) => {
  const item = readItem(tx, key);
  if (item === undefined) return { ok: false, status: 404, error: `no item ${key.itemId}` } as const;
  const party = resolveParty(tx, caller, sessionId);
  if (party.partyKind === "session" && !ownsOrDirects(item, party)) {
    return {
      ok: false,
      status: 403,
      error: "only You, a chat agent, or the item's owner or foreman may add or remove a reference (R6)",
    } as const;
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

const referenceWrite = <T>(
  db: TenantDb,
  caller: Caller,
  sessionId: string | undefined,
  write: (tx: TenantTx, evidenceSeq: number | undefined) => WorkWrite<T>,
): WorkWrite<T> =>
  db.transaction((tx) => {
    const seq = recordHarnessEvidence(tx, caller, sessionId);
    const result = write(tx, seq);
    return seq === undefined || result.change != null ? result : { ...result, change: { seq, items: [], threads: [] } };
  });

const savedReference = (
  { referenceId, itemId, type, createdByKind, createdById, createdAt }: typeof workReferences.$inferSelect,
  target: ReferenceTarget,
): SavedReference => ({
  referenceId,
  itemId,
  type: type as Reference["type"],
  target,
  createdByKind,
  createdById,
  createdAt,
});

const targetOf = (stored: string): ReferenceTarget => JSON.parse(stored);

const readReference = (db: TenantDb | TenantTx, key: ItemKey, referenceId: string): SavedReference | undefined => {
  const row = db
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
  return row === undefined ? undefined : savedReference(row.reference, targetOf(row.target));
};

const referenceView = (reference: SavedReference, clientName?: string): Reference => {
  const { createdByKind, createdById, ...value } = reference;
  if (createdByKind === "you") return { ...value, createdBy: { kind: "You" } };
  if (createdByKind === "session") return { ...value, createdBy: { kind: "Session", sessionId: createdById } };
  if (createdByKind !== "chat_agent") throw new Error(`unknown reference creator ${createdByKind}`);
  // Registrations can expire while references still name those clients.
  return { ...value, createdBy: { kind: "ChatAgent", clientId: createdById, clientName: clientName ?? createdById } };
};

const referenceClient = (account: AccountDb, reference: SavedReference | undefined) =>
  reference?.createdByKind === "chat_agent" ? clientFor(account, reference.createdById) : null;

export const addReference = async (
  db: TenantDb,
  account: AccountDb,
  caller: Caller,
  itemId: string,
  input: ReferenceAdd,
  site: ReferenceSite,
  now: number,
): Promise<WorkWrite<Reference>> => {
  const { type, sessionId } = input;
  const resolved = await referenceTarget(type, input.target, site);
  if (!resolved.ok) return referenceWrite(db, caller, sessionId, () => resolved);
  const { value: target } = resolved;
  const id = target.target === "Item" ? target.itemId : target.target === "Artifact" ? target.name : target.uri;
  const [referenceId, targetId, client] = await Promise.all([
    sha256Hex(JSON.stringify([itemId, type, target.target, id])),
    sha256Hex(target.uri),
    caller.via.kind === "connector" ? clientFor(account, caller.via.clientId) : null,
  ]);
  const key = { userId: caller.userId, itemId };
  const write = referenceWrite<Reference | SavedReference>(db, caller, sessionId, (tx, evidenceSeq) => {
    const allowed = referenceActor(tx, caller, key, sessionId);
    if (!allowed.ok) return allowed;
    if (target.target === "Item" && readItem(tx, { userId: key.userId, itemId: target.itemId }) === undefined) {
      return { ok: false, status: 404, error: `no target item ${target.itemId} (K27)` };
    }
    const existing = readReference(tx, key, referenceId);
    if (existing !== undefined) return { ok: true, value: existing, change: null };
    const targetKey = and(eq(workReferenceTargets.userId, key.userId), eq(workReferenceTargets.targetId, targetId));
    const stored = tx.select({ target: workReferenceTargets.target }).from(workReferenceTargets).where(targetKey).get();
    if (stored !== undefined && targetOf(stored.target).target !== target.target) {
      return {
        ok: false,
        status: 409,
        error: "this URI already has a reference target of another kind in this account",
      };
    }
    const full = tx
      .select({ id: workReferences.referenceId })
      .from(workReferences)
      .where(forItem(workReferences, key))
      .limit(1)
      .offset(99)
      .get();
    if (full !== undefined) return { ok: false, status: 409, error: "an item holds at most 100 references (K27)" };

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
      createdAt: now,
    };
    tx.insert(workReferences).values(row).run();
    const value = referenceView(savedReference(row, target), client?.clientName);
    return { ok: true, value, change: referenceChanged(tx, key, actor, now, "Added", value, evidenceSeq) };
  });
  if (!write.ok) return write;
  const { value } = write;
  return "createdBy" in value
    ? { ...write, value }
    : { ...write, value: referenceView(value, (await referenceClient(account, value))?.clientName) };
};

export const removeReference = async (
  db: TenantDb,
  account: AccountDb,
  caller: Caller,
  itemId: string,
  referenceId: string,
  sessionId: string | undefined,
  now: number,
): Promise<WorkWrite<null>> => {
  const key = { userId: caller.userId, itemId };
  const before = readReference(db, key, referenceId);
  const client = await referenceClient(account, before);
  return referenceWrite(db, caller, sessionId, (tx, evidenceSeq) => {
    const allowed = referenceActor(tx, caller, key, sessionId);
    if (!allowed.ok) return allowed;
    const saved = readReference(tx, key, referenceId);
    if (saved === undefined) return { ok: false, status: 404, error: `no reference ${referenceId} on item ${itemId}` };
    if (saved.createdByKind === "chat_agent" && saved.createdById !== before?.createdById) {
      return { ok: false, status: 409, error: "the reference was replaced during removal" };
    }
    const reference = referenceView(saved, client?.clientName);
    tx.delete(workReferences).where(referenceKey(key, referenceId)).run();
    return {
      ok: true,
      value: null,
      change: referenceChanged(tx, key, allowed.actor, now, "Removed", reference, evidenceSeq),
    };
  });
};
