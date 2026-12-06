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

@doc("""
  The dashboard's Cloudflare Access sign-in, which every /v2 operation takes beside a device or
  OAuth token. A request carrying it also carries the `x-recall-csrf` header holding the value of
  the `__Host-recall_csrf` cookie the dashboard was served with, and any `Origin` it sends is this
  host's own; one that does not is refused with 403.
  """)
model AccessSignIn is ApiKeyAuth<ApiKeyLocation.cookie, "CF_Authorization">;

@useAuth(BearerAuth | AccessSignIn)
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

@useAuth(BearerAuth | AccessSignIn)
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

@useAuth(BearerAuth | AccessSignIn)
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

// What the dashboard reads and writes, declared beside the operations the CLI and the tools have
// always called, so the browser's client is generated off the same contract as every other.

model DeviceList {
  devices: Device[];
}

model SessionList {
  sessions: Session[];
}

@doc("One transcript file a session archived, and what it holds.")
model RecordedFile {
  held: "records";
  file: string;
  bytes: safeint;
  records: safeint;
}

@doc("One session, live or long over, with the transcript files it archived and the peeks it answered, newest first.")
model SessionRead {
  session: PastSession;
  matches: safeint;
  files: RecordedFile[];
  peeks: Peek[];
}

@doc("""
  One object of a transcript file: the ordinal its first record carries, how many records it
  holds, and what they weigh. A window of the file opens and ends on these and nowhere else.
  """)
model RecordSpan {
  from: safeint;
  held: safeint;
  bytes: safeint;
}

@doc("""
  Where a file's records lie, and whether a host still holds the session, so a reader knows
  whether more will land.
  """)
model RecordReach {
  running: boolean;
  spans: RecordSpan[];
}

model MessageOut {
  messageId: string;
  kind: "news" | "order";
  toDeviceId: string;
  toSessionId: string;
  fromDeviceId: string;
  fromHost: string;
  fromName: string;
  body: string;
  createdAt: safeint;
}

model MessageOutcome {
  state: "fanout" | "taken" | "untaken";
  sessionId?: string;
  reason?: string;
}

model MessageSent {
  message: MessageOut;
  outcome: MessageOutcome;
}

model BoardMessage {
  messageId: string;
  scope: "fleet" | "host" | "session";
  target: string;
  fromDeviceId: string;
  fromHost: string;
  fromName: string;
  body: string;
  createdAt: safeint;
  expiresAt: safeint;
}

model BoardTaker {
  sessionId: string;
  deviceId: string;
  host: string;
  pickedUpAt: safeint;
}

model BoardEntry {
  state: "waiting" | "taken";
  message: BoardMessage;

  @doc("The session that took the message, on a message no longer waiting.")
  takenBy?: BoardTaker;
}

model BoardPage {
  entries: BoardEntry[];
  nextCursor: string;
}

@doc("Where a board post waits: the fleet, which names no target, one host by its device id, or one session.")
model BoardAddress {
  scope: "fleet" | "host" | "session";
  target?: string;
}

model BoardPostCreate {
  address: BoardAddress;
  fromSessionId?: string;

  @minLength(1)
  @maxLength(maxMessageBody)
  body: string;
}

@doc("One page of the session history, newest first or by agent name. A search answers its matches and sets `cut` when it had more.")
model HistoryPage {
  sessions: PastSession[];
  nextCursor: string;
  cut: boolean;
}

@doc("The hosts and repositories the session history holds, which a history read narrows by.")
model HistoryFilters {
  hosts: string[];
  repos: string[];
}

model MemoryPage {
  memories: Memory[];
  nextCursor: string;
}

model MemoryRead {
  memory: Memory;
}

model MemoryTypeCount {
  type: MemoryType;
  count: safeint;
}

@doc("How many memories the account holds, how many were ever recalled, how many were saved in the last 30 days, and the count of each type.")
model MemoryCounts {
  total: safeint;
  recalled: safeint;
  fresh: safeint;
  byType: MemoryTypeCount[];
}

@doc("What one model read over a stretch, in the four token classes and the prompts that spent them.")
model ModelTokens {
  provider: string;
  `model`: string;
  prompts: safeint;
  inputTokens: safeint;
  outputTokens: safeint;
  cacheWriteTokens: safeint;
  cacheReadTokens: safeint;
}

model ModelBucketTokens {
  ...ModelTokens;

  @doc("The UTC day, or the month, the reading falls in.")
  bucket: string;
}

model SplitTokens {
  ...ModelTokens;
  field: "host" | "repo" | "account";
  value: string;
}

@doc("The live and busy session counts, today's sessions and what today spent, by model.")
model Now {
  sessions: safeint;
  busy: safeint;
  sessionsToday: safeint;
  today: ModelTokens[];
}

@doc("A run of UTC days, the first and last of them inclusive.")
model DayRun {
  from: plainDate;
  to: plainDate;
  days: plainDate[];
}

model StatsWindows {
  month: DayRun;
  fortnight: DayRun;
  week: DayRun;
  prior: DayRun;
}

model DaySessions {
  day: plainDate;
  sessions: safeint;
}

@doc("What the Stats page prices: 30 days of readings by day and model, the 30 days split by account, host and repo, and the sessions of each day.")
model StatsReport {
  windows: StatsWindows;
  usage: ModelBucketTokens[];
  splits: SplitTokens[];
  sessions: DaySessions[];
}

model RepoHours {
  repo: string;
  ms: safeint;
  sessions: safeint;
}

model RhythmCell {
  @doc("0 is Sunday.")
  weekday: int32;

  hour: int32;
  sessions: safeint;
}

model RecalledMemory {
  memoryName: string;
  recalls: safeint;
}

model WorkingSet {
  entries: RecalledMemory[];
  recalls: safeint;
}

model StaleMemory {
  memoryName: string;
  lastRecalledAt: offsetDateTime | null;
  createdAt: offsetDateTime;
}

model GoingStale {
  entries: StaleMemory[];
  atRisk: safeint;
  total: safeint;
}

@doc("What the Insights page reads: the last 14 days, every month the rollups hold, the memories carrying the recalls and the ones going stale, and when sessions run.")
model InsightsReport {
  fortnight: DayRun;
  usage: ModelBucketTokens[];
  monthly: ModelBucketTokens[];
  working: WorkingSet;
  stale: GoingStale;
  repos: RepoHours[];
  allTime: RepoHours[];
  rhythm: RhythmCell[];
}

model LabelEntry {
  value: string;

  @doc("The name it carries, or empty where it carries none.")
  label: string;
}

@doc("Every host and account the account has on record, each with the name it carries.")
model LabelSet {
  hosts: LabelEntry[];
  accounts: LabelEntry[];
}

model LabelWrite {
  kind: "host" | "account";

  @minLength(1)
  @maxLength(maxSessionText)
  value: string;

  @doc("The name to carry. An empty one clears the name on record.")
  @maxLength(maxSessionText)
  label: string;
}

model LabelsWrite {
  labels: LabelWrite[];
}

model ArtifactSummary {
  name: string;
  url: string;
  type: ArtifactType;
  title: string;
  description: string;
  read: "private" | "account";
  write: "owner" | "account";
  fileCount: safeint;
  bytes: safeint;
  createdAt: safeint;
  updatedAt: safeint;
  lastWriter: string;
  artifactId: string;
  artifactVersion: safeint;
  shareCount: safeint;
}

model ArtifactTypeCount {
  type: ArtifactType;
  count: safeint;
}

model ArtifactCounts {
  total: safeint;
  byType: ArtifactTypeCount[];
}

@doc("One page of the artifacts the account published. A search answers its matches and sets `cut` when it had more.")
model ArtifactListing {
  artifacts: ArtifactSummary[];
  nextCursor: string;
  total: safeint;
  cut: boolean;
  counts: ArtifactCounts;
}

@doc("One live share: the link, or one email address.")
model ArtifactShare {
  mode: "link" | "email";
  shareId: string;
  name: string;

  @doc("The email the share admits, on an email share.")
  address?: string;

  createdAt: safeint;
  expiresAt: safeint;
  lastUsedAt: safeint;
  uses: safeint;
}

model ArtifactShares {
  shares: ArtifactShare[];
  invites: ArtifactInvite[];
}

model ArtifactShareCreate {
  mode: "link" | "email" | "invite";
  address?: string;
}

@doc("""
  What a share or an invite made. A share carries the address it answers on, which exists on this
  one response and nowhere else for a link; `replaced` says a link retired the one before it, and
  `renewed` that an address already held a share and its expiry moved instead.
  """)
model ArtifactShareMade {
  share?: ArtifactShare;
  invite?: ArtifactInvite;
  address?: string;
  replaced?: boolean;
  renewed?: boolean;
  invites: ArtifactInvite[];
}

model ArtifactLinkExtended {
  share: ArtifactShare;
  invites: ArtifactInvite[];
}

model ArtifactSharesRevoked {
  revoked: safeint;
  shares: ArtifactShare[];
  invites: ArtifactInvite[];
}

alias Refused<Codes> = {
  @statusCode statusCode: Codes;
  @body problem: Problem;
};

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/devices")
namespace Devices {
  @doc("The devices signed in to this account.")
  @TypeSpec.OpenAPI.operationId("listDevices")
  @get
  op list(): DeviceList | Refused<401>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/sessions")
namespace Sessions {
  @doc("The sessions a host holds right now, newest activity first.")
  @TypeSpec.OpenAPI.operationId("listSessions")
  @get
  op list(): SessionList | Refused<401>;

  @doc("One session, live or long over, by its id, its handle or its name.")
  @TypeSpec.OpenAPI.operationId("readSession")
  @get
  @route("/{session}")
  op read(@path session: string): SessionRead | Refused<400 | 401 | 404>;

  @doc("""
    Where one transcript file's records lie. Without `since` every object of the file is listed;
    with it, only the objects holding records past that ordinal, read off the mark the index keeps,
    so a reader following a session that wrote nothing opens no object.
    """)
  @TypeSpec.OpenAPI.operationId("readSessionSpans")
  @get
  @route("/{sessionId}/spans")
  op spans(
    @path sessionId: string,
    @query file?: string = "main",
    @query @minValue(0) since?: safeint,
  ): RecordReach | Refused<400 | 401 | 404>;

  @doc("""
    One transcript file as JSON Lines. With `records` (`<from>.<through>`, through exclusive), only
    that window of it, which the archive answers only where its objects tile the window exactly.
    """)
  @TypeSpec.OpenAPI.operationId("readSessionTranscript")
  @get
  @route("/{sessionId}/transcript")
  op transcript(@path sessionId: string, @query file?: string = "main", @query records?: string): {
    @header contentType: "application/x-ndjson";
    @body lines: string;
  } | Refused<400 | 401 | 404>;

  @doc("Name one session. An empty label clears the name on record.")
  @TypeSpec.OpenAPI.operationId("labelSession")
  @put
  @route("/{sessionId}/label")
  op label(@path sessionId: string, @body label: WriteLabel): {
    @statusCode statusCode: 204;
  } | Refused<400 | 401 | 404>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/messages")
namespace Messages {
  @doc("Publish a message on the bus to one host or one session a host still holds. A host not listening never reads it.")
  @TypeSpec.OpenAPI.operationId("sendMessage")
  @post
  op send(@body message: SendMessage): {
    @statusCode statusCode: 201;
    @body sent: MessageSent;
  } | Refused<400 | 401 | 404 | 413>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/board")
namespace Board {
  @doc("The board, newest first, a week deep.")
  @TypeSpec.OpenAPI.operationId("readBoard")
  @get
  op read(@query cursor?: string): BoardPage | Refused<400 | 401>;

  @doc("Post a message that waits on the board until a session at its address picks it up.")
  @TypeSpec.OpenAPI.operationId("postToBoard")
  @post
  op post(@body post: BoardPostCreate): {
    @statusCode statusCode: 201;
    @body message: BoardMessage;
  } | Refused<400 | 401 | 404 | 413>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/history")
namespace History {
  @doc("""
    Every session ever synced, newest first or by agent name, narrowed by host and repo. `q`
    matches the focus lines, the commit subject and the agent name instead of paging.
    """)
  @TypeSpec.OpenAPI.operationId("listSessionHistory")
  @get
  @route("/sessions")
  op sessions(
    @query host?: string,
    @query repo?: string,
    @query q?: string,
    @query sort?: "newest" | "agent" = "newest",
    @query cursor?: string,
    @query @minValue(1) @maxValue(maxListRows) limit?: int32 = 20,
  ): HistoryPage | Refused<400 | 401>;

  @TypeSpec.OpenAPI.operationId("listSessionHistoryFilters")
  @get
  @route("/filters")
  op filters(): HistoryFilters | Refused<401>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/memories")
namespace Memories {
  @doc("Memories, newest created first by default, without recalling any of them.")
  @TypeSpec.OpenAPI.operationId("listMemories")
  @get
  op list(
    @query(#{ explode: true }) tags?: MemoryTag[],
    @query(#{ explode: true }) type?: MemoryType[],
    @query since?: offsetDateTime,
    @query sort?: "newest" | "name" | "recalled" = "newest",
    @query @minValue(1) @maxValue(maxListRows) limit?: int32 = 20,
    @query cursor?: string,
  ): MemoryPage | Refused<400 | 401>;

  @doc("Search the memories by meaning and words.")
  @TypeSpec.OpenAPI.operationId("searchMemories")
  @post
  @route("/search")
  op search(@body search: SearchMemories): SearchResults | Refused<400 | 401>;

  @doc("One memory, read without recalling it.")
  @TypeSpec.OpenAPI.operationId("readMemory")
  @get
  @route("/{memoryName}")
  op read(@path memoryName: MemoryName): MemoryRead | Refused<400 | 401 | 404>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/labels")
namespace Labels {
  @TypeSpec.OpenAPI.operationId("readLabels")
  @get
  op read(): LabelSet | Refused<401>;

  @doc("Name hosts and accounts. A name replaces the raw value wherever one is printed; an empty one clears it.")
  @TypeSpec.OpenAPI.operationId("writeLabels")
  @put
  op write(@body labels: LabelsWrite): {
    @statusCode statusCode: 204;
  } | Refused<400 | 401>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/stats")
namespace Stats {
  @doc("The usage the Stats page prices.")
  @TypeSpec.OpenAPI.operationId("readStats")
  @get
  op read(): StatsReport | Refused<401>;

  @TypeSpec.OpenAPI.operationId("readNow")
  @get
  @route("/now")
  op now(): Now | Refused<401>;

  @TypeSpec.OpenAPI.operationId("readInsights")
  @get
  @route("/insights")
  op insights(): InsightsReport | Refused<401>;

  @TypeSpec.OpenAPI.operationId("readMemoryCounts")
  @get
  @route("/memories")
  op memories(): MemoryCounts | Refused<401>;
}

@useAuth(BearerAuth | AccessSignIn)
@route("/v2/artifacts")
namespace Artifacts {
  @doc("The artifacts this account published, newest first by default.")
  @TypeSpec.OpenAPI.operationId("listArtifacts")
  @get
  op list(
    @query q?: string,
    @query type?: ArtifactType,
    @query sort?: "newest" | "name" | "largest" = "newest",
    @query cursor?: string,
    @query @minValue(1) @maxValue(maxListRows) limit?: int32 = 20,
  ): ArtifactListing | Refused<400 | 401 | 404>;

  @doc("The live shares and invites of one artifact, for its owner.")
  @TypeSpec.OpenAPI.operationId("listArtifactShares")
  @get
  @route("/{name}/shares")
  op shares(@path name: string): ArtifactShares | Refused<401 | 403 | 404>;

  @doc("Share an artifact by link or with one email address, or invite an account to it.")
  @TypeSpec.OpenAPI.operationId("shareArtifact")
  @post
  @route("/{name}/shares")
  op share(@path name: string, @body share: ArtifactShareCreate): ArtifactShareMade | Refused<
    400 | 401 | 403 | 404 | 409
  >;

  @doc("Revoke the link share, one email's share, one invite, or every share at once with all=true.")
  @TypeSpec.OpenAPI.operationId("revokeArtifactShares")
  @delete
  @route("/{name}/shares")
  op revokeAll(
    @path name: string,
    @query link?: string,
    @query email?: string,
    @query invite?: string,
    @query all?: boolean,
  ): ArtifactSharesRevoked | Refused<400 | 401 | 403 | 404>;

  @doc("Move the link share's expiry a full window on, under the address it already answers on.")
  @TypeSpec.OpenAPI.operationId("extendArtifactLinkShare")
  @patch
  @route("/{name}/shares/link")
  op extendLink(@path name: string): ArtifactLinkExtended | Refused<401 | 403 | 404>;

  @TypeSpec.OpenAPI.operationId("revokeArtifactShare")
  @delete
  @route("/{name}/shares/{shareId}")
  op revoke(@path name: string, @path shareId: string): ArtifactSharesRevoked | Refused<401 | 403 | 404>;
}
