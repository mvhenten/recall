import "@typespec/http";
import "@typespec/json-schema";
import "@typespec/openapi";
import "@kattebak/typespec-zod-emitter";

using TypeSpec.Http;
using TypeSpec.JsonSchema;

// `x-cde-webhooks` names the operations a client registers and deregisters a webhook with. The
// top-level `webhooks` map, which TypeSpec cannot write, is added by `npm-scripts/webhooks-map.mjs`.
@service(#{ title: "recall" })
@TypeSpec.OpenAPI.extension(
  "x-cde-webhooks",
  #{ register: "registerWebhook", deregister: "deregisterWebhook" }
)
@jsonSchema
namespace Recall;

const maxRecordsPerAppend = 1000;
const maxSessionText = 500;
const maxFocusText = 200;
const maxPrompts = 1000000;
const maxUsageTokens = 1000000000;
const maxCountedFiles = 500;
const maxMessageBody = 32768;
const maxMemoryName = 100;
const maxMemoryDescription = 500;
const maxMemoryBody = 100000;
const maxMemoryTags = 50;
const maxMemoryTag = 200;
const maxMemoryQuery = 2000;
const maxSearchResults = 25;
const maxInjectHits = 10;
const maxListRows = 100;
const maxPeekDigest = 2000;

@doc("""
  One line of a transcript file, redacted, under the ordinal it holds in that file. A line that is
  not valid UTF-8 would cross as a JSON string lossily, so it is carried as the marker
  `\\u0000base64:` and the line's own bytes in base64; the archive decodes it back and holds the
  bytes the host read. A line that is valid UTF-8 and opens with that marker is carried the same
  way, which is what makes reading one unambiguous.
  """)
@minLength(1)
scalar TranscriptLine extends string;

@maxLength(maxSessionText)
scalar SessionText extends string;

@maxLength(maxFocusText)
scalar FocusText extends string;

@doc("""
  What one session was doing when it was peeked at, in a few sentences. A summariser on that
  session's host writes it from the tail of the transcript, so the session's own context never
  carries it.
  """)
@maxLength(maxPeekDigest)
scalar PeekDigest extends string;

@minValue(0)
@maxValue(maxPrompts)
scalar PromptCount extends int32;

@minValue(0)
@maxValue(maxUsageTokens)
scalar TokenCount extends int64;

@minLength(1)
@maxLength(maxMemoryTag)
@pattern("^[a-z0-9][a-z0-9._:/-]*$")
scalar MemoryTag extends string;

@minLength(1)
@maxLength(maxMemoryName)
@pattern("^[a-z0-9]+(-[a-z0-9]+)*$")
scalar MemoryName extends string;

@minLength(1)
@maxLength(maxMemoryDescription)
scalar MemoryDescription extends string;

@maxLength(maxMemoryBody)
scalar MemoryBody extends string;

model AppendRecords {
  @minLength(1)
  file: string;

  @minValue(0)
  from: int32;

  @minItems(1)
  @maxItems(maxRecordsPerAppend)
  records: TranscriptLine[];

  @doc("""
    Whether a line break closes the last record this append carries. Records join with one break
    between them and a file is the records of it laid out that way, so the break that ends the
    file is the one thing no ordinal says: a transcript always ends on one, and a tool output the
    session stopped writing part way through a line does not.
    """)
  closed: boolean;
}

model RecordsAccepted {
  @minLength(1)
  file: string;

  @minValue(0)
  next: int32;
}

model RecordsConflict {
  @minLength(1)
  error: string;

  @minValue(0)
  next: int32;
}

enum SessionMode {
  Interactive,
  Headless,
  Unknown,
}

model SessionFocus {
  first: FocusText;
  latest: FocusText;
}

model SessionSync {
  @minLength(1)
  host: SessionText;

  cwd: SessionText;
  repo: SessionText;
  branch: SessionText;
  commit: SessionText;
  startedAt: offsetDateTime;
  lastActivityAt: offsetDateTime;
  prompts: PromptCount;
  focus: SessionFocus;
  mode: SessionMode;
  permissionMode: SessionText;

  @minValue(0)
  pid: safeint;
}

model UsageDelta {
  @minValue(0)
  seq: safeint;

  @minLength(1)
  host: SessionText;

  repo: SessionText;

  @minLength(1)
  provider: SessionText;

  @minLength(1)
  account: SessionText;

  @minLength(1)
  `model`: SessionText;

  prompts: PromptCount;
  inputTokens: TokenCount;
  outputTokens: TokenCount;
  cacheWriteTokens: TokenCount;
  cacheReadTokens: TokenCount;
  at: offsetDateTime;
  durable: boolean;

  @maxItems(maxCountedFiles)
  files: string[];
}

model Device {
  @minLength(1)
  deviceId: string;

  name: SessionText;

  @minLength(1)
  host: SessionText;

  @minLength(1)
  hostLabel: SessionText;

  createdAt: int64;
  lastUsedAt: int64;
  current: boolean;
}

model Session {
  @minLength(1)
  sessionId: string;

  name: SessionText;
  agentName: SessionText;
  label: SessionText;

  @minLength(1)
  deviceId: string;

  host: SessionText;
  hostLabel: SessionText;
  cwd: SessionText;
  repo: SessionText;
  branch: SessionText;
  commit: SessionText;
  startedAt: offsetDateTime;
  lastActivityAt: offsetDateTime;
  prompts: PromptCount;
  focus: SessionFocus;
  mode: SessionMode;
  permissionMode: SessionText;

  @minValue(0)
  pid: safeint;

  current: boolean;
}

model PastSession {
  @minLength(1)
  sessionId: string;

  name: SessionText;
  agentName: SessionText;
  label: SessionText;
  host: SessionText;
  hostLabel: SessionText;
  cwd: SessionText;
  repo: SessionText;
  branch: SessionText;
  startedAt: offsetDateTime;
  lastActivityAt: offsetDateTime;
  prompts: PromptCount;
  focus: SessionFocus;
  running: boolean;
}

model SessionExcerpt {
  speaker: "user" | "model";
  text: string;
  at: offsetDateTime;
}

model SessionHit {
  session: PastSession;
  score: float64;
  excerpt: SessionExcerpt;
}

enum UsagePeriod {
  day,
  week,
  month,
}

@doc("The four token classes a reading is kept in, never folded into one number, and its cache-hit rate.")
model TokenSplit {
  inputTokens: safeint;
  outputTokens: safeint;
  cacheReadTokens: safeint;
  cacheWriteTokens: safeint;
  totalTokens: safeint;

  @doc("Cache reads over cache reads and fresh input, from 0 to 1.")
  cacheHitRate: float64;
}

@doc("One model's reading. `cost` is null where the price table names no such model.")
model ModelUsage {
  ...TokenSplit;
  provider: string;
  `model`: string;
  cost: float64 | null;
}

@doc("""
  A reading over several models. `cost` is null where none of them carries a price,
  `costIsFloor` marks a mix of priced and unpriced models, and `unpricedModels` names the ones
  left out of the money.
  """)
model TokenReport {
  ...TokenSplit;
  cost: float64 | null;
  costIsFloor: boolean;
  unpricedModels: string[];
}

model UsageTotals {
  ...TokenReport;
  turns: safeint;
}

model UsageBucket {
  ...UsageTotals;

  @doc("The UTC day a bucket opens on.")
  bucket: string;
}

model UsageRepo {
  ...UsageTotals;
  repo: string;
}

@doc("What the account's sessions spent over one window, by bucket, by repository and by model.")
model UsageReport {
  @doc("First UTC day counted.")
  from: plainDate;

  @doc("Last UTC day counted, inclusive.")
  to: plainDate;

  period: UsagePeriod;

  @doc("The repository counted, or null for every one of them.")
  repo: string | null;

  totals: UsageTotals;
  buckets: UsageBucket[];
  repos: UsageRepo[];
  models: ModelUsage[];
}

model SessionUsage {
  ...TokenReport;
  sessionId: string;
  name: string;
  agentName: string;
  host: string;
  cwd: string;
  repo: string;
  startedAt: offsetDateTime;
  lastActivityAt: offsetDateTime;
  running: boolean;
  turns: safeint;
  accounts: string[];
  models: ModelUsage[];
}

@doc("What each session spent over one window, newest activity first.")
model SessionUsageList {
  from: plainDate;
  to: plainDate;
  repo: string | null;
  sessions: SessionUsage[];
}

@doc("""
  The window a usage reading counts. A date is an ISO 8601 date or time or epoch milliseconds, and
  names the UTC day it falls on.
  """)
model UsageWindow {
  @doc("First UTC day to count. Defaults to 30 days back.")
  @query
  from?: string;

  @doc("Last UTC day to count, inclusive. Defaults to today.")
  @query
  to?: string;

  @doc("""
    Count only this repository, named as recorded (repo:github.com/owner/project) or by any
    unambiguous tail of it, such as owner/project or project.
    """)
  @query
  repo?: string;
}

enum PeekState {
  Pending,
  Ready,
}

@doc("""
  One peek a session was asked for. A request is `Pending` and carries no digest; the host's
  summariser answers it and the peek reads `Ready`. A session that never answers leaves the request
  pending until the history drops it. The state is the digest read as one of two words, so the two
  can never disagree.
  """)
model Peek {
  @minLength(1)
  peekId: string;

  state: PeekState;
  digest: PeekDigest;
  requestedAt: offsetDateTime;
}

@doc("""
  What a summariser puts back on the peek it was handed. A digest of no characters is what a
  pending peek already holds, so one is refused rather than taken for an answer.
  """)
model WritePeek {
  @minLength(1)
  digest: PeekDigest;
}

@doc("""
  The name its owner gives one session, which every listing prints over the name Claude Code gave
  it. A label of no characters clears the one on record, exactly as an emptied field on the Labels
  tab clears a host's.
  """)
model WriteLabel {
  label: SessionText;
}

model MessageAddress {
  scope: "host" | "session";

  @minLength(1)
  target: string;
}

model SendMessage {
  kind: "news" | "order";
  address: MessageAddress;
  fromSessionId: string;

  @minLength(1)
  @maxLength(maxMessageBody)
  body: string;
}

enum MemoryType {
  User,
  Feedback,
  Project,
  Reference,
}

enum SearchMode {
  Hybrid,
  Vector,
  Text,
}

model MemoryPath {
  memoryName: MemoryName;
}

model Memory {
  @minLength(1)
  memoryId: string;

  memoryName: MemoryName;
  description: MemoryDescription;
  type: MemoryType;
  body: MemoryBody;

  @maxItems(maxMemoryTags)
  tags: MemoryTag[];

  createdAt: int64;
  updatedAt: int64;

  @minValue(0)
  recallCount: int32;
}

model SaveMemory {
  description: MemoryDescription;
  type: MemoryType;
  body: MemoryBody;

  @maxItems(maxMemoryTags)
  tags: MemoryTag[];
}

model ListMemories {
  @maxItems(maxMemoryTags)
  tags: MemoryTag[];

  type: MemoryType[];
  since: offsetDateTime;

  @minValue(1)
  @maxValue(maxListRows)
  limit: int32;

  cursor: string;
}

@doc("""
  What a deliberate search asks for. Breadth is the default: an empty `scope` searches every
  memory this account holds. `preferScope` is a sort key and never a filter, so a memory from
  another repo that answers the query well is ranked below the ones from here rather than dropped.
  """)
model SearchMemories {
  @minLength(1)
  @maxLength(maxMemoryQuery)
  query: string;

  @doc("Narrows the search to memories carrying one of these tags. An empty list searches every memory.")
  @maxItems(maxMemoryTags)
  scope: MemoryTag[];

  @doc("Ranks memories carrying one of these tags above the rest, score settling each group. An empty list ranks on score alone.")
  @maxItems(maxMemoryTags)
  preferScope: MemoryTag[];

  @minValue(1)
  @maxValue(maxSearchResults)
  limit: int32;

  @minValue(-1)
  @maxValue(1)
  minScore: float64;

  mode: SearchMode;
}

model MemoryHit {
  memory: Memory;
  score: float64;

  @doc("Whether this memory carries one of the tags `preferScope` named.")
  inScope: boolean;
}

@doc("One scope the match set holds, and how many of the matches carry it.")
model ScopeCount {
  scope: MemoryTag;

  @minValue(1)
  count: int32;
}

@doc("""
  What a search answers with. `count` and `scopes` cover the whole match set; `results` is the
  first page of it, ranked. A caller reading a `count` in the hundreds narrows with a `scope` the
  `scopes` list named rather than paging blind.
  """)
model SearchResults {
  @minValue(0)
  count: int32;

  @maxItems(maxSearchResults)
  results: MemoryHit[];

  scopes: ScopeCount[];
}

@doc("""
  What the prompt hook asks for on every prompt. It searches every memory and never filters:
  `preferScope` carries where the caller is, and ranks those memories above the rest.
  """)
model InjectMemories {
  @minLength(1)
  @maxLength(maxMemoryQuery)
  query: string;

  @maxItems(maxMemoryTags)
  preferScope: MemoryTag[];

  @minValue(1)
  @maxValue(maxInjectHits)
  limit: int32;

  @doc("""
    The cosine similarity a memory must reach to count as a match. It bounds the work and not just
    the answer: every match has its scope read whether or not it is shown, so a floor near zero
    reads the tags of the whole corpus to put at most ten memories in front of a prompt. `limit`
    bounds what comes back, never what is read.
    """)
  @minValue(-1)
  @maxValue(1)
  minScore: float64;
}

@doc("One memory worth putting in front of a prompt, without its body: enough to decide whether to read it.")
model InjectedMemory {
  score: float64;
  memoryName: MemoryName;
  type: MemoryType;

  @maxItems(maxMemoryTags)
  tags: MemoryTag[];

  description: MemoryDescription;
  inScope: boolean;
}

@minValue(0)
@maxValue(9007199254740991)
scalar InboxCursor extends safeint;

@minValue(1)
@maxValue(9007199254740991)
scalar InboxId extends safeint;

@doc("A caller-supplied label, never authorization. Nonblank, at most 64 UTF-8 bytes.")
@minLength(1)
@maxLength(64)
scalar InboxSender extends string;

@doc("Nonblank subject, at most 160 UTF-8 bytes.")
@minLength(1)
@maxLength(160)
scalar InboxSubject extends string;

@doc("Nonblank body, at most 4096 UTF-8 bytes.")
@minLength(1)
@maxLength(4096)
scalar InboxBody extends string;

@doc("Absolute HTTPS URL, at most 2048 UTF-8 bytes.")
@maxLength(2048)
@pattern("^[hH][tT][tT][pP][sS]://[^/\\s]+")
scalar InboxLink extends string;

@doc("A question is a message an agent waits on an answer to; an answer is a reply to one.")
union InboxKind {
  "message",
  "question",
}

@doc("The asking session's id. A caller-supplied label like the sender, never checked. Nonblank, at most 64 UTF-8 bytes.")
@minLength(1)
@maxLength(64)
scalar InboxSessionId extends string;

model InboxPostFields {
  sender: InboxSender;
  subject: InboxSubject;
  body: InboxBody;
  link?: InboxLink;
  @doc("The retained message this one replies to. A missing or expired one is a 404.")
  reply_to?: InboxId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxMessagePost {
  ...InboxPostFields;
  kind?: "message";
}

@doc("A question names the session that asks it, which an answer's delivery wakes.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxQuestionPost {
  ...InboxPostFields;
  kind: "question";
  session_id: InboxSessionId;
}

union InboxPost {
  InboxMessagePost,
  InboxQuestionPost,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxUnread {
  after?: InboxCursor = 0;
  @minValue(1)
  @maxValue(20)
  limit?: int32 = 10;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxWait {
  ...InboxUnread;
  @minValue(0)
  @maxValue(120)
  timeout_seconds?: int32 = 60;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxReadOne {
  id: InboxId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxReadThrough {
  up_to: InboxCursor;
}

@oneOf
union InboxMarkRead {
  InboxReadOne,
  InboxReadThrough,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxMessage {
  id: InboxId;
  sender: InboxSender;
  subject: InboxSubject;
  body: InboxBody;
  link: InboxLink | null;
  kind: InboxKind;
  replyTo: InboxId | null;
  sessionId: InboxSessionId | null;
  @doc("Epoch milliseconds.")
  createdAt: safeint;
  @doc("Epoch milliseconds, 30 days after creation.")
  expiresAt: safeint;
  @doc("Epoch milliseconds, null until explicitly acknowledged.")
  readAt: safeint | null;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxPosted {
  message: InboxMessage;
}

@doc("A message and its replies, oldest first.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxThread {
  message: InboxMessage;
  @maxItems(1000)
  replies: InboxMessage[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxPage {
  @maxItems(20)
  messages: InboxMessage[];
  nextCursor: InboxCursor;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxReadResult {
  @minValue(0)
  @maxValue(1000)
  updated: int32;
}

@doc("What a webhook is told of. An answer is a reply to an inbox question.")
union WebhookEvent {
  "answer.posted",
}

@doc("Absolute HTTPS URL, at most 2048 UTF-8 bytes.")
@maxLength(2048)
@pattern("^https://[A-Za-z0-9.-]+(:[0-9]+)?(/\\S*)?$")
scalar WebhookUrl extends string;

@doc("A Standard Webhooks signing secret: whsec_ and the base64 of the key.")
@pattern("^whsec_[A-Za-z0-9+/]+={0,2}$")
scalar WebhookSecret extends string;

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WebhookCreate {
  url: WebhookUrl;
  @minItems(1)
  @maxItems(1)
  events: WebhookEvent[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Webhook {
  id: string;
  url: WebhookUrl;
  events: WebhookEvent[];
  @doc("Epoch milliseconds.")
  createdAt: safeint;
}

@doc("The registration's id and its signing secret, which no later read returns.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WebhookCreated {
  id: string;
  secret: WebhookSecret;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WebhookList {
  webhooks: Webhook[];
}

@doc("One delivery and the outcome of its latest attempt. The id is the webhook-id it is sent with.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WebhookDelivery {
  id: string;
  event: WebhookEvent;
  status: "delivered" | "failed";
  @doc("The receiver's HTTP status, null where it answered none.")
  responseCode: int32 | null;
  @doc("Epoch milliseconds of the latest attempt.")
  attemptedAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WebhookDeliveryList {
  @maxItems(100)
  deliveries: WebhookDelivery[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AnswerPostedData {
  @doc("The session that asked, which the receiver wakes.")
  sessionId: InboxSessionId;

  questionId: InboxId;
  answerId: InboxId;
}

@doc("The body of an answer.posted delivery, in the Standard Webhooks shape. Each delivery carries the webhook-id, webhook-timestamp and webhook-signature headers.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AnswerPosted {
  type: "answer.posted";
  @doc("When the answer was posted.")
  timestamp: utcDateTime;

  data: AnswerPostedData;
}

model Problem {
  error: string;
}

@useAuth(BearerAuth)
@route("/v2/webhooks")
namespace Webhooks {
  @doc("Register a webhook. The secret is returned this once.")
  @TypeSpec.OpenAPI.operationId("registerWebhook")
  @post
  op register(@body registration: WebhookCreate): {
    @statusCode statusCode: 201;
    @body created: WebhookCreated;
  } | {
    @statusCode statusCode: 400 | 409;
    @body problem: Problem;
  };

  @TypeSpec.OpenAPI.operationId("listWebhooks")
  @get
  op list(): WebhookList;

  @TypeSpec.OpenAPI.operationId("deregisterWebhook")
  @delete
  @route("/{id}")
  op deregister(@path id: string): {
    @statusCode statusCode: 204;
  } | {
    @statusCode statusCode: 404;
    @body problem: Problem;
  };

  @doc("The webhook's deliveries, newest first.")
  @TypeSpec.OpenAPI.operationId("listWebhookDeliveries")
  @get
  @route("/{id}/deliveries")
  op deliveries(@path id: string): WebhookDeliveryList | {
    @statusCode statusCode: 404;
    @body problem: Problem;
  };

  @doc("Send a delivery again, with its original webhook-id.")
  @TypeSpec.OpenAPI.operationId("redeliverWebhookDelivery")
  @post
  @route("/{id}/deliveries/{deliveryId}/redeliver")
  op redeliver(@path id: string, @path deliveryId: string): WebhookDelivery | {
    @statusCode statusCode: 404;
    @body problem: Problem;
  };
}

@useAuth(BearerAuth)
@route("/v2/usage")
namespace Usage {
  @doc("What the account's sessions spent, as the recall_usage tool reports it.")
  @TypeSpec.OpenAPI.operationId("readUsage")
  @get
  op usage(
    ...UsageWindow,

    @doc("Bucket grain: day, week starting Monday, or month.")
    @query
    period?: UsagePeriod = UsagePeriod.day,
  ): UsageReport | {
    @statusCode statusCode: 400;
    @body problem: Problem;
  };

  @doc("What each session spent, as the recall_session_usage tool reports it.")
  @TypeSpec.OpenAPI.operationId("readSessionUsage")
  @get
  @route("/sessions")
  op sessions(
    ...UsageWindow,

    @doc("One session, by its name, its handle or its session id. Omit to take the newest sessions in the window, up to `limit`.")
    @query
    session?: string,

    @doc("At most this many sessions, newest activity first; 20 by default.")
    @query
    @minValue(1)
    @maxValue(100)
    limit?: int32 = 20,
  ): SessionUsageList | {
    @statusCode statusCode: 400;
    @body problem: Problem;
  };
}

const maxCommentBody = 8000;
const maxQuoteExact = 2000;
const maxQuoteContext = 200;
const maxFilePath = 200;
const maxArtifactFiles = 50;
const maxReviewPage = 50;
const maxReviewCursor = 2048;

enum ArtifactCommentStatus {
  Open,
  Resolved,
}

enum ArtifactType {
  Site: "site",
  Document: "document",
  Audio: "audio",
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactVersionFile {
  path: string;
  bytes: safeint;
  contentType: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactVersion {
  name: string;
  artifactVersion: int32;
  type: ArtifactType;

  @doc("Entry file first.")
  @maxItems(maxArtifactFiles)
  files: ArtifactVersionFile[];

  bytes: safeint;
  lastWriter: string;

  @doc("Epoch milliseconds, UTC.")
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactVersionList {
  @doc("Newest first, current version included.")
  @maxItems(10)
  versions: ArtifactVersion[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactComment {
  artifactCommentId: string;
  name: string;
  artifactVersion: int32;

  @maxLength(maxCommentBody)
  body: string;

  authorUserId: string;
  authorEmail: string;
  authorDevice: string;
  status: ArtifactCommentStatus;
  replyCount: int32;

  @doc("Resumes the replies listing after the replies this page carries; empty when the page carries every reply.")
  @maxLength(maxReviewCursor)
  replyCursor: string;

  createdAt: safeint;
  updatedAt: safeint;
}

@doc("A W3C Web Annotation TextQuoteSelector on one file of the version the comment belongs to.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentAnchor {
  artifactCommentId: string;

  @maxLength(maxFilePath)
  path: string;

  @maxLength(maxQuoteExact)
  exact: string;

  @doc("The text just before the quote; empty when the commenter gave none.")
  @maxLength(maxQuoteContext)
  prefix: string;

  @doc("The text just after the quote; empty when the commenter gave none.")
  @maxLength(maxQuoteContext)
  suffix: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentReply {
  artifactCommentReplyId: string;
  artifactCommentId: string;

  @maxLength(maxCommentBody)
  body: string;

  authorUserId: string;
  authorEmail: string;
  authorDevice: string;
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentPage {
  comments: ArtifactComment[];
  anchors: ArtifactCommentAnchor[];

  @doc("At most the first 10 replies of each comment on the page.")
  replies: ArtifactCommentReply[];

  nextCursor: string;
  total: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentReplyPage {
  replies: ArtifactCommentReply[];
  nextCursor: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactQuote {
  @minLength(1)
  @maxLength(maxFilePath)
  path: string;

  @minLength(1)
  @maxLength(maxQuoteExact)
  exact: string;

  @maxLength(maxQuoteContext)
  prefix: string;

  @maxLength(maxQuoteContext)
  suffix: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentCreate {
  @doc("Left out, the comment belongs to the current version.")
  artifactVersion?: int32;

  @minLength(1)
  @maxLength(maxCommentBody)
  body: string;

  quote?: ArtifactQuote;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactReplyCreate {
  @minLength(1)
  @maxLength(maxCommentBody)
  body: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentStatusChange {
  status: ArtifactCommentStatus;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentPosted {
  comment: ArtifactComment;
  anchors: ArtifactCommentAnchor[];
}

@doc("One invite, listed in the `invites` array of the hand-written shares route.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactInvite {
  artifactInviteId: string;
  name: string;
  address: string;
  createdAt: safeint;
  expiresAt: safeint;
}

@useAuth(BearerAuth)
@route("/v2/artifacts/{name}")
namespace ArtifactReview {
  @doc("The current version and the previous versions the artifact keeps, newest first.")
  @TypeSpec.OpenAPI.operationId("listArtifactVersions")
  @get
  @route("/versions")
  op listVersions(@path name: string): ArtifactVersionList | {
    @statusCode statusCode: 400 | 401 | 404 | 409;
    @body problem: Problem;
  };

  @doc("Copy a kept version's files into a new revision. The title, description and permissions stay as they are.")
  @TypeSpec.OpenAPI.operationId("revertArtifact")
  @post
  @route("/versions/{artifactVersion}/revert")
  op revert(@path name: string, @path artifactVersion: int32): ArtifactVersion | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409 | 503;
    @body problem: Problem;
  };

  @doc("Comments on the kept versions, oldest first, with their anchors and at most 10 replies each.")
  @TypeSpec.OpenAPI.operationId("listArtifactComments")
  @get
  @route("/comments")
  op listComments(
    @path name: string,
    @query artifactVersion?: int32,
    @query status?: ArtifactCommentStatus,
    @query @minValue(1) @maxValue(maxReviewPage) limit?: int32 = 20,
    @query @maxLength(maxReviewCursor) cursor?: string,
  ): ArtifactCommentPage | {
    @statusCode statusCode: 400 | 401 | 404 | 409;
    @body problem: Problem;
  };

  @TypeSpec.OpenAPI.operationId("postArtifactComment")
  @post
  @route("/comments")
  op comment(@path name: string, @body comment: ArtifactCommentCreate): {
    @statusCode statusCode: 201;
    @body posted: ArtifactCommentPosted;
  } | {
    @statusCode statusCode: 400 | 401 | 404 | 409;
    @body problem: Problem;
  };

  @doc("Replies to one comment, oldest first.")
  @TypeSpec.OpenAPI.operationId("listArtifactCommentReplies")
  @get
  @route("/comments/{artifactCommentId}/replies")
  op listReplies(
    @path name: string,
    @path artifactCommentId: string,
    @query @minValue(1) @maxValue(maxReviewPage) limit?: int32 = 20,
    @query @maxLength(maxReviewCursor) cursor?: string,
  ): ArtifactCommentReplyPage | {
    @statusCode statusCode: 400 | 401 | 404 | 409;
    @body problem: Problem;
  };

  @TypeSpec.OpenAPI.operationId("replyToArtifactComment")
  @post
  @route("/comments/{artifactCommentId}/replies")
  op reply(@path name: string, @path artifactCommentId: string, @body reply: ArtifactReplyCreate): {
    @statusCode statusCode: 201;
    @body posted: ArtifactCommentReply;
  } | {
    @statusCode statusCode: 400 | 401 | 404 | 409;
    @body problem: Problem;
  };

  @doc("Resolve or reopen a comment. Only the comment's author account or the artifact's owner can.")
  @TypeSpec.OpenAPI.operationId("setArtifactCommentStatus")
  @patch
  @route("/comments/{artifactCommentId}")
  op setCommentStatus(
    @path name: string,
    @path artifactCommentId: string,
    @body change: ArtifactCommentStatusChange,
  ): ArtifactComment | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409;
    @body problem: Problem;
  };
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model YouParty {
  kind: "You";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model SessionParty {
  kind: "Session";
  sessionId: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ChatAgentParty {
  kind: "ChatAgent";
  clientId: string;
  clientName: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DriverSeatParty {
  kind: "DriverSeat";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemOwnerTarget {
  kind: "ItemOwner";
  itemId: ItemId;
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union Party {
  You: YouParty,
  Session: SessionParty,
  ChatAgent: ChatAgentParty,
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union QuestionTarget {
  You: YouParty,
  Session: SessionParty,
  ChatAgent: ChatAgentParty,
  DriverSeat: DriverSeatParty,
  ItemOwner: ItemOwnerTarget,
}

@pattern("^itm_[0-9a-f]{32}$")
scalar ItemId extends string;

@minLength(1)
@maxLength(200)
scalar ItemTitle extends string;

@minLength(1)
@maxLength(4000)
scalar ItemStatement extends string;

@minLength(1)
@maxLength(1000)
scalar ItemReason extends string;

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model OpenState {
  state: "Open";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model BlockedState {
  state: "Blocked";
  reason: ItemReason;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DoneMetState {
  state: "DoneMet";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DoneDroppedState {
  state: "DoneDropped";
  reason: ItemReason;
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "state" })
union ItemState {
  Open: OpenState,
  Blocked: BlockedState,
  DoneMet: DoneMetState,
  DoneDropped: DoneDroppedState,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Owned {
  kind: "Owned";
  owner: YouParty | SessionParty;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Unowned {
  kind: "Unowned";
}

union Ownership {
  Owned: Owned,
  Unowned: Unowned,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ForemanActive {
  kind: "Active";
  sessionId: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ForemanInactive {
  kind: "Inactive";
  sessionId: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model NoForeman {
  kind: "None";
}

union Direction {
  Active: ForemanActive,
  Inactive: ForemanInactive,
  None: NoForeman,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model UnderEpic {
  kind: "Epic";
  epicItemId: ItemId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TopLevel {
  kind: "None";
}

union StoryParent {
  Epic: UnderEpic,
  None: TopLevel,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TaskCreate {
  kind: "Task";
  title: ItemTitle;
  definitionOfDone: ItemStatement;
  parentItemId: ItemId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model StoryCreate {
  kind: "Story";
  title: ItemTitle;
  outcome: ItemStatement;
  parent: StoryParent;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model EpicCreate {
  kind: "Epic";
  title: ItemTitle;
  endCondition: ItemStatement;
  reviewAt: offsetDateTime;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TaskItem {
  ...TaskCreate;
  itemId: ItemId;
  owner: Ownership;
  state: ItemState;
  itemVersion: safeint;
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model StoryItem {
  ...StoryCreate;
  itemId: ItemId;
  direction: Direction;
  state: ItemState;
  itemVersion: safeint;
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model EpicItem {
  ...EpicCreate;
  itemId: ItemId;
  owner: Ownership;
  state: ItemState;
  itemVersion: safeint;
  createdAt: safeint;
}

union Item {
  Task: TaskItem,
  Story: StoryItem,
  Epic: EpicItem,
}

enum ItemLevel {
  Epic,
  Story,
  Task,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemRef {
  itemId: ItemId;
  kind: ItemLevel;
  title: ItemTitle;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Rollup {
  metTasks: int32;
  allTasks: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model NotStalled {
  reason: "None";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WaitingStall {
  reason: "WaitingOnQuestion";
  since: offsetDateTime;
  questionId: InboxId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model PastReviewStall {
  reason: "PastReviewDate";
  since: offsetDateTime;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model NoMovementStall {
  reason: "NoMovement";
  since: offsetDateTime;
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "reason" })
union Stall {
  None: NotStalled,
  WaitingOnQuestion: WaitingStall,
  PastReviewDate: PastReviewStall,
  NoMovement: NoMovementStall,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model NoNextStall {
  kind: "None";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model StallAt {
  kind: "At";
  at: offsetDateTime;
  reason: "WaitingOnQuestion" | "PastReviewDate" | "NoMovement";
}

union NextStall {
  None: NoNextStall,
  At: StallAt,
}

@pattern("^prj_[0-9a-f]{32}$")
scalar ProjectId extends string;

enum ProjectState {
  Open,
  Archived,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DirectMembership {
  kind: "Direct";
  projectId: ProjectId;
  name: SessionText;
  state: ProjectState;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InheritedMembership {
  kind: "Inherited";
  projectId: ProjectId;
  name: SessionText;
  state: ProjectState;
  ancestorItemId: ItemId;
}

union ProjectMembership {
  Direct: DirectMembership,
  Inherited: InheritedMembership,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model BoundSession {
  sessionId: string;
  label: SessionText;
  host: SessionText;
  live: boolean;
  boundAt: safeint;
}

@pattern("^(todo|planned|in-progress|review|done|col_[0-9a-f]{32})$")
scalar ColumnId extends string;

@doc("An item as a card shows it. Every field but item is derived on read (S13).")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemCard {
  item: Item;
  rollup: Rollup;
  stall: Stall;
  nextStall: NextStall;
  needsAssignment: boolean;
  openQuestions: int32;
  stalledDescendants: int32;
  lastMovementAt: offsetDateTime;
  references: ReferenceRollup;
  column: ColumnId;
  memberships: ProjectMembership[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemDetail {
  ...ItemCard;

  @doc("Nearest ancestor first.")
  ancestors: ItemRef[];

  links: ReferenceView[];
  waitingOn: ItemRef[];

  @doc("Newest bind first.")
  @maxItems(20)
  sessions: BoundSession[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemPage {
  items: ItemCard[];
  nextCursor: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Block {
  to: "Blocked";
  reason: ItemReason;
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Unblock {
  to: "Open";
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Meet {
  to: "DoneMet";
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Drop {
  to: "DoneDropped";
  reason: ItemReason;
  sessionId?: string;
}

union ItemTransition {
  Block: Block,
  Unblock: Unblock,
  Meet: Meet,
  Drop: Drop,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AssignOwner {
  kind: "Owner";
  owner: YouParty | SessionParty;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AssignForeman {
  kind: "Foreman";
  sessionId: string;
}

union ItemAssignment {
  Owner: AssignOwner,
  Foreman: AssignForeman,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AssignItemRequest {
  assignment: ItemAssignment;
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model CreateItemRequest {
  item: TaskCreate | StoryCreate | EpicCreate;
  assignment?: ItemAssignment;
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TaskPatch {
  kind: "Task";
  itemVersion: safeint;
  title?: ItemTitle;
  definitionOfDone?: ItemStatement;
  parentItemId?: ItemId;
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model StoryPatch {
  kind: "Story";
  itemVersion: safeint;
  title?: ItemTitle;
  outcome?: ItemStatement;
  parent?: StoryParent;
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model EpicPatch {
  kind: "Epic";
  itemVersion: safeint;
  title?: ItemTitle;
  endCondition?: ItemStatement;
  reviewAt?: offsetDateTime;
  sessionId?: string;
}

union ItemPatch {
  Task: TaskPatch,
  Story: StoryPatch,
  Epic: EpicPatch,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ProjectCreate {
  name: SessionText;
  startsAt: offsetDateTime;
  endsAt: offsetDateTime;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Project {
  ...ProjectCreate;
  projectId: ProjectId;
  state: ProjectState;
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ProjectLane {
  project: Project;
  rollup: Rollup;
  stalledCards: int32;
  openQuestions: int32;
  hiddenCards: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ProjectList {
  projects: ProjectLane[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model CreateProjectRequest {
  ...ProjectCreate;
  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AddProjectItemsRequest {
  @maxItems(100)
  itemIds: ItemId[];

  sessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkWriteContext {
  sessionId?: string;
}

enum ReferenceType {
  Implements,
  Blocks,
  Reviews,
  Mentions,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model IssueTarget {
  target: "Issue";
  uri: InboxLink;
  repository: string;
  number: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model PullRequestTarget {
  target: "PullRequest";
  uri: InboxLink;
  repository: string;
  number: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactTarget {
  target: "Artifact";
  uri: InboxLink;
  name: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model FileTarget {
  target: "File";
  uri: InboxLink;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DocTarget {
  target: "Doc";
  uri: InboxLink;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemTarget {
  target: "Item";
  uri: InboxLink;
  itemId: ItemId;
}

union ReferenceTarget {
  Issue: IssueTarget,
  PullRequest: PullRequestTarget,
  Artifact: ArtifactTarget,
  File: FileTarget,
  Doc: DocTarget,
  Item: ItemTarget,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model IssueState {
  kind: "Issue";
  state: "Open" | "Completed" | "NotPlanned";
  readAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model PullRequestState {
  kind: "PullRequest";
  state: "Draft" | "Open" | "Merged" | "Closed";
  review: "None" | "ChangesRequested" | "Approved";
  readAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactState {
  kind: "Artifact";
  version: safeint;
  openComments: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model FileState {
  kind: "File";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemTargetState {
  kind: "Item";
  state: ItemState;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model UnknownState {
  kind: "Unknown";
  readAt: safeint;
}

union TargetState {
  Issue: IssueState,
  PullRequest: PullRequestState,
  Artifact: ArtifactState,
  File: FileState,
  Item: ItemTargetState,
  Unknown: UnknownState,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Reference {
  referenceId: string;
  itemId: ItemId;
  type: ReferenceType;
  target: ReferenceTarget;
  createdBy: Party;
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ReferenceView {
  reference: Reference;
  state: TargetState;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ImplementsRollup {
  implemented: int32;
  total: int32;
  readyToClose: boolean;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ReferenceRollup {
  implements?: ImplementsRollup;
  blocks: int32;
  review?: string;
}

@useAuth(BearerAuth)
@route("/v2/work")
namespace Work {
  @TypeSpec.OpenAPI.operationId("listProjects")
  @get
  @route("/projects")
  op listProjects(
    @query state?: ProjectState = ProjectState.Open,
    @query level?: ItemLevel,
  ): ProjectList | {
    @statusCode statusCode: 400 | 401;
    @body problem: Problem;
  };

  @doc("Create a project with a date range. An end before the start is refused.")
  @TypeSpec.OpenAPI.operationId("createProject")
  @post
  @route("/projects")
  op createProject(@body input: CreateProjectRequest): {
    @statusCode statusCode: 201;
    @body project: Project;
  } | {
    @statusCode statusCode: 400 | 401 | 403;
    @body problem: Problem;
  };

  @doc("Archive a project. An already archived project is returned unchanged.")
  @TypeSpec.OpenAPI.operationId("archiveProject")
  @post
  @route("/projects/{projectId}/archive")
  op archiveProject(@path projectId: ProjectId, @body context?: WorkWriteContext): Project | {
    @statusCode statusCode: 400 | 401 | 403 | 404;
    @body problem: Problem;
  };

  @doc("Add items to an open project. Items already in its content are unchanged. Archived projects refuse additions.")
  @TypeSpec.OpenAPI.operationId("addProjectItems")
  @post
  @route("/projects/{projectId}/items")
  op addProjectItems(@path projectId: ProjectId, @body input: AddProjectItemsRequest): ProjectLane | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409;
    @body problem: Problem;
  };

  @doc("Remove a directly held item from an open project. An inherited item's refusal names its ancestor. Archived projects refuse removals.")
  @TypeSpec.OpenAPI.operationId("removeProjectItem")
  @delete
  @route("/projects/{projectId}/items/{itemId}")
  op removeProjectItem(
    @path projectId: ProjectId,
    @path itemId: ItemId,
    @body context?: WorkWriteContext,
  ): ProjectLane | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409;
    @body problem: Problem;
  };

  @doc("List item cards. With kind set, parent matches every descendant of that kind.")
  @TypeSpec.OpenAPI.operationId("listItems")
  @get
  @route("/items")
  op listItems(
    @query kind?: ItemLevel,
    @query q?: string,
    @query parent?: ItemId,
    @query state?: "Open" | "Blocked" | "DoneMet" | "DoneDropped",
    @query stalled?: boolean,
    @query questions?: boolean,
    @query project?: ProjectId,
    @query cursor?: string,
  ): ItemPage | {
    @statusCode statusCode: 400 | 401;
    @body problem: Problem;
  };

  @TypeSpec.OpenAPI.operationId("getItem")
  @get
  @route("/items/{itemId}")
  op getItem(@path itemId: ItemId): ItemDetail | {
    @statusCode statusCode: 400 | 401 | 404;
    @body problem: Problem;
  };

  @doc("Create an Open item. An empty statement, an invalid parent or a review date outside the future is refused.")
  @TypeSpec.OpenAPI.operationId("createItem")
  @post
  @route("/items")
  op createItem(@body input: CreateItemRequest): {
    @statusCode statusCode: 201;
    @body item: Item;
  } | {
    @statusCode statusCode: 400 | 401 | 403;
    @body problem: Problem;
  };

  @doc("Edit an item. Omitted fields keep their values. A mismatched kind is refused. A stale version or a Done item conflicts.")
  @TypeSpec.OpenAPI.operationId("patchItem")
  @patch
  @route("/items/{itemId}")
  op patchItem(@path itemId: ItemId, @body patch: ItemPatch): Item | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409;
    @body problem: Problem;
  };

  @doc("Change an item's state. An invalid transition conflicts and names the current state. A Done item cannot transition (S7).")
  @TypeSpec.OpenAPI.operationId("transitionItem")
  @post
  @route("/items/{itemId}/transitions")
  op transitionItem(@path itemId: ItemId, @body transition: ItemTransition): Item | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409;
    @body problem: Problem;
  };

  @doc("Assign an owner to a task or epic, or a foreman to a story. A Done item cannot be reassigned (S7).")
  @TypeSpec.OpenAPI.operationId("assignItem")
  @put
  @route("/items/{itemId}/assignment")
  op assignItem(@path itemId: ItemId, @body input: AssignItemRequest): Item | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409;
    @body problem: Problem;
  };
}
