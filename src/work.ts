import { and, desc, eq, getTableColumns, inArray, lt, max, ne, notExists, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { components } from "../typespec/generated/paths";
import { TimelinePageSchema } from "../typespec/generated/schemas";
import type { AccountDb, TenantDb, TenantTx } from "./db";
import type { Caller } from "./device";
import { SESSION_TTL_MS } from "./model";
import { clientFor } from "./oauth";
import { oauthClients } from "./schema/account";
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
type Note = components["schemas"]["Note"];
type NoteCreate = components["schemas"]["NoteCreate"];
type TimelinePage = components["schemas"]["TimelinePage"];
type Brief = components["schemas"]["Brief"];

type WorkRefusal = { ok: false; status: 400 | 403 | 404 | 409; error: string };
type WorkChange = Omit<components["schemas"]["WorkChanged"], "event">;
export type WorkWrite<T> = { ok: true; value: T; change: WorkChange | null } | (WorkRefusal & { change?: WorkChange });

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

const ancestorsOf = (tx: TenantTx, userId: string, item: ItemRow): ItemRow[] => {
  const ancestors: ItemRow[] = [];
  for (let parentId = item.parentItemId ?? item.epicItemId; parentId !== null; ) {
    const parent = readItem(tx, { userId, itemId: parentId });
    if (parent === undefined) throw new Error(`no ancestor ${parentId} for ${item.itemId}`);
    ancestors.push(parent);
    parentId = parent.epicItemId;
  }
  return ancestors;
};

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
type TimelineWrite =
  | { entry: "Edit"; detail: Edit }
  | { entry: "Transition"; detail: Transition }
  | { entry: "Assignment"; detail: { from: null; to: ItemAssignment } }
  | { entry: "Note"; kind: Note["kind"]; text: string; detail: { clientName?: string } };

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
        detail: JSON.stringify({ ...entry.detail, sessionLabel }),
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

const authorOf = (kind: string, id: string, clientName?: string): Note["author"] => {
  switch (kind) {
    case "you":
      return { kind: "You" };
    case "session":
      return { kind: "Session", sessionId: id };
    case "chat_agent":
      // Older entries only kept the ID, and the OAuth registration may have expired.
      return { kind: "ChatAgent", clientId: id, clientName: clientName ?? id };
    default:
      throw new Error(`unknown timeline actor ${kind}`);
  }
};

export const appendNote = async (
  db: TenantDb,
  account: AccountDb,
  caller: Caller,
  itemId: string,
  { kind, text, sessionId }: NoteCreate,
  now: number,
): Promise<WorkWrite<Note>> => {
  const { userId, via } = caller;
  const clientName = via.kind === "connector" ? (await clientFor(account, via.clientId))?.clientName : undefined;
  return db.transaction((tx): WorkWrite<Note> => {
    const key = { userId, itemId };
    const evidence = recordHarnessEvidence(tx, caller, sessionId);
    const refuse = (refusal: WorkRefusal): WorkWrite<Note> =>
      evidence === undefined ? refusal : { ...refusal, change: { seq: evidence, items: [], threads: [] } };
    const item = readItem(tx, key);
    if (item === undefined) return refuse({ ok: false, status: 404, error: `no item ${itemId}` });

    const party = resolveParty(tx, caller, sessionId);
    if (kind === "Choice" && !ownsOrDirects(item, party)) {
      return refuse({ ok: false, status: 403, error: "only the item's owner or foreman writes Choice notes (N3)" });
    }
    const sessionLed = item.kind === "Story" ? item.foremanId !== null : item.owner?.kind === "session";
    const ancestorAuthority =
      kind === "Supervisor" &&
      (sessionLed || party.partyKind === "session") &&
      ancestorsOf(tx, userId, item).some((ancestor) => ownsOrDirects(ancestor, party));
    if (kind === "Supervisor" && !ancestorAuthority && !sessionLed && party.partyKind === "session") {
      return refuse({
        ok: false,
        status: 403,
        error: "only You, a chat agent, or an ancestor's owner or foreman writes Supervisor notes (N3)",
      });
    }
    const asDriver = kind === "Decision" || (kind === "Supervisor" && sessionLed && !ancestorAuthority);
    if (asDriver) {
      const refusal = checkDriver(tx, caller, sessionId);
      if (refusal !== null) return refuse(refusal);
    }
    const seq = appendTimeline(tx, key, { party, asDriver, sessionId }, now, [
      { entry: "Note", kind, text, detail: { clientName: party.partyKind === "chat_agent" ? clientName : undefined } },
    ]);
    return {
      ok: true,
      value: {
        itemId,
        seq,
        kind,
        text,
        author: authorOf(party.partyKind, party.partyId, clientName),
        asDriver,
        createdAt: now,
      },
      change: { seq: evidence ?? bumpWorkChangeSeq(tx, userId), items: [itemId], threads: [] },
    };
  });
};

const TIMELINE_PAGE_SIZE = 50;
type TimelineFilter = {
  entry?: components["schemas"]["TimelineEntryKind"];
  kind?: Note["kind"];
  before?: number;
};

export const listTimeline = async (
  db: TenantDb,
  account: AccountDb,
  userId: string,
  itemId: string,
  { entry, kind, before }: TimelineFilter,
): Promise<TimelinePage | undefined> => {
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
        before === undefined ? undefined : lt(workTimeline.seq, before),
      ),
    )
    .orderBy(desc(workTimeline.seq))
    .limit(TIMELINE_PAGE_SIZE + 1)
    .all();
  const page = rows.slice(0, TIMELINE_PAGE_SIZE);
  const parsed = page.map((row) => {
    const { sessionLabel: _label, clientName, ...detail } = JSON.parse(row.detail) as Record<string, unknown>;
    return { ...row, detail, clientName: typeof clientName === "string" ? clientName : undefined };
  });
  const clientIds = [
    ...new Set(
      parsed
        .filter(({ actorKind, clientName }) => actorKind === "chat_agent" && clientName === undefined)
        .map(({ actorId }) => actorId),
    ),
  ];
  const clients =
    clientIds.length === 0
      ? []
      : await account
          .select({ id: oauthClients.clientId, name: oauthClients.clientName })
          .from(oauthClients)
          .where(inArray(oauthClients.clientId, clientIds));
  const names = new Map(clients.map(({ id, name }) => [id, name]));
  const schema = TimelinePageSchema.shape.entries.element;
  const entries = parsed.map(({ entry, kind, text, seq, at, asDriver, actorKind, actorId, detail, clientName }) => {
    if (entry === "Bind") return schema.parse({ ...detail, entry, seq, at });
    const actor = authorOf(actorKind, actorId, clientName ?? names.get(actorId));
    return schema.parse(
      entry === "Note"
        ? { entry, note: { itemId, seq, kind, text, author: actor, asDriver, createdAt: at } }
        : { ...detail, entry, seq, actor, at },
    );
  });
  const last = page.at(-1);
  const nextCursor = rows.length > TIMELINE_PAGE_SIZE && last ? btoa(JSON.stringify([last.seq, itemId])) : "";
  return { entries, nextCursor };
};

const BRIEF_LIMIT = 32_768;
const utf8 = new TextEncoder();
const bytes = (text: string): number => utf8.encode(text).byteLength;
const noteMarkdown = (kind: string, text: string): string => `**${kind}**\n\n${text}\n\n`;
const omittedNotice = (count: number): string => (count === 0 ? "" : `Choice notes omitted: ${count}.\n\n`);

export const buildBrief = (db: TenantDb, userId: string, itemId: string, now: number) =>
  db.transaction((tx): { ok: true; value: Brief } | { ok: false; status: 404 | 413; error: string } => {
    const key = { userId, itemId };
    const row = readItem(tx, key);
    if (row === undefined) return { ok: false, status: 404, error: `no item ${itemId}` };

    const item = itemView(row, now);
    const state = "reason" in item.state ? `${item.state.state} (${item.state.reason})` : item.state.state;
    const assignment =
      item.kind === "Story"
        ? `Foreman: ${item.direction.kind === "None" ? "None" : `${item.direction.sessionId} (${item.direction.kind})`}`
        : `Owner: ${item.owner.kind === "Unowned" ? "Unowned" : item.owner.owner.kind === "You" ? "You" : item.owner.owner.sessionId}`;
    const sections = [
      {
        id: itemId,
        heading: `# ${row.kind}: ${row.title}\n\n${row.statement}\n\nState: ${state}\n\n${assignment}\n\n`,
      },
      ...ancestorsOf(tx, userId, row).map((ancestor) => ({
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
    const requiredSize =
      sections.reduce((total, { heading }) => total + bytes(heading), 0) +
      (tx
        .select({ size: sql<number>`coalesce(sum(${noteBytes}), 0)` })
        .from(workTimeline)
        .where(required)
        .get()?.size ?? 0);
    const totalChoices =
      tx.select({ count: sql<number>`count(*)` }).from(workTimeline).where(choices).get()?.count ?? 0;
    // Only materialize Choice notes that fit newest-first, then account for the omission notice.
    const newest = tx
      .select({
        seq: workTimeline.seq,
        total: sql<number>`sum(${noteBytes}) over (order by ${workTimeline.seq} desc)`.as("total"),
      })
      .from(workTimeline)
      .where(choices)
      .as("newest");
    const fitting = tx
      .select()
      .from(newest)
      .where(sql`${newest.total} <= ${BRIEF_LIMIT - requiredSize}`)
      .orderBy(newest.seq)
      .all();
    const firstKept = fitting.findIndex(
      ({ total }, index) =>
        requiredSize + total + bytes(omittedNotice(totalChoices - fitting.length + index)) <= BRIEF_LIMIT,
    );
    const kept = fitting[firstKept];
    const sizeWithoutChoices = requiredSize + bytes(omittedNotice(totalChoices));
    if (kept === undefined && sizeWithoutChoices > BRIEF_LIMIT) {
      return {
        ok: false,
        status: 413,
        error: `brief is ${sizeWithoutChoices} bytes; the limit is ${BRIEF_LIMIT} bytes`,
      };
    }
    const keptCount = kept === undefined ? 0 : fitting.length - firstKept;
    const omittedChoiceNotes = totalChoices - keptCount;
    const included = tx
      .select({
        itemId: workTimeline.itemId,
        kind: workTimeline.kind,
        text: workTimeline.text,
      })
      .from(workTimeline)
      .where(kept === undefined ? required : sql`(${required}) or (${choices} and ${workTimeline.seq} >= ${kept.seq})`)
      .orderBy(workTimeline.seq)
      .all();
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
