import { and, eq } from "drizzle-orm";
import type { TenantTx } from "./db";
import type { Caller } from "./device";
import { workDriverSeat, workSessionCredentials } from "./schema/work";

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
  return { ok: false, status: 403, error: `Driver action: the Driver seat is held by ${holder}` };
};
