import { z } from "zod";
import type { components } from "../typespec/generated/paths";
import {
  InboxMessagePostSchema,
  type InboxMessageSchema,
  InboxQuestionPostSchema,
  InboxReadOneSchema,
  InboxReadThroughSchema,
  InboxReplyPostSchema,
  InboxThreadPageSchema,
  InboxUnreadSchema,
  InboxWaitSchema,
  type ThreadArchiveSchema,
  type ThreadDeleteSchema,
  ThreadReadContextSchema,
} from "../typespec/generated/schemas";
import { DAY_MS } from "./model";

export const INBOX_RETENTION_MS = 30 * DAY_MS;
export const INBOX_CAPACITY = 1000;
export const INBOX_BODY_BYTES = 4096;
export const INBOX_PAGE_BYTES = 96 * 1024;

// The emitter writes no schema for a union of these models.
const InboxPostSchema = z.union([InboxMessagePostSchema, InboxReplyPostSchema, InboxQuestionPostSchema]);
export type InboxPost = z.infer<typeof InboxPostSchema>;
export type InboxMessage = z.infer<typeof InboxMessageSchema>;
export type InboxChange = Omit<components["schemas"]["WorkChanged"], "event">;
export type InboxThreadPage = z.infer<typeof InboxThreadPageSchema>;
export type ThreadArchive = z.infer<typeof ThreadArchiveSchema>;
export type ThreadDelete = z.infer<typeof ThreadDeleteSchema>;

export const inboxTargetNames = {
  you: "You",
  session: "Session",
  chat_agent: "ChatAgent",
  driver_seat: "DriverSeat",
} as const;

type StoredTargetKind = keyof typeof inboxTargetNames;
type TargetName = (typeof inboxTargetNames)[StoredTargetKind];
export const inboxTargetKinds = Object.fromEntries(
  Object.entries(inboxTargetNames).map(([kind, name]) => [name, kind]),
) as Record<TargetName, StoredTargetKind>;

export const threadBoxes = ["to-me", "from-me", "answered", "archived"] as const;
const threadListSchema = z.strictObject({
  box: z.enum(threadBoxes),
  about: InboxQuestionPostSchema.shape.about,
  targetKind: z
    .enum(inboxTargetNames)
    .transform((kind) => inboxTargetKinds[kind])
    .optional(),
  targetId: z.string().optional(),
  q: z.string().trim().optional(),
  unread: z.stringbool({ truthy: ["true"], falsy: ["false"], case: "sensitive" }).optional(),
  session_id: InboxQuestionPostSchema.shape.session_id,
  cursor: InboxThreadPageSchema.shape.nextCursor.default(""),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(100)).optional(),
});

export type ThreadListQuery = z.infer<typeof threadListSchema>;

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
export type InboxResult<T, Status extends number = InboxStatus> =
  | { ok: true; value: T }
  | { ok: false; status: Status; error: string };
export const inboxRefusal = (status: InboxStatus, error: string): InboxResult<never> => ({
  ok: false,
  status,
  error,
});

export const boundedText = (key: string, value: string, max: number): string | null =>
  value.trim() === "" || new TextEncoder().encode(value).length > max
    ? `${key} must be nonblank and at most ${max} UTF-8 bytes`
    : null;

export const parseInboxPost = (input: unknown): InboxResult<InboxPost> => {
  const parsed = InboxPostSchema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const post = parsed.data;
  const labels: [string, string, number][] = [
    ["sender", post.sender, 64],
    ["subject", post.subject, 160],
    ["body", post.body, INBOX_BODY_BYTES],
  ];
  if ("session_id" in post && post.session_id !== undefined) labels.push(["session_id", post.session_id, 64]);
  for (const [key, value, max] of labels) {
    const issue = boundedText(key, value, max);
    if (issue !== null) return inboxRefusal(400, issue);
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

export const parseInboxQuery = (input: unknown): InboxResult<InboxQuery> => {
  const parsed = InboxUnreadSchema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const { after = 0, limit = 10 } = parsed.data;
  return { ok: true, value: { after, limit } };
};

export const parseThreadList = (params: URLSearchParams): InboxResult<ThreadListQuery> => {
  const query = Object.fromEntries(params);
  if ([...params].length !== Object.keys(query).length) return inboxRefusal(400, "thread filters may be given once");
  const parsed = threadListSchema.safeParse(query);
  return parsed.success ? { ok: true, value: parsed.data } : inboxRefusal(400, parsed.error.message);
};

export const parseThreadRead = (params: URLSearchParams): InboxResult<z.infer<typeof ThreadReadContextSchema>> => {
  const query = Object.fromEntries(params);
  if ([...params].length !== Object.keys(query).length) return inboxRefusal(400, "session_id may be given once");
  const parsed = ThreadReadContextSchema.safeParse(query);
  return parsed.success ? { ok: true, value: parsed.data } : inboxRefusal(400, parsed.error.message);
};

export const parseThreadBatch = <T extends ThreadDelete>(input: unknown, schema: z.ZodType<T>): InboxResult<T> => {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return inboxRefusal(400, parsed.error.message);
  const duplicates = parsed.data.ids.filter((id, index, ids) => ids.indexOf(id) !== index);
  return duplicates.length
    ? inboxRefusal(400, `thread ids must be distinct: ${[...new Set(duplicates)].join(", ")}`)
    : { ok: true, value: parsed.data };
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
