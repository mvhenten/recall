import { eq } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb } from "./db";
import type { Caller } from "./device";
import { workDriverGrants, workDriverSeat } from "./schema/work";
import {
  bumpWorkChangeSeq,
  checkDriver,
  eligibleDriverGrant,
  readDriverSeat,
  recordHarnessEvidence,
  removeDriverGrant,
} from "./work";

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

export const revokeDriverGrant = (db: TenantDb, caller: Caller, signInId: string, now: number) =>
  db.transaction((tx) => {
    if (caller.via.kind !== "dashboard") {
      return { ok: false, status: 403, error: "only the dashboard can revoke a Driver grant (G4)" } as const;
    }
    const seq = removeDriverGrant(tx, caller.userId, signInId, now);
    return { ok: true, seat: readDriverSeat(tx, caller.userId), seq } as const;
  });
