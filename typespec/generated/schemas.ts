import { z } from "zod";

export const SessionModeSchema = z.enum(["Interactive", "Headless", "Unknown"]);

export const UsagePeriodSchema = z.enum(["day", "week", "month"]);

export const PeekStateSchema = z.enum(["Pending", "Ready"]);

export const MemoryTypeSchema = z.enum(["User", "Feedback", "Project", "Reference"]);

export const SearchModeSchema = z.enum(["Hybrid", "Vector", "Text"]);

export const ArtifactCommentStatusSchema = z.enum(["Open", "Resolved"]);

export const ArtifactTypeSchema = z.enum(["site", "document", "audio"]);

export const AccessSignInSchema = z.object({
  type: z.literal("apiKey"),
  in: z.literal("cookie"),
  name: z.literal("CF_Authorization"),
});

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

export const DeviceListSchema = z.object({
  devices: z.array(DeviceSchema),
});

export const SessionListSchema = z.object({
  sessions: z.array(SessionSchema),
});

export const RecordedFileSchema = z.object({
  held: z.literal("records"),
  file: z.string(),
  bytes: z.int(),
  records: z.int(),
});

export const SessionReadSchema = z.object({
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

export const RecordReachSchema = z.object({
  running: z.boolean(),
  spans: z.array(RecordSpanSchema),
});

export const MessageOutSchema = z.object({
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

export const MessageOutcomeSchema = z.object({
  state: z.union([z.literal("fanout"), z.literal("taken"), z.literal("untaken")]),
  sessionId: z.string().optional(),
  reason: z.string().optional(),
});

export const MessageSentSchema = z.object({
  message: MessageOutSchema,
  outcome: MessageOutcomeSchema,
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

export const BoardEntrySchema = z.object({
  state: z.union([z.literal("waiting"), z.literal("taken")]),
  message: BoardMessageSchema,
  takenBy: BoardTakerSchema.optional(),
});

export const BoardPageSchema = z.object({
  entries: z.array(BoardEntrySchema),
  nextCursor: z.string(),
});

export const BoardAddressSchema = z.object({
  scope: z.union([z.literal("fleet"), z.literal("host"), z.literal("session")]),
  target: z.string().optional(),
});

export const BoardPostCreateSchema = z.object({
  address: BoardAddressSchema,
  fromSessionId: z.string().optional(),
  body: z.string().min(1).max(32768),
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

export const MemoryReadSchema = z.object({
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

export const ModelTokensSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompts: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheWriteTokens: z.int(),
  cacheReadTokens: z.int(),
});

export const ModelBucketTokensSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompts: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheWriteTokens: z.int(),
  cacheReadTokens: z.int(),
  bucket: z.string(),
});

export const SplitTokensSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompts: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  cacheWriteTokens: z.int(),
  cacheReadTokens: z.int(),
  field: z.union([z.literal("host"), z.literal("repo"), z.literal("account")]),
  value: z.string(),
});

export const NowSchema = z.object({
  sessions: z.int(),
  busy: z.int(),
  sessionsToday: z.int(),
  today: z.array(ModelTokensSchema),
});

export const DayRunSchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  days: z.array(z.string().date()),
});

export const StatsWindowsSchema = z.object({
  month: DayRunSchema,
  fortnight: DayRunSchema,
  week: DayRunSchema,
  prior: DayRunSchema,
});

export const DaySessionsSchema = z.object({
  day: z.string().date(),
  sessions: z.int(),
});

export const StatsReportSchema = z.object({
  windows: StatsWindowsSchema,
  usage: z.array(ModelBucketTokensSchema),
  splits: z.array(SplitTokensSchema),
  sessions: z.array(DaySessionsSchema),
});

export const RepoHoursSchema = z.object({
  repo: z.string(),
  ms: z.int(),
  sessions: z.int(),
});

export const RhythmCellSchema = z.object({
  weekday: z.int(),
  hour: z.int(),
  sessions: z.int(),
});

export const RecalledMemorySchema = z.object({
  memoryName: z.string(),
  recalls: z.int(),
});

export const WorkingSetSchema = z.object({
  entries: z.array(RecalledMemorySchema),
  recalls: z.int(),
});

export const StaleMemorySchema = z.object({
  memoryName: z.string(),
  lastRecalledAt: z.union([z.string().datetime({ offset: true }), z.null()]),
  createdAt: z.string().datetime({ offset: true }),
});

export const GoingStaleSchema = z.object({
  entries: z.array(StaleMemorySchema),
  atRisk: z.int(),
  total: z.int(),
});

export const InsightsReportSchema = z.object({
  fortnight: DayRunSchema,
  usage: z.array(ModelBucketTokensSchema),
  monthly: z.array(ModelBucketTokensSchema),
  working: WorkingSetSchema,
  stale: GoingStaleSchema,
  repos: z.array(RepoHoursSchema),
  allTime: z.array(RepoHoursSchema),
  rhythm: z.array(RhythmCellSchema),
});

export const LabelEntrySchema = z.object({
  value: z.string(),
  label: z.string(),
});

export const LabelSetSchema = z.object({
  hosts: z.array(LabelEntrySchema),
  accounts: z.array(LabelEntrySchema),
});

export const LabelWriteSchema = z.object({
  kind: z.union([z.literal("host"), z.literal("account")]),
  value: z.string().min(1).max(500),
  label: z.string().max(500),
});

export const LabelsWriteSchema = z.object({
  labels: z.array(LabelWriteSchema),
});

export const ArtifactSummarySchema = z.object({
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

export const ArtifactTypeCountSchema = z.object({
  type: ArtifactTypeSchema,
  count: z.int(),
});

export const ArtifactCountsSchema = z.object({
  total: z.int(),
  byType: z.array(ArtifactTypeCountSchema),
});

export const ArtifactListingSchema = z.object({
  artifacts: z.array(ArtifactSummarySchema),
  nextCursor: z.string(),
  total: z.int(),
  cut: z.boolean(),
  counts: ArtifactCountsSchema,
});

export const ArtifactShareSchema = z.object({
  mode: z.union([z.literal("link"), z.literal("email")]),
  shareId: z.string(),
  name: z.string(),
  address: z.string().optional(),
  createdAt: z.int(),
  expiresAt: z.int(),
  lastUsedAt: z.int(),
  uses: z.int(),
});

export const ArtifactSharesSchema = z.object({
  shares: z.array(ArtifactShareSchema),
  invites: z.array(ArtifactInviteSchema),
});

export const ArtifactShareCreateSchema = z.object({
  mode: z.union([z.literal("link"), z.literal("email"), z.literal("invite")]),
  address: z.string().optional(),
});

export const ArtifactShareMadeSchema = z.object({
  share: ArtifactShareSchema.optional(),
  invite: ArtifactInviteSchema.optional(),
  address: z.string().optional(),
  replaced: z.boolean().optional(),
  renewed: z.boolean().optional(),
  invites: z.array(ArtifactInviteSchema),
});

export const ArtifactLinkExtendedSchema = z.object({
  share: ArtifactShareSchema,
  invites: z.array(ArtifactInviteSchema),
});

export const ArtifactSharesRevokedSchema = z.object({
  revoked: z.int(),
  shares: z.array(ArtifactShareSchema),
  invites: z.array(ArtifactInviteSchema),
});
