import { z } from "zod";
import {
  AskInputSchema,
  AssignItemRequestSchema,
  BlockSchema,
  CreateItemRequestSchema,
  CreateProjectRequestSchema,
  DecideInputSchema,
  DropSchema,
  EpicPatchSchema,
  ItemLevelSchema,
  ItemQuestionSchema,
  MeetSchema,
  NoteKindSchema,
  ProjectStateSchema,
  ReferenceAddSchema,
  ReferenceTypeSchema,
  StoryPatchSchema,
  TaskPatchSchema,
  TimelineEntryKindSchema,
  UnblockSchema,
} from "../typespec/generated/schemas";
import type { Device } from "./device";
import { inboxTargetNames, threadBoxes } from "./inbox";
import {
  type DayBounds,
  dayBounds,
  dayWindow,
  GLOBAL_TAG,
  isRepoTag,
  type Labels,
  MAX_SESSION_TEXT_CHARS,
  type Memory,
  type MemoryType,
  type Mode,
  type ModelTotals,
  memoryTypes,
  modes,
  type Parsed,
  type Peek,
  parseTags,
  pending,
  REPO_TAG,
  repoLabel,
  type Session,
  type SessionTime,
  type SessionUsage,
  type SessionUsageQuery,
  type TimeTotals,
  USAGE_MONTH_DAYS,
  type UsagePeriod,
  type UsageQuery,
  type UsageReading,
  usageDay,
  usagePeriods,
} from "./model";
import { groupBy, type ModelReport, modelReports, type TokenReport, tokenReport, turnsIn } from "./usage";
import { sessionNameOf, type V2Device, type V2Peek, type V2Session } from "./v2";

// The tool names cli/src/mcp.rs serves, with their schemas written out here. The Rust side derives
// its own from #[tool] macros, so the two sets are maintained separately and the wording differs
// where this end has no repo tag to read: both search every memory, but there a search ranks the
// current repo's first and here it ranks by score alone, and a project or reference save is
// refused here rather than tagged. A tool added to one side is therefore a known gap on the other
// until it is added there too. Publishing takes HTML content here instead of a disk path, since
// this end holds no working copy. The two listings are this end's own: a harness with a shell runs recall
// sessions and recall devices for them, and one without a shell had no way at all to learn what it
// can send to.

export interface SearchArgs {
  query: string;
  mode: Mode;
  scope: string[];
}

export interface NameArgs {
  name: string;
}

export interface ListArgs {
  tags: string[];
  since: number;
  limit: number;
  cursor: string;
}

export interface SaveArgs {
  name: string;
  description: string;
  type: MemoryType;
  body: string;
  tags: string[];
}

export interface EditArgs {
  name: string;
  description: string | undefined;
  type: MemoryType | undefined;
  body: string | undefined;
  addTags: string[];
  removeTags: string[];
}

export interface SendArgs {
  to: string;
  message: string;
}

export interface PeekArgs {
  session: string;
}

// What a per-session call asks for: the read's own query, plus the session it was asked about by
// whatever name the caller had for it, which is resolved to an id before the read.
export interface SessionUsageArgs extends Omit<SessionUsageQuery, "sessionId"> {
  session: string;
}

export interface ToolSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties: false;
  oneOf?: Array<{ required: string[] }>;
  anyOf?: ToolSchema[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: ToolSchema;
}

// What a connector's search answers with, the same five the stdio server asks for. A result
// carries the whole memory, so this is spent straight out of the agent's context window.
export const SEARCH_LIMIT = 5;
const LIST_LIMIT = 20;

const text = (description: string): Record<string, unknown> => ({ type: "string", description });
const strings = (description: string): Record<string, unknown> => ({
  type: "array",
  items: { type: "string" },
  description,
});
const flag = (description: string): Record<string, unknown> => ({ type: "boolean", description });

const schema = (properties: Record<string, unknown>, required: string[] = []): ToolSchema => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false,
});

const NAME_SCHEMA = schema({ name: text("The memory's kebab-case name.") }, ["name"]);

const inboxCursor = (description: string, minimum = 0): Record<string, unknown> => ({
  type: "integer",
  minimum,
  maximum: Number.MAX_SAFE_INTEGER,
  description,
});
const inboxUnreadProperties = {
  after: {
    ...inboxCursor("Unread ids greater than this cursor. Use 0 to reconnect and recover the unread backlog."),
    default: 0,
  },
  limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
};
const inboxSession = {
  ...text(
    "The caller's session for party resolution, at most 64 UTF-8 bytes. On a question it is also the wake address.",
  ),
  minLength: 1,
  maxLength: 64,
};
const inboxBatch = {
  ids: {
    type: "array",
    items: inboxCursor("A question id.", 1),
    minItems: 1,
    maxItems: 100,
    uniqueItems: true,
  },
  session_id: inboxSession,
};

const INBOX_TOOLS: ToolDefinition[] = [
  {
    name: "recall_inbox_post",
    description:
      "Post a retained message to this user's inbox. Sender is a caller-supplied label, never authorization. Messages expire after 30 days. Works independently of transient messaging and board pickup. Every question for the user always goes here, never in chat: post kind question with enough context to be answered cold, numbered options with your recommendation first, and your session_id. To answer a question, post with reply_to set to its id and as answer; recall attempts one answer.posted delivery to each webhook registered at that moment. A client that can subscribe checks GET /v2/webhooks for an existing answer.posted webhook for its receiver and reuses it. It registers one with POST /v2/webhooks only when none exists, once per receiver and never per question, and always before it posts the question. It then ends its turn and reads the answer with recall_inbox_thread when notified. A client without a subscription reads the answer later with recall_inbox_thread.",
    inputSchema: schema(
      {
        sender: { ...text("Nonblank caller-supplied label, at most 64 UTF-8 bytes."), minLength: 1, maxLength: 64 },
        subject: { ...text("Nonblank subject, at most 160 UTF-8 bytes."), minLength: 1, maxLength: 160 },
        body: { ...text("Nonblank body, at most 4096 UTF-8 bytes."), minLength: 1, maxLength: 4096 },
        link: {
          ...text("Absolute HTTPS URL, at most 2048 UTF-8 bytes."),
          maxLength: 2048,
          pattern: "^[hH][tT][tT][pP][sS]://[^/\\s]+",
        },
        kind: {
          type: "string",
          enum: ["message", "question"],
          default: "message",
          description: "A question is one an agent waits on an answer to.",
        },
        session_id: inboxSession,
        options: { type: "array", items: { type: "string", minLength: 1, maxLength: 200 }, maxItems: 6 },
        reply_to: inboxCursor("The retained message this one replies to.", 1),
        as: {
          type: "string",
          enum: ["answer", "reply"],
          description:
            "Whether a reply to a question is its answer or a reply. When omitted, a reply to an open, unanswered question is its answer when the caller is its target, or a chat agent on a question to You, and a reply otherwise.",
        },
      },
      ["sender", "subject", "body"],
    ),
  },
  {
    name: "recall_inbox_archive",
    description:
      "Dismiss inbox threads by archiving them for yourself and marking them read. Set archived to false to restore threads to your inbox.",
    inputSchema: schema({ ...inboxBatch, archived: flag("Archive the threads when true, restore them when false.") }, [
      "ids",
      "archived",
    ]),
  },
  {
    name: "recall_inbox_delete",
    description: "Delete inbox threads for everyone. Only closed threads can be deleted.",
    inputSchema: schema(inboxBatch, ["ids"]),
  },
  {
    name: "recall_inbox_threads",
    description:
      "List inbox threads you take part in. Filter by box, subject item, target, unread status or text in the question, replies and subject item's title.",
    inputSchema: schema(
      {
        box: { type: "string", enum: threadBoxes },
        about: text("Subject item id."),
        targetKind: { type: "string", enum: Object.values(inboxTargetNames) },
        targetId: text("Target session or client id."),
        q: text("Text to find."),
        unread: flag("Filter by unread status."),
        session_id: inboxSession,
        cursor: { type: "string", maxLength: 2048 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      ["box"],
    ),
  },
  {
    name: "recall_inbox_withdraw",
    description: "Withdraw an unanswered question. A repeat succeeds.",
    inputSchema: schema({ id: inboxCursor("The question id.", 1), session_id: inboxSession }, ["id"]),
  },
  {
    name: "recall_inbox_thread_read",
    description: "Mark a thread read for yourself.",
    inputSchema: schema({ id: inboxCursor("The question id.", 1), session_id: inboxSession }, ["id"]),
  },
  {
    name: "recall_inbox_unread",
    description:
      "Read this user's retained unread messages in ascending id order. Returns {messages,nextCursor}, bounded to 96 KiB. Reading and advancing the cursor do not acknowledge messages. Shared across chats; reads do not claim work.",
    inputSchema: schema(inboxUnreadProperties),
  },
  {
    name: "recall_inbox_mark_read",
    description:
      "Explicitly acknowledge exactly one id or all retained unread ids through up_to. Returns {updated}. Shared user read state; higher ids stay unread. A repeated acknowledgement updates zero messages; an absent or expired id is an error.",
    inputSchema: {
      ...schema({
        id: inboxCursor("One message to acknowledge.", 1),
        up_to: inboxCursor("Acknowledge retained unread messages at or below this cursor."),
      }),
      oneOf: [{ required: ["id"] }, { required: ["up_to"] }],
    },
  },
  {
    name: "recall_inbox_thread",
    description:
      "Read one retained inbox message and its replies, oldest first. Returns {message,replies}; reading acknowledges nothing. An asking agent reads its question's answers here by the question's id. An absent or expired id is an error.",
    inputSchema: schema({ id: inboxCursor("The message whose thread to read.", 1), session_id: inboxSession }, ["id"]),
  },
  {
    name: "recall_inbox_wait",
    description:
      "Wait for this user's unread inbox messages, reading immediately then polling until messages or timeout. Returns {messages,nextCursor}; timeout returns an empty page. Does not acknowledge or claim messages. Loop with nextCursor and explicitly mark processed messages read. Reconnect from after=0. A suspended chat does not keep running.",
    inputSchema: schema({
      ...inboxUnreadProperties,
      timeout_seconds: { type: "integer", minimum: 0, maximum: 120, default: 60 },
    }),
  },
];

const ARTIFACT_NAME = { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" };

// Which artifact type fits which content. The connector's instructions carry the same guidance.
export const ARTIFACT_TYPES =
  "Prose, notes, specs and reports are a document: markdown recall renders and readers comment on. A designed or interactive page is a site: HTML with its own stylesheets, scripts, fonts and images. Recorded tracks are audio, played as one artifact.";

const SHARE_RULES =
  "A share is for the owner's own artifact, and another user's artifact is refused. A page someone called confidential stays private unless its owner says otherwise. A link share opens with no sign-in for anyone holding the URL.";

const ARTIFACT_VERSION = {
  type: "integer",
  minimum: 0,
  maximum: 2_147_483_647,
  description: "A version number recall_versions lists. Omit for the current version.",
};
const COMMENT_ID = {
  type: "string",
  minLength: 1,
  maxLength: 100,
  description: "The artifactCommentId a listing shows.",
};
const COMMENT_BODY = { type: "string", minLength: 1, maxLength: 32_768 };
const SESSION_ID = {
  type: "string",
  minLength: 1,
  maxLength: 64,
  description: "Your session ID.",
};
const COMMENTER_SESSION = {
  ...SESSION_ID,
  description: "Your session ID. A comment never wakes the session that wrote it.",
};
const COMMENT_STATUS = { type: "string", enum: ["Open", "Resolved"] };
const REVIEW_PAGE = {
  limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
  cursor: { type: "string", maxLength: 2_048, description: "The nextCursor of the previous page." },
};

// Reading and reviewing an artifact: yours, one another account invited you to, or one published
// for the whole account to read.
const REVIEW_TOOLS: ToolDefinition[] = [
  {
    name: "recall_read",
    description:
      "Read one text file of an artifact: text/*, application/json or image/svg+xml, at most 65,536 bytes a call, cut on a UTF-8 character boundary. Each file of an artifact reads on its own path, as recall_versions lists it; download an image or a track from the url recall_versions gives it. Returns {name, path, artifactVersion, contentType, bytes, offset, text, nextCursor}. Pass nextCursor alone with name to read on; an empty nextCursor ends the file. Each call checks access again, and a cursor stays on the version it started on.",
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        path: text("The file to read, as recall_versions lists it. Defaults to the version's entry file."),
        artifactVersion: ARTIFACT_VERSION,
        cursor: { type: "string", maxLength: 2_048, description: "The nextCursor of the previous call." },
      },
      ["name"],
    ),
  },
  {
    name: "recall_versions",
    description:
      "List every version of an artifact, newest first, the current one included. recall keeps every version until the artifact is unpublished. Each version lists its files, and each file reads on its own path. A file's url is a download address minted for you and valid 12 hours: fetch an image or a track from it with curl. Returns {versions}.",
    inputSchema: schema({ name: ARTIFACT_NAME }, ["name"]),
  },
  {
    name: "recall_revert",
    description:
      "Copy a kept version's files into a new version of an artifact you can write. The title, description and permissions stay as they are. Returns the new current version.",
    inputSchema: schema(
      { name: ARTIFACT_NAME, artifactVersion: { ...ARTIFACT_VERSION, description: "The version to copy." } },
      ["name", "artifactVersion"],
    ),
  },
  {
    name: "recall_comments",
    description:
      "List the comments on an artifact's kept versions, oldest first. Returns {comments, anchors, replies, nextCursor, total}: each comment's quote is in anchors, and replies holds at most its first 10 replies. A comment whose replyCursor is not empty has more, which recall_comment_replies reads.",
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        artifactVersion: { ...ARTIFACT_VERSION, description: "Only comments on this version." },
        status: COMMENT_STATUS,
        ...REVIEW_PAGE,
      },
      ["name"],
    ),
  },
  {
    name: "recall_comment_replies",
    description: "List the replies to one comment, oldest first. Returns {replies, nextCursor}.",
    inputSchema: schema({ name: ARTIFACT_NAME, artifactCommentId: COMMENT_ID, ...REVIEW_PAGE }, [
      "name",
      "artifactCommentId",
    ]),
  },
  {
    name: "recall_comment",
    description:
      "Comment on one version of an artifact, optionally quoting a passage of one of its files. Returns {comment, anchors}.",
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        body: { ...COMMENT_BODY, description: "The comment, at most 32,768 characters." },
        artifactVersion: ARTIFACT_VERSION,
        session_id: COMMENTER_SESSION,
        quote: {
          type: "object",
          description: "The passage the comment is about, as a W3C TextQuoteSelector on one file.",
          properties: {
            path: { type: "string", minLength: 1, maxLength: 512 },
            exact: { type: "string", minLength: 1, maxLength: 2_000 },
            prefix: { type: "string", maxLength: 200, description: "The text just before the quote, or empty." },
            suffix: { type: "string", maxLength: 200, description: "The text just after the quote, or empty." },
          },
          required: ["path", "exact", "prefix", "suffix"],
          additionalProperties: false,
        },
      },
      ["name", "body"],
    ),
  },
  {
    name: "recall_comment_reply",
    description: "Reply to one comment on an artifact. A reply leaves the comment's status as it is.",
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        artifactCommentId: COMMENT_ID,
        body: { ...COMMENT_BODY, description: "The reply, at most 32,768 characters." },
        session_id: COMMENTER_SESSION,
      },
      ["name", "artifactCommentId", "body"],
    ),
  },
  {
    name: "recall_comment_status",
    description:
      "Resolve or reopen one comment. Only the comment's author account or the artifact's owner can. Returns the comment.",
    inputSchema: schema({ name: ARTIFACT_NAME, artifactCommentId: COMMENT_ID, status: COMMENT_STATUS }, [
      "name",
      "artifactCommentId",
      "status",
    ]),
  },
];

const workSession = text("Your session ID.");
const itemIdSchema = z.string().describe("The item's ID.");
const itemId = z.toJSONSchema(itemIdSchema);
const questionIdSchema = ItemQuestionSchema.shape.questionId.describe("The question's ID.");
const questionId = z.toJSONSchema(questionIdSchema);
const projectId = text("The project's ID.");
const itemKind = z.toJSONSchema(ItemLevelSchema);
const transitions = [UnblockSchema, BlockSchema, MeetSchema, DropSchema];
const itemState = z.toJSONSchema(z.enum(transitions.map(({ shape }) => shape.to.value)));
const noteKind = z.toJSONSchema(NoteKindSchema);
const referenceType = z.toJSONSchema(ReferenceTypeSchema);
const itemVersion = { type: "integer", description: "The item's current version." };
const cursor = text("The nextCursor from the preceding page.");
const queryText = text("Search text.");
const trackerRead = (properties: Record<string, unknown>, required?: string[]) =>
  schema({ ...properties, session_id: text("Your session ID.") }, required);
const trackerWrite = (properties: Record<string, unknown>, required: string[]) =>
  schema({ ...properties, session_id: workSession }, required);
const contractWrite = (body: z.ZodObject) => {
  const { properties, required = [] } = z.toJSONSchema(body.omit({ sessionId: true }));
  if (properties === undefined) throw new Error("work request schema has no properties");
  return trackerWrite(properties, required);
};
const itemWrite = (variants: z.ZodObject[], discriminator: Record<string, unknown>, required: string[]): ToolSchema => {
  const anyOf = variants.map((body) => contractWrite(body.extend({ itemId: itemIdSchema })));
  const properties = Object.assign({}, ...anyOf.map((variant) => variant.properties), discriminator);
  return { ...schema(properties, ["itemId", ...required]), anyOf };
};

const TRACKER_TOOLS: ToolDefinition[] = [
  {
    name: "recall_work_projects",
    description: "List projects with rollups and counters. Every party can read them.",
    inputSchema: trackerRead({ state: z.toJSONSchema(ProjectStateSchema), level: itemKind }),
  },
  {
    name: "recall_work_items",
    description: "List item cards. Every party can read them. With kind set, parent matches descendants of that kind.",
    inputSchema: trackerRead({
      kind: itemKind,
      q: queryText,
      parent: itemId,
      state: itemState,
      stalled: flag("Filter by stalled status."),
      questions: flag("Filter by whether the item has open questions."),
      project: projectId,
      cursor,
    }),
  },
  {
    name: "recall_work_item",
    description:
      "Read an item with its memberships, references, sessions and questions. Pass questionId to read just that question on the item, including its answer. Every party can read it.",
    inputSchema: trackerRead({ itemId, questionId }, ["itemId"]),
  },
  {
    name: "recall_work_timeline",
    description: "Read an item's timeline, newest first. Every party can read it.",
    inputSchema: trackerRead({ itemId, entry: z.toJSONSchema(TimelineEntryKindSchema), kind: noteKind, cursor }, [
      "itemId",
    ]),
  },
  {
    name: "recall_work_brief",
    description: "Read an item's compiled brief. Every party can read it.",
    inputSchema: trackerRead({ itemId }, ["itemId"]),
  },
  {
    name: "recall_work_targets",
    description: "Search item and artifact reference targets for a reference type. Every party can search.",
    inputSchema: trackerRead({ q: queryText, type: referenceType }, ["q"]),
  },
  {
    name: "recall_work_project_create",
    description: "Create a project.",
    inputSchema: contractWrite(CreateProjectRequestSchema),
  },
  {
    name: "recall_work_project_archive",
    description: "Archive a project.",
    inputSchema: trackerWrite({ projectId }, ["projectId"]),
  },
  {
    name: "recall_work_project_add",
    description: "Add items to an open project.",
    inputSchema: trackerWrite({ projectId, itemIds: strings("The IDs of the items to add.") }, [
      "projectId",
      "itemIds",
    ]),
  },
  {
    name: "recall_work_project_remove",
    description: "Remove a direct member from an open project.",
    inputSchema: trackerWrite({ projectId, itemId }, ["projectId", "itemId"]),
  },
  {
    name: "recall_work_item_create",
    description: "Create an open item, with an optional initial assignment.",
    inputSchema: trackerWrite(
      {
        item: z.toJSONSchema(CreateItemRequestSchema.shape.item),
        assignment: z.toJSONSchema(AssignItemRequestSchema.shape.assignment),
      },
      ["item"],
    ),
  },
  {
    name: "recall_work_item_edit",
    description: "Edit an item. Omitted fields keep their values.",
    inputSchema: itemWrite([TaskPatchSchema, StoryPatchSchema, EpicPatchSchema], { kind: itemKind }, [
      "kind",
      "itemVersion",
    ]),
  },
  {
    name: "recall_work_transition",
    description: "Change an item's state.",
    inputSchema: itemWrite(transitions, { to: itemState }, ["to"]),
  },
  {
    name: "recall_work_assign",
    description: "Assign a task or epic owner or a story's foreman.",
    inputSchema: trackerWrite({ itemId, assignment: z.toJSONSchema(AssignItemRequestSchema.shape.assignment) }, [
      "itemId",
      "assignment",
    ]),
  },
  {
    name: "recall_work_note",
    description: "Append a note to an item.",
    inputSchema: trackerWrite({ itemId, kind: noteKind, text: text("The note's text.") }, ["itemId", "kind", "text"]),
  },
  {
    name: "recall_work_ask",
    description:
      "Ask a question on an item. Include enough context to answer it and put the recommended option first. The target defaults to You. Pass your session_id to receive the answer event for your session.",
    inputSchema: contractWrite(AskInputSchema.extend({ itemId: itemIdSchema })),
  },
  {
    name: "recall_work_answer",
    description: "Answer a question on an item.",
    inputSchema: contractWrite(DecideInputSchema.extend({ itemId: itemIdSchema, questionId: questionIdSchema })),
  },
  {
    name: "recall_work_withdraw",
    description: "Withdraw an unanswered question on an item.",
    inputSchema: trackerWrite({ itemId, questionId }, ["itemId", "questionId"]),
  },
  {
    name: "recall_work_reference_add",
    description: "Add a reference to an item.",
    inputSchema: trackerWrite(
      { itemId, type: referenceType, target: z.toJSONSchema(ReferenceAddSchema.shape.target) },
      ["itemId", "type", "target"],
    ),
  },
  {
    name: "recall_work_reference_remove",
    description: "Remove a reference from an item.",
    inputSchema: trackerWrite({ itemId, referenceId: text("The reference's ID.") }, ["itemId", "referenceId"]),
  },
];

const columnId = text("The board column's ID.");
const columnName = { ...text("The column's name."), minLength: 1, maxLength: 40 };

const COLUMN_TOOLS: ToolDefinition[] = [
  {
    name: "recall_work_columns",
    description: "List the board's columns. Every party can read them.",
    inputSchema: schema({ session_id: text("Your session ID.") }),
  },
  {
    name: "recall_work_column_create",
    description: "Add a board column.",
    inputSchema: schema(
      {
        name: columnName,
        holds: { type: "string", enum: ["Open", "Done"], description: "The class of items the column holds." },
        after: text("Insert after this column ID. Omit to insert first."),
      },
      ["name", "holds"],
    ),
  },
  {
    name: "recall_work_column_rename",
    description: "Rename a board column.",
    inputSchema: schema({ columnId, name: columnName }, ["columnId", "name"]),
  },
  {
    name: "recall_work_columns_reorder",
    description: "Reorder the board's columns.",
    inputSchema: schema(
      {
        columnIds: strings("Every column ID exactly once, including hidden columns, in the new order."),
      },
      ["columnIds"],
    ),
  },
  {
    name: "recall_work_column_hide",
    description: "Hide or show a board column.",
    inputSchema: schema({ columnId, hidden: flag("True to hide the column, false to show it.") }, [
      "columnId",
      "hidden",
    ]),
  },
  {
    name: "recall_work_place",
    description: "Move a card to a column.",
    inputSchema: schema(
      {
        itemId,
        columnId,
        itemVersion,
        session_id: workSession,
      },
      ["itemId", "columnId", "itemVersion"],
    ),
  },
];

export const TOOLS: ToolDefinition[] = [
  ...INBOX_TOOLS,
  ...COLUMN_TOOLS,
  ...TRACKER_TOOLS,
  {
    name: "recall_work_decisions",
    description: "Read the decision queue and its past seven days of decisions. Every party can read it.",
    inputSchema: schema({}),
  },
  {
    name: "recall_publish",
    description: `Publish one file as an artifact. ${ARTIFACT_TYPES} This tool takes one HTML page as a site or one markdown file as a document, sent as content. Anything with several files, such as a mockup with separate images, or with binary files, such as audio, goes through recall_publish_ticket. A new artifact is private and takes its name as title unless title is given. Republishing your own artifact of the same type replaces its file at the same URL and keeps its permissions, shares and creation time; title and description change only when given. Another type under the name and other users' artifacts are refused. Returns ArtifactView metadata, never the content.`,
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        type: {
          type: "string",
          enum: ["site", "document"],
          default: "site",
          description: "site for HTML, stored as index.html; document for markdown, stored as index.md.",
        },
        content: {
          type: "string",
          minLength: 1,
          maxLength: 16_777_216,
          description:
            "HTML for a site or markdown for a document, nonblank, at most 16,777,216 UTF-8 encoded bytes (inclusive). Preserved verbatim.",
        },
        title: { type: "string", maxLength: 200, description: "The heading the artifact's page carries." },
        description: { type: "string", maxLength: 500, description: "One line under the title." },
        session_id: { ...SESSION_ID, description: "Your session ID. A comment on this version wakes this session." },
      },
      ["name", "content"],
    ),
  },
  {
    name: "recall_publish_ticket",
    description: `Mint a 15-minute upload token that publishes one artifact of several or binary files from a shell. ${ARTIFACT_TYPES} Use this for a site with its own stylesheets, scripts, fonts or images, a document with images, or audio. Entry rule: a site lists index.html first; a document lists its .md file first, with its images beside it; audio lists every track in play order, each ending .mp3, .m4a, .aac, .ogg, .opus, .wav or .flac. Write manifest.json as {"type", "title", "description", "read": "private" or "account", "write": "owner" or "account", "files": [{"path", "bytes", "contentType"}]}. A path is segments joined by /, case kept, at most 512 UTF-8 bytes, with no leading /, no empty, . or .. segment. Pages reference their other files by relative paths, such as css/site.css or img/photo-01.jpg. bytes is each file's exact size, as wc -c prints it. contentType is optional; without it the extension decides. Limits: 200 files and 64 MB in all. Send the manifest first, then one part per file in manifest order:
curl -X PUT "$UPLOAD_URL" -H "authorization: Bearer $UPLOAD_TOKEN" -F 'manifest=<manifest.json;type=application/json' -F 'f=@index.html' -F 'f=@css/site.css' -F 'f=@img/photo-01.jpg'
The token publishes this one name. It creates the artifact or replaces your own artifact of the same type, keeps its permissions and shares, and takes title and description from the manifest. Returns {name, uploadUrl, uploadToken, expiresAt}; the PUT answers {artifact}.`,
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        session_id: { ...SESSION_ID, description: "Your session ID. A comment on this version wakes this session." },
      },
      ["name"],
    ),
  },
  {
    name: "recall_unpublish",
    description:
      "Unpublish one of your own artifacts. Its address stops answering, and every version, comment and share goes with it. Another account's artifact is refused. A name is the artifact's URL: to rename one, publish under the new name and unpublish the old one. Returns {unpublished: name}.",
    inputSchema: schema({ name: ARTIFACT_NAME }, ["name"]),
  },
  {
    name: "recall_artifacts",
    description:
      "List your published artifacts. Returns {artifacts: ArtifactView[], nextCursor, total, cut}. Pass nextCursor for the next page; an empty cursor ends pagination. Pass shares true to list the live shares on each of your own artifacts, and session_id to list only the artifacts a session published.",
    inputSchema: schema({
      query: { type: "string", maxLength: 2_000, default: "" },
      type: { type: "string", enum: ["site", "document", "audio"] },
      sort: { type: "string", enum: ["newest", "name", "largest"], default: "newest" },
      limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      cursor: { type: "string", maxLength: 2_048, default: "" },
      shares: { type: "boolean", default: false, description: "List each artifact's live shares." },
      session_id: { ...SESSION_ID, description: "Only artifacts with a version this session published." },
    }),
  },
  {
    name: "recall_share",
    description: `Share one of your own artifacts. ${SHARE_RULES} Mode account lets every invited email read it at its own address. Mode link returns an address that anyone holding it opens with no sign-in, and a second link replaces the first. Mode email lets one address open it after a one-time PIN sign-in. Mode invite lets the one account that signs in with address read and comment on it through the API and its tools for 30 days, and inviting again renews it. A link or email share expires 30 days after it is made, or at expiresAt.`,
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        mode: { type: "string", enum: ["account", "link", "email", "invite"] },
        address: text(
          "The email address to share with or invite. Required for mode email and mode invite, and refused for any other mode.",
        ),
        expiresAt: {
          type: "string",
          description:
            "For mode link or email: when the share ends, ISO 8601 with an offset such as 2027-01-31T00:00:00Z, at most 365 days out. Defaults to 30 days.",
        },
      },
      ["name", "mode"],
    ),
  },
  {
    name: "recall_unshare",
    description: `Unshare one of your own artifacts. ${SHARE_RULES} Mode account returns it to owner-only reading and keeps its shares. Mode link revokes the link, mode email revokes one address, mode invite revokes the invite of the account that signs in with address, and mode all revokes every share and keeps its read setting and its invites.`,
    inputSchema: schema(
      {
        name: ARTIFACT_NAME,
        mode: { type: "string", enum: ["account", "link", "email", "invite", "all"] },
        address: text(
          "The email address to revoke. Required for mode email and mode invite, and refused for any other mode.",
        ),
      },
      ["name", "mode"],
    ),
  },
  ...REVIEW_TOOLS,
  {
    name: "recall_search",
    description:
      "Search every memory the user holds. Returns {count, results, scopes}: count is every match, results the five best by score, and scopes the tags those matches carry with a count each. A count in the hundreds means narrowing with one of the scopes rather than paging.",
    inputSchema: schema(
      {
        query: text("What to look for, in plain words or an exact identifier."),
        mode: {
          type: "string",
          enum: [...modes],
          description:
            "hybrid (default) ranks by meaning and words; text matches exact identifiers; vector by meaning only.",
        },
        scope: strings("Narrow the search to these tags. Omit to search every memory."),
      },
      ["query"],
    ),
  },
  {
    name: "recall_get",
    description: "Read one memory in full by its name.",
    inputSchema: NAME_SCHEMA,
  },
  {
    name: "recall_list",
    description:
      "List memories, newest created first. Covers every memory unless tags is given. Use recall_search to find memories by topic. Returns {memories, nextCursor}. Pass nextCursor for the next page with the same tags, since and limit as the first call; an empty nextCursor ends the list.",
    inputSchema: schema({
      tags: strings("List only memories carrying one of these tags."),
      since: text("Only memories created at or after this ISO 8601 time, date or epoch ms."),
      cursor: { type: "string", maxLength: 2_048, default: "" },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 100,
        description: "At most this many, newest first (default 20).",
      },
    }),
  },
  {
    name: "recall_save",
    description:
      "Save a new memory. Search first: if a memory on the topic exists, use recall_edit instead of saving a duplicate. user and feedback memories are global by default; a project or reference memory needs a scope, and this connector reads none off a working copy, so name the repo tag in tags, as repo:github.com/owner/project, or pass global: true.",
    inputSchema: schema(
      {
        name: text("Unique kebab-case name; saving an existing name replaces that memory."),
        description: text("One line that says when this memory is relevant."),
        type: {
          type: "string",
          enum: [...memoryTypes],
          description:
            "user: who the user is; feedback: how the user wants you to work; project: ongoing work and decisions; reference: where to find things.",
        },
        body: text("The memory in markdown."),
        tags: strings("Extra free-form tags."),
        global: flag("Tag it global. Defaults to true for user and feedback, false otherwise."),
      },
      ["name", "description", "type", "body"],
    ),
  },
  {
    name: "recall_edit",
    description:
      "Change an existing memory. Only the fields you pass change; body replaces the whole body. Renaming is not supported: save under the new name and delete the old one.",
    inputSchema: schema(
      {
        name: text("The memory to change."),
        description: text("New one-line description."),
        type: { type: "string", enum: [...memoryTypes], description: "New type." },
        body: text("New markdown body, replacing the old one."),
        add_tags: strings("Tags to add."),
        remove_tags: strings("Tags to remove."),
      },
      ["name"],
    ),
  },
  {
    name: "recall_delete",
    description: "Delete a memory that turned out wrong or no longer holds.",
    inputSchema: NAME_SCHEMA,
  },
  {
    name: "recall_sessions",
    description:
      "List the live Claude Code sessions on every host signed in as this user, newest activity first. Each one carries the name it was given, the handle recall_send and recall_peek take, the host it runs on, the directory it works in and the prompt it is working on.",
    inputSchema: schema({}),
  },
  {
    name: "recall_devices",
    description:
      "List the hosts signed in as this user. Each one names a host recall_send reaches every live session on, by its label, its device name or its device id.",
    inputSchema: schema({}),
  },
  {
    name: "recall_device_revoke",
    description:
      "Sign one host out, by the device id recall_devices shows. Its token stops working and its live sessions stop taking messages. This connector is not a host and is not revoked here. Returns {revoked: deviceId}.",
    inputSchema: schema({ device: text("The device id of the host to sign out, as recall_devices shows it.") }, [
      "device",
    ]),
  },
  {
    name: "recall_session_find",
    description:
      "Read one session this user has on record, live or long over, on any host, and one window of its stored transcript. Returns {session, matches, files, peeks, transcript}: the session, how many sessions the name answered for (the most recently active is taken), the transcript files held with their sizes and record counts, its peeks, and transcript {file, from, through, records, next} holding the records of one file from ordinal from up to through, as JSONL. Pass next as the arguments to read the following window; next is null once every file has been read. transcript is null where the session holds no files. Read-only.",
    inputSchema: schema(
      {
        session: text("The session, by its session id, the name it was given, or the handle a listing shows."),
        file: text("The transcript file to read, as files names it. Defaults to the first one."),
        since: {
          type: "integer",
          minimum: 0,
          default: 0,
          description: "How many records of the file to skip, as next gives it.",
        },
      },
      ["session"],
    ),
  },
  {
    name: "recall_session_search",
    description:
      "Search the transcripts of every session this user has on record, by meaning and by words. Returns {hits}: each session that answered, with the stretch of its transcript that matched. Read-only.",
    inputSchema: schema(
      {
        query: { type: "string", minLength: 1, maxLength: 2_000 },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      ["query"],
    ),
  },
  {
    name: "recall_session_label",
    description:
      "Name one live session. Every listing then shows the label over the name it was given, and recall_send and recall_peek take it as an address. An empty label clears the one on record. Returns {sessionId, label}.",
    inputSchema: schema(
      {
        session: text("The session to name, by the handle or the name recall_sessions shows, or by its session id."),
        label: text("The name to give it; empty clears the label."),
      },
      ["session", "label"],
    ),
  },
  {
    name: "recall_send",
    description:
      "Message one Claude Code session running on a host signed in as this user, named by the handle recall_sessions shows, or every session on a host named by its label or as recall_devices shows it. The message arrives as a user turn there. recall_peek says what one session is doing without interrupting it.",
    inputSchema: schema(
      {
        to: text(
          "The session to reach, named by the handle or the name recall_sessions shows, or a host to reach every session on it.",
        ),
        message: text("The message to deliver there."),
      },
      ["to", "message"],
    ),
  },
  {
    name: "recall_peek",
    description:
      "Ask one Claude Code session on a host signed in as this user what it is working on right now. A side process on that session's host summarises the end of its transcript and writes the digest back: the session is not interrupted, is not messaged, and carries none of this in its context, so a peek costs that session nothing. Returns the peek with state Ready and the digest once its host has answered, which takes a few seconds, and state Pending where it had not answered in that time. Use it to see what a session is doing before sending it anything with recall_send.",
    inputSchema: schema(
      {
        session: text(
          "The session to ask, named by the handle or the name recall_sessions shows, or by its session id. A host is not a peek target: one summariser answers for one session.",
        ),
      },
      ["session"],
    ),
  },
  {
    name: "recall_usage",
    description:
      "What the user's Claude Code sessions have spent, off the same rollup the dashboard's stats page draws. Input, output, cache-read and cache-write tokens are each kept apart — a cache read costs a tenth of fresh input, so the mix is the whole of a price comparison — alongside a total, the cache-hit rate, the turn count and the cost at Anthropic's list prices. One window at day, week or month grain, optionally narrowed to one repository, returned broken down three ways over the same rows: by bucket, by repository and by model. The total and each repository also include estimated time in turns and open time for sessions with no archived transcript. A model with no entry in the price table reports cost null and is named in unpricedModels, never counted as free; a breakdown mixing priced and unpriced models marks costIsFloor. Figures cover what the hosts have flushed: a session's subagent transcripts are counted alongside its main one from recall v0.9.0 (issue #58), so a host still on an older release reports only its main thread and reads low. Read-only.",
    inputSchema: schema({
      from: text("First UTC day to count, as an ISO 8601 date or time, or epoch ms. Defaults to 30 days back."),
      to: text("Last UTC day to count, inclusive. Defaults to today."),
      period: {
        type: "string",
        enum: [...usagePeriods],
        description: "Bucket grain: day (default), week starting Monday, or month.",
      },
      repo: text(
        "Count only this repository, named as recorded (repo:github.com/owner/project) or by any unambiguous tail of it, such as owner/project or project. Omit to count every repository.",
      ),
    }),
  },
  {
    name: "recall_session_usage",
    description:
      "What each session spent, newest activity first: the same four token classes and cost as recall_usage, plus the turn count, the models that answered, the accounts billed, the start and end time, the repository, the working directory and the host. Name one session by the name or the handle a listing shows it under, or by its session id, or list sessions, narrowed by repository. Each session includes estimated time in turns or open time when it has no archived transcript. Omit both dates to count the whole life of each session. What a session spent is bounded by the window too, so the two tools reconcile over the same days. Per-session detail comes from the raw events, which are swept after two weeks unless the reading was taken from a transcript, so an older session can report less than it spent and one whose events are gone reports zero rather than dropping out of the list. Same price table and the same subagent caveat as recall_usage. Read-only.",
    inputSchema: schema({
      session: text(
        "One session, by the name or the handle a listing shows it under, or by its session id. Omit to take every session.",
      ),
      from: text(
        "First UTC day to count, as an ISO 8601 date or time, or epoch ms. Defaults to 30 days back when only to is given.",
      ),
      to: text("Count sessions that opened on or before this UTC day, inclusive. Defaults to today."),
      repo: text("Only sessions in this repository, named the way recall_usage takes it."),
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 100,
        description: "At most this many sessions, newest activity first (default 20).",
      },
    }),
  },
];

const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const toolArguments = (definition: ToolDefinition, params: unknown): Parsed<Record<string, unknown>> => {
  if (params === undefined) return { ok: true, value: {} };
  if (!isRecord(params)) return fail(`${definition.name} takes its arguments as a JSON object`);
  const unknown = Object.keys(params).filter((field) => !Object.hasOwn(definition.inputSchema.properties, field));
  if (unknown.length > 0) return fail(`${definition.name} takes no argument ${unknown.join(", ")}`);
  for (const field of definition.inputSchema.required ?? []) {
    if (params[field] === undefined) return fail(`${definition.name} needs ${field}`);
  }
  return { ok: true, value: params };
};

const optionalText = (value: unknown, field: string, max: number): Parsed<string | undefined> => {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== "string" || value.length < 1 || value.length > max) {
    return fail(`${field} must hold 1 to ${max} characters`);
  }
  return { ok: true, value };
};

const requiredText = (value: unknown, field: string, max: number): Parsed<string> => {
  const parsed = optionalText(value, field, max);
  if (!parsed.ok) return parsed;
  return parsed.value === undefined
    ? fail(`${field} must hold 1 to ${max} characters`)
    : { ok: true, value: parsed.value };
};

const optionalType = (value: unknown, field: string): Parsed<MemoryType | undefined> => {
  if (value === undefined) return { ok: true, value: undefined };
  const found = memoryTypes.find((type) => type === value);
  return found === undefined ? fail(`${field} must be one of ${memoryTypes.join(", ")}`) : { ok: true, value: found };
};

const optionalFlag = (value: unknown, field: string): Parsed<boolean | undefined> => {
  if (value === undefined) return { ok: true, value: undefined };
  return typeof value === "boolean" ? { ok: true, value } : fail(`${field} must be true or false`);
};

const tagList = (value: unknown, field: string): Parsed<string[]> => {
  if (value === undefined) return { ok: true, value: [] };
  const parsed = parseTags(value);
  return parsed.ok ? parsed : fail(`${field}: ${parsed.error}`);
};

// A memory is saved under a scope: the global tag, or a repo tag naming the working copy it
// belongs to. The stdio server reads that tag off the directory it runs in; this end has no
// working copy, so the caller names it in `tags` and a save that names one is scoped by it alone.
export const saveTags = (type: MemoryType, global: boolean | undefined, extra: string[]): Parsed<string[]> => {
  const isGlobal = global ?? (type === "user" || type === "feedback");
  if (isGlobal) return { ok: true, value: extra.includes(GLOBAL_TAG) ? extra : [...extra, GLOBAL_TAG].sort() };
  if (extra.some(isRepoTag)) return { ok: true, value: extra };
  return fail(
    `a ${type} memory needs a scope, and this connector runs in no repository: name the repo tag in tags, as ${REPO_TAG}github.com/owner/project, or pass global: true`,
  );
};

// Every tool that takes an instant takes it in the three forms a model writes one in. The field
// is named by its caller, so a bad `to` is refused as `to` and not as the first field that ever
// took an instant.
// The rollup keys a day as YYYY-MM-DD, so an instant outside the years 0000 to 9999 names no day
// it can hold: a fifth digit of year would sort before every real one. It is refused here with the
// rest of the bad arguments, before anything compares or formats it.
const FIRST_KEYED = Date.parse("0000-01-01T00:00:00.000Z");
const LAST_KEYED = Date.parse("9999-12-31T23:59:59.999Z");

const representable = (ms: number): boolean => ms >= FIRST_KEYED && ms <= LAST_KEYED;

export const parseSinceArgument = (value: unknown, field = "since"): Parsed<number> => {
  if (value === undefined) return { ok: true, value: 0 };
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 && representable(value)
      ? { ok: true, value }
      : fail(`${field} must be epoch milliseconds`);
  }
  if (typeof value !== "string") return fail(`${field} must be an ISO 8601 time, date or epoch ms`);
  const parsed = /^\d+$/.test(value)
    ? Number(value)
    : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(parsed)) return fail(`${field} ${value} is neither epoch ms nor ISO 8601`);
  return representable(parsed)
    ? { ok: true, value: parsed }
    : fail(`${field} ${value} falls outside the years 0000 to 9999`);
};

// No scope means every memory. A search that quietly covered global alone answered a question
// nobody asked, and the count and the scopes it answers with are what narrow the next call.
export const parseSearchArgs = (args: Record<string, unknown>): Parsed<SearchArgs> => {
  const query = requiredText(args.query, "query", 2_000);
  if (!query.ok) return query;
  const scope = tagList(args.scope, "scope");
  if (!scope.ok) return scope;
  const mode = args.mode === undefined ? "hybrid" : modes.find((known) => known === args.mode);
  if (mode === undefined) return fail(`mode must be one of ${modes.join(", ")}`);
  return { ok: true, value: { query: query.value, mode, scope: scope.value } };
};

export const parseNameArgs = (args: Record<string, unknown>): Parsed<NameArgs> => {
  const name = requiredText(args.name, "name", 100);
  return name.ok ? { ok: true, value: { name: name.value } } : name;
};

export const parseListArgs = (args: Record<string, unknown>): Parsed<ListArgs> => {
  const tags = tagList(args.tags, "tags");
  if (!tags.ok) return tags;
  const since = parseSinceArgument(args.since);
  if (!since.ok) return since;
  const limit = args.limit ?? LIST_LIMIT;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return fail("limit must be a whole number from 1 to 100");
  }
  const cursor = args.cursor === undefined ? "" : args.cursor;
  if (typeof cursor !== "string" || cursor.length > 2_048) {
    return fail("cursor must be a string of at most 2048 characters");
  }
  return { ok: true, value: { tags: tags.value, since: since.value, limit, cursor } };
};

export const parseSaveArgs = (args: Record<string, unknown>): Parsed<SaveArgs> => {
  const name = requiredText(args.name, "name", 100);
  if (!name.ok) return name;
  const description = requiredText(args.description, "description", 500);
  if (!description.ok) return description;
  const type = optionalType(args.type, "type");
  if (!type.ok) return type;
  if (type.value === undefined) return fail(`type must be one of ${memoryTypes.join(", ")}`);
  const body = requiredText(args.body, "body", 100_000);
  if (!body.ok) return body;
  const extra = tagList(args.tags, "tags");
  if (!extra.ok) return extra;
  const global = optionalFlag(args.global, "global");
  if (!global.ok) return global;
  const tags = saveTags(type.value, global.value, extra.value);
  if (!tags.ok) return tags;
  return {
    ok: true,
    value: { name: name.value, description: description.value, type: type.value, body: body.value, tags: tags.value },
  };
};

export const parseEditArgs = (args: Record<string, unknown>): Parsed<EditArgs> => {
  const name = requiredText(args.name, "name", 100);
  if (!name.ok) return name;
  const description = optionalText(args.description, "description", 500);
  if (!description.ok) return description;
  const type = optionalType(args.type, "type");
  if (!type.ok) return type;
  const body = optionalText(args.body, "body", 100_000);
  if (!body.ok) return body;
  const addTags = tagList(args.add_tags, "add_tags");
  if (!addTags.ok) return addTags;
  const removeTags = tagList(args.remove_tags, "remove_tags");
  if (!removeTags.ok) return removeTags;
  if (
    description.value === undefined &&
    type.value === undefined &&
    body.value === undefined &&
    args.add_tags === undefined &&
    args.remove_tags === undefined
  ) {
    return fail("nothing to change; pass description, type, body, add_tags or remove_tags");
  }
  return {
    ok: true,
    value: {
      name: name.value,
      description: description.value,
      type: type.value,
      body: body.value,
      addTags: addTags.value,
      removeTags: removeTags.value,
    },
  };
};

export const parseSendArgs = (args: Record<string, unknown>): Parsed<SendArgs> => {
  const to = requiredText(args.to, "to", 500);
  if (!to.ok) return to;
  const message = requiredText(args.message, "message", 32_768);
  if (!message.ok) return message;
  return { ok: true, value: { to: to.value, message: message.value } };
};

export const parsePeekArgs = (args: Record<string, unknown>): Parsed<PeekArgs> => {
  const session = requiredText(args.session, "session", 500);
  return session.ok ? { ok: true, value: { session: session.value } } : session;
};

const USAGE_SESSION_LIMIT = 20;

// A date argument names a UTC day, whichever of the three forms it arrives in: the rollup is keyed
// by day, so a time of day inside one is the day it falls in, and a window names its two ends.
const usageWindow = (args: Record<string, unknown>, now: number): Parsed<DayBounds> => {
  const span = dayWindow(now, USAGE_MONTH_DAYS);
  const from = parseSinceArgument(args.from, "from");
  if (!from.ok) return from;
  const to = parseSinceArgument(args.to, "to");
  if (!to.ok) return to;
  const first = args.from === undefined ? span.from : usageDay(from.value);
  const last = args.to === undefined ? span.to : usageDay(to.value);
  if (first > last) return fail(`from ${first} falls after to ${last}`);
  return { ok: true, value: dayBounds(first, last) };
};

// A repository the caller never named is null, which counts every one of them. The empty tag is a
// repository of its own — a reading taken outside a working copy — so the two can never be the
// same value.
const askedRepo = (args: Record<string, unknown>): Parsed<string | null> => {
  const repo = optionalText(args.repo, "repo", MAX_SESSION_TEXT_CHARS);
  return repo.ok ? { ok: true, value: repo.value ?? null } : repo;
};

export const parseUsageArgs = (args: Record<string, unknown>, now: number): Parsed<UsageQuery> => {
  const window = usageWindow(args, now);
  if (!window.ok) return window;
  const repo = askedRepo(args);
  if (!repo.ok) return repo;
  const period = args.period === undefined ? "day" : usagePeriods.find((known) => known === args.period);
  if (period === undefined) return fail(`period must be one of ${usagePeriods.join(", ")}`);
  return { ok: true, value: { window: window.value, repo: repo.value, period } };
};

export const parseSessionUsageArgs = (args: Record<string, unknown>, now: number): Parsed<SessionUsageArgs> => {
  const window: Parsed<DayBounds | null> =
    args.from === undefined && args.to === undefined ? { ok: true, value: null } : usageWindow(args, now);
  if (!window.ok) return window;
  const repo = askedRepo(args);
  if (!repo.ok) return repo;
  const session = optionalText(args.session, "session", MAX_SESSION_TEXT_CHARS);
  if (!session.ok) return session;
  const limit = args.limit ?? USAGE_SESSION_LIMIT;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return fail("limit must be a whole number from 1 to 100");
  }
  return { ok: true, value: { window: window.value, repo: repo.value, session: session.value ?? "", limit } };
};

// What a caller may call the repository recorded outside any working copy.
const GLOBAL_REPO = ["global", "none"];

// A repository is recorded as the tag the host read off its working copy, and a person names it by
// whatever tail of that they think of it as. One unambiguous tail resolves; a name that answers for
// two repositories is refused naming both, rather than reporting one of them as the whole truth.
export const matchRepo = (repos: string[], wanted: string): Parsed<string> => {
  const name = wanted.trim().toLowerCase();
  if (GLOBAL_REPO.includes(name)) {
    return repos.includes("") ? { ok: true, value: "" } : fail("no usage is recorded outside a repository");
  }
  const found = repos.filter((repo) => {
    const tag = (repo.startsWith(REPO_TAG) ? repo.slice(REPO_TAG.length) : repo).toLowerCase();
    return repo.toLowerCase() === name || tag === name || tag.endsWith(`/${name}`);
  });
  const [only] = found;
  if (only === undefined) {
    return fail(
      repos.length === 0
        ? "no usage is recorded for this account yet"
        : `no repository named ${wanted}; usage is recorded for ${repos.map(repoLabel).join(", ")}`,
    );
  }
  return found.length === 1
    ? { ok: true, value: only }
    : fail(`${wanted} names ${found.length} repositories: ${found.join(", ")}`);
};

// A reading at one grain: the four token classes, the cost, and the turns that bought them. Turns
// are counted at this grain alone and never per model — a delta carries the whole stretch's prompt
// count on the first model that answered in it, so splitting it by model would invent a number.
interface UsageCounts extends TokenReport {
  turns: number;
}

const usageCounts = (rows: ModelTotals[]): UsageCounts => ({ ...tokenReport(rows), turns: turnsIn(rows) });

export type UsageTotals = UsageCounts & TimeTotals;

export interface UsageBucketReport extends UsageCounts {
  bucket: string;
}

export interface UsageRepoReport extends UsageTotals {
  repo: string;
}

export interface UsageReport {
  from: string;
  to: string;
  period: UsagePeriod;
  repo: string | null;
  totals: UsageTotals;
  buckets: UsageBucketReport[];
  repos: UsageRepoReport[];
  models: ModelReport[];
}

export const usageReport = (query: UsageQuery, { rows, repos: time, total }: UsageReading): UsageReport => {
  const byRepo = new Map(groupBy(rows, (row) => row.repo));
  const times = new Map(time.map((row) => [row.repo, row]));
  const repos = [...new Set([...byRepo.keys(), ...times.keys()])].map((repo) => ({
    repo,
    ...usageCounts(byRepo.get(repo) ?? []),
    estimatedTurnMs: times.get(repo)?.estimatedTurnMs ?? 0,
    openMs: times.get(repo)?.openMs ?? 0,
  }));
  return {
    from: query.window.from,
    to: query.window.to,
    period: query.period,
    repo: query.repo,
    totals: {
      ...usageCounts(rows),
      estimatedTurnMs: total.estimatedTurnMs,
      openMs: total.openMs,
    },
    buckets: groupBy(rows, (row) => row.bucket)
      .map(([bucket, found]) => ({ bucket, ...usageCounts(found) }))
      .sort((left, right) => (left.bucket < right.bucket ? -1 : 1)),
    repos: repos.sort((left, right) => right.totalTokens - left.totalTokens),
    models: modelReports(rows),
  };
};

export interface SessionUsageReport extends TokenReport, SessionTime {
  sessionId: string;
  name: string;
  agentName: string;
  host: string;
  cwd: string;
  repo: string;
  startedAt: string;
  lastActivityAt: string;
  running: boolean;
  turns: number;
  accounts: string[];
  models: ModelReport[];
}

// `turns` is the session's own prompt count and not a sum over its spend: a session whose events
// have been swept still knows how many turns it took.
export const sessionUsageReport = (usage: SessionUsage): SessionUsageReport => {
  const { session, spend } = usage;
  return {
    sessionId: session.sessionId,
    name: session.name,
    agentName: session.agentName,
    host: session.host,
    cwd: session.cwd,
    repo: session.repo,
    startedAt: new Date(session.startedAt).toISOString(),
    lastActivityAt: new Date(session.lastActivityAt).toISOString(),
    running: session.running,
    estimatedTurnMs: session.estimatedTurnMs,
    openMs: session.openMs,
    turns: session.prompts,
    accounts: [...new Set(spend.map((row) => row.account))].filter((account) => account !== "").sort(),
    models: modelReports(spend),
    ...tokenReport(spend),
  };
};

// How many times a peek is read back before the caller is told it is still pending, and how long
// the read back waits each time. The summariser runs one Haiku call over the tail of a transcript
// and answers in seven to thirteen seconds, the busiest sessions slowest, so the window covers the
// whole of that spread rather than the middle of it: a read back that gives up at ten seconds
// answers Pending on the slow half and pays for a digest nobody reads. A host slower than the
// whole window is read again by the next call rather than waited on here. api::PEEK_READS and
// api::PEEK_WAIT are the same two on the stdio side.
export const PEEK_READS = 12;
export const PEEK_WAIT_MS = 2_000;

// How young a digest has to be for the next ask to be answered off it rather than pay a summariser
// for another. A minute on, the session has moved and what it is doing is worth asking again.
export const PEEK_FRESH_MS = 60_000;

// How young a request has to be for an ask to wait on it rather than start a second summarise over
// the same transcript. The bound is the run's own: a host gives its summariser two minutes
// (`TIMEOUT` in cli/src/peek.rs) and writes the digest whenever it lands inside that, so a request
// younger than that is a run still going and an older one is a run that is never answering.
export const PEEK_ATTACH_MS = 120_000;

// The peek an ask takes rather than paying a summariser for another: a digest the session answered
// with a moment ago, or a request a summariser is still working on. Taking the pending one is what
// makes the digest a timed out call paid for collectable — the summariser writes onto that row and
// the next ask reads it off the session. The listing is newest first, and an older peek describes
// a session further back, so the newest is the only one worth reading.
export const reusablePeek = (peeks: Peek[], now: number): Peek | null => {
  const newest = peeks[0];
  if (newest === undefined) return null;
  return now - newest.requestedAt < (pending(newest) ? PEEK_ATTACH_MS : PEEK_FRESH_MS) ? newest : null;
};

// Reads one peek back until it holds a digest, at most PEEK_READS times. The wait comes first each
// time, since the host starts the summariser as it reads the frame and the digest is never there
// the instant the ask answers — except where the ask answered with a digest already on record,
// which is read back without waiting at all. The peek the ask wrote is what this gives back where
// the digest never lands, so a request still pending reads as the request it is.
export const readBackPeek = async (
  asked: V2Peek,
  read: () => Promise<V2Peek | null>,
  wait: (ms: number) => Promise<void>,
): Promise<V2Peek> => {
  if (asked.state === "Ready") return asked;
  let held = asked;
  for (let taken = 0; taken < PEEK_READS; taken += 1) {
    await wait(PEEK_WAIT_MS);
    const found = await read();
    if (found === null) return held;
    if (found.state === "Ready") return found;
    held = found;
  }
  return held;
};

// What a listing hands the model: the fields its tool description names, and not the whole view
// the dashboard reads off the same route. `host` is the label the account gave the machine, which
// recall_send takes as an address, as it takes both of a session's names.
export interface SessionDigest {
  name: string;
  handle: string;
  host: string;
  cwd: string;
  focus: string;
}

export interface DeviceDigest {
  deviceId: string;
  name: string;
  host: string;
}

// `name` is the name the service resolved for the session, which is what cli/src/markdown.rs
// prints in its name column and what the dashboard puts on every row.
export const sessionDigest = (session: V2Session): SessionDigest => ({
  name: session.label,
  handle: session.name,
  host: session.hostLabel,
  cwd: session.cwd,
  focus: session.focus.latest,
});

export const deviceDigest = (device: V2Device): DeviceDigest => ({
  deviceId: device.deviceId,
  name: device.name,
  host: device.hostLabel,
});

// `handles` is what the send reaches: the live sessions listed on that host at send time, or the
// one session the target named. The message is written once either way, to the host's mailbox.
export interface SendTarget {
  toDeviceId: string;
  toSessionId: string;
  handles: string[];
}

// A device id, a login name, a host or a host's label reaches every session on that machine; a
// session handle, a session id or the name the service resolved for the session reaches the one
// session. api::resolve_target in the CLI reads the same two listings in the same order and
// resolves a machine's newest login.
//
// Hosts and sessions are named by their owner out of one vocabulary, so a name that answers in
// both is refused and names what it found rather than letting the host win and leaving the session
// unreachable. A device id is exact and answers before any of it.
//
// Case never settles a match: this end is dictated to as often as it is typed at, and a voice
// transcript capitalises what it hears, so Sandbox has to reach the host called sandbox.
export const resolveTarget = (
  devices: Device[],
  labels: Labels,
  sessions: Session[],
  to: string,
): Parsed<SendTarget> => {
  const wanted = to.toLowerCase();
  const names = (value: string | undefined): boolean => value !== undefined && value.toLowerCase() === wanted;
  const onHost = (toDeviceId: string): SendTarget => ({
    toDeviceId,
    toSessionId: "",
    handles: sessions.filter((session) => session.deviceId === toDeviceId).map((session) => session.name),
  });
  const identified = devices.find((device) => names(device.deviceId));
  if (identified !== undefined) return { ok: true, value: onHost(identified.deviceId) };
  const named = devices.filter(
    (device) => names(device.name) || names(device.host) || names(labels.hosts.get(device.host)),
  );
  const addressed = sessions.filter(
    (session) => names(session.name) || names(session.sessionId) || names(sessionNameOf(labels, session)),
  );
  const machines = new Set(named.map((device) => device.host));
  if (named.length > 0 && addressed.length > 0) {
    const found = [
      ...named.map((device) => `${device.name} (${device.deviceId})`),
      ...addressed.map((session) => `${session.name} (${session.sessionId})`),
    ];
    return fail(
      `ambiguous target ${to}: it names ${machines.size} hosts and ${addressed.length} sessions; pass one of these ids instead: ${found.join(", ")}`,
    );
  }
  if (machines.size > 1) {
    return fail(
      `ambiguous target ${to}: it names ${machines.size} hosts; pass one of these device ids instead: ${named
        .map((device) => `${device.name} (${device.deviceId})`)
        .join(", ")}`,
    );
  }
  const [first] = named;
  if (first !== undefined) {
    const newest = named.reduce((best, device) => (device.lastUsedAt > best.lastUsedAt ? device : best), first);
    return { ok: true, value: onHost(newest.deviceId) };
  }
  const [only] = addressed;
  if (addressed.length === 1 && only !== undefined) {
    return { ok: true, value: { toDeviceId: only.deviceId, toSessionId: only.sessionId, handles: [only.name] } };
  }
  if (addressed.length === 0) {
    return fail(
      `no host or session named ${to}; recall_devices lists the hosts signed in as you and recall_sessions the handle of each live session`,
    );
  }
  return fail(
    `ambiguous target ${to}: ${addressed.length} sessions answer to it; pass one of these session ids instead: ${addressed
      .map((session) => session.sessionId)
      .join(", ")}`,
  );
};

export const editedMemory = (memory: Memory, args: EditArgs): SaveArgs => {
  const tags = memory.tags.filter((tag) => !args.removeTags.includes(tag));
  for (const tag of args.addTags) if (!tags.includes(tag)) tags.push(tag);
  return {
    name: memory.name,
    description: args.description ?? memory.description,
    type: args.type ?? memory.type,
    body: args.body ?? memory.body,
    tags,
  };
};

const iso = (ms: number): string => (ms === 0 ? "never" : `${new Date(ms).toISOString().slice(0, 19)}Z`);

// The front matter cli/src/markdown.rs renders, so one memory reads the same whichever lane asked.
export const renderMemory = (memory: Memory): string =>
  [
    "---",
    `name: ${memory.name}`,
    `description: ${memory.description}`,
    `type: ${memory.type}`,
    `tags: [${memory.tags.join(", ")}]`,
    `created: ${iso(memory.createdAt)}`,
    `updated: ${iso(memory.updatedAt)}`,
    `recalled: ${memory.recallCount} times, last ${iso(memory.lastRecalledAt)}`,
    "---",
    "",
    `${memory.body.trimEnd()}\n`,
  ].join("\n");
