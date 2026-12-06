import { sql } from "drizzle-orm";
import type { TenantTx } from "./db";
import { workChangeSeq } from "./schema/work";

export const bumpWorkChangeSeq = (tx: TenantTx, userId: string): number =>
  tx
    .insert(workChangeSeq)
    .values({ userId, seq: 1 })
    .onConflictDoUpdate({ target: workChangeSeq.userId, set: { seq: sql`${workChangeSeq.seq} + 1` } })
    .returning({ seq: workChangeSeq.seq })
    .get().seq;
