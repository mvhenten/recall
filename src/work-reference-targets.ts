import { sql } from "drizzle-orm";
import type { components } from "../typespec/generated/paths";
import type { TenantDb } from "./db";
import { workItems } from "./schema/work";
import { searchArtifacts } from "./store";
import { acceptsReferenceKind, itemUrl } from "./work";

type ReferenceType = components["schemas"]["ReferenceType"];
type ReferenceTargetList = components["schemas"]["ReferenceTargetList"];
type ItemTargetMatch = components["schemas"]["ItemTargetMatch"];

const MATCHES_PER_KIND = 50;

export const searchReferenceTargets = async (
  db: TenantDb,
  userId: string,
  q: string,
  type: ReferenceType | undefined,
  publishesArtifacts: boolean,
  origin: string,
): Promise<ReferenceTargetList> => {
  const terms = q.match(/[\p{L}\p{N}\p{M}]+/gu);
  if (terms === null) return { targets: [] };
  const match = `(${terms.map((term) => `"${term}"*`).join(" OR ")})`;
  const items = acceptsReferenceKind(type, "Item")
    ? db.all<Omit<ItemTargetMatch, "url">>(sql`
        SELECT 'Item' AS kind, ${workItems.itemId} AS itemId, ${workItems.title} AS title
        FROM work_items_fts JOIN ${workItems} ON ${workItems.itemSeq} = work_items_fts.rowid
        WHERE work_items_fts MATCH ${`title : ${match}`} AND ${workItems.userId} = ${userId}
        ORDER BY rank, ${workItems.itemId}
        LIMIT ${MATCHES_PER_KIND}
      `)
    : [];
  const { artifacts } =
    publishesArtifacts && acceptsReferenceKind(type, "Artifact")
      ? await searchArtifacts(db, userId, "", "", `name : ${match}`, MATCHES_PER_KIND)
      : { artifacts: [] };
  return {
    targets: [
      ...items.map((match): ItemTargetMatch => ({ ...match, url: itemUrl(origin, match.itemId) })),
      ...artifacts.map(({ name }) => ({ kind: "Artifact" as const, name })),
    ],
  };
};
