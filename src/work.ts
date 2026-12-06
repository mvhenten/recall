import { and, eq, sql } from "drizzle-orm";
import type { TenantTx } from "./db";
import type { Caller } from "./device";
import { workChangeSeq, workDriverSeat, workSessionCredentials } from "./schema/work";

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

export const checkDriver = (
  tx: TenantTx,
  caller: Caller,
  sessionId?: string,
): ReturnType<typeof actorRefusal> | null => {
  const seat = tx
    .select({ signInId: workDriverSeat.signInId })
    .from(workDriverSeat)
    .where(eq(workDriverSeat.userId, caller.userId))
    .get();
  const { via } = caller;
  if (sessionId === undefined) {
    if (via.kind === "dashboard" && seat === undefined) return null;
    if (via.kind === "connector" && seat?.signInId === via.signInId) return null;
  }

  const holder = seat === undefined ? "You" : `chat agent sign-in ${seat.signInId}`;
  return actorRefusal(`Driver action: the Driver seat is held by ${holder}`);
};

export const bumpWorkChangeSeq = (tx: TenantTx, userId: string): number =>
  tx
    .insert(workChangeSeq)
    .values({ userId, seq: 1 })
    .onConflictDoUpdate({ target: workChangeSeq.userId, set: { seq: sql`${workChangeSeq.seq} + 1` } })
    .returning({ seq: workChangeSeq.seq })
    .get().seq;
