import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { components } from "../typespec/generated/paths";
import { TaskCreateSchema } from "../typespec/generated/schemas";
import type { TenantDb } from "./db";
import { fail, type Parsed } from "./model";
import { workItems } from "./schema/work";
import { readCursorJson, searchArtifacts } from "./store";
import { acceptsReferenceKind } from "./work";

type ReferenceType = components["schemas"]["ReferenceType"];
type ReferenceTargetList = components["schemas"]["ReferenceTargetList"];
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });

const pickerCursor = z.tuple([TaskCreateSchema.shape.parentItemId.or(z.literal("")).nullable(), z.string().nullable()]);
const PAGE_PER_KIND = 50;

export const searchReferenceTargets = async (
  db: TenantDb,
  userId: string,
  q: string,
  type: ReferenceType | undefined,
  cursor: string,
  publishesArtifacts: boolean,
): Promise<Parsed<ReferenceTargetList>> => {
  const paging = pickerCursor.safeParse(cursor === "" ? ["", ""] : readCursorJson(cursor));
  if (!paging.success) return fail("cursor is malformed; pass the nextCursor of a previous page");
  const terms = q.match(/[\p{L}\p{N}\p{M}]+/gu);
  if (terms === null) return ok({ targets: [], nextCursor: "" });
  const match = `(${terms.map((term) => `"${term}"*`).join(" OR ")})`;
  const [afterItem, afterArtifact] = paging.data;
  const items =
    afterItem !== null && acceptsReferenceKind(type, "Item")
      ? db
          .select({ kind: sql<"Item">`'Item'`, itemId: workItems.itemId, title: workItems.title })
          .from(workItems)
          .where(
            and(
              eq(workItems.userId, userId),
              gt(workItems.itemId, afterItem),
              sql`${workItems.itemSeq} IN (
                SELECT rowid FROM work_items_fts WHERE work_items_fts MATCH ${`title : ${match}`}
              )`,
            ),
          )
          .orderBy(workItems.itemId)
          .limit(PAGE_PER_KIND + 1)
          .all()
      : [];
  const found =
    publishesArtifacts && afterArtifact !== null && acceptsReferenceKind(type, "Artifact")
      ? await searchArtifacts(db, userId, "", `name : ${match}`, PAGE_PER_KIND, afterArtifact)
      : { artifacts: [], cut: false };
  const page = items.slice(0, PAGE_PER_KIND);
  const nextItem = items.length > PAGE_PER_KIND ? (page.at(-1)?.itemId ?? null) : null;
  const nextArtifact = found.cut ? (found.artifacts.at(-1)?.name ?? null) : null;
  return ok({
    targets: [...page, ...found.artifacts.map(({ name }) => ({ kind: "Artifact" as const, name }))],
    nextCursor: nextItem === null && nextArtifact === null ? "" : btoa(JSON.stringify([nextItem, nextArtifact])),
  });
};
