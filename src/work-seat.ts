import { eq } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb } from "./db";
import type { Caller } from "./device";
import { refusal } from "./refusal";
import { workDriverGrants, workDriverSeat } from "./schema/work";
import {
  bumpWorkChangeSeq,
  checkDriver,
  type DriverSeatRow,
  eligibleDriverGrant,
  readDriverSeat,
  recordHarnessEvidence,
  removeDriverGrant,
  type WorkWrite,
  withEvidence,
} from "./work";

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
        clientName: workDriverGrants.clientName,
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
): WorkWrite<DriverSeatRow> =>
  db.transaction((tx) => {
    const { userId } = caller;
    const evidenceSeq = recordHarnessEvidence(tx, caller, sessionId);
    if (caller.via.kind !== "dashboard") {
      const denied = checkDriver(tx, caller, sessionId);
      if (denied !== null) return withEvidence(denied, evidenceSeq);
    }
    if (to.kind === "You") {
      tx.delete(workDriverSeat).where(eq(workDriverSeat.userId, userId)).run();
    } else {
      const { signInId } = to;
      if (!eligibleDriverGrant(tx, userId, signInId)) {
        return withEvidence(refusal(404, "no eligible Driver grant for that sign-in"), evidenceSeq);
      }
      tx.insert(workDriverSeat)
        .values({ userId, signInId, since: now })
        .onConflictDoUpdate({ target: workDriverSeat.userId, set: { signInId, since: now } })
        .run();
    }
    return {
      ok: true,
      value: readDriverSeat(tx, userId),
      change: { seq: bumpWorkChangeSeq(tx, userId), items: [], threads: [] },
    };
  });

export const revokeDriverGrant = (db: TenantDb, caller: Caller, signInId: string): WorkWrite<DriverSeatRow> =>
  db.transaction((tx) => {
    if (caller.via.kind !== "dashboard") {
      return refusal(403, "only the dashboard can revoke a Driver grant (G4)");
    }
    const seq = removeDriverGrant(tx, caller.userId, signInId);
    return {
      ok: true,
      value: readDriverSeat(tx, caller.userId),
      change: seq === undefined ? null : { seq, items: [], threads: [] },
    };
  });
