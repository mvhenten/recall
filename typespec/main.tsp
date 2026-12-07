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

@format("uri")
@maxLength(2048)
@pattern("^https://[^/\\s?#]+(/[^\\s?#]*)?/items/itm_[0-9a-f]{32}$")
scalar ItemUri extends string;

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

  spineItem?: ItemUri;
  providerSessionId?: string;
  agentName?: SessionText;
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

  seenAt: offsetDateTime;
  current: boolean;
}

model SessionTime {
  @doc("Estimated time in turns, in milliseconds. Null when there is no archived transcript.")
  estimatedTurnMs: safeint | null;

  @doc("Open time: no archived transcript. In milliseconds, or null when the transcript is archived.")
  openMs: safeint | null;
}

model PastSession {
  ...SessionTime;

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

model UsageTime {
  @doc("Estimated time in turns, in milliseconds.")
  estimatedTurnMs: safeint;

  @doc("Open time: no archived transcript. In milliseconds.")
  openMs: safeint;
}

model UsageTotals {
  ...TokenReport;
  ...UsageTime;
  turns: safeint;
}

model UsageBucket {
  ...TokenReport;
  turns: safeint;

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
  ...SessionTime;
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

  @doc("When a session last recalled it, or null where none ever has.")
  lastRecalledAt: int64 | null;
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

  @doc("Narrows the search to memories of these types. Left out or empty, every type is searched.")
  type?: MemoryType[];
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

@minLength(1)
@maxLength(200)
scalar InboxOption extends string;

model InboxPostFields {
  sender: InboxSender;
  subject: InboxSubject;
  body: InboxBody;
  link?: InboxLink;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxMessagePost {
  ...InboxPostFields;
  kind?: "message";
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxReplyPost {
  ...InboxPostFields;
  kind?: "message";
  @doc("The retained message this one replies to. A missing or expired one is a 404.")
  reply_to: InboxId;
  @doc("The caller's session for party resolution.")
  session_id?: InboxSessionId;
  @doc("When omitted, a reply to an open, unanswered question is its answer when the caller is its target, or a chat agent on a question to You, and a reply otherwise.")
  as?: "answer" | "reply";
}

@doc("A question may name the session that an answer's delivery wakes.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxQuestionPost {
  ...InboxPostFields;
  kind: "question";
  reply_to?: InboxId;
  session_id?: InboxSessionId;
  target?: QuestionTarget;
  about?: ItemId;
  @maxItems(6)
  options?: InboxOption[];
}

union InboxPost {
  InboxMessagePost,
  InboxReplyPost,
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

  @doc("On a question, the id of its answer, or null until answered.")
  answerId?: InboxId | null;
  @doc("On a question, when it was withdrawn in epoch milliseconds, or null.")
  withdrawnAt?: safeint | null;
  @doc("On a question, the resolved target.")
  target?: QuestionTarget;
  @doc("On a question, its subject item, or null.")
  about?: ItemId | null;
  @doc("On a question, the offered answer texts.")
  @maxItems(6)
  options?: InboxOption[];
  @doc("On a question, whether the calling reader archived its thread.")
  archived?: boolean;
  @doc("On a thread read, the caller's role. Sender takes precedence when the caller is both. Null for a reader who does not take part.")
  readerRole?: "Sender" | "Target" | null;
  @doc("On a thread read, whether the caller has an unread question or replies from another party.")
  unread?: boolean;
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

@maxLength(2048)
scalar ThreadCursor extends string;

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxThreadPage {
  @doc("Question messages. Read a thread to get its replies.")
  @maxItems(maxListRows)
  threads: InboxMessage[];

  @doc("Opaque cursor for the next page. Empty on the last page.")
  nextCursor: ThreadCursor;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ThreadDelete {
  @doc("Distinct question ids.")
  @minItems(1)
  @maxItems(100)
  @uniqueItems
  @TypeSpec.OpenAPI.extension("uniqueItems", true)
  ids: InboxId[];
  session_id?: InboxSessionId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ThreadArchive {
  ...ThreadDelete;
  archived: boolean;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ThreadReadContext {
  @doc("The caller's session for party resolution.")
  session_id?: InboxSessionId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model InboxReadResult {
  @minValue(0)
  @maxValue(1000)
  updated: int32;
}

union WorkEventBellType {
  "item.created",
  "item.assigned",
  "item.edited",
  "item.transitioned",
  "item.placed",
  "item.noted",
  "item.referenced",
  "item.unreferenced",
  "column.changed",
  "project.changed",
  "session.bound",
  "question.asked",
  "reply.posted",
  "item.decided",
  "thread.withdrawn",
  "thread.archived",
  "thread.deleted",
}

@doc("What a webhook is told of.")
union WebhookEvent {
  WorkEventBellType,
  "answer.posted",
  "comment.posted",
  "comment.replied",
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
  status: "pending" | "delivered" | "failed";
  @doc("The receiver's HTTP status, null where it answered none.")
  responseCode: int32 | null;
  @doc("Epoch milliseconds of the latest attempt, or of creation while pending.")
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

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommentedData {
  @doc("The session that published the version, which the receiver wakes.")
  sessionId: InboxSessionId;

  name: string;
  artifactVersion: int32;
  artifactCommentId: string;
}

@doc("The body of a comment.posted or comment.replied delivery, in the Standard Webhooks shape. The event goes to the session that published the commented version.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactCommented {
  type: "comment.posted" | "comment.replied";

  @doc("When the comment or the reply was posted.")
  timestamp: utcDateTime;

  data: ArtifactCommentedData;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkEventBellData {
  seq: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkEventBell {
  type: WorkEventBellType;
  timestamp: utcDateTime;
  data: WorkEventBellData;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkEventActor {
  kind: "you" | "session" | "chat_agent";
  id: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkEventSession {
  sessionId: string;
  providerSessionId?: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkEvent {
  seq: safeint;
  type: WebhookEvent;
  actor: WorkEventActor;
  items: ItemId[];
  threads: InboxId[];
  projectId?: ProjectId;
  sessions: WorkEventSession[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkEventList {
  events: WorkEvent[];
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
    @statusCode statusCode: 400;
    @body problem: Problem;
  };

  @TypeSpec.OpenAPI.operationId("listWebhooks")
  @get
  op list(): WebhookList;

  @doc("Stored events subscribed to by this webhook, in sequence order.")
  @TypeSpec.OpenAPI.operationId("listWebhookEvents")
  @get
  @route("/{id}/events")
  op events(@path id: string, @query @minValue(0) after: safeint): WorkEventList | {
    @statusCode statusCode: 400 | 404;
    @body problem: Problem;
  };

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

  @doc("What each session spent, as the recall_session_usage tool reports it. Omit both dates to count the whole life of each session.")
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

const maxCommentBody = 32768;
const maxQuoteExact = 2000;
const maxQuoteContext = 200;
const maxFilePath = 512;
const maxArtifactFiles = 200;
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

  @doc("A /view/ address minted for the caller, valid 12 hours.")
  url: string;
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
  @doc("Newest first, current version included. Every version stays until the artifact is unpublished.")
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

  @doc("The commenter's own session. A comment never wakes the session that wrote it.")
  sessionId?: InboxSessionId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactReplyCreate {
  @minLength(1)
  @maxLength(maxCommentBody)
  body: string;

  @doc("The replier's own session. A reply never wakes the session that wrote it.")
  sessionId?: InboxSessionId;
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

@doc("""
  The dashboard's Cloudflare Access sign-in, which the browser carries as the `CF_Authorization`
  cookie. The dashboard app calls its operations under `/api/v2`, inside the dashboard's
  Access application, so the edge checks the sign-in on every call; `/v2` itself takes a bearer
  token alone. It goes with `DashboardRequestToken`.
  """)
model DashboardSignIn is ApiKeyAuth<ApiKeyLocation.cookie, "CF_Authorization">;

@doc("""
  The token the dashboard app's page was served with, in a `<meta name="recall-csrf">` tag, matching
  the cookie that page set. Every call under a dashboard sign-in carries it, and a call that changes
  something must also come from this origin.
  """)
model DashboardRequestToken is ApiKeyAuth<ApiKeyLocation.header, "x-recall-csrf">;

@doc("The session's whole life to the session page, a window of it to the usage tools.")
model SessionPath {
  @path sessionId: string;
}

model SessionList {
  sessions: Session[];
}

model DeviceList {
  devices: Device[];
}

@doc("One file of a session's transcript the archive holds. `held` names the path that wrote it.")
model RecordedFile {
  held: "records";
  file: string;
  bytes: safeint;
  records: safeint;
}

model SessionRecord {
  session: PastSession;

  @doc("How many sessions the name asked for matched; the newest of them is the one read.")
  matches: int32;

  files: RecordedFile[];
  peeks: Peek[];
}

@doc("""
  One object of a transcript file: the ordinal its first record carries, how many records it holds
  and what they weigh. A window of the file opens and ends on these boundaries.
  """)
model RecordSpan {
  from: safeint;
  held: safeint;
  bytes: safeint;
}

@doc("""
  What a reader plans its walk of one file against. `files` names every file the session archived;
  it is empty where the session archived none, and then `records` is 0 and `spans` empty.
  """)
model TranscriptManifest {
  files: string[];
  file: string;
  records: safeint;
  spans: RecordSpan[];
}

@doc("What a follow beat answers: whether a host still runs the session, and the objects past the reader's ordinal.")
model RecordReach {
  running: boolean;
  spans: RecordSpan[];
}

model BusMessage {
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

model FanoutOutcome {
  state: "fanout";
}

model TakenOutcome {
  state: "taken";
  sessionId: string;
}

model UntakenOutcome {
  state: "untaken";
  reason: string;
}

union SendOutcome {
  FanoutOutcome,
  TakenOutcome,
  UntakenOutcome,
}

model SentMessage {
  message: BusMessage;
  outcome: SendOutcome;
}

union BoardScope {
  "fleet",
  "host",
  "session",
}

@doc("Where a post goes. The fleet is the account, so that scope takes no target.")
model BoardAddress {
  scope: BoardScope;
  target?: string;
}

model BoardPost {
  address: BoardAddress;

  @doc("The session the post runs inside; leave it out where none does, as the dashboard does.")
  fromSessionId?: string;

  @minLength(1)
  @maxLength(maxMessageBody)
  body: string;
}

model BoardMessage {
  messageId: string;
  scope: BoardScope;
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

model WaitingBoardEntry {
  state: "waiting";
  message: BoardMessage;
}

model TakenBoardEntry {
  state: "taken";
  message: BoardMessage;
  takenBy: BoardTaker;
}

union BoardEntry {
  WaitingBoardEntry,
  TakenBoardEntry,
}

model BoardPage {
  entries: BoardEntry[];
  nextCursor: string;
}

model HistoryPage {
  sessions: PastSession[];
  nextCursor: string;

  @doc("A search answers one page ranked by relevance; `cut` says it held more matches than it shows.")
  cut: boolean;
}

model HistoryFilters {
  hosts: string[];
  repos: string[];
}

model MemoryPage {
  memories: Memory[];
  nextCursor: string;
}

model MemoryRecord {
  memory: Memory;
}

model MemoryTypeCount {
  type: MemoryType;
  count: safeint;
}

model MemoryCounts {
  total: safeint;

  @doc("Memories recalled at least once.")
  recalled: safeint;

  @doc("Memories saved in the last 30 days.")
  fresh: safeint;

  byType: MemoryTypeCount[];
}

@doc("One model's tokens, and what they cost; `cost` is null where the price table names no such model.")
model PricedTotals {
  provider: string;
  `model`: string;
  prompts: safeint;
  inputTokens: safeint;
  outputTokens: safeint;
  cacheWriteTokens: safeint;
  cacheReadTokens: safeint;
  cost: float64 | null;
}

@doc("One model's reading over one bucket: a UTC day, or a month as YYYY-MM.")
model PricedBucket {
  ...PricedTotals;
  bucket: string;
}

model PricedSplit {
  ...PricedTotals;
  field: "account" | "host" | "repo";
  value: string;
}

@doc("A run of UTC days, `since` and `until` its bounds in epoch milliseconds.")
model DayWindow {
  from: plainDate;
  to: plainDate;
  since: safeint;
  until: safeint;
  days: plainDate[];
}

model StatsWindows {
  month: DayWindow;
  fortnight: DayWindow;
  week: DayWindow;
  prior: DayWindow;
}

model DaySessions {
  day: plainDate;
  sessions: safeint;
}

@doc("""
  What the Stats tab draws: the month's usage per day and model, its split by account, host and
  repository, and the sessions started each day. The windows are read at the moment of the request.
  """)
model StatsReport {
  windows: StatsWindows;
  usage: PricedBucket[];
  splits: PricedSplit[];
  sessions: DaySessions[];
}

model RecalledMemory {
  name: string;
  recalls: safeint;
}

model WorkingSet {
  entries: RecalledMemory[];
  recalls: safeint;
}

model StaleMemory {
  name: string;
  recalled: boolean;
  lastRecalledAt: safeint;
  createdAt: safeint;
}

model GoingStale {
  entries: StaleMemory[];
  atRisk: safeint;
  total: safeint;
}

model SessionHours {
  ...UsageTime;
  sessions: safeint;
}

model RepoHours {
  ...SessionHours;
  repo: string;
}

model RhythmCell {
  @doc("0 is Sunday.")
  weekday: int32;

  hour: int32;
  sessions: safeint;
}

@doc("What the Insights tab draws: the fortnight by day, every month on record, and the memory and repository readings.")
model InsightsReport {
  fortnight: DayWindow;
  usage: PricedBucket[];
  monthly: PricedBucket[];
  working: WorkingSet;
  stale: GoingStale;
  repos: RepoHours[];
  allTime: RepoHours[];
  fortnightTotal: SessionHours;
  allTimeTotal: SessionHours;
  rhythm: RhythmCell[];
}

model LiveTally {
  sessions: safeint;
  busy: safeint;
  sessionsToday: safeint;
  today: TokenReport;
}

@doc("Who is signed in, what this deployment serves, and the line on now every dashboard page carries.")
model Me {
  accountId: string;

  @doc("The signed-in email, or the account's first address for a token.")
  email: string;

  @doc("Whether this deployment publishes artifacts.")
  artifacts: boolean;

  @doc("Whether it shares them by link and email.")
  sharing: boolean;

  live: LiveTally;
}

@doc("A raw host or account and the name it is shown under. An empty label clears the one on record.")
model LabelEntry {
  @minLength(1)
  value: SessionText;

  label: SessionText;
}

model LabelBook {
  hosts: LabelEntry[];
  accounts: LabelEntry[];
}

model ArtifactView {
  name: string;
  url: string;
  type: ArtifactType;
  title: string;
  description: string;
  read: "private" | "account";
  write: "owner" | "account";
  fileCount: int32;
  bytes: safeint;
  createdAt: safeint;
  updatedAt: safeint;
  lastWriter: string;
  artifactId: string;
  artifactVersion: int32;
  shareCount: int32;
}

model LinkShare {
  mode: "link";
  shareId: string;
  name: string;
  createdAt: safeint;
  expiresAt: safeint;
  lastUsedAt: safeint;
  uses: safeint;
}

model EmailShare {
  mode: "email";
  shareId: string;
  name: string;
  address: string;
  createdAt: safeint;
  expiresAt: safeint;
  lastUsedAt: safeint;
  uses: safeint;
}

union ArtifactShare {
  LinkShare,
  EmailShare,
}

model ListedArtifact {
  ...ArtifactView;

  @doc("Present where the listing asked for `shares=true`.")
  shares?: ArtifactShare[];
}

model ArtifactTypeCount {
  type: ArtifactType;
  count: safeint;
}

model ArtifactListing {
  artifacts: ListedArtifact[];
  nextCursor: string;
  total: safeint;
  cut: boolean;

  @doc("How many artifacts of each type the account publishes, for the type chips.")
  byType: ArtifactTypeCount[];
}

model ArtifactRecord {
  artifact: ArtifactView;
}

model ArtifactShares {
  shares: ArtifactShare[];
  invites: ArtifactInvite[];
}

model ArtifactSharesRevoked {
  revoked: int32;
  shares: ArtifactShare[];
  invites: ArtifactInvite[];
}

model LinkShareCreate {
  mode: "link";

  @doc("Retire a live link to mint this one. False refuses with 409 where a live link is held.")
  replace?: boolean = true;

  @doc("ISO 8601 with an offset, at most 365 days out. Absent, 30 days.")
  expiresAt?: offsetDateTime;
}

model EmailShareCreate {
  mode: "email";
  address: string;

  @doc("ISO 8601 with an offset, at most 365 days out. Absent, 30 days.")
  expiresAt?: offsetDateTime;
}

model InviteCreate {
  mode: "invite";
  address: string;
}

union ArtifactShareCreate {
  LinkShareCreate,
  EmailShareCreate,
  InviteCreate,
}

@doc("A new link share, which replaces the one held. `address` is the link, which no later read returns.")
model LinkShareMinted {
  share: LinkShare;
  address: string;
  replaced: boolean;
  invites: ArtifactInvite[];
}

@doc("An email share. `renewed` says the address already held one and its expiry moved instead.")
model EmailShareMinted {
  share: EmailShare;
  address: string;
  renewed: boolean;
  invites: ArtifactInvite[];
}

model InviteMinted {
  invite: ArtifactInvite;
  renewed: boolean;
  invites: ArtifactInvite[];
}

union ArtifactShareMinted {
  LinkShareMinted,
  EmailShareMinted,
  InviteMinted,
}

model ArtifactShareExtended {
  share: ArtifactShare;
  shares: ArtifactShare[];
  invites: ArtifactInvite[];
}

alias Refusal = {
  @statusCode statusCode: 400 | 401 | 403 | 404 | 405 | 409;
  @body problem: Problem;
};

alias InboxWriteRefusal = Refusal | {
  @statusCode statusCode: 429;
  @body problem: Problem;
};

// Each set of operations is declared once and mounted twice: at `/v2` under a bearer token, and at
// `/api/v2` under the dashboard sign-in. The unused template parameter keeps the shared
// declaration from being routed on its own.
interface WhoamiOperations<Mount = void> {
  @get
  op read(): Me | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/me")
interface Whoami extends WhoamiOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/me")
interface DashboardWhoami extends WhoamiOperations {}

interface DevicesOperations<Mount = void> {
  @get
  op list(): DeviceList | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/devices")
interface Devices extends DevicesOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/devices")
interface DashboardDevices extends DevicesOperations {}

interface SessionsOperations<Mount = void> {
  @doc("The live sessions of every host, newest activity first.")
  @get
  op list(): SessionList | Refusal;

  @doc("One session, live or long over, by its id, its name or its handle. It reads no recall count.")
  @get
  @route("/{session}")
  op read(@path session: string): SessionRecord | Refusal;

  @doc("What the session spent over its whole life, priced.")
  @get
  @route("/{sessionId}/usage")
  op spend(...SessionPath): SessionUsage | Refusal;

  @doc("Where every object of one transcript file sits.")
  @get
  @route("/{sessionId}/manifest")
  op manifest(
    ...SessionPath,

    @doc("The file to plan; the session's own transcript when left out.")
    @query
    file?: string,
  ): TranscriptManifest | Refusal;

  @doc("""
    One transcript file as JSON lines: the whole file, or the window `records` names as
    `<from>.<through>`, which opens and ends on the span boundaries the manifest lists. `through`
    is exclusive: it is the ordinal of the first record the window does not hold.
    """)
  @get
  @route("/{sessionId}/transcript")
  op transcript(...SessionPath, @query file: string, @query records?: string): {
    @header contentType: "application/x-ndjson";
    @body records: bytes;
  } | Refusal;

  @doc("The follow beat: whether a host still runs the session, and the objects past `since`.")
  @get
  @route("/{sessionId}/reach")
  op reach(...SessionPath, @query file: string, @query since: safeint): RecordReach | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/sessions")
interface Sessions extends SessionsOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/sessions")
interface DashboardSessions extends SessionsOperations {}

interface MessagesOperations<Mount = void> {
  @doc("Publish a message to a host or a session on the bus. A dashboard sign-in sends it as the dashboard and the signed-in email.")
  @post
  op send(@body message: SendMessage): {
    @statusCode statusCode: 201;
    @body sent: SentMessage;
  } | Refusal | {
    @statusCode statusCode: 413;
    @body problem: Problem;
  };
}

@useAuth(BearerAuth)
@route("/v2/messages")
interface Messages extends MessagesOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/messages")
interface DashboardMessages extends MessagesOperations {}

interface BoardOperations<Mount = void> {
  @doc("The board, newest first.")
  @get
  op list(@query cursor?: string): BoardPage | Refusal;

  @doc("Post a message to the board, to wait for the first session at its address that reads it.")
  @post
  op post(@body post: BoardPost): {
    @statusCode statusCode: 201;
    @body message: BoardMessage;
  } | Refusal | {
    @statusCode statusCode: 413;
    @body problem: Problem;
  };
}

@useAuth(BearerAuth)
@route("/v2/board")
interface Board extends BoardOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/board")
interface DashboardBoard extends BoardOperations {}

interface HistoryOperations<Mount = void> {
  @doc("""
    Every session ever synced. Without `q` it pages newest first or by agent name on the cursor; with
    `q` it is one page of matches on the focus lines, the commit subject and the agent name.
    """)
  @get
  @route("/sessions")
  op list(
    @query host?: string,
    @query repo?: string,
    @query q?: string,
    @query sort?: "newest" | "agent",
    @query cursor?: string,
    @query @minValue(1) @maxValue(maxListRows) limit?: int32,
  ): HistoryPage | Refusal;

  @doc("The hosts and repositories the history holds, to filter it by.")
  @get
  @route("/filters")
  op filters(): HistoryFilters | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/history")
interface History extends HistoryOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/history")
interface DashboardHistory extends HistoryOperations {}

interface MemoriesOperations<Mount = void> {
  @doc("Memories, newest created first unless `sort` says otherwise.")
  @get
  op list(
    @query(#{ explode: true }) tags?: MemoryTag[],
    @query(#{ explode: true }) type?: MemoryType[],
    @query since?: offsetDateTime,
    @query sort?: "newest" | "name" | "recalled",
    @query cursor?: string,
    @query @minValue(1) @maxValue(maxListRows) limit?: int32,
  ): MemoryPage | Refusal;

  @doc("The hybrid search the CLI runs.")
  @post
  @route("/search")
  op search(@body search: SearchMemories): SearchResults | Refusal;

  @doc("One memory. Reading it does not count as recalling it.")
  @get
  @route("/{memoryName}")
  op read(...MemoryPath): MemoryRecord | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/memories")
interface Memories extends MemoriesOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/memories")
interface DashboardMemories extends MemoriesOperations {}

interface StatsOperations<Mount = void> {
  @get
  op read(): StatsReport | Refusal;

  @doc("How many memories the account holds, has recalled and saved in the last 30 days, and per type.")
  @get
  @route("/memories")
  op memories(): MemoryCounts | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/stats")
interface Stats extends StatsOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/stats")
interface DashboardStats extends StatsOperations {}

interface InsightsOperations<Mount = void> {
  @get
  op read(): InsightsReport | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/insights")
interface Insights extends InsightsOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/insights")
interface DashboardInsights extends InsightsOperations {}

interface LabelsOperations<Mount = void> {
  @doc("Every host and account on record, live or past, with the name each is shown under.")
  @get
  op read(): LabelBook | Refusal;

  @doc("Name hosts and accounts. An entry the book leaves out keeps its label; an empty label clears one.")
  @put
  op write(@body book: LabelBook): {
    @statusCode statusCode: 204;
  } | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/labels")
interface Labels extends LabelsOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/labels")
interface DashboardLabels extends LabelsOperations {}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactManifestFile {
  @doc("Segments joined by /, no leading /, no empty, . or .. segment, no NUL or control character, at most 512 UTF-8 bytes. Case is kept.")
  @maxLength(maxFilePath)
  path: string;

  @doc("A media type without parameters. Absent, the extension decides.")
  @maxLength(255)
  contentType?: string;

  @doc("Exact byte length of the part that carries this file.")
  bytes: safeint;
}

@doc("A file copied from the version being replaced. No part carries it.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactKeptFile {
  @maxLength(maxFilePath)
  path: string;

  keep: true;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactManifest {
  @doc("site: HTML with its own files. document: markdown that recall renders, entry file .md. audio: tracks played as one artifact, in file order.")
  type: ArtifactType;

  title: string;
  description: string;
  read: "private" | "account";
  write: "owner" | "account";

  @doc("Entry file first. Parts follow the manifest in this order.")
  @minItems(1)
  @maxItems(maxArtifactFiles)
  files: (ArtifactManifestFile | ArtifactKeptFile)[];
}

model ArtifactPublishBody {
  manifest: HttpPart<ArtifactManifest>;
  files: HttpPart<File>[];
}

@doc("A short-lived credential that sends one artifact's files to PUT /v2/artifacts/{name} from a shell.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactUploadTicket {
  name: string;

  @doc("https://<hostname>/v2/artifacts/<name>")
  uploadUrl: string;

  @doc("The bearer token PUT /v2/artifacts/{name} takes for this name until expiresAt.")
  uploadToken: string;

  @doc("Epoch milliseconds, UTC. Fifteen minutes after the ticket is minted.")
  expiresAt: safeint;
}

interface ArtifactsOperations<Mount = void> {
  @doc("The artifacts this account publishes. `q` searches name, title and description in one page.")
  @get
  op list(
    @query type?: ArtifactType,
    @query q?: string,
    @query sort?: "newest" | "name" | "largest",
    @query cursor?: string,
    @query shares?: boolean,

    @doc("Only artifacts with a version this session published.")
    @query
    sessionId?: InboxSessionId,
  ): ArtifactListing | Refusal;

  @get
  @route("/{name}")
  op read(@path name: string): ArtifactRecord | Refusal;

  @doc("The artifact's live shares and invites. Only its owner reads them.")
  @get
  @route("/{name}/shares")
  op shares(@path name: string): ArtifactShares | Refusal;

  @doc("Share by link, which replaces the link held, by email, or invite an account of this recall.")
  @post
  @route("/{name}/shares")
  op share(@path name: string, @body share: ArtifactShareCreate): ArtifactShareMinted | Refusal;

  @doc("Revoke the shares one selector names: `link`, `email=<address>`, `invite=<address>` or `all=true`.")
  @delete
  @route("/{name}/shares")
  op revokeAll(
    @path name: string,
    @query link?: string,
    @query email?: string,
    @query invite?: string,
    @query all?: boolean,
  ): ArtifactSharesRevoked | Refusal;

  @doc("Move a share's expiry 30 days out from now.")
  @patch
  @route("/{name}/shares/{shareId}")
  op extend(@path name: string, @path shareId: string): ArtifactShareExtended | Refusal;

  @delete
  @route("/{name}/shares/{shareId}")
  op revoke(@path name: string, @path shareId: string): ArtifactSharesRevoked | Refusal;
}

@useAuth(BearerAuth)
@route("/v2/artifacts")
interface Artifacts extends ArtifactsOperations {
  @doc("Publish an artifact: a manifest part, then one part per file in manifest order. Takes a device token, a connector access token or an upload token from recall_publish_ticket.")
  @put
  @route("/{name}")
  op publish(
    @path name: string,
    @query replace?: boolean,
    @header contentType: "multipart/form-data",
    @multipartBody body: ArtifactPublishBody,
  ): ArtifactRecord | {
    @statusCode statusCode: 400 | 401 | 403 | 404 | 409 | 413;
    @body problem: Problem;
  };
}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2/artifacts")
interface DashboardArtifacts extends ArtifactsOperations {}

// The same operations under a token and under the dashboard sign-in, each with its own id.
@@TypeSpec.OpenAPI.operationId(Whoami.read, "readMe");
@@TypeSpec.OpenAPI.operationId(DashboardWhoami.read, "dashboardReadMe");
@@TypeSpec.OpenAPI.operationId(Devices.list, "listDevices");
@@TypeSpec.OpenAPI.operationId(DashboardDevices.list, "dashboardListDevices");
@@TypeSpec.OpenAPI.operationId(Sessions.list, "listSessions");
@@TypeSpec.OpenAPI.operationId(DashboardSessions.list, "dashboardListSessions");
@@TypeSpec.OpenAPI.operationId(Sessions.read, "readSession");
@@TypeSpec.OpenAPI.operationId(DashboardSessions.read, "dashboardReadSession");
@@TypeSpec.OpenAPI.operationId(Sessions.spend, "readSessionSpend");
@@TypeSpec.OpenAPI.operationId(DashboardSessions.spend, "dashboardReadSessionSpend");
@@TypeSpec.OpenAPI.operationId(Sessions.manifest, "readTranscriptManifest");
@@TypeSpec.OpenAPI.operationId(DashboardSessions.manifest, "dashboardReadTranscriptManifest");
@@TypeSpec.OpenAPI.operationId(Sessions.transcript, "readTranscript");
@@TypeSpec.OpenAPI.operationId(DashboardSessions.transcript, "dashboardReadTranscript");
@@TypeSpec.OpenAPI.operationId(Sessions.reach, "readTranscriptReach");
@@TypeSpec.OpenAPI.operationId(DashboardSessions.reach, "dashboardReadTranscriptReach");
@@TypeSpec.OpenAPI.operationId(Messages.send, "sendMessage");
@@TypeSpec.OpenAPI.operationId(DashboardMessages.send, "dashboardSendMessage");
@@TypeSpec.OpenAPI.operationId(Board.list, "listBoard");
@@TypeSpec.OpenAPI.operationId(DashboardBoard.list, "dashboardListBoard");
@@TypeSpec.OpenAPI.operationId(Board.post, "postToBoard");
@@TypeSpec.OpenAPI.operationId(DashboardBoard.post, "dashboardPostToBoard");
@@TypeSpec.OpenAPI.operationId(History.list, "listSessionHistory");
@@TypeSpec.OpenAPI.operationId(DashboardHistory.list, "dashboardListSessionHistory");
@@TypeSpec.OpenAPI.operationId(History.filters, "readHistoryFilters");
@@TypeSpec.OpenAPI.operationId(DashboardHistory.filters, "dashboardReadHistoryFilters");
@@TypeSpec.OpenAPI.operationId(Memories.list, "listMemories");
@@TypeSpec.OpenAPI.operationId(DashboardMemories.list, "dashboardListMemories");
@@TypeSpec.OpenAPI.operationId(Memories.search, "searchMemories");
@@TypeSpec.OpenAPI.operationId(DashboardMemories.search, "dashboardSearchMemories");
@@TypeSpec.OpenAPI.operationId(Memories.read, "readMemory");
@@TypeSpec.OpenAPI.operationId(DashboardMemories.read, "dashboardReadMemory");
@@TypeSpec.OpenAPI.operationId(Stats.read, "readStats");
@@TypeSpec.OpenAPI.operationId(DashboardStats.read, "dashboardReadStats");
@@TypeSpec.OpenAPI.operationId(Stats.memories, "readMemoryCounts");
@@TypeSpec.OpenAPI.operationId(DashboardStats.memories, "dashboardReadMemoryCounts");
@@TypeSpec.OpenAPI.operationId(Insights.read, "readInsights");
@@TypeSpec.OpenAPI.operationId(DashboardInsights.read, "dashboardReadInsights");
@@TypeSpec.OpenAPI.operationId(Labels.read, "readLabels");
@@TypeSpec.OpenAPI.operationId(DashboardLabels.read, "dashboardReadLabels");
@@TypeSpec.OpenAPI.operationId(Labels.write, "writeLabels");
@@TypeSpec.OpenAPI.operationId(DashboardLabels.write, "dashboardWriteLabels");
@@TypeSpec.OpenAPI.operationId(Artifacts.list, "listArtifacts");
@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.list, "dashboardListArtifacts");
@@TypeSpec.OpenAPI.operationId(Artifacts.publish, "publishArtifact");
@@TypeSpec.OpenAPI.operationId(Artifacts.read, "readArtifact");

@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.read, "dashboardReadArtifact");
@@TypeSpec.OpenAPI.operationId(Artifacts.shares, "listArtifactShares");
@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.shares, "dashboardListArtifactShares");
@@TypeSpec.OpenAPI.operationId(Artifacts.share, "createArtifactShare");
@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.share, "dashboardCreateArtifactShare");
@@TypeSpec.OpenAPI.operationId(Artifacts.revokeAll, "revokeArtifactShares");
@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.revokeAll, "dashboardRevokeArtifactShares");
@@TypeSpec.OpenAPI.operationId(Artifacts.extend, "extendArtifactShare");
@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.extend, "dashboardExtendArtifactShare");
@@TypeSpec.OpenAPI.operationId(Artifacts.revoke, "revokeArtifactShare");
@@TypeSpec.OpenAPI.operationId(DashboardArtifacts.revoke, "dashboardRevokeArtifactShare");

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
  toYou: boolean;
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
  NoMovement: NoMovementStall,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model UpcomingStall {
  at: offsetDateTime;
  stall: WaitingStall | NoMovementStall;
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

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemQuestionPreview {
  questionId: InboxId;
  askedAt: safeint;
  @maxLength(200)
  text: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model BlockedBy {
  count: int32;
  first: ItemRef | null;
}

@doc("An item as a card shows it. Every field but item is derived on read (S13).")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemCard {
  item: Item;
  rollup: Rollup;
  stall: Stall;
  @doc("Future stall thresholds that outrank the current stall, in priority order.")
  @maxItems(2)
  upcoming: UpcomingStall[];
  needsAssignment: boolean;
  openQuestions: int32;
  @doc("The first non-empty line of the oldest open question addressed to You on this item.")
  question: ItemQuestionPreview | null;
  stalledDescendants: int32;
  lastMovementAt: offsetDateTime;
  references: ReferenceRollup;
  blockedBy: BlockedBy;
  column: ColumnId;
  memberships: ProjectMembership[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemDetail {
  ...ItemCard;

  @doc("Open questions oldest first, then answered questions newest first. An exact question lookup can include a withdrawn question.")
  @maxItems(100)
  questions: ItemQuestion[];

  @doc("Nearest ancestor first.")
  ancestors: ItemRef[];

  @maxItems(100)
  links: ReferenceView[];

  @doc("Blocking items in creation order.")
  @maxItems(100)
  waitingOn: ItemRef[];

  @doc("Newest bind first.")
  @maxItems(20)
  sessions: BoundSession[];
}

@maxLength(2048)
scalar ItemCursor extends string;

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemPage {
  @maxItems(maxListRows)
  items: ItemCard[];

  nextCursor: ItemCursor;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkWriteContext {
  sessionId?: string;
}

@minLength(1)
@maxLength(40)
scalar ColumnName extends string;

enum ColumnHolds {
  Open,
  Done,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model BoardColumn {
  columnId: ColumnId;
  name: ColumnName;
  holds: ColumnHolds;
  hidden: boolean;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model BoardColumns {
  columns: BoardColumn[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ColumnCreate {
  name: ColumnName;
  holds: ColumnHolds;
  @doc("Insert after this column. Omit to insert first.")
  after?: ColumnId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ColumnRename {
  name: ColumnName;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ColumnOrder {
  columnIds: ColumnId[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ColumnVisibility {
  hidden: boolean;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemPlacement {
  columnId: ColumnId;
  itemVersion: safeint;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Block {
  to: "Blocked";
  reason: ItemReason;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Unblock {
  to: "Open";
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Meet {
  to: "DoneMet";
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Drop {
  to: "DoneDropped";
  reason: ItemReason;
  ...WorkWriteContext;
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
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model CreateItemRequest {
  item: TaskCreate | StoryCreate | EpicCreate;
  assignment?: ItemAssignment;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TaskPatch {
  kind: "Task";
  itemVersion: safeint;
  title?: ItemTitle;
  definitionOfDone?: ItemStatement;
  parentItemId?: ItemId;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model StoryPatch {
  kind: "Story";
  itemVersion: safeint;
  title?: ItemTitle;
  outcome?: ItemStatement;
  parent?: StoryParent;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model EpicPatch {
  kind: "Epic";
  itemVersion: safeint;
  title?: ItemTitle;
  endCondition?: ItemStatement;
  ...WorkWriteContext;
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
  @maxItems(maxListRows)
  projects: ProjectLane[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model CreateProjectRequest {
  ...ProjectCreate;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AddProjectItemsRequest {
  @maxItems(100)
  itemIds: ItemId[];

  ...WorkWriteContext;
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
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model PullRequestTarget {
  target: "PullRequest";
  uri: InboxLink;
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
}

union TargetState {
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

enum NoteKind {
  Supervisor,
  Choice,
  Decision,
}

@minLength(1)
@maxLength(20000)
scalar NoteText extends string;

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Note {
  itemId: ItemId;
  seq: safeint;
  kind: NoteKind;
  text: NoteText;
  author: Party;
  createdAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model NoteCreate {
  kind: NoteKind;
  text: NoteText;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model NoteEntry {
  entry: "Note";
  note: Note;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TransitionEntry {
  entry: "Transition";
  seq: safeint;
  from: ItemState;
  to: ItemState;
  actor: Party;
  at: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model EditEntry {
  entry: "Edit";
  seq: safeint;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  actor: Party;
  at: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AssignmentEntry {
  entry: "Assignment";
  seq: safeint;
  from: ItemAssignment | null;
  to: ItemAssignment;
  actor: Party;
  at: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ReferenceEntry {
  entry: "Reference";
  seq: safeint;
  change: "Added" | "Removed";
  reference: Reference;
  actor: Party;
  at: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model BindEntry {
  entry: "Bind";
  seq: safeint;
  sessionId: string;
  became: "Owner" | "Foreman" | "Bound";
  at: safeint;
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "entry" })
union TimelineEntry {
  Note: NoteEntry,
  Transition: TransitionEntry,
  Edit: EditEntry,
  Assignment: AssignmentEntry,
  Reference: ReferenceEntry,
  Bind: BindEntry,
}

enum TimelineEntryKind {
  Note,
  Transition,
  Edit,
  Assignment,
  Reference,
  Bind,
}

@maxLength(2048)
scalar TimelineCursor extends string;

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model TimelinePage {
  @maxItems(50)
  entries: TimelineEntry[];

  @doc("Opaque cursor for the next page. Empty on the last page.")
  nextCursor: TimelineCursor;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Brief {
  itemId: ItemId;

  @doc("Compiled Markdown, at most 32768 UTF-8 bytes.")
  text: string;

  omittedChoiceNotes: int32;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemPick {
  kind: "Item";
  itemId: ItemId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ArtifactPick {
  kind: "Artifact";
  name: string;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model UrlPick {
  kind: "Issue" | "PullRequest" | "Doc" | "File";
  url: InboxLink;
}

union ReferencePick {
  Item: ItemPick,
  Artifact: ArtifactPick,
  Url: UrlPick,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ReferenceAdd {
  type: ReferenceType;
  target: ReferencePick;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemTargetMatch {
  ...ItemPick;
  title: ItemTitle;
}

union ReferenceTargetMatch {
  Item: ItemTargetMatch,
  Artifact: ArtifactPick,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ReferenceTargetList {
  @maxItems(maxListRows)
  targets: ReferenceTargetMatch[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model QuestionEntry {
  kind: "Question";
  questionId: InboxId;
  enteredAt: safeint;
  asker: Party;
  about: ItemRef;

  @maxItems(100)
  links: ReferenceView[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AssignOwnerEntry {
  kind: "AssignOwner";
  enteredAt: safeint;
  item: ItemRef;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AssignForemanEntry {
  kind: "AssignForeman";
  enteredAt: safeint;
  item: ItemRef;
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union QueueEntry {
  Question: QuestionEntry,
  AssignOwner: AssignOwnerEntry,
  AssignForeman: AssignForemanEntry,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model Decision {
  questionId: InboxId;
  answerId: InboxId;
  noteSeq: safeint;
  text: NoteText;
  decidedBy: Party;
  decidedAt: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DecisionQueue {
  @doc("Open entries, oldest first by time of entry. Only the oldest 100 are returned. The rest remain queued.")
  @maxItems(maxListRows)
  entries: QueueEntry[];

  @doc("Decisions from the last seven days, newest first. Only the newest 100 are returned.")
  @maxItems(maxListRows)
  history: Decision[];
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model DecideInput {
  text: InboxBody;
  ...WorkWriteContext;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AskItemOwnerTarget {
  kind: "ItemOwner";
}

@discriminated(#{ envelope: "none", discriminatorPropertyName: "kind" })
union AskTarget {
  You: YouParty,
  Session: SessionParty,
  ChatAgent: ChatAgentParty,
  ItemOwner: AskItemOwnerTarget,
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model AskInput {
  text: InboxBody;
  @maxItems(6)
  options?: InboxOption[];
  @doc("Defaults to You. ItemOwner addresses the owner or foreman of the item in the path.")
  target?: AskTarget;
  sessionId?: InboxSessionId;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemAnswer {
  answerId: InboxId;
  text: InboxBody;
  by: Party;
  @doc("Epoch milliseconds.")
  at: safeint;
}

@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model ItemQuestion {
  questionId: InboxId;
  @doc("Epoch milliseconds.")
  askedAt: safeint;
  asker: Party;
  target: Party;
  sessionId: InboxSessionId | null;
  text: InboxBody;
  @maxItems(6)
  options: InboxOption[];
  answer: ItemAnswer | null;
}

@doc("The WebSocket subprotocol recall-csrf.<token>, matching the dashboard's CSRF cookie.")
model DashboardSocketToken is ApiKeyAuth<ApiKeyLocation.header, "Sec-WebSocket-Protocol">;

@doc("A text frame sent to the dashboard WebSocket after a work change commits.")
@extension("additionalProperties", false)
@TypeSpec.OpenAPI.extension("additionalProperties", false)
model WorkChanged {
  event: "WorkChanged";
  seq: safeint;
  items: ItemId[];
  threads: InboxId[];
}

interface WorkOperations<Mount = void> {
  @doc("List columns in board order, including hidden columns.")
  @get
  @route("/work/columns")
  op listBoardColumns(): BoardColumns | Refusal;

  @post
  @route("/work/columns")
  op createBoardColumn(@body input: ColumnCreate): {
    @statusCode statusCode: 201;
    @body column: BoardColumn;
  } | Refusal;

  @put
  @route("/work/columns/{columnId}/name")
  op renameBoardColumn(@path columnId: ColumnId, @body input: ColumnRename): BoardColumn | Refusal;

  @put
  @route("/work/columns/order")
  op reorderBoardColumns(@body input: ColumnOrder): BoardColumns | Refusal;

  @put
  @route("/work/columns/{columnId}/hidden")
  op hideBoardColumn(@path columnId: ColumnId, @body input: ColumnVisibility): BoardColumn | Refusal;

  @get
  @route("/work/projects")
  op listProjects(
    @query state?: ProjectState = ProjectState.Open,
    @query level?: ItemLevel,
  ): ProjectList | Refusal;

  @doc("Create a project.")
  @post
  @route("/work/projects")
  op createProject(@body input: CreateProjectRequest): {
    @statusCode statusCode: 201;
    @body project: Project;
  } | Refusal;

  @doc("Archive a project. An already archived project is returned unchanged.")
  @post
  @route("/work/projects/{projectId}/archive")
  op archiveProject(@path projectId: ProjectId, @body context?: WorkWriteContext): Project | Refusal;

  @doc("Add items to an open project. Items already in its content are unchanged. Archived projects refuse additions.")
  @post
  @route("/work/projects/{projectId}/items")
  op addProjectItems(@path projectId: ProjectId, @body input: AddProjectItemsRequest): ProjectLane | Refusal;

  @doc("Remove a directly held item from an open project. An inherited item's refusal names its ancestor. Archived projects refuse removals.")
  @delete
  @route("/work/projects/{projectId}/items/{itemId}")
  op removeProjectItem(
    @path projectId: ProjectId,
    @path itemId: ItemId,
    @body context?: WorkWriteContext,
  ): ProjectLane | Refusal;

  @doc("List item cards. With kind set, parent matches every descendant of that kind.")
  @get
  @route("/work/items")
  op listItems(
    @query kind?: ItemLevel,
    @query @maxLength(2000) q?: string,
    @query parent?: ItemId,
    @query state?: "Open" | "Blocked" | "DoneMet" | "DoneDropped",
    @query stalled?: boolean,
    @query questions?: boolean,
    @query project?: ProjectId,
    @query cursor?: ItemCursor,
  ): ItemPage | Refusal;

  @get
  @route("/work/items/{itemId}")
  op getItem(
    @path itemId: ItemId,
    @doc("Return only this question if it belongs to the item, including when withdrawn.")
    @query question?: InboxId,
  ): ItemDetail | Refusal;

  @doc("Create an Open item. An empty statement or an invalid parent is refused.")
  @post
  @route("/work/items")
  op createItem(@body input: CreateItemRequest): {
    @statusCode statusCode: 201;
    @body item: Item;
  } | Refusal;

  @doc("Edit an item. Omitted fields keep their values. A mismatched kind is refused. A stale version or a Done item conflicts.")
  @patch
  @route("/work/items/{itemId}")
  op patchItem(@path itemId: ItemId, @body patch: ItemPatch): Item | Refusal;

  @doc("Change an item's state. An invalid transition conflicts and names the current state. A Done item cannot transition (S7).")
  @post
  @route("/work/items/{itemId}/transitions")
  op transitionItem(@path itemId: ItemId, @body transition: ItemTransition): Item | Refusal;

  @put
  @route("/work/items/{itemId}/column")
  op placeItem(@path itemId: ItemId, @body input: ItemPlacement): Item | Refusal;

  @doc("Assign an owner to a task or epic, or a foreman to a story. A Done item cannot be reassigned (S7).")
  @put
  @route("/work/items/{itemId}/assignment")
  op assignItem(@path itemId: ItemId, @body input: AssignItemRequest): Item | Refusal;

  @doc("Read up to 50 entries, newest first by sequence. Use kind to filter notes.")
  @get
  @route("/work/items/{itemId}/timeline")
  op listTimeline(
    @path itemId: ItemId,
    @query entry?: TimelineEntryKind,
    @query kind?: NoteKind,
    @query cursor?: TimelineCursor,
  ): TimelinePage | Refusal;

  @doc("Append a note.")
  @post
  @route("/work/items/{itemId}/notes")
  op appendNote(@path itemId: ItemId, @body input: NoteCreate): Note | Refusal;

  @doc("Ask a question on an item. A Done item refuses new questions (S7).")
  @post
  @route("/work/items/{itemId}/questions")
  op askItem(@path itemId: ItemId, @body input: AskInput): {
    @statusCode statusCode: 201;
    @body question: ItemQuestion;
  } | InboxWriteRefusal;

  @doc("Answer a question on this item. Repeating the same text returns the answer. Different text conflicts.")
  @put
  @route("/work/items/{itemId}/questions/{questionId}/answer")
  op answerItemQuestion(
    @path itemId: ItemId,
    @path questionId: InboxId,
    @body input: DecideInput,
  ): ItemQuestion | InboxWriteRefusal;

  @doc("Withdraw an unanswered question on this item. A repeat succeeds.")
  @post
  @route("/work/items/{itemId}/questions/{questionId}/withdraw")
  op withdrawItemQuestion(
    @path itemId: ItemId,
    @path questionId: InboxId,
    @body context?: WorkWriteContext,
  ): {
    @statusCode statusCode: 204;
  } | Refusal;

  @doc("Read the compiled brief. A brief that still exceeds 32768 UTF-8 bytes after dropping Choice notes is refused.")
  @get
  @route("/work/items/{itemId}/brief")
  op getBrief(@path itemId: ItemId): Brief | Refusal | {
    @statusCode statusCode: 413;
    @body problem: Problem;
  };

  @doc("Add a typed reference. If it already exists, return the existing reference.")
  @post
  @route("/work/items/{itemId}/references")
  op addReference(@path itemId: ItemId, @body input: ReferenceAdd): Reference | Refusal;

  @delete
  @route("/work/items/{itemId}/references/{referenceId}")
  op removeReference(
    @path itemId: ItemId,
    @path referenceId: Reference.referenceId,
    @body context?: WorkWriteContext,
  ): {
    @statusCode statusCode: 204;
  } | Refusal;

  @doc("Search item titles and artifact names for targets accepted by the reference type.")
  @get
  @route("/work/reference-targets")
  op searchReferenceTargets(
    @query @maxLength(2000) q: string,
    @query type?: ReferenceType,
  ): ReferenceTargetList | Refusal;

  @get
  @route("/work/decisions")
  op getDecisionQueue(): DecisionQueue | Refusal;

  @doc("Answer a question to You about an item and append its Decision note in one transaction. Repeating the same text returns the decision. Different text conflicts.")
  @put
  @route("/inbox/{id}/decision")
  op decide(@path id: InboxId, @body input: DecideInput): Decision | InboxWriteRefusal;

  @post
  @route("/inbox")
  op postInbox(@body post: InboxPost): {
    @statusCode statusCode: 201;
    @body posted: InboxPosted;
  } | InboxWriteRefusal;

  @get
  @route("/inbox/{id}")
  op getThread(@path id: InboxId, @query session_id?: InboxSessionId): InboxThread | Refusal;

  @get
  @route("/inbox/threads")
  op listThreads(
    @query box: "to-me" | "from-me" | "answered" | "archived",
    @query about?: ItemId,
    @query targetKind?: "You" | "Session" | "ChatAgent",
    @query targetId?: string,
    @query q?: string,
    @query unread?: boolean,
    @query session_id?: InboxSessionId,
    @query cursor?: ThreadCursor,
    @query @minValue(1) @maxValue(maxListRows) limit?: int32,
  ): InboxThreadPage | Refusal;

  @post
  @route("/inbox/archive")
  op archiveThreads(@body input: ThreadArchive): NoContentResponse | Refusal;

  @post
  @route("/inbox/delete")
  op deleteThreads(@body input: ThreadDelete): NoContentResponse | Refusal;

  @doc("Withdraw an unanswered question. A repeat succeeds.")
  @post
  @route("/inbox/{id}/withdraw")
  op withdrawQuestion(@path id: InboxId, @body context?: WorkWriteContext): InboxMessage | Refusal;

  @doc("Record the caller's read receipt for this thread.")
  @post
  @route("/inbox/{id}/read")
  op markThreadRead(@path id: InboxId, @body context?: ThreadReadContext): NoContentResponse | Refusal;
}

@useAuth(BearerAuth)
@route("/v2")
interface Work extends WorkOperations {}

@useAuth([DashboardSignIn, DashboardRequestToken])
@route("/api/v2")
interface DashboardWork extends WorkOperations {
  @doc("Open the dashboard WebSocket for WorkChanged frames. The Origin must match this origin, and the recall-csrf subprotocol token must match the CSRF cookie.")
  @useAuth([DashboardSignIn, DashboardSocketToken])
  @get
  @route("/work/events")
  op workEvents(
    @header("Upgrade") upgrade: "websocket",
    @header("Origin") origin: string,
  ): {
    @statusCode statusCode: 101;

    @header("Sec-WebSocket-Protocol") protocol: string;
  } | Refusal | {
    @statusCode statusCode: 426;
    @body problem: Problem;
  };
}

@@TypeSpec.OpenAPI.operationId(Work.listBoardColumns, "listBoardColumns");
@@TypeSpec.OpenAPI.operationId(DashboardWork.listBoardColumns, "dashboardListBoardColumns");
@@TypeSpec.OpenAPI.operationId(Work.createBoardColumn, "createBoardColumn");
@@TypeSpec.OpenAPI.operationId(DashboardWork.createBoardColumn, "dashboardCreateBoardColumn");
@@TypeSpec.OpenAPI.operationId(Work.renameBoardColumn, "renameBoardColumn");
@@TypeSpec.OpenAPI.operationId(DashboardWork.renameBoardColumn, "dashboardRenameBoardColumn");
@@TypeSpec.OpenAPI.operationId(Work.reorderBoardColumns, "reorderBoardColumns");
@@TypeSpec.OpenAPI.operationId(DashboardWork.reorderBoardColumns, "dashboardReorderBoardColumns");
@@TypeSpec.OpenAPI.operationId(Work.hideBoardColumn, "hideBoardColumn");
@@TypeSpec.OpenAPI.operationId(DashboardWork.hideBoardColumn, "dashboardHideBoardColumn");
@@TypeSpec.OpenAPI.operationId(Work.placeItem, "placeItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.placeItem, "dashboardPlaceItem");
@@TypeSpec.OpenAPI.operationId(Work.listProjects, "listProjects");
@@TypeSpec.OpenAPI.operationId(DashboardWork.listProjects, "dashboardListProjects");
@@TypeSpec.OpenAPI.operationId(Work.createProject, "createProject");
@@TypeSpec.OpenAPI.operationId(DashboardWork.createProject, "dashboardCreateProject");
@@TypeSpec.OpenAPI.operationId(Work.archiveProject, "archiveProject");
@@TypeSpec.OpenAPI.operationId(DashboardWork.archiveProject, "dashboardArchiveProject");
@@TypeSpec.OpenAPI.operationId(Work.addProjectItems, "addProjectItems");
@@TypeSpec.OpenAPI.operationId(DashboardWork.addProjectItems, "dashboardAddProjectItems");
@@TypeSpec.OpenAPI.operationId(Work.removeProjectItem, "removeProjectItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.removeProjectItem, "dashboardRemoveProjectItem");
@@TypeSpec.OpenAPI.operationId(Work.listItems, "listItems");
@@TypeSpec.OpenAPI.operationId(DashboardWork.listItems, "dashboardListItems");
@@TypeSpec.OpenAPI.operationId(Work.getItem, "getItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.getItem, "dashboardGetItem");
@@TypeSpec.OpenAPI.operationId(Work.createItem, "createItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.createItem, "dashboardCreateItem");
@@TypeSpec.OpenAPI.operationId(Work.patchItem, "patchItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.patchItem, "dashboardPatchItem");
@@TypeSpec.OpenAPI.operationId(Work.transitionItem, "transitionItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.transitionItem, "dashboardTransitionItem");
@@TypeSpec.OpenAPI.operationId(Work.assignItem, "assignItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.assignItem, "dashboardAssignItem");
@@TypeSpec.OpenAPI.operationId(Work.listTimeline, "listTimeline");
@@TypeSpec.OpenAPI.operationId(DashboardWork.listTimeline, "dashboardListTimeline");
@@TypeSpec.OpenAPI.operationId(Work.appendNote, "appendNote");
@@TypeSpec.OpenAPI.operationId(DashboardWork.appendNote, "dashboardAppendNote");
@@TypeSpec.OpenAPI.operationId(Work.askItem, "askItem");
@@TypeSpec.OpenAPI.operationId(DashboardWork.askItem, "dashboardAskItem");
@@TypeSpec.OpenAPI.operationId(Work.answerItemQuestion, "answerItemQuestion");
@@TypeSpec.OpenAPI.operationId(DashboardWork.answerItemQuestion, "dashboardAnswerItemQuestion");
@@TypeSpec.OpenAPI.operationId(Work.withdrawItemQuestion, "withdrawItemQuestion");
@@TypeSpec.OpenAPI.operationId(DashboardWork.withdrawItemQuestion, "dashboardWithdrawItemQuestion");
@@TypeSpec.OpenAPI.operationId(Work.getBrief, "getBrief");
@@TypeSpec.OpenAPI.operationId(DashboardWork.getBrief, "dashboardGetBrief");
@@TypeSpec.OpenAPI.operationId(Work.addReference, "addReference");
@@TypeSpec.OpenAPI.operationId(DashboardWork.addReference, "dashboardAddReference");
@@TypeSpec.OpenAPI.operationId(Work.removeReference, "removeReference");
@@TypeSpec.OpenAPI.operationId(DashboardWork.removeReference, "dashboardRemoveReference");
@@TypeSpec.OpenAPI.operationId(Work.searchReferenceTargets, "searchReferenceTargets");
@@TypeSpec.OpenAPI.operationId(DashboardWork.searchReferenceTargets, "dashboardSearchReferenceTargets");
@@TypeSpec.OpenAPI.operationId(Work.getDecisionQueue, "getDecisionQueue");
@@TypeSpec.OpenAPI.operationId(DashboardWork.getDecisionQueue, "dashboardGetDecisionQueue");
@@TypeSpec.OpenAPI.operationId(Work.decide, "decide");
@@TypeSpec.OpenAPI.operationId(DashboardWork.decide, "dashboardDecide");
@@TypeSpec.OpenAPI.operationId(DashboardWork.workEvents, "dashboardWorkEvents");

@@TypeSpec.OpenAPI.operationId(Work.postInbox, "postInbox");
@@TypeSpec.OpenAPI.operationId(DashboardWork.postInbox, "dashboardPostInbox");
@@TypeSpec.OpenAPI.operationId(Work.getThread, "getThread");
@@TypeSpec.OpenAPI.operationId(DashboardWork.getThread, "dashboardGetThread");
@@TypeSpec.OpenAPI.operationId(Work.listThreads, "listThreads");
@@TypeSpec.OpenAPI.operationId(DashboardWork.listThreads, "dashboardListThreads");
@@TypeSpec.OpenAPI.operationId(Work.archiveThreads, "archiveThreads");
@@TypeSpec.OpenAPI.operationId(DashboardWork.archiveThreads, "dashboardArchiveThreads");
@@TypeSpec.OpenAPI.operationId(Work.deleteThreads, "deleteThreads");
@@TypeSpec.OpenAPI.operationId(DashboardWork.deleteThreads, "dashboardDeleteThreads");
@@TypeSpec.OpenAPI.operationId(Work.withdrawQuestion, "withdrawQuestion");
@@TypeSpec.OpenAPI.operationId(DashboardWork.withdrawQuestion, "dashboardWithdrawQuestion");
@@TypeSpec.OpenAPI.operationId(Work.markThreadRead, "markThreadRead");
@@TypeSpec.OpenAPI.operationId(DashboardWork.markThreadRead, "dashboardMarkThreadRead");
