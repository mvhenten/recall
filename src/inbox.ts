import { z } from "zod";
import type { components } from "../typespec/generated/paths";
import {
  AskInputSchema,
  ChatAgentPartySchema,
  SessionPartySchema,
  TaskCreateSchema,
  YouPartySchema,
} from "../typespec/generated/schemas";
import { DAY_MS } from "./model";

export const INBOX_RETENTION_MS = 30 * DAY_MS;
export const INBOX_CAPACITY = 1000;
export const INBOX_BODY_BYTES = 4096;
export const INBOX_PAGE_BYTES = 96 * 1024;

// These validators are used by the retained store operations.
const inboxId = z.int().positive();
const inboxCursor = z.int().nonnegative();
const messageFields = {
  sender: z.string().min(1).max(64),
  subject: z.string().min(1).max(160),
  body: AskInputSchema.shape.text,
  link: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048)
    .optional(),
};
const ItemOwnerTargetSchema = z.strictObject({
  kind: z.literal("ItemOwner"),
  itemId: TaskCreateSchema.shape.parentItemId,
});
const InboxQuestionPostSchema = z.strictObject({
  ...messageFields,
  kind: z.literal("question"),
  reply_to: inboxId.optional(),
  session_id: AskInputSchema.shape.sessionId,
  target: z
    .discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema, ItemOwnerTargetSchema])
    .optional(),
  about: TaskCreateSchema.shape.parentItemId.optional(),
  options: AskInputSchema.shape.options,
});
const plainFields = { ...messageFields, kind: z.literal("message").optional() };
const InboxPostSchema = z.union([
  z.strictObject(plainFields),
  z.strictObject({
    ...plainFields,
    reply_to: inboxId,
    session_id: AskInputSchema.shape.sessionId,
    as: z.enum(["answer", "reply"]).optional(),
  }),
  InboxQuestionPostSchema,
]);
const InboxUnreadSchema = z.strictObject({
  after: inboxCursor.optional(),
  limit: z.int().min(1).max(20).optional(),
});
const InboxReadOneSchema = z.strictObject({ id: inboxId });
const InboxReadThroughSchema = z.strictObject({ up_to: inboxCursor });

export type InboxPost = z.infer<typeof InboxPostSchema>;
export interface InboxMessage {
  id: number;
  sender: string;
  subject: string;
  body: string;
  link: string | null;
  kind: "message" | "question";
  replyTo: number | null;
  sessionId: string | null;
  createdAt: number;
  expiresAt: number;
  readAt: number | null;
  answerId?: number | null;
  withdrawnAt?: number | null;
  target?: z.infer<typeof InboxQuestionPostSchema>["target"];
  about?: string | null;
  options?: string[];
  archived?: boolean;
  readerRole?: "Sender" | "Target" | null;
  unread?: boolean;
}
export type InboxChange = Omit<components["schemas"]["WorkChanged"], "event">;
export interface InboxThreadPage {
  threads: InboxMessage[];
  nextCursor: string;
}
export type ThreadDelete = { ids: number[]; session_id?: string };
export type ThreadArchive = ThreadDelete & { archived: boolean };

export const inboxTargetNames = {
  you: "You",
  session: "Session",
  chat_agent: "ChatAgent",
} as const;

type StoredTargetKind = keyof typeof inboxTargetNames;
type TargetName = (typeof inboxTargetNames)[StoredTargetKind];
export const inboxTargetKinds = Object.fromEntries(
  Object.entries(inboxTargetNames).map(([kind, name]) => [name, kind]),
) as Record<TargetName, StoredTargetKind>;

export interface ThreadListQuery {
  box: "to-me" | "from-me" | "answered" | "archived";
  about?: string;
  targetKind?: StoredTargetKind;
  targetId?: string;
  q?: string;
  unread?: boolean;
  session_id?: string;
  cursor: string;
  limit?: number;
}

export interface InboxQuery {
  after: number;
  limit: number;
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

export const parseQuery = <T>(params: URLSearchParams, schema: z.ZodType<T>): InboxResult<T> => {
  const query = Object.fromEntries(params);
  if (params.size !== Object.keys(query).length) return inboxRefusal(400, "query parameters may be given once");
  const parsed = schema.safeParse(query);
  return parsed.success ? { ok: true, value: parsed.data } : inboxRefusal(400, parsed.error.message);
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
