import { and, eq, notExists, sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb, TenantTx } from "./db";
import type { Caller } from "./device";
import {
  workChangeSeq,
  workDriverGrants,
  workDriverSeat,
  workHarnessSignIns,
  workSessionCredentials,
} from "./schema/work";

type ResolvedParty =
  | { partyKind: "session"; partyId: string }
  | { partyKind: "you"; partyId: ""; sessionLabel?: string }
  | { partyKind: "chat_agent"; partyId: string; sessionLabel?: string };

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

  // Keep the caller-supplied label for the write, separate from the party that authorizes it.
  return via.kind === "connector"
    ? { partyKind: "chat_agent", partyId: via.clientId, sessionLabel: sessionId }
    : { partyKind: "you", partyId: "", sessionLabel: sessionId };
};

export const actorRefusal = (rule: string): { ok: false; status: 403; error: string } => ({
  ok: false,
  status: 403,
  error: rule,
});

export const checkDriver = (tx: TenantTx, caller: Caller, sessionId?: string): DriverRefusal | null => {
  const seat = readDriverSeat(tx, caller.userId);
  const { via } = caller;
  if (sessionId === undefined) {
    if (via.kind === "dashboard" && !seat?.signInId) return null;
    if (
      via.kind === "connector" &&
      seat?.signInId === via.signInId &&
      eligibleDriverGrant(tx, caller.userId, via.signInId)
    )
      return null;
  }

  const holderClientId = seat?.clientId ?? undefined;
  return { ...actorRefusal(driverRefusalText(holderClientId === undefined ? "You" : "an MCP client")), holderClientId };
};

type DriverRefusal = ReturnType<typeof actorRefusal> & { holderClientId?: string };

export const driverRefusalText = (holder: string): string => `Driver action: the Driver seat is held by ${holder}`;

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
    .select({ signInId: workDriverSeat.signInId, clientId: workDriverGrants.clientId, since: workDriverSeat.since })
    .from(workDriverSeat)
    .leftJoin(
      workDriverGrants,
      and(eq(workDriverGrants.userId, workDriverSeat.userId), eq(workDriverGrants.signInId, workDriverSeat.signInId)),
    )
    .where(eq(workDriverSeat.userId, userId))
    .get();

const eligibleDriverGrant = (tx: TenantTx, userId: string, signInId: string) =>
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

export const grantDriver = (db: TenantDb, grant: typeof workDriverGrants.$inferInsert): number =>
  db.transaction((tx) => {
    tx.insert(workDriverGrants).values(grant).run();
    return bumpWorkChangeSeq(tx, grant.userId);
  });

export const listDriverGrants = (db: TenantDb, caller: Caller) =>
  db.transaction((tx) => {
    if (caller.via.kind !== "dashboard") {
      const refusal = checkDriver(tx, caller);
      if (refusal !== null) return refusal;
    }
    const grants = tx
      .select({
        signInId: workDriverGrants.signInId,
        clientId: workDriverGrants.clientId,
        createdAt: workDriverGrants.createdAt,
      })
      .from(workDriverGrants)
      .where(eq(workDriverGrants.userId, caller.userId))
      .all();
    return { ok: true, seat: readDriverSeat(tx, caller.userId), grants } as const;
  });

export const transferDriverSeat = (
  db: TenantDb,
  caller: Caller,
  { to, sessionId }: components["schemas"]["SeatTransfer"],
  now: number,
) =>
  db.transaction((tx) => {
    const { userId } = caller;
    const evidenceSeq = recordHarnessEvidence(tx, caller, sessionId, now);
    if (caller.via.kind !== "dashboard") {
      const refusal = checkDriver(tx, caller, sessionId);
      if (refusal !== null) return { ...refusal, seq: evidenceSeq };
    }
    const signInId = to.kind === "You" ? "" : to.signInId;
    if (to.kind === "ChatAgent" && !eligibleDriverGrant(tx, userId, signInId)) {
      return { ok: false, status: 404, error: "no eligible Driver grant for that sign-in", seq: evidenceSeq } as const;
    }
    tx.insert(workDriverSeat)
      .values({ userId, signInId, since: now })
      .onConflictDoUpdate({ target: workDriverSeat.userId, set: { signInId, since: now } })
      .run();
    return { ok: true, seat: readDriverSeat(tx, userId), seq: bumpWorkChangeSeq(tx, userId) } as const;
  });

const removeDriverGrant = (tx: TenantTx, userId: string, signInId: string, now: number): number | undefined => {
  const removed = tx
    .delete(workDriverGrants)
    .where(grantKey(userId, signInId))
    .returning({
      signInId: workDriverGrants.signInId,
    })
    .get();
  if (removed === undefined) return undefined;
  tx.update(workDriverSeat)
    .set({ signInId: "", since: now })
    .where(and(eq(workDriverSeat.userId, userId), eq(workDriverSeat.signInId, signInId)))
    .run();
  return bumpWorkChangeSeq(tx, userId);
};

export const revokeDriverGrant = (db: TenantDb, caller: Caller, signInId: string, now: number) =>
  db.transaction((tx) => {
    if (caller.via.kind !== "dashboard") {
      return { ...actorRefusal("only the dashboard can revoke a Driver grant (G4)"), seq: undefined };
    }
    const seq = removeDriverGrant(tx, caller.userId, signInId, now);
    return { ok: true, seat: readDriverSeat(tx, caller.userId), seq } as const;
  });

export const recordHarnessEvidence = (
  tx: TenantTx,
  { userId, via }: Caller,
  sessionId: string | undefined,
  now: number,
): number | undefined => {
  if (sessionId === undefined || via.kind !== "connector") return undefined;
  tx.insert(workHarnessSignIns).values({ userId, signInId: via.signInId }).onConflictDoNothing().run();
  return removeDriverGrant(tx, userId, via.signInId, now);
};
