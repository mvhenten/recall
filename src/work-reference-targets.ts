import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { components } from "../typespec/generated/paths";
import { TaskCreateSchema } from "../typespec/generated/schemas";
import type { TenantDb } from "./db";
import { fail, type Parsed } from "./model";
import { workItems } from "./schema/work";
import { readCursorJson, searchArtifacts } from "./store";

type ReferencePick = components["schemas"]["ReferencePick"];
export type ReferenceTarget = components["schemas"]["ReferenceTarget"];
type ReferenceType = components["schemas"]["ReferenceType"];
type ReferenceTargetList = components["schemas"]["ReferenceTargetList"];
type TargetRefusal = { ok: false; status: 400 | 404 | 409; error: string };
type TargetRead<T> = { ok: true; value: T } | TargetRefusal;
const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const invalidTarget = (error: string): TargetRefusal => ({ ok: false, status: 400, error });

const accepts = (type: ReferenceType | undefined, kind: ReferencePick["kind"]): boolean => {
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
  if (!accepts(type, kind)) return invalidTarget(`${type} does not accept a ${kind} target (R1)`);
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
    afterItem !== null && accepts(type, "Item")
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
    publishesArtifacts && afterArtifact !== null && accepts(type, "Artifact")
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
