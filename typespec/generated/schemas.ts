import { z } from "zod";

export const SessionModeSchema = z.enum(["Interactive", "Headless", "Unknown"]);

export const UsagePeriodSchema = z.enum(["day", "week", "month"]);

export const PeekStateSchema = z.enum(["Pending", "Ready"]);

export const MemoryTypeSchema = z.enum(["User", "Feedback", "Project", "Reference"]);

export const SearchModeSchema = z.enum(["Hybrid", "Vector", "Text"]);

export const ArtifactCommentStatusSchema = z.enum(["Open", "Resolved"]);

export const ArtifactTypeSchema = z.enum(["site", "document", "audio"]);

export const ItemLevelSchema = z.enum(["Epic", "Story", "Task"]);

export const ProjectStateSchema = z.enum(["Open", "Archived"]);

export const ReferenceTypeSchema = z.enum(["Implements", "Blocks", "Reviews", "Mentions"]);

export const ColumnHoldsSchema = z.enum(["Open", "Done"]);

export const NoteKindSchema = z.enum(["Supervisor", "Choice", "Decision"]);

export const TimelineEntryKindSchema = z.enum(["Note", "Transition", "Edit", "Assignment", "Reference", "Bind"]);

export const AppendRecordsSchema = z.object({
  file: z.string().min(1),
  from: z.int().min(0),
  records: z.array(z.string().min(1)).min(1).max(1000),
  closed: z.boolean(),
});

export const RecordsAcceptedSchema = z.object({
  file: z.string().min(1),
  next: z.int().min(0),
});

export const RecordsConflictSchema = z.object({
  error: z.string().min(1),
  next: z.int().min(0),
});

export const SessionFocusSchema = z.object({
  first: z.string().max(200),
  latest: z.string().max(200),
});

export const SessionSyncSchema = z.object({
  host: z.string().min(1).max(500),
  cwd: z.string().max(500),
  repo: z.string().max(500),
  branch: z.string().max(500),
  commit: z.string().max(500),
  startedAt: z.string().datetime({ offset: true }),
  lastActivityAt: z.string().datetime({ offset: true }),
  prompts: z.int().min(0).max(1000000),
  focus: SessionFocusSchema,
  mode: SessionModeSchema,
  permissionMode: z.string().max(500),
  pid: z.int().min(0),
  spineItem: z
    .string()
    .url()
    .regex(/^https:\/\/[^/\s?#]+(\/[^\s?#]*)?\/items\/itm_[0-9a-f]{32}$/)
    .max(2048)
    .optional(),
  providerSessionId: z.string().optional(),
  agentName: z.string().max(500).optional(),
});

export const UsageDeltaSchema = z.object({
  seq: z.int().min(0),
  host: z.string().min(1).max(500),
  repo: z.string().max(500),
  provider: z.string().min(1).max(500),
  account: z.string().min(1).max(500),
  model: z.string().min(1).max(500),
  prompts: z.int().min(0).max(1000000),
  inputTokens: z.int().min(0).max(1000000000),
  outputTokens: z.int().min(0).max(1000000000),
  cacheWriteTokens: z.int().min(0).max(1000000000),
  cacheReadTokens: z.int().min(0).max(1000000000),
  at: z.string().datetime({ offset: true }),
  durable: z.boolean(),
  files: z.array(z.string()).max(500),
});

export const DeviceSchema = z.object({
  deviceId: z.string().min(1),
  name: z.string().max(500),
  host: z.string().min(1).max(500),
  hostLabel: z.string().min(1).max(500),
  createdAt: z.int(),
  lastUsedAt: z.int(),
  current: z.boolean(),
});

export const SessionSchema = z.object({
  sessionId: z.string().min(1),
  name: z.string().max(500),
  agentName: z.string().max(500),
  label: z.string().max(500),
  deviceId: z.string().min(1),
  host: z.string().max(500),
  hostLabel: z.string().max(500),
  cwd: z.string().max(500),
  repo: z.string().max(500),
  branch: z.string().max(500),
  commit: z.string().max(500),
  startedAt: z.string().datetime({ offset: true }),
  lastActivityAt: z.string().datetime({ offset: true }),
  prompts: z.int().min(0).max(1000000),
  focus: SessionFocusSchema,
  mode: SessionModeSchema,
  permissionMode: z.string().max(500),
  pid: z.int().min(0),
  seenAt: z.string().datetime({ offset: true }),
  current: z.boolean(),
});

export const SessionTimeSchema = z.object({
  estimatedTurnMs: z.union([z.int(), z.null()]),
  openMs: z.union([z.int(), z.null()]),
});

export const PastSessionSchema = z.object({
  estimatedTurnMs: z.union([z.int(), z.null()]),
  openMs: z.union([z.int(), z.null()]),
  sessionId: z.string().min(1),
  name: z.string().max(500),
  agentName: z.string().max(500),
  label: z.string().max(500),
  host: z.string().max(500),
  hostLabel: z.string().max(500),
  cwd: z.string().max(500),
  repo: z.string().max(500),
  branch: z.string().max(500),
  startedAt: z.string().datetime({ offset: true }),
  lastActivityAt: z.string().datetime({ offset: true }),
  prompts: z.int().min(0).max(1000000),
  focus: SessionFocusSchema,
  running: z.boolean(),
});

export const SessionExcerptSchema = z.object({
  speaker: z.union([z.literal("user"), z.literal("model")]),
  text: z.string(),
  at: z.string().datetime({ offset: true }),
});

export const SessionHitSchema = z.object({
  session: PastSessionSchema,
  score: z.number(),
  excerpt: SessionExcerptSchema,
});

export const TokenSplitSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
});

export const ModelUsageSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
  provider: z.string(),
  model: z.string(),
  cost: z.union([z.number(), z.null()]),
});

export const TokenReportSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
  cost: z.union([z.number(), z.null()]),
  costIsFloor: z.boolean(),
  unpricedModels: z.array(z.string()),
});

export const UsageTimeSchema = z.object({
  estimatedTurnMs: z.int(),
  openMs: z.int(),
});

export const UsageTotalsSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
  cost: z.union([z.number(), z.null()]),
  costIsFloor: z.boolean(),
  unpricedModels: z.array(z.string()),
  estimatedTurnMs: z.int(),
  openMs: z.int(),
  turns: z.int(),
});

export const UsageBucketSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
  cost: z.union([z.number(), z.null()]),
  costIsFloor: z.boolean(),
  unpricedModels: z.array(z.string()),
  turns: z.int(),
  bucket: z.string(),
});

export const UsageRepoSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
  cost: z.union([z.number(), z.null()]),
  costIsFloor: z.boolean(),
  unpricedModels: z.array(z.string()),
  estimatedTurnMs: z.int(),
  openMs: z.int(),
  turns: z.int(),
  repo: z.string(),
});

export const UsageReportSchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  period: UsagePeriodSchema,
  repo: z.union([z.string(), z.null()]),
  totals: UsageTotalsSchema,
  buckets: z.array(UsageBucketSchema),
  repos: z.array(UsageRepoSchema),
  models: z.array(ModelUsageSchema),
});

export const SessionUsageSchema = z.object({
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheReadTokens: z.int(),
  cacheWriteTokens: z.int(),
  totalTokens: z.int(),
  cacheHitRate: z.number(),
  cost: z.union([z.number(), z.null()]),
  costIsFloor: z.boolean(),
  unpricedModels: z.array(z.string()),
  estimatedTurnMs: z.union([z.int(), z.null()]),
  openMs: z.union([z.int(), z.null()]),
  sessionId: z.string(),
  name: z.string(),
  agentName: z.string(),
  host: z.string(),
  cwd: z.string(),
  repo: z.string(),
  startedAt: z.string().datetime({ offset: true }),
  lastActivityAt: z.string().datetime({ offset: true }),
  running: z.boolean(),
  turns: z.int(),
  accounts: z.array(z.string()),
  models: z.array(ModelUsageSchema),
});

export const SessionUsageListSchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  repo: z.union([z.string(), z.null()]),
  sessions: z.array(SessionUsageSchema),
});

export const UsageWindowSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  repo: z.string().optional(),
});

export const PeekSchema = z.object({
  peekId: z.string().min(1),
  state: PeekStateSchema,
  digest: z.string().max(2000),
  requestedAt: z.string().datetime({ offset: true }),
});

export const WritePeekSchema = z.object({
  digest: z.string().min(1).max(2000),
});

export const WriteLabelSchema = z.object({
  label: z.string().max(500),
});

export const MessageAddressSchema = z.object({
  scope: z.union([z.literal("host"), z.literal("session")]),
  target: z.string().min(1),
});

export const SendMessageSchema = z.object({
  kind: z.union([z.literal("news"), z.literal("order")]),
  address: MessageAddressSchema,
  fromSessionId: z.string(),
  body: z.string().min(1).max(32768),
});

export const MemoryPathSchema = z.object({
  memoryName: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .min(1)
    .max(100),
});

export const MemorySchema = z.object({
  memoryId: z.string().min(1),
  memoryName: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .min(1)
    .max(100),
  description: z.string().min(1).max(500),
  type: MemoryTypeSchema,
  body: z.string().max(100000),
  tags: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
  createdAt: z.int(),
  updatedAt: z.int(),
  recallCount: z.int().min(0),
  lastRecalledAt: z.union([z.int(), z.null()]),
});

export const SaveMemorySchema = z.object({
  description: z.string().min(1).max(500),
  type: MemoryTypeSchema,
  body: z.string().max(100000),
  tags: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
});

export const ListMemoriesSchema = z.object({
  tags: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
  type: z.array(MemoryTypeSchema),
  since: z.string().datetime({ offset: true }),
  limit: z.int().min(1).max(100),
  cursor: z.string(),
});

export const SearchMemoriesSchema = z.object({
  query: z.string().min(1).max(2000),
  scope: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
  preferScope: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
  limit: z.int().min(1).max(25),
  minScore: z.number().min(-1).max(1),
  mode: SearchModeSchema,
  type: z.array(MemoryTypeSchema).optional(),
});

export const MemoryHitSchema = z.object({
  memory: MemorySchema,
  score: z.number(),
  inScope: z.boolean(),
});

export const ScopeCountSchema = z.object({
  scope: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
    .min(1)
    .max(200),
  count: z.int().min(1),
});

export const SearchResultsSchema = z.object({
  count: z.int().min(0),
  results: z.array(MemoryHitSchema).max(25),
  scopes: z.array(ScopeCountSchema),
});

export const InjectMemoriesSchema = z.object({
  query: z.string().min(1).max(2000),
  preferScope: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
  limit: z.int().min(1).max(10),
  minScore: z.number().min(-1).max(1),
});

export const InjectedMemorySchema = z.object({
  score: z.number(),
  memoryName: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .min(1)
    .max(100),
  type: MemoryTypeSchema,
  tags: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:/-]*$/)
        .min(1)
        .max(200),
    )
    .max(50),
  description: z.string().min(1).max(500),
  inScope: z.boolean(),
});

export const InboxPostFieldsSchema = z.object({
  sender: z.string().min(1).max(64),
  subject: z.string().min(1).max(160),
  body: z.string().min(1).max(4096),
  link: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048)
    .optional(),
});

export const InboxMessagePostSchema = z.strictObject({
  sender: z.string().min(1).max(64),
  subject: z.string().min(1).max(160),
  body: z.string().min(1).max(4096),
  link: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048)
    .optional(),
  kind: z.literal("message").optional(),
});

export const InboxReplyPostSchema = z.strictObject({
  sender: z.string().min(1).max(64),
  subject: z.string().min(1).max(160),
  body: z.string().min(1).max(4096),
  link: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048)
    .optional(),
  kind: z.literal("message").optional(),
  reply_to: z.int().min(1).max(9007199254740991),
  session_id: z.string().min(1).max(64).optional(),
  as: z.union([z.literal("answer"), z.literal("reply")]).optional(),
});

export const YouPartySchema = z.strictObject({
  kind: z.literal("You"),
});

export const SessionPartySchema = z.strictObject({
  kind: z.literal("Session"),
  sessionId: z.string(),
});

export const ChatAgentPartySchema = z.strictObject({
  kind: z.literal("ChatAgent"),
  clientId: z.string(),
  clientName: z.string(),
});

export const ItemOwnerTargetSchema = z.strictObject({
  kind: z.literal("ItemOwner"),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
});

export const InboxQuestionPostSchema = z.strictObject({
  sender: z.string().min(1).max(64),
  subject: z.string().min(1).max(160),
  body: z.string().min(1).max(4096),
  link: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048)
    .optional(),
  kind: z.literal("question"),
  reply_to: z.int().min(1).max(9007199254740991).optional(),
  session_id: z.string().min(1).max(64).optional(),
  target: z
    .discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema, ItemOwnerTargetSchema])
    .optional(),
  about: z
    .string()
    .regex(/^itm_[0-9a-f]{32}$/)
    .optional(),
  options: z.array(z.string().min(1).max(200)).max(6).optional(),
});

export const InboxUnreadSchema = z.strictObject({
  after: z.int().min(0).max(9007199254740991).optional(),
  limit: z.int().min(1).max(20).optional(),
});

export const InboxWaitSchema = z.strictObject({
  after: z.int().min(0).max(9007199254740991).optional(),
  limit: z.int().min(1).max(20).optional(),
  timeout_seconds: z.int().min(0).max(120).optional(),
});

export const InboxReadOneSchema = z.strictObject({
  id: z.int().min(1).max(9007199254740991),
});

export const InboxReadThroughSchema = z.strictObject({
  up_to: z.int().min(0).max(9007199254740991),
});

export const InboxMessageSchema = z.strictObject({
  id: z.int().min(1).max(9007199254740991),
  sender: z.string().min(1).max(64),
  subject: z.string().min(1).max(160),
  body: z.string().min(1).max(4096),
  link: z.union([
    z
      .string()
      .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
      .max(2048),
    z.null(),
  ]),
  kind: z.union([z.literal("message"), z.literal("question")]),
  replyTo: z.union([z.int().min(1).max(9007199254740991), z.null()]),
  sessionId: z.union([z.string().min(1).max(64), z.null()]),
  createdAt: z.int(),
  expiresAt: z.int(),
  readAt: z.union([z.int(), z.null()]),
  answerId: z.union([z.int().min(1).max(9007199254740991), z.null()]).optional(),
  withdrawnAt: z.union([z.int(), z.null()]).optional(),
  target: z
    .discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema, ItemOwnerTargetSchema])
    .optional(),
  about: z.union([z.string().regex(/^itm_[0-9a-f]{32}$/), z.null()]).optional(),
  options: z.array(z.string().min(1).max(200)).max(6).optional(),
  archived: z.boolean().optional(),
  readerRole: z.union([z.literal("Sender"), z.literal("Target"), z.null()]).optional(),
  unread: z.boolean().optional(),
});

export const InboxPostedSchema = z.strictObject({
  message: InboxMessageSchema,
});

export const InboxThreadSchema = z.strictObject({
  message: InboxMessageSchema,
  replies: z.array(InboxMessageSchema).max(1000),
});

export const InboxPageSchema = z.strictObject({
  messages: z.array(InboxMessageSchema).max(20),
  nextCursor: z.int().min(0).max(9007199254740991),
});

export const InboxThreadPageSchema = z.strictObject({
  threads: z.array(InboxMessageSchema).max(100),
  nextCursor: z.string().max(2048),
});

export const ThreadDeleteSchema = z.strictObject({
  ids: z.array(z.int().min(1).max(9007199254740991)).min(1).max(100),
  session_id: z.string().min(1).max(64).optional(),
});

export const ThreadArchiveSchema = z.strictObject({
  ids: z.array(z.int().min(1).max(9007199254740991)).min(1).max(100),
  session_id: z.string().min(1).max(64).optional(),
  archived: z.boolean(),
});

export const ThreadReadContextSchema = z.strictObject({
  session_id: z.string().min(1).max(64).optional(),
});

export const InboxReadResultSchema = z.strictObject({
  updated: z.int().min(0).max(1000),
});

export const WebhookCreateSchema = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/)
    .max(2048),
  events: z
    .array(
      z.union([
        z.union([
          z.literal("item.created"),
          z.literal("item.assigned"),
          z.literal("item.edited"),
          z.literal("item.transitioned"),
          z.literal("item.placed"),
          z.literal("item.noted"),
          z.literal("item.referenced"),
          z.literal("item.unreferenced"),
          z.literal("column.changed"),
          z.literal("project.changed"),
          z.literal("session.bound"),
          z.literal("question.asked"),
          z.literal("reply.posted"),
          z.literal("item.decided"),
          z.literal("thread.withdrawn"),
          z.literal("thread.archived"),
          z.literal("thread.deleted"),
        ]),
        z.literal("answer.posted"),
        z.literal("comment.posted"),
        z.literal("comment.replied"),
      ]),
    )
    .min(1),
});

export const WebhookSchema = z.strictObject({
  id: z.string(),
  url: z
    .string()
    .regex(/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/)
    .max(2048),
  events: z.array(
    z.union([
      z.union([
        z.literal("item.created"),
        z.literal("item.assigned"),
        z.literal("item.edited"),
        z.literal("item.transitioned"),
        z.literal("item.placed"),
        z.literal("item.noted"),
        z.literal("item.referenced"),
        z.literal("item.unreferenced"),
        z.literal("column.changed"),
        z.literal("project.changed"),
        z.literal("session.bound"),
        z.literal("question.asked"),
        z.literal("reply.posted"),
        z.literal("item.decided"),
        z.literal("thread.withdrawn"),
        z.literal("thread.archived"),
        z.literal("thread.deleted"),
      ]),
      z.literal("answer.posted"),
      z.literal("comment.posted"),
      z.literal("comment.replied"),
    ]),
  ),
  createdAt: z.int(),
});

export const WebhookCreatedSchema = z.strictObject({
  id: z.string(),
  secret: z.string().regex(/^whsec_[A-Za-z0-9+/]+={0,2}$/),
});

export const WebhookListSchema = z.strictObject({
  webhooks: z.array(WebhookSchema),
});

export const WebhookDeliverySchema = z.strictObject({
  id: z.string(),
  event: z.union([
    z.union([
      z.literal("item.created"),
      z.literal("item.assigned"),
      z.literal("item.edited"),
      z.literal("item.transitioned"),
      z.literal("item.placed"),
      z.literal("item.noted"),
      z.literal("item.referenced"),
      z.literal("item.unreferenced"),
      z.literal("column.changed"),
      z.literal("project.changed"),
      z.literal("session.bound"),
      z.literal("question.asked"),
      z.literal("reply.posted"),
      z.literal("item.decided"),
      z.literal("thread.withdrawn"),
      z.literal("thread.archived"),
      z.literal("thread.deleted"),
    ]),
    z.literal("answer.posted"),
    z.literal("comment.posted"),
    z.literal("comment.replied"),
  ]),
  status: z.union([z.literal("pending"), z.literal("delivered"), z.literal("failed")]),
  responseCode: z.union([z.int(), z.null()]),
  attemptedAt: z.int(),
});

export const WebhookDeliveryListSchema = z.strictObject({
  deliveries: z.array(WebhookDeliverySchema).max(100),
});

export const AnswerPostedDataSchema = z.strictObject({
  sessionId: z.string().min(1).max(64),
  questionId: z.int().min(1).max(9007199254740991),
  answerId: z.int().min(1).max(9007199254740991),
});

export const AnswerPostedSchema = z.strictObject({
  type: z.literal("answer.posted"),
  timestamp: z.string().datetime(),
  data: AnswerPostedDataSchema,
});

export const ArtifactCommentedDataSchema = z.strictObject({
  sessionId: z.string().min(1).max(64),
  name: z.string(),
  artifactVersion: z.int(),
  artifactCommentId: z.string(),
});

export const ArtifactCommentedSchema = z.strictObject({
  type: z.union([z.literal("comment.posted"), z.literal("comment.replied")]),
  timestamp: z.string().datetime(),
  data: ArtifactCommentedDataSchema,
});

export const WorkEventBellDataSchema = z.strictObject({
  seq: z.int(),
});

export const WorkEventBellSchema = z.strictObject({
  type: z.union([
    z.literal("item.created"),
    z.literal("item.assigned"),
    z.literal("item.edited"),
    z.literal("item.transitioned"),
    z.literal("item.placed"),
    z.literal("item.noted"),
    z.literal("item.referenced"),
    z.literal("item.unreferenced"),
    z.literal("column.changed"),
    z.literal("project.changed"),
    z.literal("session.bound"),
    z.literal("question.asked"),
    z.literal("reply.posted"),
    z.literal("item.decided"),
    z.literal("thread.withdrawn"),
    z.literal("thread.archived"),
    z.literal("thread.deleted"),
  ]),
  timestamp: z.string().datetime(),
  data: WorkEventBellDataSchema,
});

export const WorkEventActorSchema = z.strictObject({
  kind: z.union([z.literal("you"), z.literal("session"), z.literal("chat_agent")]),
  id: z.string(),
});

export const WorkEventSessionSchema = z.strictObject({
  sessionId: z.string(),
  providerSessionId: z.string().optional(),
});

export const WorkEventSchema = z.strictObject({
  seq: z.int(),
  type: z.union([
    z.union([
      z.literal("item.created"),
      z.literal("item.assigned"),
      z.literal("item.edited"),
      z.literal("item.transitioned"),
      z.literal("item.placed"),
      z.literal("item.noted"),
      z.literal("item.referenced"),
      z.literal("item.unreferenced"),
      z.literal("column.changed"),
      z.literal("project.changed"),
      z.literal("session.bound"),
      z.literal("question.asked"),
      z.literal("reply.posted"),
      z.literal("item.decided"),
      z.literal("thread.withdrawn"),
      z.literal("thread.archived"),
      z.literal("thread.deleted"),
    ]),
    z.literal("answer.posted"),
    z.literal("comment.posted"),
    z.literal("comment.replied"),
  ]),
  actor: WorkEventActorSchema,
  items: z.array(z.string().regex(/^itm_[0-9a-f]{32}$/)),
  threads: z.array(z.int().min(1).max(9007199254740991)),
  projectId: z
    .string()
    .regex(/^prj_[0-9a-f]{32}$/)
    .optional(),
  sessions: z.array(WorkEventSessionSchema),
});

export const WorkEventListSchema = z.strictObject({
  events: z.array(WorkEventSchema),
});

export const ProblemSchema = z.object({
  error: z.string(),
});

export const ArtifactVersionFileSchema = z.strictObject({
  path: z.string(),
  bytes: z.int(),
  contentType: z.string(),
  url: z.string(),
});

export const ArtifactVersionSchema = z.strictObject({
  name: z.string(),
  artifactVersion: z.int(),
  type: ArtifactTypeSchema,
  files: z.array(ArtifactVersionFileSchema).max(200),
  bytes: z.int(),
  lastWriter: z.string(),
  createdAt: z.int(),
});

export const ArtifactVersionListSchema = z.strictObject({
  versions: z.array(ArtifactVersionSchema),
});

export const ArtifactCommentSchema = z.strictObject({
  artifactCommentId: z.string(),
  name: z.string(),
  artifactVersion: z.int(),
  body: z.string().max(32768),
  authorUserId: z.string(),
  authorEmail: z.string(),
  authorDevice: z.string(),
  status: ArtifactCommentStatusSchema,
  replyCount: z.int(),
  replyCursor: z.string().max(2048),
  createdAt: z.int(),
  updatedAt: z.int(),
});

export const ArtifactCommentAnchorSchema = z.strictObject({
  artifactCommentId: z.string(),
  path: z.string().max(512),
  exact: z.string().max(2000),
  prefix: z.string().max(200),
  suffix: z.string().max(200),
});

export const ArtifactCommentReplySchema = z.strictObject({
  artifactCommentReplyId: z.string(),
  artifactCommentId: z.string(),
  body: z.string().max(32768),
  authorUserId: z.string(),
  authorEmail: z.string(),
  authorDevice: z.string(),
  createdAt: z.int(),
});

export const ArtifactCommentPageSchema = z.strictObject({
  comments: z.array(ArtifactCommentSchema),
  anchors: z.array(ArtifactCommentAnchorSchema),
  replies: z.array(ArtifactCommentReplySchema),
  nextCursor: z.string(),
  total: z.int(),
});

export const ArtifactCommentReplyPageSchema = z.strictObject({
  replies: z.array(ArtifactCommentReplySchema),
  nextCursor: z.string(),
});

export const ArtifactQuoteSchema = z.strictObject({
  path: z.string().min(1).max(512),
  exact: z.string().min(1).max(2000),
  prefix: z.string().max(200),
  suffix: z.string().max(200),
});

export const ArtifactCommentCreateSchema = z.strictObject({
  artifactVersion: z.int().optional(),
  body: z.string().min(1).max(32768),
  quote: ArtifactQuoteSchema.optional(),
  sessionId: z.string().min(1).max(64).optional(),
});

export const ArtifactReplyCreateSchema = z.strictObject({
  body: z.string().min(1).max(32768),
  sessionId: z.string().min(1).max(64).optional(),
});

export const ArtifactCommentStatusChangeSchema = z.strictObject({
  status: ArtifactCommentStatusSchema,
});

export const ArtifactCommentPostedSchema = z.strictObject({
  comment: ArtifactCommentSchema,
  anchors: z.array(ArtifactCommentAnchorSchema),
});

export const ArtifactInviteSchema = z.strictObject({
  artifactInviteId: z.string(),
  name: z.string(),
  address: z.string(),
  createdAt: z.int(),
  expiresAt: z.int(),
});

export const DashboardSignInSchema = z.object({
  type: z.literal("apiKey"),
  in: z.literal("cookie"),
  name: z.literal("CF_Authorization"),
});

export const DashboardRequestTokenSchema = z.object({
  type: z.literal("apiKey"),
  in: z.literal("header"),
  name: z.literal("x-recall-csrf"),
});

export const SessionPathSchema = z.object({
  sessionId: z.string(),
});

export const SessionListSchema = z.object({
  sessions: z.array(SessionSchema),
});

export const DeviceListSchema = z.object({
  devices: z.array(DeviceSchema),
});

export const RecordedFileSchema = z.object({
  held: z.literal("records"),
  file: z.string(),
  bytes: z.int(),
  records: z.int(),
});

export const SessionRecordSchema = z.object({
  session: PastSessionSchema,
  matches: z.int(),
  files: z.array(RecordedFileSchema),
  peeks: z.array(PeekSchema),
});

export const RecordSpanSchema = z.object({
  from: z.int(),
  held: z.int(),
  bytes: z.int(),
});

export const TranscriptManifestSchema = z.object({
  files: z.array(z.string()),
  file: z.string(),
  records: z.int(),
  spans: z.array(RecordSpanSchema),
});

export const RecordReachSchema = z.object({
  running: z.boolean(),
  spans: z.array(RecordSpanSchema),
});

export const BusMessageSchema = z.object({
  messageId: z.string(),
  kind: z.union([z.literal("news"), z.literal("order")]),
  toDeviceId: z.string(),
  toSessionId: z.string(),
  fromDeviceId: z.string(),
  fromHost: z.string(),
  fromName: z.string(),
  body: z.string(),
  createdAt: z.int(),
});

export const FanoutOutcomeSchema = z.object({
  state: z.literal("fanout"),
});

export const TakenOutcomeSchema = z.object({
  state: z.literal("taken"),
  sessionId: z.string(),
});

export const UntakenOutcomeSchema = z.object({
  state: z.literal("untaken"),
  reason: z.string(),
});

export const SentMessageSchema = z.object({
  message: BusMessageSchema,
  outcome: z.union([FanoutOutcomeSchema, TakenOutcomeSchema, UntakenOutcomeSchema]),
});

export const BoardAddressSchema = z.object({
  scope: z.union([z.literal("fleet"), z.literal("host"), z.literal("session")]),
  target: z.string().optional(),
});

export const BoardPostSchema = z.object({
  address: BoardAddressSchema,
  fromSessionId: z.string().optional(),
  body: z.string().min(1).max(32768),
});

export const BoardMessageSchema = z.object({
  messageId: z.string(),
  scope: z.union([z.literal("fleet"), z.literal("host"), z.literal("session")]),
  target: z.string(),
  fromDeviceId: z.string(),
  fromHost: z.string(),
  fromName: z.string(),
  body: z.string(),
  createdAt: z.int(),
  expiresAt: z.int(),
});

export const BoardTakerSchema = z.object({
  sessionId: z.string(),
  deviceId: z.string(),
  host: z.string(),
  pickedUpAt: z.int(),
});

export const WaitingBoardEntrySchema = z.object({
  state: z.literal("waiting"),
  message: BoardMessageSchema,
});

export const TakenBoardEntrySchema = z.object({
  state: z.literal("taken"),
  message: BoardMessageSchema,
  takenBy: BoardTakerSchema,
});

export const BoardPageSchema = z.object({
  entries: z.array(z.union([WaitingBoardEntrySchema, TakenBoardEntrySchema])),
  nextCursor: z.string(),
});

export const HistoryPageSchema = z.object({
  sessions: z.array(PastSessionSchema),
  nextCursor: z.string(),
  cut: z.boolean(),
});

export const HistoryFiltersSchema = z.object({
  hosts: z.array(z.string()),
  repos: z.array(z.string()),
});

export const MemoryPageSchema = z.object({
  memories: z.array(MemorySchema),
  nextCursor: z.string(),
});

export const MemoryRecordSchema = z.object({
  memory: MemorySchema,
});

export const MemoryTypeCountSchema = z.object({
  type: MemoryTypeSchema,
  count: z.int(),
});

export const MemoryCountsSchema = z.object({
  total: z.int(),
  recalled: z.int(),
  fresh: z.int(),
  byType: z.array(MemoryTypeCountSchema),
});

export const PricedTotalsSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompts: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheWriteTokens: z.int(),
  cacheReadTokens: z.int(),
  cost: z.union([z.number(), z.null()]),
});

export const PricedBucketSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompts: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheWriteTokens: z.int(),
  cacheReadTokens: z.int(),
  cost: z.union([z.number(), z.null()]),
  bucket: z.string(),
});

export const PricedSplitSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompts: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheWriteTokens: z.int(),
  cacheReadTokens: z.int(),
  cost: z.union([z.number(), z.null()]),
  field: z.union([z.literal("account"), z.literal("host"), z.literal("repo")]),
  value: z.string(),
});

export const DayWindowSchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  since: z.int(),
  until: z.int(),
  days: z.array(z.string().date()),
});

export const StatsWindowsSchema = z.object({
  month: DayWindowSchema,
  fortnight: DayWindowSchema,
  week: DayWindowSchema,
  prior: DayWindowSchema,
});

export const DaySessionsSchema = z.object({
  day: z.string().date(),
  sessions: z.int(),
});

export const StatsReportSchema = z.object({
  windows: StatsWindowsSchema,
  usage: z.array(PricedBucketSchema),
  splits: z.array(PricedSplitSchema),
  sessions: z.array(DaySessionsSchema),
});

export const RecalledMemorySchema = z.object({
  name: z.string(),
  recalls: z.int(),
});

export const WorkingSetSchema = z.object({
  entries: z.array(RecalledMemorySchema),
  recalls: z.int(),
});

export const StaleMemorySchema = z.object({
  name: z.string(),
  recalled: z.boolean(),
  lastRecalledAt: z.int(),
  createdAt: z.int(),
});

export const GoingStaleSchema = z.object({
  entries: z.array(StaleMemorySchema),
  atRisk: z.int(),
  total: z.int(),
});

export const SessionHoursSchema = z.object({
  estimatedTurnMs: z.int(),
  openMs: z.int(),
  sessions: z.int(),
});

export const RepoHoursSchema = z.object({
  estimatedTurnMs: z.int(),
  openMs: z.int(),
  sessions: z.int(),
  repo: z.string(),
});

export const RhythmCellSchema = z.object({
  weekday: z.int(),
  hour: z.int(),
  sessions: z.int(),
});

export const InsightsReportSchema = z.object({
  fortnight: DayWindowSchema,
  usage: z.array(PricedBucketSchema),
  monthly: z.array(PricedBucketSchema),
  working: WorkingSetSchema,
  stale: GoingStaleSchema,
  repos: z.array(RepoHoursSchema),
  allTime: z.array(RepoHoursSchema),
  fortnightTotal: SessionHoursSchema,
  allTimeTotal: SessionHoursSchema,
  rhythm: z.array(RhythmCellSchema),
});

export const LiveTallySchema = z.object({
  sessions: z.int(),
  busy: z.int(),
  sessionsToday: z.int(),
  today: TokenReportSchema,
});

export const MeSchema = z.object({
  accountId: z.string(),
  email: z.string(),
  artifacts: z.boolean(),
  sharing: z.boolean(),
  live: LiveTallySchema,
});

export const LabelEntrySchema = z.object({
  value: z.string().min(1).max(500),
  label: z.string().max(500),
});

export const LabelBookSchema = z.object({
  hosts: z.array(LabelEntrySchema),
  accounts: z.array(LabelEntrySchema),
});

export const ArtifactViewSchema = z.object({
  name: z.string(),
  url: z.string(),
  type: ArtifactTypeSchema,
  title: z.string(),
  description: z.string(),
  read: z.union([z.literal("private"), z.literal("account")]),
  write: z.union([z.literal("owner"), z.literal("account")]),
  fileCount: z.int(),
  bytes: z.int(),
  createdAt: z.int(),
  updatedAt: z.int(),
  lastWriter: z.string(),
  artifactId: z.string(),
  artifactVersion: z.int(),
  shareCount: z.int(),
});

export const LinkShareSchema = z.object({
  mode: z.literal("link"),
  shareId: z.string(),
  name: z.string(),
  createdAt: z.int(),
  expiresAt: z.int(),
  lastUsedAt: z.int(),
  uses: z.int(),
});

export const EmailShareSchema = z.object({
  mode: z.literal("email"),
  shareId: z.string(),
  name: z.string(),
  address: z.string(),
  createdAt: z.int(),
  expiresAt: z.int(),
  lastUsedAt: z.int(),
  uses: z.int(),
});

export const ListedArtifactSchema = z.object({
  name: z.string(),
  url: z.string(),
  type: ArtifactTypeSchema,
  title: z.string(),
  description: z.string(),
  read: z.union([z.literal("private"), z.literal("account")]),
  write: z.union([z.literal("owner"), z.literal("account")]),
  fileCount: z.int(),
  bytes: z.int(),
  createdAt: z.int(),
  updatedAt: z.int(),
  lastWriter: z.string(),
  artifactId: z.string(),
  artifactVersion: z.int(),
  shareCount: z.int(),
  shares: z.array(z.union([LinkShareSchema, EmailShareSchema])).optional(),
});

export const ArtifactTypeCountSchema = z.object({
  type: ArtifactTypeSchema,
  count: z.int(),
});

export const ArtifactListingSchema = z.object({
  artifacts: z.array(ListedArtifactSchema),
  nextCursor: z.string(),
  total: z.int(),
  cut: z.boolean(),
  byType: z.array(ArtifactTypeCountSchema),
});

export const ArtifactRecordSchema = z.object({
  artifact: ArtifactViewSchema,
});

export const ArtifactSharesSchema = z.object({
  shares: z.array(z.union([LinkShareSchema, EmailShareSchema])),
  invites: z.array(ArtifactInviteSchema),
});

export const ArtifactSharesRevokedSchema = z.object({
  revoked: z.int(),
  shares: z.array(z.union([LinkShareSchema, EmailShareSchema])),
  invites: z.array(ArtifactInviteSchema),
});

export const LinkShareCreateSchema = z.object({
  mode: z.literal("link"),
  replace: z.boolean().optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
});

export const EmailShareCreateSchema = z.object({
  mode: z.literal("email"),
  address: z.string(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
});

export const InviteCreateSchema = z.object({
  mode: z.literal("invite"),
  address: z.string(),
});

export const LinkShareMintedSchema = z.object({
  share: LinkShareSchema,
  address: z.string(),
  replaced: z.boolean(),
  invites: z.array(ArtifactInviteSchema),
});

export const EmailShareMintedSchema = z.object({
  share: EmailShareSchema,
  address: z.string(),
  renewed: z.boolean(),
  invites: z.array(ArtifactInviteSchema),
});

export const InviteMintedSchema = z.object({
  invite: ArtifactInviteSchema,
  renewed: z.boolean(),
  invites: z.array(ArtifactInviteSchema),
});

export const ArtifactShareExtendedSchema = z.object({
  share: z.union([LinkShareSchema, EmailShareSchema]),
  shares: z.array(z.union([LinkShareSchema, EmailShareSchema])),
  invites: z.array(ArtifactInviteSchema),
});

export const ArtifactManifestFileSchema = z.strictObject({
  path: z.string().max(512),
  contentType: z.string().max(255).optional(),
  bytes: z.int(),
});

export const ArtifactKeptFileSchema = z.strictObject({
  path: z.string().max(512),
  keep: z.literal(true),
});

export const ArtifactManifestSchema = z.strictObject({
  type: ArtifactTypeSchema,
  title: z.string(),
  description: z.string(),
  read: z.union([z.literal("private"), z.literal("account")]),
  write: z.union([z.literal("owner"), z.literal("account")]),
  files: z
    .array(z.union([ArtifactManifestFileSchema, ArtifactKeptFileSchema]))
    .min(1)
    .max(200),
});

export const ArtifactPublishBodySchema = z.object({
  manifest: z.object({}),
  files: z.array(z.object({})),
});

export const ArtifactUploadTicketSchema = z.strictObject({
  name: z.string(),
  uploadUrl: z.string(),
  uploadToken: z.string(),
  expiresAt: z.int(),
});

export const OpenStateSchema = z.strictObject({
  state: z.literal("Open"),
});

export const BlockedStateSchema = z.strictObject({
  state: z.literal("Blocked"),
  reason: z.string().min(1).max(1000),
});

export const DoneMetStateSchema = z.strictObject({
  state: z.literal("DoneMet"),
});

export const DoneDroppedStateSchema = z.strictObject({
  state: z.literal("DoneDropped"),
  reason: z.string().min(1).max(1000),
});

export const OwnedSchema = z.strictObject({
  kind: z.literal("Owned"),
  owner: z.union([YouPartySchema, SessionPartySchema]),
});

export const UnownedSchema = z.strictObject({
  kind: z.literal("Unowned"),
});

export const ForemanActiveSchema = z.strictObject({
  kind: z.literal("Active"),
  sessionId: z.string(),
});

export const ForemanInactiveSchema = z.strictObject({
  kind: z.literal("Inactive"),
  sessionId: z.string(),
});

export const NoForemanSchema = z.strictObject({
  kind: z.literal("None"),
});

export const UnderEpicSchema = z.strictObject({
  kind: z.literal("Epic"),
  epicItemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
});

export const TopLevelSchema = z.strictObject({
  kind: z.literal("None"),
});

export const TaskCreateSchema = z.strictObject({
  kind: z.literal("Task"),
  title: z.string().min(1).max(200),
  definitionOfDone: z.string().min(1).max(4000),
  parentItemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
});

export const StoryCreateSchema = z.strictObject({
  kind: z.literal("Story"),
  title: z.string().min(1).max(200),
  outcome: z.string().min(1).max(4000),
  parent: z.union([UnderEpicSchema, TopLevelSchema]),
});

export const EpicCreateSchema = z.strictObject({
  kind: z.literal("Epic"),
  title: z.string().min(1).max(200),
  endCondition: z.string().min(1).max(4000),
});

export const TaskItemSchema = z.strictObject({
  kind: z.literal("Task"),
  title: z.string().min(1).max(200),
  definitionOfDone: z.string().min(1).max(4000),
  parentItemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  owner: z.union([OwnedSchema, UnownedSchema]),
  state: z.discriminatedUnion("state", [
    OpenStateSchema,
    BlockedStateSchema,
    DoneMetStateSchema,
    DoneDroppedStateSchema,
  ]),
  itemVersion: z.int(),
  createdAt: z.int(),
});

export const StoryItemSchema = z.strictObject({
  kind: z.literal("Story"),
  title: z.string().min(1).max(200),
  outcome: z.string().min(1).max(4000),
  parent: z.union([UnderEpicSchema, TopLevelSchema]),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  direction: z.union([ForemanActiveSchema, ForemanInactiveSchema, NoForemanSchema]),
  state: z.discriminatedUnion("state", [
    OpenStateSchema,
    BlockedStateSchema,
    DoneMetStateSchema,
    DoneDroppedStateSchema,
  ]),
  itemVersion: z.int(),
  createdAt: z.int(),
});

export const EpicItemSchema = z.strictObject({
  kind: z.literal("Epic"),
  title: z.string().min(1).max(200),
  endCondition: z.string().min(1).max(4000),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  owner: z.union([OwnedSchema, UnownedSchema]),
  state: z.discriminatedUnion("state", [
    OpenStateSchema,
    BlockedStateSchema,
    DoneMetStateSchema,
    DoneDroppedStateSchema,
  ]),
  itemVersion: z.int(),
  createdAt: z.int(),
});

export const ItemRefSchema = z.strictObject({
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  kind: ItemLevelSchema,
  title: z.string().min(1).max(200),
});

export const RollupSchema = z.strictObject({
  metTasks: z.int(),
  allTasks: z.int(),
});

export const NotStalledSchema = z.strictObject({
  reason: z.literal("None"),
});

export const WaitingStallSchema = z.strictObject({
  reason: z.literal("WaitingOnQuestion"),
  since: z.string().datetime({ offset: true }),
  questionId: z.int().min(1).max(9007199254740991),
  toYou: z.boolean(),
});

export const NoMovementStallSchema = z.strictObject({
  reason: z.literal("NoMovement"),
  since: z.string().datetime({ offset: true }),
});

export const UpcomingStallSchema = z.strictObject({
  at: z.string().datetime({ offset: true }),
  stall: z.union([WaitingStallSchema, NoMovementStallSchema]),
});

export const DirectMembershipSchema = z.strictObject({
  kind: z.literal("Direct"),
  projectId: z.string().regex(/^prj_[0-9a-f]{32}$/),
  name: z.string().max(500),
  state: ProjectStateSchema,
});

export const InheritedMembershipSchema = z.strictObject({
  kind: z.literal("Inherited"),
  projectId: z.string().regex(/^prj_[0-9a-f]{32}$/),
  name: z.string().max(500),
  state: ProjectStateSchema,
  ancestorItemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
});

export const BoundSessionSchema = z.strictObject({
  sessionId: z.string(),
  label: z.string().max(500),
  host: z.string().max(500),
  live: z.boolean(),
  boundAt: z.int(),
});

export const ItemQuestionPreviewSchema = z.strictObject({
  questionId: z.int().min(1).max(9007199254740991),
  askedAt: z.int(),
  text: z.string().max(200),
});

export const BlockedBySchema = z.strictObject({
  count: z.int(),
  first: z.union([ItemRefSchema, z.null()]),
});

export const ImplementsRollupSchema = z.strictObject({
  implemented: z.int(),
  total: z.int(),
  readyToClose: z.boolean(),
});

export const ReferenceRollupSchema = z.strictObject({
  implements: ImplementsRollupSchema.optional(),
  blocks: z.int(),
  review: z.string().optional(),
});

export const ItemCardSchema = z.strictObject({
  item: z.union([TaskItemSchema, StoryItemSchema, EpicItemSchema]),
  rollup: RollupSchema,
  stall: z.discriminatedUnion("reason", [NotStalledSchema, WaitingStallSchema, NoMovementStallSchema]),
  upcoming: z.array(UpcomingStallSchema).max(2),
  needsAssignment: z.boolean(),
  openQuestions: z.int(),
  question: z.union([ItemQuestionPreviewSchema, z.null()]),
  stalledDescendants: z.int(),
  lastMovementAt: z.string().datetime({ offset: true }),
  references: ReferenceRollupSchema,
  blockedBy: BlockedBySchema,
  column: z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/),
  memberships: z.array(z.union([DirectMembershipSchema, InheritedMembershipSchema])),
});

export const ItemAnswerSchema = z.strictObject({
  answerId: z.int().min(1).max(9007199254740991),
  text: z.string().min(1).max(4096),
  by: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  at: z.int(),
});

export const ItemQuestionSchema = z.strictObject({
  questionId: z.int().min(1).max(9007199254740991),
  askedAt: z.int(),
  asker: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  target: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  sessionId: z.union([z.string().min(1).max(64), z.null()]),
  text: z.string().min(1).max(4096),
  options: z.array(z.string().min(1).max(200)).max(6),
  answer: z.union([ItemAnswerSchema, z.null()]),
});

export const IssueTargetSchema = z.strictObject({
  target: z.literal("Issue"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
});

export const PullRequestTargetSchema = z.strictObject({
  target: z.literal("PullRequest"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
});

export const ArtifactTargetSchema = z.strictObject({
  target: z.literal("Artifact"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
  name: z.string(),
});

export const FileTargetSchema = z.strictObject({
  target: z.literal("File"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
});

export const DocTargetSchema = z.strictObject({
  target: z.literal("Doc"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
});

export const ItemTargetSchema = z.strictObject({
  target: z.literal("Item"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
});

export const ReferenceSchema = z.strictObject({
  referenceId: z.string(),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  type: ReferenceTypeSchema,
  target: z.union([
    IssueTargetSchema,
    PullRequestTargetSchema,
    ArtifactTargetSchema,
    FileTargetSchema,
    DocTargetSchema,
    ItemTargetSchema,
  ]),
  createdBy: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  createdAt: z.int(),
});

export const ArtifactStateSchema = z.strictObject({
  kind: z.literal("Artifact"),
  version: z.int(),
  openComments: z.int(),
});

export const FileStateSchema = z.strictObject({
  kind: z.literal("File"),
});

export const ItemTargetStateSchema = z.strictObject({
  kind: z.literal("Item"),
  state: z.discriminatedUnion("state", [
    OpenStateSchema,
    BlockedStateSchema,
    DoneMetStateSchema,
    DoneDroppedStateSchema,
  ]),
});

export const UnknownStateSchema = z.strictObject({
  kind: z.literal("Unknown"),
});

export const ReferenceViewSchema = z.strictObject({
  reference: ReferenceSchema,
  state: z.union([ArtifactStateSchema, FileStateSchema, ItemTargetStateSchema, UnknownStateSchema]),
});

export const ItemDetailSchema = z.strictObject({
  item: z.union([TaskItemSchema, StoryItemSchema, EpicItemSchema]),
  rollup: RollupSchema,
  stall: z.discriminatedUnion("reason", [NotStalledSchema, WaitingStallSchema, NoMovementStallSchema]),
  upcoming: z.array(UpcomingStallSchema).max(2),
  needsAssignment: z.boolean(),
  openQuestions: z.int(),
  question: z.union([ItemQuestionPreviewSchema, z.null()]),
  stalledDescendants: z.int(),
  lastMovementAt: z.string().datetime({ offset: true }),
  references: ReferenceRollupSchema,
  blockedBy: BlockedBySchema,
  column: z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/),
  memberships: z.array(z.union([DirectMembershipSchema, InheritedMembershipSchema])),
  questions: z.array(ItemQuestionSchema).max(100),
  ancestors: z.array(ItemRefSchema),
  links: z.array(ReferenceViewSchema).max(100),
  waitingOn: z.array(ItemRefSchema).max(100),
  sessions: z.array(BoundSessionSchema).max(20),
});

export const ItemPageSchema = z.strictObject({
  items: z.array(ItemCardSchema).max(100),
  nextCursor: z.string().max(2048),
});

export const WorkWriteContextSchema = z.strictObject({
  sessionId: z.string().optional(),
});

export const BoardColumnSchema = z.strictObject({
  columnId: z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/),
  name: z.string().min(1).max(40),
  holds: ColumnHoldsSchema,
  hidden: z.boolean(),
});

export const BoardColumnsSchema = z.strictObject({
  columns: z.array(BoardColumnSchema),
});

export const ColumnCreateSchema = z.strictObject({
  name: z.string().min(1).max(40),
  holds: ColumnHoldsSchema,
  after: z
    .string()
    .regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/)
    .optional(),
});

export const ColumnRenameSchema = z.strictObject({
  name: z.string().min(1).max(40),
});

export const ColumnOrderSchema = z.strictObject({
  columnIds: z.array(z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/)),
});

export const ColumnVisibilitySchema = z.strictObject({
  hidden: z.boolean(),
});

export const ItemPlacementSchema = z.strictObject({
  columnId: z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/),
  itemVersion: z.int(),
  sessionId: z.string().optional(),
});

export const BlockSchema = z.strictObject({
  to: z.literal("Blocked"),
  reason: z.string().min(1).max(1000),
  sessionId: z.string().optional(),
});

export const UnblockSchema = z.strictObject({
  to: z.literal("Open"),
  sessionId: z.string().optional(),
});

export const MeetSchema = z.strictObject({
  to: z.literal("DoneMet"),
  sessionId: z.string().optional(),
});

export const DropSchema = z.strictObject({
  to: z.literal("DoneDropped"),
  reason: z.string().min(1).max(1000),
  sessionId: z.string().optional(),
});

export const AssignOwnerSchema = z.strictObject({
  kind: z.literal("Owner"),
  owner: z.union([YouPartySchema, SessionPartySchema]),
});

export const AssignForemanSchema = z.strictObject({
  kind: z.literal("Foreman"),
  sessionId: z.string(),
});

export const AssignItemRequestSchema = z.strictObject({
  assignment: z.union([AssignOwnerSchema, AssignForemanSchema]),
  sessionId: z.string().optional(),
});

export const CreateItemRequestSchema = z.strictObject({
  item: z.union([TaskCreateSchema, StoryCreateSchema, EpicCreateSchema]),
  assignment: z.union([AssignOwnerSchema, AssignForemanSchema]).optional(),
  sessionId: z.string().optional(),
});

export const TaskPatchSchema = z.strictObject({
  kind: z.literal("Task"),
  itemVersion: z.int(),
  title: z.string().min(1).max(200).optional(),
  definitionOfDone: z.string().min(1).max(4000).optional(),
  parentItemId: z
    .string()
    .regex(/^itm_[0-9a-f]{32}$/)
    .optional(),
  sessionId: z.string().optional(),
});

export const StoryPatchSchema = z.strictObject({
  kind: z.literal("Story"),
  itemVersion: z.int(),
  title: z.string().min(1).max(200).optional(),
  outcome: z.string().min(1).max(4000).optional(),
  parent: z.union([UnderEpicSchema, TopLevelSchema]).optional(),
  sessionId: z.string().optional(),
});

export const EpicPatchSchema = z.strictObject({
  kind: z.literal("Epic"),
  itemVersion: z.int(),
  title: z.string().min(1).max(200).optional(),
  endCondition: z.string().min(1).max(4000).optional(),
  sessionId: z.string().optional(),
});

export const ProjectCreateSchema = z.strictObject({
  name: z.string().max(500),
});

export const ProjectSchema = z.strictObject({
  name: z.string().max(500),
  projectId: z.string().regex(/^prj_[0-9a-f]{32}$/),
  state: ProjectStateSchema,
  createdAt: z.int(),
});

export const ProjectLaneSchema = z.strictObject({
  project: ProjectSchema,
  rollup: RollupSchema,
  stalledCards: z.int(),
  openQuestions: z.int(),
  hiddenCards: z.int(),
});

export const ProjectListSchema = z.strictObject({
  projects: z.array(ProjectLaneSchema).max(100),
});

export const CreateProjectRequestSchema = z.strictObject({
  name: z.string().max(500),
  sessionId: z.string().optional(),
});

export const AddProjectItemsRequestSchema = z.strictObject({
  itemIds: z.array(z.string().regex(/^itm_[0-9a-f]{32}$/)).max(100),
  sessionId: z.string().optional(),
});

export const NoteSchema = z.strictObject({
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  seq: z.int(),
  kind: NoteKindSchema,
  text: z.string().min(1).max(20000),
  author: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  createdAt: z.int(),
});

export const NoteCreateSchema = z.strictObject({
  kind: NoteKindSchema,
  text: z.string().min(1).max(20000),
  sessionId: z.string().optional(),
});

export const NoteEntrySchema = z.strictObject({
  entry: z.literal("Note"),
  note: NoteSchema,
});

export const TransitionEntrySchema = z.strictObject({
  entry: z.literal("Transition"),
  seq: z.int(),
  from: z.discriminatedUnion("state", [
    OpenStateSchema,
    BlockedStateSchema,
    DoneMetStateSchema,
    DoneDroppedStateSchema,
  ]),
  to: z.discriminatedUnion("state", [OpenStateSchema, BlockedStateSchema, DoneMetStateSchema, DoneDroppedStateSchema]),
  actor: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  at: z.int(),
});

export const EditEntrySchema = z.strictObject({
  entry: z.literal("Edit"),
  seq: z.int(),
  field: z.string(),
  oldValue: z.union([z.string(), z.null()]),
  newValue: z.union([z.string(), z.null()]),
  actor: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  at: z.int(),
});

export const AssignmentEntrySchema = z.strictObject({
  entry: z.literal("Assignment"),
  seq: z.int(),
  from: z.union([z.union([AssignOwnerSchema, AssignForemanSchema]), z.null()]),
  to: z.union([AssignOwnerSchema, AssignForemanSchema]),
  actor: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  at: z.int(),
});

export const ReferenceEntrySchema = z.strictObject({
  entry: z.literal("Reference"),
  seq: z.int(),
  change: z.union([z.literal("Added"), z.literal("Removed")]),
  reference: ReferenceSchema,
  actor: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  at: z.int(),
});

export const BindEntrySchema = z.strictObject({
  entry: z.literal("Bind"),
  seq: z.int(),
  sessionId: z.string(),
  became: z.union([z.literal("Owner"), z.literal("Foreman"), z.literal("Bound")]),
  at: z.int(),
});

export const TimelinePageSchema = z.strictObject({
  entries: z
    .array(
      z.discriminatedUnion("entry", [
        NoteEntrySchema,
        TransitionEntrySchema,
        EditEntrySchema,
        AssignmentEntrySchema,
        ReferenceEntrySchema,
        BindEntrySchema,
      ]),
    )
    .max(50),
  nextCursor: z.string().max(2048),
});

export const BriefSchema = z.strictObject({
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  text: z.string(),
  omittedChoiceNotes: z.int(),
});

export const ItemPickSchema = z.strictObject({
  kind: z.literal("Item"),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
});

export const ArtifactPickSchema = z.strictObject({
  kind: z.literal("Artifact"),
  name: z.string(),
});

export const UrlPickSchema = z.strictObject({
  kind: z.union([z.literal("Issue"), z.literal("PullRequest"), z.literal("Doc"), z.literal("File")]),
  url: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
});

export const ReferenceAddSchema = z.strictObject({
  type: ReferenceTypeSchema,
  target: z.union([ItemPickSchema, ArtifactPickSchema, UrlPickSchema]),
  sessionId: z.string().optional(),
});

export const ItemTargetMatchSchema = z.strictObject({
  kind: z.literal("Item"),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
  title: z.string().min(1).max(200),
});

export const ReferenceTargetListSchema = z.strictObject({
  targets: z.array(z.union([ItemTargetMatchSchema, ArtifactPickSchema])).max(100),
});

export const QuestionEntrySchema = z.strictObject({
  kind: z.literal("Question"),
  questionId: z.int().min(1).max(9007199254740991),
  enteredAt: z.int(),
  asker: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  about: ItemRefSchema,
  links: z.array(ReferenceViewSchema).max(100),
});

export const AssignOwnerEntrySchema = z.strictObject({
  kind: z.literal("AssignOwner"),
  enteredAt: z.int(),
  item: ItemRefSchema,
});

export const AssignForemanEntrySchema = z.strictObject({
  kind: z.literal("AssignForeman"),
  enteredAt: z.int(),
  item: ItemRefSchema,
});

export const DecisionSchema = z.strictObject({
  questionId: z.int().min(1).max(9007199254740991),
  answerId: z.int().min(1).max(9007199254740991),
  noteSeq: z.int(),
  text: z.string().min(1).max(20000),
  decidedBy: z.discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema]),
  decidedAt: z.int(),
});

export const DecisionQueueSchema = z.strictObject({
  entries: z
    .array(z.discriminatedUnion("kind", [QuestionEntrySchema, AssignOwnerEntrySchema, AssignForemanEntrySchema]))
    .max(100),
  history: z.array(DecisionSchema).max(100),
});

export const DecideInputSchema = z.strictObject({
  text: z.string().min(1).max(4096),
  sessionId: z.string().optional(),
});

export const AskItemOwnerTargetSchema = z.strictObject({
  kind: z.literal("ItemOwner"),
});

export const AskInputSchema = z.strictObject({
  text: z.string().min(1).max(4096),
  options: z.array(z.string().min(1).max(200)).max(6).optional(),
  target: z
    .discriminatedUnion("kind", [YouPartySchema, SessionPartySchema, ChatAgentPartySchema, AskItemOwnerTargetSchema])
    .optional(),
  sessionId: z.string().min(1).max(64).optional(),
});

export const DashboardSocketTokenSchema = z.object({
  type: z.literal("apiKey"),
  in: z.literal("header"),
  name: z.literal("Sec-WebSocket-Protocol"),
});

export const WorkChangedSchema = z.strictObject({
  event: z.literal("WorkChanged"),
  seq: z.int(),
  items: z.array(z.string().regex(/^itm_[0-9a-f]{32}$/)),
  threads: z.array(z.int().min(1).max(9007199254740991)),
});
