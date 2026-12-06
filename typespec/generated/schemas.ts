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
  current: z.boolean(),
});

export const PastSessionSchema = z.object({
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
  reply_to: z.int().min(1).max(9007199254740991).optional(),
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
  reply_to: z.int().min(1).max(9007199254740991).optional(),
  kind: z.literal("message").optional(),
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
  reply_to: z.int().min(1).max(9007199254740991).optional(),
  kind: z.literal("question"),
  session_id: z.string().min(1).max(64),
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

export const InboxReadResultSchema = z.strictObject({
  updated: z.int().min(0).max(1000),
});

export const WebhookCreateSchema = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/)
    .max(2048),
  events: z.array(z.literal("answer.posted")).min(1).max(1),
});

export const WebhookSchema = z.strictObject({
  id: z.string(),
  url: z
    .string()
    .regex(/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/\S*)?$/)
    .max(2048),
  events: z.array(z.literal("answer.posted")),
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
  event: z.literal("answer.posted"),
  status: z.union([z.literal("delivered"), z.literal("failed")]),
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

export const ProblemSchema = z.object({
  error: z.string(),
});

export const ArtifactVersionFileSchema = z.strictObject({
  path: z.string(),
  bytes: z.int(),
  contentType: z.string(),
});

export const ArtifactVersionSchema = z.strictObject({
  name: z.string(),
  artifactVersion: z.int(),
  type: ArtifactTypeSchema,
  files: z.array(ArtifactVersionFileSchema).max(50),
  bytes: z.int(),
  lastWriter: z.string(),
  createdAt: z.int(),
});

export const ArtifactVersionListSchema = z.strictObject({
  versions: z.array(ArtifactVersionSchema).max(10),
});

export const ArtifactCommentSchema = z.strictObject({
  artifactCommentId: z.string(),
  name: z.string(),
  artifactVersion: z.int(),
  body: z.string().max(8000),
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
  path: z.string().max(200),
  exact: z.string().max(2000),
  prefix: z.string().max(200),
  suffix: z.string().max(200),
});

export const ArtifactCommentReplySchema = z.strictObject({
  artifactCommentReplyId: z.string(),
  artifactCommentId: z.string(),
  body: z.string().max(8000),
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
  path: z.string().min(1).max(200),
  exact: z.string().min(1).max(2000),
  prefix: z.string().max(200),
  suffix: z.string().max(200),
});

export const ArtifactCommentCreateSchema = z.strictObject({
  artifactVersion: z.int().optional(),
  body: z.string().min(1).max(8000),
  quote: ArtifactQuoteSchema.optional(),
});

export const ArtifactReplyCreateSchema = z.strictObject({
  body: z.string().min(1).max(8000),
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

export const DriverSeatPartySchema = z.strictObject({
  kind: z.literal("DriverSeat"),
});

export const ItemOwnerTargetSchema = z.strictObject({
  kind: z.literal("ItemOwner"),
  itemId: z.string().regex(/^itm_[0-9a-f]{32}$/),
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
  reviewAt: z.string().datetime({ offset: true }),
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
  reviewAt: z.string().datetime({ offset: true }),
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
});

export const PastReviewStallSchema = z.strictObject({
  reason: z.literal("PastReviewDate"),
  since: z.string().datetime({ offset: true }),
});

export const NoMovementStallSchema = z.strictObject({
  reason: z.literal("NoMovement"),
  since: z.string().datetime({ offset: true }),
});

export const NoNextStallSchema = z.strictObject({
  kind: z.literal("None"),
});

export const StallAtSchema = z.strictObject({
  kind: z.literal("At"),
  at: z.string().datetime({ offset: true }),
  reason: z.union([z.literal("WaitingOnQuestion"), z.literal("PastReviewDate"), z.literal("NoMovement")]),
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
  stall: z.discriminatedUnion("reason", [
    NotStalledSchema,
    WaitingStallSchema,
    PastReviewStallSchema,
    NoMovementStallSchema,
  ]),
  nextStall: z.union([NoNextStallSchema, StallAtSchema]),
  needsAssignment: z.boolean(),
  openQuestions: z.int(),
  stalledDescendants: z.int(),
  lastMovementAt: z.string().datetime({ offset: true }),
  references: ReferenceRollupSchema,
  column: z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/),
  memberships: z.array(z.union([DirectMembershipSchema, InheritedMembershipSchema])),
});

export const IssueTargetSchema = z.strictObject({
  target: z.literal("Issue"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
  repository: z.string(),
  number: z.int(),
});

export const PullRequestTargetSchema = z.strictObject({
  target: z.literal("PullRequest"),
  uri: z
    .string()
    .regex(/^[hH][tT][tT][pP][sS]:\/\/[^/\s]+/)
    .max(2048),
  repository: z.string(),
  number: z.int(),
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

export const IssueStateSchema = z.strictObject({
  kind: z.literal("Issue"),
  state: z.union([z.literal("Open"), z.literal("Completed"), z.literal("NotPlanned")]),
  readAt: z.int(),
});

export const PullRequestStateSchema = z.strictObject({
  kind: z.literal("PullRequest"),
  state: z.union([z.literal("Draft"), z.literal("Open"), z.literal("Merged"), z.literal("Closed")]),
  review: z.union([z.literal("None"), z.literal("ChangesRequested"), z.literal("Approved")]),
  readAt: z.int(),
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
  readAt: z.int(),
});

export const ReferenceViewSchema = z.strictObject({
  reference: ReferenceSchema,
  state: z.union([
    IssueStateSchema,
    PullRequestStateSchema,
    ArtifactStateSchema,
    FileStateSchema,
    ItemTargetStateSchema,
    UnknownStateSchema,
  ]),
});

export const ItemDetailSchema = z.strictObject({
  item: z.union([TaskItemSchema, StoryItemSchema, EpicItemSchema]),
  rollup: RollupSchema,
  stall: z.discriminatedUnion("reason", [
    NotStalledSchema,
    WaitingStallSchema,
    PastReviewStallSchema,
    NoMovementStallSchema,
  ]),
  nextStall: z.union([NoNextStallSchema, StallAtSchema]),
  needsAssignment: z.boolean(),
  openQuestions: z.int(),
  stalledDescendants: z.int(),
  lastMovementAt: z.string().datetime({ offset: true }),
  references: ReferenceRollupSchema,
  column: z.string().regex(/^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$/),
  memberships: z.array(z.union([DirectMembershipSchema, InheritedMembershipSchema])),
  ancestors: z.array(ItemRefSchema),
  links: z.array(ReferenceViewSchema),
  waitingOn: z.array(ItemRefSchema),
  sessions: z.array(BoundSessionSchema).max(20),
});

export const ItemPageSchema = z.strictObject({
  items: z.array(ItemCardSchema),
  nextCursor: z.string(),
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
  reviewAt: z.string().datetime({ offset: true }).optional(),
  sessionId: z.string().optional(),
});

export const ProjectCreateSchema = z.strictObject({
  name: z.string().max(500),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
});

export const ProjectSchema = z.strictObject({
  name: z.string().max(500),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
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
  projects: z.array(ProjectLaneSchema),
});

export const CreateProjectRequestSchema = z.strictObject({
  name: z.string().max(500),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  sessionId: z.string().optional(),
});

export const AddProjectItemsRequestSchema = z.strictObject({
  itemIds: z.array(z.string().regex(/^itm_[0-9a-f]{32}$/)).max(100),
  sessionId: z.string().optional(),
});

export const WorkWriteContextSchema = z.strictObject({
  sessionId: z.string().optional(),
});
