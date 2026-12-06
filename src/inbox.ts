import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  InboxMessagePostSchema,
  type InboxMessageSchema,
  InboxQuestionPostSchema,
  InboxReadOneSchema,
  InboxReadThroughSchema,
  InboxReplyPostSchema,
  InboxUnreadSchema,
  InboxWaitSchema,
} from "../typespec/generated/schemas";
import type { AccountDb, TenantTx } from "./db";
import { DAY_MS } from "./model";
import { clientFor } from "./oauth";
import type { inboxMessages } from "./schema/tenant";
import { workForemen, workItems, workOwners } from "./schema/work";

export const INBOX_RETENTION_MS = 30 * DAY_MS;
export const INBOX_CAPACITY = 1000;
export const INBOX_PAGE_BYTES = 96 * 1024;

// The emitter writes no schema for a union of these models.
const InboxPostSchema = z.union([InboxMessagePostSchema, InboxReplyPostSchema, InboxQuestionPostSchema]);
export type InboxPost = z.infer<typeof InboxPostSchema>;
export type InboxMessage = z.infer<typeof InboxMessageSchema>;
export type InboxRow = typeof inboxMessages.$inferSelect;

export interface InboxQuery {
  after: number;
  limit: number;
}

export interface InboxWait extends InboxQuery {
  timeout_seconds: number;
}

export type InboxRead = { id: number; up_to?: never } | { up_to: number; id?: never };
export interface InboxThread {
  message: InboxMessage;
  replies: InboxMessage[];
}

export interface InboxPage {
  messages: InboxMessage[];
  nextCursor: number;
}

type InboxStatus = 400 | 403 | 404 | 409 | 429;
export type InboxResult<T> = { ok: true; value: T } | { ok: false; status: InboxStatus; error: string };
export const inboxRefusal = (status: InboxStatus, error: string): InboxResult<never> => ({
  ok: false,
  status,
  error,
});

export const parseInboxPost = (input: unknown): InboxResult<InboxPost> => {
  const parsed = InboxPostSchema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const post = parsed.data;
  const labels: [string, string, number][] = [
    ["sender", post.sender, 64],
    ["subject", post.subject, 160],
    ["body", post.body, 4096],
  ];
  if ("session_id" in post && post.session_id !== undefined) labels.push(["session_id", post.session_id, 64]);
  for (const [key, value, max] of labels) {
    if (value.trim() === "" || new TextEncoder().encode(value).length > max) {
      return inboxRefusal(400, `${key} must be nonblank and at most ${max} UTF-8 bytes`);
    }
  }
  if (post.link !== undefined) {
    if (typeof post.link !== "string" || new TextEncoder().encode(post.link).length > 2048) {
      return inboxRefusal(400, "link must be an absolute HTTPS URL of at most 2048 UTF-8 bytes");
    }
    const url = URL.parse(post.link);
    if (url === null || url.protocol !== "https:" || !/^https:\/\//i.test(post.link)) {
      return inboxRefusal(400, "link must be an absolute HTTPS URL");
    }
  }
  return { ok: true, value: post };
};

export const parseInboxSession = (values: string[]): InboxResult<string | undefined> => {
  if (values.length === 0) return { ok: true, value: undefined };
  const parsed = InboxQuestionPostSchema.shape.session_id.safeParse(values[0]);
  return values.length === 1 &&
    parsed.success &&
    parsed.data?.trim() &&
    new TextEncoder().encode(parsed.data).length <= 64
    ? { ok: true, value: parsed.data }
    : inboxRefusal(400, "session_id must be nonblank and at most 64 UTF-8 bytes, given once");
};

export const resolveInboxTarget = (
  tx: TenantTx,
  userId: string,
  post: z.infer<typeof InboxQuestionPostSchema>,
): InboxResult<Pick<InboxRow, "targetKind" | "targetId" | "aboutItemId">> => {
  const { target, about } = post;
  const aboutItemId = about ?? "";
  if (target?.kind === "DriverSeat" && about === undefined) {
    return inboxRefusal(400, "a question to the Driver seat must name its subject item");
  }
  if (
    about !== undefined &&
    !tx
      .select({ id: workItems.itemId })
      .from(workItems)
      .where(and(eq(workItems.userId, userId), eq(workItems.itemId, about)))
      .get()
  ) {
    return inboxRefusal(404, "no such subject item");
  }
  switch (target?.kind) {
    case "DriverSeat":
      return { ok: true, value: { targetKind: "driver_seat", targetId: "", aboutItemId } };
    case "Session":
      return { ok: true, value: { targetKind: "session", targetId: target.sessionId, aboutItemId } };
    case "ChatAgent":
      return { ok: true, value: { targetKind: "chat_agent", targetId: target.clientId, aboutItemId } };
    case "ItemOwner": {
      const { itemId } = target;
      const foreman = tx
        .select({ sessionId: workForemen.sessionId })
        .from(workForemen)
        .where(and(eq(workForemen.userId, userId), eq(workForemen.itemId, itemId)))
        .get();
      if (foreman) return { ok: true, value: { targetKind: "session", targetId: foreman.sessionId, aboutItemId } };
      const owner = tx
        .select()
        .from(workOwners)
        .where(and(eq(workOwners.userId, userId), eq(workOwners.itemId, itemId)))
        .get();
      if (!owner) return inboxRefusal(404, "the item has no owner or foreman to ask");
      return { ok: true, value: { targetKind: owner.partyKind, targetId: owner.partyId, aboutItemId } };
    }
    default:
      return { ok: true, value: { targetKind: "you", targetId: "", aboutItemId } };
  }
};

export const inboxMessageOf = async (account: AccountDb, row: InboxRow): Promise<InboxMessage> => {
  const { id, sender, subject, body, link, kind, replyTo, sessionId, createdAt, expiresAt, readAt } = row;
  const message = { id, sender, subject, body, link, kind, replyTo, sessionId, createdAt, expiresAt, readAt };
  if (kind === "message") return message;
  const { targetKind, targetId } = row;
  let target: InboxMessage["target"];
  switch (targetKind) {
    case "you":
      target = { kind: "You" };
      break;
    case "driver_seat":
      target = { kind: "DriverSeat" };
      break;
    case "session":
      target = { kind: "Session", sessionId: targetId };
      break;
    case "chat_agent":
      target = {
        kind: "ChatAgent",
        clientId: targetId,
        clientName: (await clientFor(account, targetId))?.clientName ?? targetId,
      };
      break;
    default:
      throw new Error(`unknown inbox target kind: ${targetKind}`);
  }
  return {
    ...message,
    answerId: row.answerId || null,
    withdrawnAt: row.withdrawnAt || null,
    target,
    about: row.aboutItemId || null,
  };
};

export const parseInboxQuery = (input: unknown): InboxResult<InboxQuery> => {
  const parsed = InboxUnreadSchema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const { after = 0, limit = 10 } = parsed.data;
  return { ok: true, value: { after, limit } };
};

export const parseInboxWait = (input: unknown): InboxResult<InboxWait> => {
  const parsed = InboxWaitSchema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const { after = 0, limit = 10, timeout_seconds = 60 } = parsed.data;
  return { ok: true, value: { after, limit, timeout_seconds } };
};

export const parseInboxThread = (input: unknown): InboxResult<number> => {
  const parsed = InboxReadOneSchema.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data.id }
    : inboxRefusal(400, "an inbox id is a positive JSON safe integer");
};

export const parseInboxRead = (input: unknown): InboxResult<InboxRead> => {
  const one = InboxReadOneSchema.safeParse(input);
  if (one.success) return { ok: true, value: one.data };
  const through = InboxReadThroughSchema.safeParse(input);
  if (through.success) return { ok: true, value: through.data };
  return inboxRefusal(400, "read takes exactly one of positive id or nonnegative up_to, both JSON safe integers");
};
