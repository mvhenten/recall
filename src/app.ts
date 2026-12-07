import { waitUntil } from "cloudflare:workers";
import { z } from "zod";
import openapi from "../typespec/generated/openapi.json";
import {
  AddProjectItemsRequestSchema,
  ArtifactCommentCreateSchema,
  ArtifactCommentStatusChangeSchema,
  ArtifactCommentStatusSchema,
  ArtifactReplyCreateSchema,
  AskInputSchema,
  AssignItemRequestSchema,
  BlockSchema,
  ColumnCreateSchema,
  ColumnOrderSchema,
  ColumnRenameSchema,
  ColumnVisibilitySchema,
  CreateItemRequestSchema,
  CreateProjectRequestSchema,
  DecideInputSchema,
  DropSchema,
  EpicPatchSchema,
  ItemLevelSchema,
  ItemPlacementSchema,
  MeetSchema,
  NoteCreateSchema,
  NoteKindSchema,
  ProjectSchema,
  ProjectStateSchema,
  ReferenceAddSchema,
  ReferenceTypeSchema,
  StoryPatchSchema,
  TaskCreateSchema,
  TaskPatchSchema,
  ThreadArchiveSchema,
  ThreadDeleteSchema,
  ThreadReadContextSchema,
  TimelineEntryKindSchema,
  TimelinePageSchema,
  UnblockSchema,
  WorkWriteContextSchema,
} from "../typespec/generated/schemas";
import { EMAIL_ONLY, emailOf } from "./access";
import {
  type ArtifactChrome,
  type ArtifactRefusal,
  type Audience,
  artifactNotice,
  documentPage,
  editorPage,
  editorScript,
  FILES_VIEW,
  filesPage,
  playerPage,
  playerScript,
  RAW_VIEW,
  RENDER_CEILING_BYTES,
  rawDocumentPage,
  type ShareRefusal,
  shareNotice,
} from "./artifact-page";
import {
  type ArtifactFile,
  type ArtifactListInput,
  type ArtifactRecord,
  type ArtifactVersionRecord,
  type ArtifactView,
  askedPath,
  contentTypeFor,
  deleteKeys,
  deleteRevision,
  fileKey,
  headArtifactFile,
  MAX_ARTIFACT_BYTES,
  MAX_FILE_BYTES,
  type Manifest,
  parseArtifactList,
  parseFilePath,
  parseManifest,
  RAW_INLINE_BYTES,
  type ReadPermission,
  readArtifactFile,
  sharesPath,
} from "./artifacts";
import { type BoardAddress, type BoardPost, type BoardTaker, parseV2Post } from "./board";
import { type Chunk, chunkTurnsCarrying, closeChunks } from "./chunks";
import { type AccountDb, accountStoreOf, type TenantDb } from "./db";
import {
  type Caller,
  connectorDevice,
  DEVICE_CODE_TTL_MS,
  type DeviceCodeLimits,
  decideDeviceCode,
  deviceForToken,
  emailForUser,
  formatUserCode,
  hasDevice,
  listDevices,
  POLL_INTERVAL_S,
  parseUserCode,
  pendingDeviceCode,
  pollDeviceCode,
  randomToken,
  revokeDevice,
  sameSecret,
  startDeviceCode,
  TOKEN_PATTERN,
  userForEmail,
} from "./device";
import { CSRF_HEADER, EDIT_VIEW, type EditorPlan } from "./editor-plan";
import {
  boundedText,
  INBOX_BODY_BYTES,
  type InboxChange,
  type InboxMessage,
  type InboxPage,
  type InboxResult,
  parseInboxThread,
  parseQuery,
  parseThreadBatch,
  ThreadListQuerySchema,
} from "./inbox";
import { ARTIFACT_SORTS, HISTORY_SORTS, MAX_SEARCH_MATCHES, MEMORY_SORTS, sortInForce } from "./listing";
import {
  DEVICE_HEADER,
  MAX_BODY_BYTES,
  type Mailbox,
  ORDERS_HEADER,
  type Outcome,
  type Sender,
  type SendInput,
  SOCKET_PROTOCOL_HEADER,
} from "./mailbox";
import { render } from "./markdown";
import {
  authenticatedTools,
  MCP_PATH,
  mcpEndpoint,
  mcpRefusal,
  type RunTool,
  type ToolCall,
  type ToolResult,
  waitInbox,
} from "./mcp";
import {
  DAY_MS,
  DEFAULT_MIN_SCORE,
  dayWindow,
  type Embedder,
  FRESH_WINDOW_MS,
  fail,
  type HistoryInput,
  type InjectInput,
  isInteger,
  isRecord,
  MAIN_FILE,
  type MemoryHit,
  type MemoryType,
  type Parsed,
  type PastSession,
  parseHistory,
  parseName,
  parseRecordCursor,
  parseRecordWindow,
  parseSessionId,
  parseSessionSearch,
  parseTranscriptFile,
  type SaveInput,
  type SearchInput,
  type SearchResults,
  type SessionHit,
  type StatsWindows,
  sessionHandle,
  USAGE_CHART_DAYS,
  USAGE_EPOCH,
  USAGE_MONTH_DAYS,
  USAGE_WEEK_DAYS,
  usageDay,
  type Verify,
} from "./model";
import { boundaryOf, readMultipart } from "./multipart";
import {
  AUTHORIZATION_SERVER_PATH,
  AUTHORIZE_PATH,
  type AuthorizeAsk,
  askRefusal,
  authorizationServerMetadata,
  CONNECTOR_ORIGINS,
  CONSENT_PATH,
  clientFor,
  consumeAuthorization,
  grantCode,
  OPENAPI_PATH,
  PROTECTED_RESOURCE_PATH,
  partiesOf,
  pendingAuthorization,
  protectedResourceMetadata,
  REGISTER_PATH,
  readAuthorizeAsk,
  readRegistration,
  redeemCode,
  redirectBack,
  redirectFor,
  refreshGrant,
  registerClient,
  registrationResponse,
  resourceMetadataUrl,
  signInForAccessToken,
  signInLive,
  startAuthorization,
  TOKEN_PATH,
  tokenResponse,
} from "./oauth";
import {
  APP_CSP,
  ARTIFACT_CSP,
  artifactPage,
  CONNECT_CSRF_COOKIE,
  CSRF_COOKIE,
  confirmPage,
  enterCodePage,
  grantPage,
  messagePage,
  readCookie,
  sizeText,
  viewCsp,
} from "./page";
import { dot, ftsQuery, quantize, rankByScope, reciprocalRankFusion, type Scored } from "./rank";
import {
  MAX_RECORDS_BYTES,
  MAX_RECORDS_PER_APPEND,
  putRecords,
  type RecordedFile,
  readRecordAppend,
  readRecords,
  readRecordsBetween,
  readRecordWindow,
  recordedTranscript,
  recordFiles,
  recordSpansSince,
  recordsAgree,
  recordsEnd,
  recordsFault,
  recordsReach,
} from "./records";
import {
  ARTIFACT_PREFIX,
  artifactBase,
  EDITOR_SEGMENT,
  FILE_SEGMENT,
  hashShareToken,
  MAX_EMAIL_SHARES,
  MAX_SHARE_DAYS,
  newShareId,
  newShareToken,
  PLAYER_SEGMENT,
  parseShareAddress,
  SHARE_EMAIL_PREFIX,
  SHARE_LINK_PREFIX,
  SHARE_WINDOW_MS,
  type ShareMode,
  type ShareRecord,
  type ShareView,
} from "./shares";
import {
  encodePath,
  isSignedToken,
  readUploadToken,
  readViewToken,
  signUploadToken,
  signViewToken,
  UPLOAD_TTL_MS,
  VIEW_PREFIX,
  VIEW_TTL_MS,
  type ViewClaims,
  viewAddress,
} from "./site-tokens";
import {
  type ArtifactCounts,
  type ArtifactInvite,
  type ArtifactReads,
  type ArtifactStore,
  accountReadableElsewhere,
  archiveThreads,
  artifactCursorDirection,
  artifactShareList,
  askItem,
  type ChunkCandidate,
  type Cursor,
  chunkExcerpts,
  chunkMatches,
  chunkReach,
  chunkVectors,
  claimArtifactName,
  claimBoardMessages,
  commitRecords,
  countedFiles,
  createEmailShare,
  createLinkShare,
  createWebhook,
  type DeliveryAttempt,
  decideInboxQuestion,
  decodeCursor,
  deleteDeadEmailShare,
  deleteExpiredShare,
  deleteMemory,
  deleteThreads,
  deleteWebhook,
  deliveryOf,
  describeMemories,
  describeSessions,
  dropPeek,
  endSession,
  extendShare,
  findSession,
  findSessionRow,
  getMemory,
  historyCursorDirection,
  type InboxWorkWrite,
  type IndexedChunk,
  inboxMessageOf,
  inboxThread,
  labelTargets,
  listBoard,
  listDeliveries,
  listInboxThreads,
  listInvites,
  listMemories,
  listPeeks,
  listSessionHistory,
  listSessionHistoryIds,
  listSessions,
  listWebhookEvents,
  listWebhooks,
  liveSessionDevice,
  liveTally,
  MAX_INVITES,
  markInboxRead,
  markThreadRead,
  memoryCounts,
  memoryCursorDirection,
  nameSession,
  openChunks,
  type PendingDeletion,
  pendingWorkDeliveries,
  postBoardMessage,
  postInbox,
  purgeInbox,
  putSession,
  type QuestionScope,
  type ReviewOutcome,
  type ReviewTarget,
  type RevokeScope,
  readInsights,
  readLabels,
  readPeek,
  readSessionUsage,
  readStats,
  readsOwnersArtifact,
  readUsage,
  recall,
  recordDelivery,
  recordReach,
  recordShareUse,
  recordUsage,
  releaseArtifactName,
  releaseInvites,
  replaceLinkShare,
  requestPeek,
  resolveArtifact,
  resolveReadable,
  revokeInvite,
  revokeShares,
  saveMemory,
  searchSessionHistory,
  sessionHistoryFilters,
  sessionOnDevice,
  sessionOnRecord,
  sessionSpend,
  shareById,
  shareByToken,
  shareCount,
  shareCountsFor,
  sharesFor,
  tagsOfMemories,
  textCandidates,
  unreadInbox,
  usageRepos,
  vectorCandidates,
  viewShare,
  withdrawInboxQuestion,
  writeInvite,
  writeLabels,
  writePeek,
} from "./store";
import type { Tenant } from "./tenant";
import {
  deviceDigest,
  editedMemory,
  matchRepo,
  parseEditArgs,
  parseListArgs,
  parseNameArgs,
  parsePeekArgs,
  parseSaveArgs,
  parseSearchArgs,
  parseSendArgs,
  parseSessionUsageArgs,
  parseUsageArgs,
  readBackPeek,
  renderMemory,
  resolveTarget,
  reusablePeek,
  SEARCH_LIMIT,
  type SendTarget,
  type SessionUsageReport,
  sessionDigest,
  sessionUsageReport,
  TOOLS,
  toolArguments,
  type UsageReport,
  usageReport,
} from "./tools";
import { followedRecords, type RecordReach, TRANSCRIPT_STEP_BYTES, type TranscriptPlan } from "./transcript-plan";
import { agentName, readTurns } from "./turns";
import {
  deviceView,
  injectedMemoryView,
  insightsView,
  labelBookView,
  liveView,
  memoryCountsView,
  memoryView,
  parseAppendRecords,
  parseInjectMemories,
  parseMemoryList,
  parseMemoryName,
  parseSaveMemory,
  parseSearchMemories,
  parseSessionSync,
  parseUsageDelta,
  parseV2Send,
  parseWriteLabel,
  parseWriteLabels,
  parseWritePeek,
  pastSessionView,
  peekView,
  searchResultsView,
  sendInputOf,
  sessionHitView,
  sessionView,
  statsView,
  type V2Device,
  type V2Peek,
  type V2RecordsAccepted,
  type V2RecordsConflict,
  type V2Session,
} from "./v2";
import {
  newWebhookSecret,
  parseWebhookCreate,
  sendDelivery,
  type WebhookDelivery,
  type WebhookTarget,
} from "./webhooks";
import {
  addReference,
  appendNote,
  assignItem,
  buildBrief,
  createItem,
  editBoardColumns,
  listBoardColumns,
  listTimeline,
  patchItem,
  placeItem,
  removeReference,
  transitionItem,
} from "./work";
import { readDecisionQueue, viewDecision } from "./work-decisions";
import { archiveProject, createProject, editProjectItems, listProjects } from "./work-projects";
import { getItem, itemQuestions, listItems } from "./work-reads";
import { searchReferenceTargets } from "./work-reference-targets";

const itemPatchSchema = z.discriminatedUnion("kind", [TaskPatchSchema, StoryPatchSchema, EpicPatchSchema]);
const itemTransitionSchema = z.discriminatedUnion("to", [BlockSchema, UnblockSchema, MeetSchema, DropSchema]);

const itemListQuery = z.object({
  kind: ItemLevelSchema.optional(),
  q: z.string().max(2000).optional(),
  parent: TaskCreateSchema.shape.parentItemId.optional(),
  state: z.enum(["Open", "Blocked", "DoneMet", "DoneDropped"]).optional(),
  stalled: z.stringbool({ truthy: ["true"], falsy: ["false"], case: "sensitive" }).optional(),
  questions: z.stringbool({ truthy: ["true"], falsy: ["false"], case: "sensitive" }).optional(),
  project: ProjectSchema.shape.projectId.optional(),
  cursor: z.string().max(2048).optional(),
});

// How a surface reads the address off a board post. The two differ only there.
type PostReader = (input: unknown, userId: string) => Parsed<BoardPost>;

// What a request below the device token knows about artifacts: the addresses they answer on, the
// bytes behind them, and whether this deployment shares any at all. The artifact hostname is the
// Worker's to answer, so no assertion is proved below this.
export interface ArtifactSurface {
  hostname: string;
  bucket: R2Bucket;
  // Where an artifact page's footer points. The artifact hostname answers artifacts and nothing
  // else, so the dashboard is a second host and this is the only place its address is known.
  dashboard: string;
  sharing: boolean;
  // The Worker secret that signs view and upload tokens.
  siteKey: string;
}

export interface ArtifactHost extends Omit<ArtifactSurface, "sharing"> {
  verify: Verify;
  // One binding gates both share modes. `verify` is bound to the email share application's
  // audience and no other, so an assertion minted for the host's own application opens no share;
  // the link lane mints no assertion at all and its credential is the token in the address.
  sharing: { verify: Verify } | null;
}

// The connector, which every deployment serves: the endpoint, the two discovery documents and the
// OAuth flow behind them. `verify` is bound to the Access application fronting the one address of
// it a person signs in at: a connector's tokens are minted for the account that email names, and
// nothing else here proves an identity.
export interface McpHost {
  verify: Verify;
}

export interface Deps {
  verify: Verify;
  // The dashboard app's built files, bound as `ASSETS` once the app is built; null serves no app.
  dashboardAssets: Fetcher | null;
  artifactHost: ArtifactHost | null;
  mcpHost: McpHost;
  deviceCodeLimits: DeviceCodeLimits;
  embedder: Embedder;
  now: () => number;
}

// What the tenant half is built with, which is the whole of what it depends on: nothing below the
// device token proves an assertion, mints a device code or serves the connector's own endpoint.
export interface TenantDeps {
  embedder: Embedder;
  artifacts: ArtifactSurface | null;
  now: () => number;
  waitUntil: (promise: Promise<unknown>) => void;
}

// The Worker's bindings. `DB` is D1, which holds what a request reads before it knows whose
// request it is: the invitations, the device codes and the devices.
export interface AppEnv {
  DB: D1Database;
  TENANT: DurableObjectNamespace<Tenant>;
  MAILBOX: DurableObjectNamespace<Mailbox>;
  TRANSCRIPTS: R2Bucket;
}

// The same bindings with the account store open on D1. It is opened once a request rather than
// once a read, and its type is what keeps a tenant query from ever being handed this one.
interface WorkerEnv extends Omit<AppEnv, "DB"> {
  DB: AccountDb;
}

const workerEnv = (env: AppEnv): WorkerEnv => ({ ...env, DB: accountStoreOf(env.DB) });

// What the tenant half reads. `DB` is this account's own store and nobody else's; `ACCOUNT` is the
// account store, which holds the rows a request reads before it knows whose it is — the
// invitations, the devices, the claim on an artifact name and the shares on it. The copy that
// brings the memories across is the one reader of this one that touches a tenant's own rows.
export interface TenantEnv {
  DB: TenantDb;
  ACCOUNT: AccountDb;
  MAILBOX: DurableObjectNamespace<Mailbox>;
  TRANSCRIPTS: R2Bucket;
}

// What crosses to a tenant object on every call. The clock is the one the Worker read, so one
// request is one moment however many handlers read it; the embedder is handed over because the
// deployment's model is the Worker's to name, and the artifact surface for the same reason.
export interface TenantCall {
  now: number;
  embed(texts: string[]): Promise<Float32Array[]>;
  artifacts: { hostname: string; dashboard: string; sharing: boolean } | null;
}

export interface App {
  fetch(request: Request, env: AppEnv): Promise<Response>;
}

export interface TenantApi {
  api(request: Request, env: TenantEnv, caller: Caller): Promise<Response>;
  tool(made: ToolCall, env: TenantEnv, caller: Caller, origin: string): Promise<ToolResult>;
}

// How a write treats a name that already holds an artifact. `own` replaces only the caller's own
// artifact of the same type and keeps its permissions and shares; a null title or description
// keeps the one the artifact holds.
type PublishMode =
  | { kind: "create" }
  | { kind: "replace" }
  | { kind: "own"; title: string | null; description: string | null };

// The artifacts collection, which the Worker answers for itself. Its rows are a tenant's and

// reach it through `ArtifactStore`, which is a handful of calls into that account's object; its
// bytes are R2's and never leave the Worker, because a publish routed through the object would
// carry sixty-four megabytes Worker to object to storage and a file read would carry them back
// the same way. The Worker is also the only half that can hold two tenants at once, which
// resolving a name on the artifact hostname needs.
// One HTML page or one markdown document from the connector, which holds no shell to send files.
export interface ContentPublish {
  name: string;
  type: "site" | "document";
  bytes: Uint8Array;
  title: string | null;
  description: string | null;
  sessionId: string | null;
}

export interface AccountApi {
  publishContent(account: AccountDb, store: ArtifactStore, caller: Caller, input: ContentPublish): Promise<Response>;
  publishTicket(caller: Caller, name: string, sessionId: string | null, origin: string): Promise<Response>;
  publishUpload(
    request: Request,
    url: URL,
    account: AccountDb,
    store: ArtifactStore,
    caller: Caller,
    name: string,
    sessionId: string | null,
  ): Promise<Response>;
  unpublishOwn(account: AccountDb, store: ArtifactStore, caller: Caller, name: string): Promise<Response>;
  listArtifacts(account: AccountDb, store: ArtifactStore, caller: Caller, params: URLSearchParams): Promise<Response>;
  setArtifactRead(
    account: AccountDb,
    store: ArtifactStore,
    caller: Caller,
    name: string,
    read: ReadPermission,
  ): Promise<Response>;

  artifacts(
    request: Request,
    url: URL,
    account: AccountDb,
    store: ArtifactStore,
    caller: Caller,
    rawName: string | undefined,
    rest: readonly string[],
  ): Promise<Response>;
}

type Refusal = (status: number, title: string, text: string) => Response;

const json = (body: unknown, status = 200, headers?: HeadersInit): Response => Response.json(body, { status, headers });
const error = (status: number, message: string): Response => json({ error: message }, status);

const readJson = (request: Request): Promise<unknown> => request.json().catch(() => null);

const embeddingText = (name: string, description: string, body: string): string => `${name}\n${description}\n\n${body}`;

// Whether this is the first thing the session's own file ever commits over an index that already
// holds chunks of it. `commitRecords` writes the mark and the chunks in one transaction, so a
// session the record path alone indexed can hold neither without the other: a file still waiting at
// ordinal 0 with chunks on record means the prose was indexed by the path that came before. The
// commit below reads that file from ordinal 0 and indexes every word of it again, so those chunks
// are dropped under the ones replacing them rather than left beneath them — the difference between
// a session answering a search once and answering it twice.
const takesOver = (marked: number, chunks: number): boolean => marked === 0 && chunks > 0;

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

const GRANT_ERRORS = {
  invalid_grant: "the device code is unknown or already used; run recall login again",
  expired_token: "the device code expired; run recall login again",
  slow_down: "polling too fast; wait the interval plus five seconds",
  authorization_pending: "waiting for approval in the browser",
  access_denied: "the sign-in was denied in the browser",
} as const;

// A message typed into the dashboard comes from a person at a browser and from no device at all,
// so it says so rather than borrowing one: its host and its device id both read `dashboard`, and
// the name it carries is the Access email that signed in. Device ids are UUIDs, so no device of
// the account can be mistaken for the sender of something it did not send.
export const DASHBOARD_DEVICE = "dashboard";

// Where the app calls the API: `/v2` under the dashboard's own Access application, so the edge
// checks the sign-in on every call and a session revoked there is refused here too.
const DASHBOARD_API_PATH = "/api";

// The meta tag the app reads its request token from.
const CSRF_META = "recall-csrf";

// The operations the dashboard app calls, and the only ones its sign-in opens. Host ingestion,
// device revocation, webhooks and the rest stay with a device or connector token.
const DASHBOARD_OPERATIONS: readonly RegExp[] = [
  /^GET \/v2\/(me|devices|sessions|board|memories|stats|stats\/memories|insights|labels|artifacts|history\/sessions|history\/filters)$/,
  /^GET \/v2\/sessions\/[^/]+(\/(usage|manifest|reach|transcript))?$/,
  /^GET \/v2\/memories\/[^/]+$/,
  /^GET \/v2\/artifacts\/[^/]+(\/shares)?$/,
  /^GET \/v2\/work\/events$/,
  /^GET \/v2\/work\/items(\/[^/]+)?$/,
  /^(GET|POST) \/v2\/work\/columns$/,
  /^PUT \/v2\/work\/(columns\/(order|[^/]+\/(name|hidden))|items\/[^/]+\/column)$/,
  /^PUT \/v2\/work\/items\/[^/]+\/questions\/\d+\/answer$/,
  /^POST \/v2\/work\/items\/[^/]+\/questions\/\d+\/withdraw$/,
  /^GET \/v2\/inbox\/(\d+|threads)$/,
  /^POST \/v2\/inbox(\/(archive|delete)|\/\d+\/(withdraw|read))?$/,
  /^PUT \/v2\/inbox\/\d+\/decision$/,
  /^GET \/v2\/work\/decisions$/,
  /^GET \/v2\/work\/projects$/,
  /^GET \/v2\/work\/reference-targets$/,
  /^POST \/v2\/work\/projects(\/[^/]+\/(archive|items))?$/,
  /^DELETE \/v2\/work\/projects\/[^/]+\/items\/[^/]+$/,
  /^GET \/v2\/work\/items\/[^/]+\/(timeline|brief)$/,
  /^POST \/v2\/(messages|board|memories\/search)$/,
  /^POST \/v2\/artifacts\/[^/]+\/shares$/,
  /^POST \/v2\/work\/items(\/[^/]+\/(transitions|notes|questions|references))?$/,
  /^PATCH \/v2\/work\/items\/[^/]+$/,
  /^DELETE \/v2\/work\/items\/[^/]+\/references\/[^/]+$/,
  /^PUT \/v2\/work\/items\/[^/]+\/assignment$/,
  /^PUT \/v2\/labels$/,
  /^(PATCH|DELETE) \/v2\/artifacts\/[^/]+\/shares\/[^/]+$/,
  /^DELETE \/v2\/artifacts\/[^/]+\/shares$/,
];

// How many board messages one page of the listing holds, for the dashboard and `recall board`
// alike. The window is a week, so a board a fleet actually works from fits in one or two.
const BOARD_PAGE = 50;

// The largest set of chunks one embedding call carries.
const EMBED_BATCH = 96;

// How much of a transcript's head is read for the name the harness gave the session. The harness
// writes it among the first entries.
export const HEAD_BYTES = 8_192;

// How many chunks the full-text pass returns, and how many of the newest the vector pass scores
// beside them. The two together are every chunk one search reads, so a search costs the same on
// an archive of a thousand chunks and on one of a million.
const CHUNK_MATCHES = 100;
export const CHUNK_RECENT = 500;

// How many revisions one unpublish request deletes, and how many between journal writes. Each
// revision costs an R2 list and a delete, which keeps one request well inside its subrequests.
const UNPUBLISH_REVISIONS = 200;
const UNPUBLISH_BATCH = 25;

// The largest manifest a publish may send: a title, a description, two permissions and 200 files,
// each a path of up to 512 UTF-8 bytes that JSON escaping can double, a media type of up to 255
// characters and a byte count. A body past this is not a manifest.
const MANIFEST_BYTES = 512 * 1024;

const MAX_INT32 = 2_147_483_647;
const DEFAULT_REVIEW_PAGE = 20;
const MAX_REVIEW_PAGE = 50;
const MAX_REVIEW_CURSOR = 2_048;

const viewOf = (host: ArtifactSurface, record: ArtifactRecord, shares: number): ArtifactView => ({
  name: record.name,
  url: `https://${host.hostname}${artifactBase(record.name)}`,
  type: record.type,
  title: record.title,
  description: record.description,
  read: record.read,
  write: record.write,
  fileCount: record.fileCount,
  bytes: record.bytes,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  lastWriter: record.lastWriter,
  artifactId: record.artifactId,
  artifactVersion: record.rev,
  shareCount: shares,
});

// A version with a download address per file, minted for the reader asking. The address carries a
// view token pinned to this revision, so the bytes it answers stay the ones listed.
const versionViewOf = async (
  host: ArtifactSurface,
  ownerUserId: string,
  readerUserId: string,
  version: ArtifactVersionRecord,
  now: number,
) => {
  const token = await signViewToken(host.siteKey, {
    ownerUserId,
    name: version.name,
    rev: version.rev,
    expiresAt: now + VIEW_TTL_MS,
    lane: { kind: "account", userId: readerUserId },
  });
  return {
    name: version.name,
    artifactVersion: version.rev,
    type: version.type,
    files: version.files.map((file) => ({ ...file, url: viewAddress(host.hostname, token, file.path) })),
    bytes: version.bytes,
    lastWriter: version.lastWriter,
    createdAt: version.createdAt,
  };
};

const inviteViewOf = (invite: ArtifactInvite): ArtifactInvite => ({
  artifactInviteId: invite.artifactInviteId,
  name: invite.name,
  address: invite.address,
  createdAt: invite.createdAt,
  expiresAt: invite.expiresAt,
});

// An artifact the read resolver found, and whether the account read permission is the only grant.
interface Granted {
  record: ArtifactRecord;
  accountOnly: boolean;
}

const reviewAnswer = <T>(outcome: ReviewOutcome<T>, status = 200): Response =>
  outcome.ok ? json(outcome.value, status) : json({ error: outcome.error }, outcome.status);

const logFailure = (failure: unknown, context: Record<string, string>): void => {
  console.error(
    JSON.stringify({
      error: failure instanceof Error ? failure.message : String(failure),
      ...context,
      stack: failure instanceof Error ? failure.stack : "",
    }),
  );
};

// What crosses to a page and to the CLI. A link share carries no address field, so neither can
// print one for it by accident, and the token's hash never leaves storage.
const shareViewOf = (share: ShareRecord): ShareView =>
  share.mode === "link"
    ? {
        mode: "link",
        shareId: share.shareId,
        name: share.name,
        createdAt: share.createdAt,
        expiresAt: share.expiresAt,
        lastUsedAt: share.lastUsedAt,
        uses: share.uses,
      }
    : {
        mode: "email",
        shareId: share.shareId,
        name: share.name,
        address: share.subject,
        createdAt: share.createdAt,
        expiresAt: share.expiresAt,
        lastUsedAt: share.lastUsedAt,
        uses: share.uses,
      };

const jsonOrNull = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const momentOf = (at: number): string => `${new Date(at).toISOString().slice(0, 16)}Z`;

// What the file route answers for a ranged read. R2 computed the slice, so the header is read back
// off the object rather than off the request.
const contentRangeOf = (range: R2Range | undefined, size: number): string => {
  if (range === undefined) return `bytes 0-${Math.max(size - 1, 0)}/${size}`;
  const suffix = "suffix" in range ? range.suffix : 0;
  const offset = "offset" in range && range.offset !== undefined ? range.offset : size - suffix;
  const length = "length" in range && range.length !== undefined ? range.length : size - offset;
  return `bytes ${offset}-${offset + length - 1}/${size}`;
};

const decodeSegment = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

// A file path as an address carries it, each segment percent-encoded.
const decodePath = (path: string): string | null => {
  const segments = path.split("/").map(decodeSegment);
  return segments.every((segment) => segment !== null) ? segments.join("/") : null;
};

const mailboxFor = (env: { MAILBOX: DurableObjectNamespace<Mailbox> }, userId: string): DurableObjectStub<Mailbox> =>
  env.MAILBOX.get(env.MAILBOX.idFromName(userId));

// One file of one artifact, streamed. The request's own headers are handed to R2, so the slice is
// R2's to compute and a seek in a long track never waits for the bytes before it. The manifest
// names the content type, and a path the manifest does not name is a 404 whoever asks.
// A file carries the policy a site's page does, because a document may hold HTML or SVG of its
// publisher's and an address under a name is navigated to as readily as the name itself.
// `sandbox` binds the document a navigation makes, and a subresource the player or a rendered
// document asks for is fetched under the asking page's policy, so a track still plays and a
// range still answers.
const artifactFile = async (
  request: Request,
  bucket: R2Bucket,
  record: ArtifactRecord,
  path: string,
  lost: () => Response,
  overrides: Record<string, string> = {},
): Promise<Response> => {
  const asked = parseFilePath(path);
  if (!asked.ok) return lost();
  const entry = record.files.find((file) => file.path === asked.value);
  if (entry === undefined) return lost();
  const object = await bucket.get(fileKey(record.ownerUserId, record.name, record.rev, entry.path), {
    range: request.headers,
    onlyIf: request.headers,
  });
  if (object === null) return lost();
  const headers: Record<string, string> = {
    "content-type": entry.contentType,
    "cache-control": "private, no-cache",
    "content-security-policy": ARTIFACT_CSP,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "accept-ranges": "bytes",
    ...overrides,
  };
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  if (!request.headers.has("range")) return new Response(object.body, { headers });
  return new Response(object.body, {
    status: 206,
    headers: { ...headers, "content-range": contentRangeOf(object.range, object.size) },
  });
};

const tenantOf = (env: Pick<AppEnv, "TENANT">, userId: string): DurableObjectStub<Tenant> =>
  env.TENANT.get(env.TENANT.idFromName(userId));

// The artifact rows of whichever account a call names, which is the one reader that holds two
// tenants at once: an account-readable name resolves to its owner in the account store and is
// then read out of the owner's object. Nothing here passes a row of one account to another; the
// user id on every call is the object the call goes to.
const artifactStoreFor = (env: Pick<AppEnv, "TENANT">): ArtifactStore => ({
  artifact: (userId, name) => tenantOf(env, userId).artifact(userId, name),
  artifactPage: (userId, input, cursor) => tenantOf(env, userId).artifactPage(userId, input, cursor),
  artifactMatches: (userId, type, sessionId, match, limit) =>
    tenantOf(env, userId).artifactMatches(userId, type, sessionId, match, limit),
  artifactTally: (userId) => tenantOf(env, userId).artifactTally(userId),
  claimArtifactRevision: (userId, name) => tenantOf(env, userId).claimArtifactRevision(userId, name),
  createArtifact: (commit) => tenantOf(env, commit.userId).createArtifact(commit),
  replaceArtifact: (commit, from) => tenantOf(env, commit.userId).replaceArtifact(commit, from),

  beginUnpublish: (userId, name, artifactId, rev, at) =>
    tenantOf(env, userId).beginUnpublish(userId, name, artifactId, rev, at),
  pendingDeletion: (userId, name) => tenantOf(env, userId).pendingDeletion(userId, name),
  markReleased: (userId, artifactId) => tenantOf(env, userId).markReleased(userId, artifactId),
  retainRevisions: (userId, artifactId, revs) => tenantOf(env, userId).retainRevisions(userId, artifactId, revs),
  finishDeletion: (userId, artifactId) => tenantOf(env, userId).finishDeletion(userId, artifactId),
  adoptArtifacts: (userId) => tenantOf(env, userId).adoptArtifacts(userId),
  artifactVersions: (target) => tenantOf(env, target.userId).artifactVersions(target),
  artifactVersion: (target, rev) => tenantOf(env, target.userId).artifactVersion(target, rev),
  postComment: (input) => tenantOf(env, input.userId).postComment(input),
  postReply: (input) => tenantOf(env, input.userId).postReply(input),
  setCommentStatus: (input) => tenantOf(env, input.userId).setCommentStatus(input),
  commentPage: (input) => tenantOf(env, input.userId).commentPage(input),
  replyPage: (input) => tenantOf(env, input.userId).replyPage(input),
});

// One window of a file, streamed as the bytes of the file it accounts for. The window is two
// ordinals and no byte range: a record is a line of the file verbatim, redaction leaves it at
// another length than the host read, and where it sits in the file on disk is something the
// archive never knew. The objects covering the window have to tile it exactly; where they do not,
// this says the archive holds no such run rather than answering short of it.
//
// It is answered in the Worker because it reads the archive and nothing else, and the key is built
// from the user the Access assertion resolved to, so a caller reaches nothing outside its own
// prefix. A reader scrolling a long transcript sends thousands of these, and routing each through
// the tenant object would buy nothing it does not already have.
const transcriptRecords = async (
  url: URL,
  bucket: R2Bucket,
  userId: string,
  rawSessionId: string,
): Promise<Response> => {
  const session = parseSessionId(decodeSegment(rawSessionId) ?? "");
  if (!session.ok) return error(400, session.error);
  const file = parseTranscriptFile(url.searchParams.get("file"));
  if (!file.ok) return error(400, file.error);
  const window = parseRecordWindow(url.searchParams.get("records"));
  if (!window.ok) return error(400, window.error);
  const { from, through } = window.value;
  const records = await readRecordWindow(bucket, userId, session.value, file.value, from, through);
  if (records === null) {
    return error(404, `the archive holds no unbroken run of ${file.value} from ${from} to ${through}`);
  }
  return new Response(records, {
    headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" },
  });
};

// One attempt at one delivery, and its outcome in the log the redeliver route reads.
const attemptDelivery = async (
  env: TenantEnv,
  userId: string,
  target: WebhookTarget,
  delivery: Omit<DeliveryAttempt, "webhookId" | "responseCode" | "attemptedAt">,
  now: number,
): Promise<WebhookDelivery | null> => {
  const recorded = await recordDelivery(env.DB, userId, {
    ...delivery,
    webhookId: target.id,
    responseCode: await sendDelivery(target, delivery.id, delivery.body, now),
    attemptedAt: now,
  });
  if (recorded === null) return null;
  await publishInboxChange(env, userId, recorded.change);
  return recorded.delivery;
};

const publishInboxChange = async (env: TenantEnv, userId: string, change: InboxChange | undefined): Promise<void> => {
  if (change) await mailboxFor(env, userId).publishWorkChanged(change);
};

// A recorded work event, told to the open dashboards and sent to every webhook that takes it.
export const announceWorkChange = async (
  env: TenantEnv,
  userId: string,
  change: InboxChange,
  now: number,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<void> => {
  await publishInboxChange(env, userId, change);
  const pending = pendingWorkDeliveries(env.DB, userId, change.seq);
  if (pending.length === 0) return;
  waitUntil(
    Promise.all(
      pending.map(({ target, delivery: { id, event, body, createdAt } }) =>
        attemptDelivery(env, userId, target, { id, event, body, createdAt }, now),
      ),
    ),
  );
};

export const createTenant = (deps: TenantDeps): TenantApi & AccountApi => {
  const publishWorkEvent = async (
    env: TenantEnv,
    userId: string,
    change: InboxChange | null | undefined,
  ): Promise<void> => {
    if (!change) return;
    await announceWorkChange(env, userId, change, deps.now(), deps.waitUntil);
  };

  const postToInbox = async (
    env: TenantEnv,
    caller: Caller,
    input: unknown,
    now: number,
  ): Promise<InboxResult<{ message: InboxMessage }>> => {
    const posted = await postInbox(env.DB, caller, input, now);
    if (!posted.ok) return posted;
    const { message, change } = posted.value;
    await publishWorkEvent(env, caller.userId, change);
    return { ok: true, value: { message: await inboxMessageOf(env.ACCOUNT, message) } };
  };

  // The chunks with their vectors, embedded in batches the provider takes in one call.
  const embedChunks = async (closed: readonly Chunk[]): Promise<IndexedChunk[]> => {
    const indexed: IndexedChunk[] = [];
    for (let start = 0; start < closed.length; start += EMBED_BATCH) {
      const batch = closed.slice(start, start + EMBED_BATCH);
      const vectors = await deps.embedder.embed(batch.map((chunk) => chunk.text));
      batch.forEach((chunk, index) => {
        const vector = vectors[index];
        if (!vector) throw new Error(`the embedder answered ${batch.length} chunks with ${vectors.length} vectors`);
        indexed.push({ ...chunk, embedding: quantize(vector) });
      });
    }
    return indexed;
  };

  // Sessions by meaning. The full-text query runs first and the chunks it named are scored
  // against the query vector, together with the newest the account holds, and the two rankings
  // are fused with a third: the user's own chunks, scored again on their own, so a session that
  // was asked for a thing outranks one that merely mentioned it. The full-text pass leading is
  // what bounds the scan — the alternative was reading every chunk on record, which cost a
  // search more every week the archive grew.
  const sessionSearchHits = async (url: URL, db: TenantDb, userId: string): Promise<Parsed<SessionHit[]>> => {
    const parsed = parseSessionSearch(url.searchParams);
    if (!parsed.ok) return parsed;
    const input = parsed.value;
    const [vector] = await deps.embedder.embed([input.query]);
    if (!vector) throw new Error("the embedder answered the query with no vector");
    const match = ftsQuery(input.query);
    const matched = match === null ? [] : await chunkMatches(db, userId, match, CHUNK_MATCHES);
    const chunks = await chunkVectors(
      db,
      userId,
      matched.map((hit) => hit.chunkSeq),
      CHUNK_RECENT,
    );
    if (chunks.length === 0) return { ok: true, value: [] };
    const scored = chunks
      .map((chunk): [ChunkCandidate, number] => [chunk, dot(vector, chunk.embedding)])
      .sort((a, b) => b[1] - a[1]);
    const ids = (held: Array<[ChunkCandidate, number]>): string[] => held.map(([chunk]) => String(chunk.chunkSeq));
    const fused = reciprocalRankFusion([
      ids(scored),
      ids(scored.filter(([chunk]) => chunk.speaker === "user")),
      matched.map((hit) => String(hit.chunkSeq)),
    ]);
    const bySeq = new Map(chunks.map((chunk) => [chunk.chunkSeq, chunk]));
    const best = new Map<string, { chunkSeq: number; score: number }>();
    for (const [id, score] of fused) {
      const chunk = bySeq.get(Number(id));
      if (chunk && !best.has(chunk.sessionId)) best.set(chunk.sessionId, { chunkSeq: chunk.chunkSeq, score });
    }
    const top = [...best.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, input.limit);
    const [described, excerpts] = await Promise.all([
      describeSessions(
        db,
        userId,
        top.map(([id]) => id),
        deps.now(),
      ),
      chunkExcerpts(
        db,
        userId,
        top.map(([, hit]) => hit.chunkSeq),
      ),
    ]);
    // A chunk exists only for a session that was archived, and archiving answers only for a
    // session on record, so a chunk whose session or own text has gone is a store that has come
    // apart. Dropping the hit would answer a search with a short list and say nothing.
    const hits: SessionHit[] = top.map(([sessionId, hit]) => {
      const found = described.get(sessionId);
      const excerpt = excerpts.get(hit.chunkSeq);
      if (!found || !excerpt) throw new Error(`chunk ${hit.chunkSeq} of session ${sessionId} has no session or text`);
      return { session: found, score: hit.score, excerpt };
    });
    return { ok: true, value: hits };
  };

  // The handle is minted the same way the sessions listing mints it, so `recall send` takes it back
  // verbatim. A sender naming a session it does not have live is named by its host alone.
  const senderOf = async (db: TenantDb, caller: Caller, fromSessionId: string, now: number): Promise<Sender> => {
    const labels = await readLabels(db, caller.userId);
    const named =
      fromSessionId !== "" && (await sessionOnDevice(db, caller.userId, fromSessionId, caller.deviceId, now));
    return {
      deviceId: caller.deviceId,
      host: labels.hosts.get(caller.host) ?? caller.host,
      // The dashboard is no device and runs no session, so the signed-in email is the name it posts under.
      name: named ? sessionHandle(caller.name, fromSessionId) : caller.deviceId === DASHBOARD_DEVICE ? caller.name : "",
    };
  };

  // The board, which is the bus's opposite. A message posted here is held until a session picks it
  // up, and the address is the one `recall send` already resolves: the fleet, a host, or a session.
  // A post names its target in the one `address` every other endpoint carries.
  const board = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    segment: string | undefined,
    read: PostReader,
  ): Promise<Response> => {
    if (segment === "pickup") {
      return request.method === "POST" ? pickUpBoard(request, env.DB, caller) : error(405, "method not allowed");
    }
    if (segment !== undefined) return error(404, "not found");
    if (request.method === "GET") return readBoard(url, env.DB, caller.userId);
    return request.method === "POST" ? postToBoard(request, env, caller, read) : error(405, "method not allowed");
  };

  const inboxResponse = <T>(result: InboxResult<T>, status = 200): Response =>
    result.ok ? json(result.value, status) : error(result.status, result.error);

  const inbox = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    segment: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    const now = deps.now();
    const purged = purgeInbox(env.DB, caller.userId, now);
    await publishInboxChange(env, caller.userId, purged);
    const [action] = rest;
    if (
      rest.length === 1 &&
      (action === "withdraw" || action === "read" || action === "decision") &&
      segment !== undefined &&
      /^\d+$/.test(segment)
    ) {
      if (request.method !== (action === "decision" ? "PUT" : "POST")) return error(405, "method not allowed");
      const id = parseInboxThread({ id: Number(segment) });
      if (!id.ok) return inboxResponse(id);
      if (action === "decision") return decide(request, env, caller, { questionId: id.value, now });
      if (action === "read") {
        const context = ThreadReadContextSchema.safeParse(request.body === null ? {} : await readJson(request));
        if (!context.success) return error(400, context.error.message);
        const marked = markThreadRead(env.DB, caller, id.value, context.data.session_id);
        if (!marked.ok) return inboxResponse(marked);
        await publishInboxChange(env, caller.userId, marked.value.change);
        return new Response(null, { status: 204 });
      }
      return withdraw(request, env, caller, { questionId: id.value, now });
    }
    if (rest.length) return error(404, "not found");
    if (segment === "archive" || segment === "delete") {
      if (request.method !== "POST") return error(405, "method not allowed");
      const body = await readJson(request);
      const changed = (() => {
        if (segment === "archive") {
          const input = parseThreadBatch(body, ThreadArchiveSchema);
          return input.ok ? archiveThreads(env.DB, caller, input.value, now) : input;
        }
        const input = parseThreadBatch(body, ThreadDeleteSchema);
        return input.ok ? deleteThreads(env.DB, caller, input.value, now) : input;
      })();
      if (!changed.ok) return inboxResponse(changed);
      await publishWorkEvent(env, caller.userId, changed.value.change);
      return new Response(null, { status: 204 });
    }
    if (segment === "threads") {
      if (request.method !== "GET") return error(405, "method not allowed");
      const query = parseQuery(url.searchParams, ThreadListQuerySchema);
      if (!query.ok) return inboxResponse(query);
      return inboxResponse(await listInboxThreads(env.DB, env.ACCOUNT, caller, query.value));
    }
    if (segment === "read") {
      return request.method === "POST"
        ? inboxResponse(await markInboxRead(env.DB, caller.userId, await readJson(request), now))
        : error(405, "method not allowed");
    }
    if (segment !== undefined) {
      if (!/^\d+$/.test(segment)) return error(404, "not found");
      if (request.method !== "GET") return error(405, "method not allowed");
      const context = parseQuery(url.searchParams, ThreadReadContextSchema);
      if (!context.ok) return inboxResponse(context);
      return inboxResponse(
        await inboxThread(env.DB, env.ACCOUNT, caller, { id: Number(segment) }, context.value.session_id),
      );
    }
    if (request.method === "POST") {
      return inboxResponse(await postToInbox(env, caller, await readJson(request), now), 201);
    }
    if (request.method !== "GET") return error(405, "method not allowed");
    const query: Record<string, unknown> = {};
    for (const [key, raw] of url.searchParams) {
      if ((key !== "after" && key !== "limit") || key in query || !/^\d+$/.test(raw)) {
        return error(400, "inbox query takes after and limit as integers, once each");
      }
      query[key] = Number(raw);
    }
    return inboxResponse(await unreadInbox(env.DB, caller.userId, query));
  };

  const webhookEventsQuery = z.strictObject({
    after: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()),
  });

  // Registration, event catch-up and delivery history. The secret is handed out at registration.
  const v2Webhooks = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    id: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    const db = env.DB;
    const { userId } = caller;
    if (id === undefined) {
      if (request.method === "GET") return json({ webhooks: await listWebhooks(db, userId) });
      if (request.method !== "POST") return error(405, "method not allowed");
      const input = parseWebhookCreate(await readJson(request));
      if (!input.ok) return error(400, input.error);
      const secret = newWebhookSecret();
      const id = createWebhook(db, userId, input.value, secret, deps.now());
      return json({ id, secret }, 201);
    }
    const [word, deliveryId, verb, ...beyond] = rest;
    if (word === undefined) {
      if (request.method !== "DELETE") return error(405, "method not allowed");
      return (await deleteWebhook(db, userId, id))
        ? new Response(null, { status: 204 })
        : error(404, "no such webhook");
    }
    if (word === "events" && deliveryId === undefined) {
      if (request.method !== "GET") return error(405, "method not allowed");
      const query = parseQuery(url.searchParams, webhookEventsQuery);
      if (!query.ok) return inboxResponse(query);
      const events = listWebhookEvents(db, userId, id, query.value.after);
      return events === null ? error(404, "no such webhook") : json({ events });
    }
    if (word !== "deliveries" || beyond.length > 0 || (deliveryId !== undefined && verb !== "redeliver")) {
      return error(404, "not found");
    }
    if (deliveryId === undefined) {
      if (request.method !== "GET") return error(405, "method not allowed");
      const deliveries = await listDeliveries(db, userId, id, deps.now());
      return deliveries === null ? error(404, "no such webhook") : json({ deliveries });
    }
    if (request.method !== "POST") return error(405, "method not allowed");
    const found = await deliveryOf(db, userId, id, deliveryId, deps.now());
    if (found === null) return error(404, "no such delivery");
    const { target, delivery } = found;
    const { event, body, createdAt } = delivery;
    const recorded = await attemptDelivery(env, userId, target, { id: deliveryId, event, body, createdAt }, deps.now());
    return recorded === null ? error(404, "no such webhook") : json(recorded);
  };

  const readBoard = async (url: URL, db: TenantDb, userId: string): Promise<Response> => {
    const cursor = decodeCursor(url.searchParams.get("cursor") ?? "", "desc");
    if (cursor === null) return error(400, "cursor must be one this listing issued");
    return json(await listBoard(db, userId, BOARD_PAGE, cursor, deps.now()));
  };

  // A post names an address the account holds, and is refused outright where it does not: a message
  // waiting on a device or a session that is not this account's would sit on the board for a week
  // with nobody who could ever take it.
  const addressFor = async (
    env: TenantEnv,
    userId: string,
    address: BoardAddress,
  ): Promise<BoardAddress | Response> => {
    if (address.scope === "host" && !(await hasDevice(env.ACCOUNT, userId, address.target))) {
      return error(404, `no device ${address.target}`);
    }
    if (address.scope === "session" && !(await sessionOnRecord(env.DB, userId, address.target))) {
      return error(404, `no session ${address.target}`);
    }
    return address;
  };

  const postToBoard = async (request: Request, env: TenantEnv, caller: Caller, read: PostReader): Promise<Response> => {
    const input = read(await readJson(request), caller.userId);
    if (!input.ok) return error(400, input.error);
    if (new TextEncoder().encode(input.value.body).byteLength > MAX_BODY_BYTES) {
      return error(413, `body must hold at most ${MAX_BODY_BYTES} bytes`);
    }
    const now = deps.now();
    const address = await addressFor(env, caller.userId, input.value.address);
    if (address instanceof Response) return address;
    const from = await senderOf(env.DB, caller, input.value.fromSessionId, now);
    return json(
      await postBoardMessage(env.DB, {
        userId: caller.userId,
        messageId: crypto.randomUUID(),
        address,
        fromDeviceId: from.deviceId,
        fromHost: from.host,
        fromName: from.name,
        body: input.value.body,
        createdAt: now,
      }),
      201,
    );
  };

  // The caller names the session taking the messages, and the claim is what settles whether that
  // session is the caller's: a session-addressed message is only taken from the device that session
  // runs on. The check lives in the claim rather than here because a session the hook has not
  // synced yet must leave its message waiting instead of having the pickup refused.
  const pickUpBoard = async (request: Request, db: TenantDb, caller: Caller): Promise<Response> => {
    const body = await readJson(request);
    const asked = isRecord(body) ? body.sessionId : undefined;
    if (typeof asked !== "string") return error(400, "sessionId must be the id of the session taking the messages");
    const sessionId = parseSessionId(asked);
    if (!sessionId.ok) return error(400, sessionId.error);
    const now = deps.now();
    const taker: BoardTaker = {
      sessionId: sessionId.value,
      deviceId: caller.deviceId,
      host: caller.host,
      pickedUpAt: now,
    };
    return json({ messages: await claimBoardMessages(db, caller.userId, taker, now) });
  };

  // The whole address a share answers on, built in one place. For a link it exists on the one
  // response that mints it and nowhere else, because storage holds only the token's hash.
  const shareAddress = (host: ArtifactSurface, mode: ShareMode, credential: string): string =>
    `https://${host.hostname}${mode === "link" ? SHARE_LINK_PREFIX : SHARE_EMAIL_PREFIX}/${credential}`;

  // What the page tells the browser about a session's transcript: which files it holds, and where
  // every window of the chosen one sits. It is listings and no reads — the browser fetches the
  // prose it wants itself, off the manifest named here.
  const transcriptPlan = async (
    env: TenantEnv,
    userId: string,
    sessionId: string,
    url: URL,
  ): Promise<Parsed<TranscriptPlan>> => {
    const wanted = url.searchParams.get("file");
    const chosen = wanted === null ? { ok: true as const, value: MAIN_FILE } : parseTranscriptFile(wanted);
    if (!chosen.ok) return chosen;
    const file = chosen.value;
    const recorded = await recordedTranscript(env.TRANSCRIPTS, userId, sessionId, file);
    const files = recorded.files.map((recording) => recording.file).sort((left, right) => left.localeCompare(right));
    if (files.length === 0) return { ok: true, value: { kind: "none" } };
    const recording = recorded.files.find((one) => one.file === file);
    if (recording === undefined) return { ok: true, value: { kind: "missing", file, files } };
    return { ok: true, value: { kind: "records", file, files, records: recording.records, spans: recorded.spans } };
  };

  // How a file's records lay out past where the reader has read, and whether anyone is still
  // running the session. The mark the index commits with every append says how far the records
  // reach without opening the archive at all, so a beat that finds nothing new lists nothing. It
  // is trusted to say a file has grown and never to say it has not: a writer that stored records
  // and lost the file before committing leaves the mark behind the objects, and the next append
  // carries it past them.
  //
  // The objects are listed only where the mark says records landed, because a window the reader
  // asks for opens and ends on an object boundary and nowhere else, and nothing but the listing
  // says where those fall. That listing is one page of the file from the reader's own cursor on,
  // so a beat over a session of twelve thousand appends costs what one over a session of ten
  // costs.
  const transcriptTail = async (url: URL, env: TenantEnv, userId: string, rawSessionId: string): Promise<Response> => {
    const session = parseSessionId(decodeSegment(rawSessionId) ?? "");
    if (!session.ok) return error(400, session.error);
    const file = parseTranscriptFile(url.searchParams.get("file"));
    if (!file.ok) return error(400, file.error);
    const since = parseRecordCursor(url.searchParams.get("since"));
    if (!since.ok) return error(400, since.error);
    const [marked, device] = await Promise.all([
      recordReach(env.DB, userId, session.value, file.value),
      liveSessionDevice(env.DB, userId, session.value, deps.now()),
    ]);
    const spans =
      marked > since.value
        ? await recordSpansSince(env.TRANSCRIPTS, userId, session.value, file.value, since.value)
        : [];
    const reach: RecordReach = { running: device !== null, spans };
    return json(reach, 200, { "cache-control": "no-store" });
  };

  const statsWindows = (now: number): StatsWindows => ({
    month: dayWindow(now, USAGE_MONTH_DAYS),
    fortnight: dayWindow(now, USAGE_CHART_DAYS),
    week: dayWindow(now, USAGE_WEEK_DAYS),
    prior: dayWindow(now - USAGE_WEEK_DAYS * DAY_MS, USAGE_WEEK_DAYS),
  });

  // A page link cut from an order a reader has since left behind, or one a hand edited, reads as
  // page one rather than as an error: the address still names the list it names.
  const pageCursor = (cursor: string, direction: "desc" | "asc"): Cursor =>
    decodeCursor(cursor, direction) ?? decodeCursor("", direction) ?? [Number.MAX_SAFE_INTEGER, ""];

  // One page of the history: on the cursor in the order asked for, or one ranked page of matches.
  const historyRows = async (
    db: TenantDb,
    userId: string,
    filter: HistoryInput,
  ): Promise<{ sessions: PastSession[]; nextCursor: string; cut: boolean }> => {
    const now = deps.now();
    const match = filter.query === "" ? null : ftsQuery(filter.query);
    return filter.query === ""
      ? {
          ...(await listSessionHistory(
            db,
            userId,
            filter,
            pageCursor(filter.cursor, historyCursorDirection(filter.sort)),
            now,
          )),
          cut: false,
        }
      : {
          nextCursor: "",
          ...(match === null
            ? { sessions: [], cut: false }
            : await searchSessionHistory(db, userId, filter, match, MAX_SEARCH_MATCHES, now)),
        };
  };

  // One page of the shelf's rows and the counts the chips and the heading print. No bytes are read
  // and the bucket is not listed.
  const artifactRows = async (
    store: ArtifactReads,
    userId: string,
    input: ArtifactListInput,
    cursor: Cursor,
  ): Promise<{ artifacts: ArtifactRecord[]; counts: ArtifactCounts; nextCursor: string; cut: boolean }> => {
    const match = input.query === "" ? null : ftsQuery(input.query);
    const [counts, page] = await Promise.all([
      store.artifactTally(userId),
      input.query === ""
        ? store.artifactPage(userId, input, cursor).then((read) => ({ ...read, cut: false }))
        : match === null
          ? Promise.resolve({ artifacts: [], nextCursor: "", cut: false })
          : store.artifactMatches(userId, input.type, input.sessionId, match, MAX_SEARCH_MATCHES).then((found) => ({
              ...found,
              nextCursor: "",
            })),
    ]);
    return { artifacts: page.artifacts, counts, nextCursor: page.nextCursor, cut: page.cut };
  };

  const noArtifacts = (): Response =>
    error(404, "this recall publishes no artifacts; its deployment names no artifact hostname");

  // What a publish for the whole account to read is refused with when another account already

  // publishes that name the same way. The artifact hostname has no user segment, so the name is
  // the whole of the address and two accounts cannot both answer on it.
  const nameTaken = (name: string): Response =>
    error(
      409,
      `another account publishes ${name} for this recall to read, and the artifact hostname has one address per name; publish it under another name`,
    );

  // What a publish is refused with when the name is taken: the artifact, its type, its size, when
  // it was last written and the email that wrote it, in a string the CLI prints verbatim and in
  // fields a tool reads.
  const conflict = (record: ArtifactRecord): Response =>
    json(
      {
        error: `${record.name} already holds a ${record.type} artifact of ${sizeText(record.bytes)}, last written ${momentOf(
          record.updatedAt,
        )} by ${record.lastWriter === "" ? "a device of this account" : record.lastWriter}; pass --replace to replace it`,
        artifact: {
          name: record.name,
          type: record.type,
          bytes: record.bytes,
          updatedAt: record.updatedAt,
          lastWriter: record.lastWriter,
        },
      },
      409,
    );

  // What a write would replace. The caller's own row comes first and is the only one a write that
  // is not replacing anything may find: one account publishing a name for the account to read must
  // not take that name away from everyone else, who would otherwise be refused their own first
  // publish under it. A caller who does mean to replace reaches the account-readable one, and the
  // write permission decides whether they may.
  const writeTarget = async (
    account: AccountDb,
    store: ArtifactStore,
    userId: string,
    name: string,
    replacing: boolean,
  ): Promise<ArtifactRecord | Response | null> => {
    const own = await store.artifact(userId, name);
    if (own !== null) return own;
    if (!replacing) return null;
    const shared = await resolveArtifact(account, store, userId, name);
    if (shared === null || shared.write === "account") return shared;
    return error(403, "this artifact's write permission is owner, and only its owner replaces or deletes it");
  };

  // The revision a failed publish wrote. No address reaches it, so a delete that fails costs a dead
  // revision in R2 rather than the answer the caller is owed.
  const collect = (bucket: R2Bucket, userId: string, name: string, rev: number): Promise<void> =>
    deleteRevision(bucket, userId, name, rev).catch((failure: unknown) =>
      logFailure(failure, { collecting: `${userId}/${name}/${rev}` }),
    );

  // The publish. The manifest, the stored row and the gates come first and write nothing; then the
  // revision is claimed in D1, so the prefix every file streams into is one no other writer can
  // reach; then one compare-and-swap moves the row forward, which is the publish. Anything that
  // fails before that statement leaves the artifact and every one of its files exactly as they
  // were.
  // An upload token publishes in the own mode, with the session it was minted for.
  const publish = async (
    request: Request,
    url: URL,
    account: AccountDb,
    store: ArtifactStore,
    host: ArtifactSurface,
    caller: Caller,
    name: string,
    upload: { sessionId: string | null } | null,
  ): Promise<Response> => {
    const boundary = boundaryOf(request.headers.get("content-type") ?? "");
    if (boundary === null || request.body === null) {
      return error(400, "a publish sends multipart/form-data: a manifest part, then one part per file");
    }
    const parts = readMultipart(request.body, boundary);

    const head = await parts.nextPart();
    if (head === null || head.name !== "manifest") return error(400, "the first part must be named manifest");
    const text = await parts.text(MANIFEST_BYTES);
    if (text === null) return error(400, `the manifest part holds at most ${MANIFEST_BYTES} bytes`);
    const manifest = parseManifest(jsonOrNull(text));
    if (!manifest.ok) return error(400, manifest.error);
    const mode: PublishMode =
      upload !== null
        ? { kind: "own", title: manifest.value.title, description: manifest.value.description }
        : { kind: url.searchParams.get("replace") === "true" ? "replace" : "create" };
    return publishArtifact(
      account,
      store,
      host,
      caller,
      name,
      manifest.value,
      mode,
      async (file, into) => {
        if ((await parts.nextPart()) === null) return null;
        return parts.pipe(into, file.bytes);
      },
      upload?.sessionId ?? null,
    );
  };

  const publishArtifact = async (
    account: AccountDb,
    store: ArtifactStore,
    host: ArtifactSurface,
    caller: Caller,
    name: string,
    manifest: Manifest,
    mode: PublishMode,
    upload: (
      file: { path: string; bytes: number },
      into: WritableStream<Uint8Array>,
    ) => Promise<{ ok: boolean; bytes: number } | null>,
    sessionId: string | null,
    expected?: ArtifactRecord,
  ): Promise<Response> => {
    const saved = await commitArtifact(
      account,
      store,
      host,
      caller,
      name,
      manifest,
      mode,
      upload,
      expected,
      null,
      sessionId,
    );
    if (saved instanceof Response) return saved;
    const shares = await sharesHeld(account, host, saved, caller.userId, deps.now());
    return json({ artifact: viewOf(host, saved, shares), ownedByAnother: saved.ownerUserId !== caller.userId });
  };

  // Every publishing entry point commits through this revision and storage path. A revert names
  // the kept version its files are copied from; everything else keeps files of the current one.
  const commitArtifact = async (
    account: AccountDb,
    store: ArtifactStore,
    host: ArtifactSurface,
    caller: Caller,
    name: string,
    manifest: Manifest,
    mode: PublishMode,
    upload: (
      file: { path: string; bytes: number },
      into: WritableStream<Uint8Array>,
    ) => Promise<{ ok: boolean; bytes: number } | null>,
    expected: ArtifactRecord | undefined,
    source: ArtifactVersionRecord | null,
    sessionId: string | null,
  ): Promise<ArtifactRecord | Response> => {
    const tooLarge = (): Response =>
      error(413, `a file holds at most ${MAX_FILE_BYTES} bytes and an artifact at most ${MAX_ARTIFACT_BYTES}`);
    const raced = (): Response =>
      error(
        409,
        `${name} was written by another request while this one was publishing; read the artifact and try again`,
      );
    const declaredFiles = manifest.files;
    const own = mode.kind === "own";
    const target = own
      ? ((await store.artifact(caller.userId, name)) ?? (await resolveArtifact(account, store, caller.userId, name)))
      : await writeTarget(account, store, caller.userId, name, mode.kind !== "create");
    if (target instanceof Response) return target;
    // A caller that authorized one record writes over that record or nothing.
    if (
      expected !== undefined &&
      (target?.ownerUserId !== expected.ownerUserId ||
        target.rev !== expected.rev ||
        target.artifactId !== expected.artifactId)
    ) {
      return raced();
    }
    if (target !== null && mode.kind === "create") return conflict(target);
    // A connector or an upload token replaces only the caller's own artifact of the same type, and
    // keeps its permissions and shares.
    if (mode.kind === "own" && target !== null) {
      if (target.ownerUserId !== caller.userId || target.type !== manifest.type) {
        return error(409, `${name} holds a ${target.type}; publish under another name`);
      }
      manifest = {
        ...manifest,
        title: mode.title ?? target.title,
        description: mode.description ?? target.description,
        read: target.read,
        write: target.write,
      };
    }
    const owner = target?.ownerUserId ?? caller.userId;
    const kept = source ?? target;
    const current = new Map((kept?.files ?? []).map((file) => [file.path, file]));
    const sizes = declaredFiles.map((file) => ("keep" in file ? current.get(file.path)?.bytes : file.bytes));
    const unheld = declaredFiles.find((_file, at) => sizes[at] === undefined);
    if (unheld !== undefined) {
      return error(400, `${unheld.path} is marked keep and ${name} holds no such file to keep; send its bytes instead`);
    }
    const total = sizes.reduce((running: number, bytes) => running + (bytes ?? 0), 0);
    if (total > MAX_ARTIFACT_BYTES || sizes.some((bytes) => (bytes ?? 0) > MAX_FILE_BYTES)) return tooLarge();
    if (manifest.read === "account" && (await accountReadableElsewhere(account, owner, name))) {
      return nameTaken(name);
    }
    const rev = await store.claimArtifactRevision(owner, name);
    const refuse = async (status: number, message: string): Promise<Response> => {
      await collect(host.bucket, owner, name, rev);
      return error(status, message);
    };
    const files: ArtifactFile[] = [];
    for (const file of declaredFiles) {
      if ("keep" in file) {
        const held = kept === null ? null : await readArtifactFile(host.bucket, owner, name, kept.rev, file.path);
        if (held === null)
          return refuse(409, `${file.path} is gone from storage; send its bytes instead of keeping it`);
        const copy = held.body.pipeThrough(new FixedLengthStream(held.size));
        await host.bucket.put(fileKey(owner, name, rev, file.path), copy);
        files.push({
          path: file.path,
          bytes: held.size,
          contentType: current.get(file.path)?.contentType ?? contentTypeFor(file.path),
        });
        continue;
      }
      // R2 takes a stream whose length is known, so the length the manifest declared is the length
      // the object is written at and the part is held to it exactly.
      const sized = new FixedLengthStream(file.bytes);
      const stored = host.bucket.put(fileKey(owner, name, rev, file.path), sized.readable);
      const written = await upload(file, sized.writable);
      if (written === null) {
        await sized.writable.abort();
        await stored.catch(() => undefined);
        return refuse(400, `the body ends before the part for ${file.path}`);
      }
      if (!written.ok) {
        await stored.catch(() => undefined);
        return refuse(400, `${file.path} holds ${written.bytes} bytes and the manifest names ${file.bytes}`);
      }
      await stored;
      files.push({ path: file.path, bytes: file.bytes, contentType: file.contentType ?? contentTypeFor(file.path) });
    }
    // The claim on the name, taken before the row that depends on it. A publish for the whole
    // account to read takes a name no other account publishes that way, and the primary key is
    // what decides a race between two of them rather than a read either could win. A private
    // publish wants the name and does not need it: it loses the claim to the account that holds
    // it and is reachable through this account's own object all the same.
    const claimed = await claimArtifactName(account, owner, name, manifest.read);
    if (!claimed && manifest.read === "account") {
      await collect(host.bucket, owner, name, rev);
      return nameTaken(name);
    }
    const commit = {
      userId: owner,
      name,
      rev,
      type: manifest.type,
      title: manifest.title,
      description: manifest.description,
      read: manifest.read,
      write: manifest.write,
      files,
      at: deps.now(),
      writer: await emailForUser(account, caller.userId),
      sessionId,
    };
    const lost = async (): Promise<Response> => {
      await collect(host.bucket, owner, name, rev);
      const held = await store.artifact(owner, name);
      return held === null || own ? raced() : conflict(held);
    };
    if (target === null) return (await store.createArtifact(commit)) ?? lost();
    const replaced = await store.replaceArtifact(commit, target);
    if (replaced.kind === "raced") return lost();
    return replaced.record;
  };

  // The name-wide release runs once. A retry that finds it done deletes only this incarnation's invites.
  const finishUnpublish = (
    account: AccountDb,
    store: ArtifactStore,
    bucket: R2Bucket,
    owner: string,
    name: string,
    deletion: PendingDeletion,
  ): Promise<Response> => {
    const [first, ...rest] = deletion.keys;
    const release = async (): Promise<void> => {
      if (deletion.released) return releaseInvites(account, owner, deletion.artifactId);
      await releaseArtifactName(account, owner, name, deletion.artifactId);
      await store.markReleased(owner, deletion.artifactId);
    };
    // One request deletes a bounded number of revisions and writes the rest back to the journal
    // after each batch, so an artifact with more revisions than one request's subrequests reach
    // finishes over several unpublish calls and no retry starts again from revision 0.
    const revisions = async (): Promise<number> => {
      let left = deletion.revs;
      for (let done = 0; left.length > 0 && done < UNPUBLISH_REVISIONS; done += UNPUBLISH_BATCH) {
        for (const rev of left.slice(0, UNPUBLISH_BATCH)) await deleteRevision(bucket, owner, name, rev);
        left = left.slice(UNPUBLISH_BATCH);
        await store.retainRevisions(owner, deletion.artifactId, left);
      }
      return left.length;
    };
    const finish = async (left: number): Promise<Response> => {
      if (left > 0) {
        return error(
          503,
          `recall deleted part of the files of ${name}, and ${left} revisions remain; its owner runs unpublish again to finish`,
        );
      }
      await store.finishDeletion(owner, deletion.artifactId);
      return new Response(null, { status: 204 });
    };
    return release()
      .then(() => (first === undefined ? undefined : bucket.delete(first)))
      .then(() => deleteKeys(bucket, rest))
      .then(revisions)
      .then(finish)
      .then(
        (answer) => answer,
        (failure: unknown) => {
          logFailure(failure, { unpublishing: `${owner}/${name}` });
          return error(503, `recall failed to delete the files of ${name}; its owner runs unpublish again to finish`);
        },
      );
  };

  // The row goes first, in one tenant transaction conditioned on the incarnation and revision the
  // caller was authorized against, and that transaction writes down the keys left to delete. After
  // it no read finds the artifact, so a failure deleting bytes leaves nothing readable, and the
  // owner's next unpublish of the name finishes the job.
  const unpublish = async (
    account: AccountDb,
    store: ArtifactStore,
    bucket: R2Bucket,
    caller: Caller,
    name: string,
    ownOnly: boolean,
  ): Promise<Response> => {
    // A pending deletion of the caller's own goes first, whatever the name holds now, so a retry
    // finishes the artifact the owner already unpublished and never takes a newer one republished
    // since, or another account's writable artifact that took the name. A newer row of the caller's
    // own is left published and named in the answer.
    const pending = await store.pendingDeletion(caller.userId, name);
    if (pending !== null) {
      const finished = await finishUnpublish(account, store, bucket, caller.userId, name, pending);
      if (finished.status !== 204 || (await store.artifact(caller.userId, name)) === null) return finished;
      return error(
        409,
        `recall finished deleting the earlier ${name}; ${name} now holds a newer artifact, which is still published; run unpublish again to remove it`,
      );
    }
    // A caller with a row unpublishes that row and no other: the compare-and-delete below is
    // conditioned on it, so a row that vanished in between answers 409 rather than resolving the
    // name again.
    const own = await store.artifact(caller.userId, name);
    // The connector unpublishes the caller's own row and nothing the name resolves to after it.
    if (own === null && ownOnly && (await resolveArtifact(account, store, caller.userId, name)) !== null) {
      return error(403, `${name} belongs to another account; recall_unpublish removes only your own artifacts`);
    }
    const target = own ?? (ownOnly ? null : await writeTarget(account, store, caller.userId, name, true));
    if (target instanceof Response) return target;
    if (target === null) {
      // An artifact published before a row carried its type has bytes and no row, and unpublishing
      // it is still deleting what the address serves.
      const legacy = await bucket.head(fileKey(caller.userId, name, 0, ""));
      if (legacy === null) return error(404, `no artifact named ${name}`);
      await bucket.delete(legacy.key);
      return new Response(null, { status: 204 });
    }
    const owner = target.ownerUserId;
    const revs = await store.beginUnpublish(owner, name, target.artifactId, target.rev, deps.now());
    if (revs === null) return error(409, `${name} changed while unpublishing; run unpublish again`);
    return finishUnpublish(account, store, bucket, owner, name, {
      artifactId: target.artifactId,
      revs,
      keys: [],
      released: false,
    });
  };

  const artifactsListing = async (
    url: URL,
    account: AccountDb,
    store: ArtifactReads,
    host: ArtifactSurface,
    userId: string,
    now: number,
    // The HTTP listing carries the count per type the dashboard's chips print; the connector's
    // listing keeps the shape it has always answered.
    byType: boolean,
  ): Promise<Response> => {
    const chosen = sortInForce(url, ARTIFACT_SORTS);
    const input = parseArtifactList(url.searchParams, chosen.sort);
    if (!input.ok) return error(400, input.error);
    const cursor = decodeCursor(input.value.cursor, artifactCursorDirection(input.value.sort));
    if (!cursor) return error(400, "cursor is malformed; pass the nextCursor of a previous page");
    // One optional param turns the page's third read from the counts into the rows themselves,
    // which is what `recall shares` with no name walks instead of a collection of its own.
    const wanted = url.searchParams.get("shares") === "true" && host.sharing;
    const page = await artifactRows(store, userId, input.value, cursor);
    const names = page.artifacts.map((record) => record.name);
    const held = wanted ? await sharesFor(account, userId, names, now) : new Map<string, ShareRecord[]>();
    const counted =
      wanted || !host.sharing ? new Map<string, number>() : await shareCountsFor(account, userId, names, now);
    const artifacts = page.artifacts.map((record) => {
      const shares = held.get(record.name) ?? [];
      const view = viewOf(host, record, wanted ? shares.length : (counted.get(record.name) ?? 0));
      return wanted ? { ...view, shares: shares.map(shareViewOf) } : view;
    });
    return json({
      artifacts,
      nextCursor: page.nextCursor,
      total: page.counts.total,
      cut: page.cut,
      ...(byType ? { byType: page.counts.byType } : {}),
    });
  };

  // How many live shares one artifact holds, read for its owner alone: an account reading somebody
  // else's account-readable artifact learns nothing about who else holds a share on it.
  const sharesHeld = async (
    account: AccountDb,
    host: ArtifactSurface,
    record: ArtifactRecord,
    userId: string,
    now: number,
  ): Promise<number> => {
    if (!host.sharing || record.ownerUserId !== userId) return 0;
    return shareCount(account, userId, record.name, now);
  };

  // When a link or email share ends: 30 days out by default, or the time the owner names, which
  // carries an offset and lies at most 365 days out.
  const parseShareExpiry = (value: unknown, now: number): Parsed<number> => {
    if (value === undefined) return { ok: true, value: now + SHARE_WINDOW_MS };
    const message = `expiresAt must be ISO 8601 with an offset, later than now and at most ${MAX_SHARE_DAYS} days out`;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(value))
      return fail(message);
    const at = Date.parse(value);
    if (!Number.isFinite(at) || at <= now || at > now + MAX_SHARE_DAYS * 86_400_000) return fail(message);
    return { ok: true, value: at };
  };

  // What a `DELETE` on the collection names, which is exactly one of three. Naming none or more

  // than one is refused by naming the three rather than picking one.
  const revokeSelector = (url: URL): Parsed<RevokeScope | { kind: "invite"; address: string }> => {
    const asked: Array<RevokeScope | { kind: "invite"; address: string }> = [];
    if (url.searchParams.has("link")) asked.push({ kind: "link" });
    if (url.searchParams.has("email")) {
      const address = parseShareAddress(url.searchParams.get("email"));
      if (!address.ok) return address;
      asked.push({ kind: "email", address: address.value });
    }
    if (url.searchParams.has("invite")) {
      const address = parseShareAddress(url.searchParams.get("invite"));
      if (!address.ok) return address;
      asked.push({ kind: "invite", address: address.value });
    }
    if (url.searchParams.get("all") === "true") asked.push({ kind: "all" });
    const [scope] = asked;
    if (asked.length !== 1 || scope === undefined) {
      return fail("a revoke names exactly one of link, email=<address>, invite=<address> and all=true");
    }
    return { ok: true, value: scope };
  };

  // The shares of one artifact, nested under the artifact that owns them: a share is meaningless
  // without it, and the ownership check that answers the 403 falls out of the lookup the path
  // already requires. Invites ride the same route and stay out of every `shares` array, and they
  // answer on a deployment that binds no share audience, because an invite opens the API and no
  // browser page.
  const artifactShareRoutes = async (
    request: Request,
    url: URL,
    db: AccountDb,
    store: ArtifactReads,
    host: ArtifactSurface,
    userId: string,
    name: string,
    rawShareId: string | undefined,
    now: number,
  ): Promise<Response> => {
    const body = request.method === "POST" && rawShareId === undefined ? await readJson(request) : null;
    const inviting =
      rawShareId === undefined &&
      (request.method === "GET" ||
        (isRecord(body) && body.mode === "invite") ||
        (request.method === "DELETE" && url.searchParams.has("invite")));
    if (!host.sharing && !inviting) {
      return error(404, "this recall shares no artifacts; its deployment binds no share audience");
    }
    const record = await resolveArtifact(db, store, userId, name);
    if (record === null) return error(404, `no artifact named ${name}`);
    if (record.ownerUserId !== userId) return error(403, "only an artifact's owner shares it");
    const remaining = async (): Promise<ShareView[]> =>
      (await artifactShareList(db, userId, name, now)).map(shareViewOf);
    const invites = async (): Promise<ArtifactInvite[]> =>
      (await listInvites(db, userId, record.artifactId, now)).map(inviteViewOf);
    if (rawShareId !== undefined && request.method === "PATCH") {
      const extended = await extendShare(db, userId, name, rawShareId, now, now + SHARE_WINDOW_MS);
      if (extended === null) return error(404, `no share ${rawShareId} on ${name}`);
      return json({ share: shareViewOf(extended), shares: await remaining(), invites: await invites() });
    }
    if (rawShareId !== undefined) {
      if (request.method !== "DELETE") return error(405, "method not allowed");
      const revoked = await revokeShares(db, userId, name, { kind: "one", shareId: rawShareId });
      if (revoked === 0) return error(404, `no share ${rawShareId} on ${name}`);
      return json({ revoked, shares: await remaining(), invites: await invites() });
    }
    if (request.method === "GET") {
      return json({ shares: host.sharing ? await remaining() : [], invites: await invites() });
    }
    if (request.method === "DELETE") {
      const scope = revokeSelector(url);
      if (!scope.ok) return error(400, scope.error);
      if (scope.value.kind === "invite") {
        const invitee = await userForEmail(db, scope.value.address);
        const revoked = await revokeInvite(db, userId, record.artifactId, scope.value.address, invitee);
        return json({ revoked, shares: await remaining(), invites: await invites() });
      }
      const revoked = await revokeShares(db, userId, name, scope.value);
      return json({ revoked, shares: await remaining(), invites: await invites() });
    }
    if (request.method !== "POST") return error(405, "method not allowed");
    if (!isRecord(body)) return error(400, "a share names a mode of link, email or invite");
    if (body.mode === "invite" && body.expiresAt !== undefined) return error(400, "an invite takes no expiresAt");
    const asked = parseShareExpiry(body.expiresAt, now);
    if (!asked.ok) return error(400, asked.error);
    const expiresAt = asked.value;
    if (body.mode === "invite") {
      const address = parseShareAddress(body.address);
      if (!address.ok) return error(400, address.error);
      const invitee = await userForEmail(db, address.value);
      if (invitee === null) return error(400, `${address.value} signs in to no account of this recall`);
      const made = await writeInvite(db, {
        userId,
        name,
        artifactId: record.artifactId,
        address: address.value,
        inviteeUserId: invitee,
        at: now,
        expiresAt,
      });
      if (made === null) return error(409, `${name} holds ${MAX_INVITES} invites, the most one artifact takes`);
      return json({ invite: inviteViewOf(made.invite), renewed: made.renewed, invites: await invites() });
    }
    if (body.mode === "link") {
      const shares = await artifactShareList(db, userId, name, now);
      const token = newShareToken();
      const input = { shareId: newShareId(), userId, name, subject: await hashShareToken(token), at: now, expiresAt };
      // `replace: false` asks for the first link only, so a page drawn before another tab minted one
      // never retires it unasked: a live link refuses the create and the owner chooses.
      const share = body.replace === false ? await createLinkShare(db, input) : await replaceLinkShare(db, input);
      if (share === null) return error(409, `${name} already has a live link share; replace it to mint another`);
      return json({
        share: shareViewOf(share),
        address: shareAddress(host, "link", token),
        replaced: shares.some((one) => one.mode === "link"),
        invites: await invites(),
      });
    }
    if (body.mode !== "email") return error(400, "a share names a mode of link, email or invite");
    const address = parseShareAddress(body.address);
    if (!address.ok) return error(400, address.error);
    const shares = await artifactShareList(db, userId, name, now);
    const addresses = shares.filter((one) => one.mode === "email");
    if (!addresses.some((one) => one.subject === address.value) && addresses.length >= MAX_EMAIL_SHARES) {
      return error(409, `${name} holds ${MAX_EMAIL_SHARES} email shares, the most one artifact takes`);
    }
    await deleteDeadEmailShare(db, userId, name, address.value, now);
    const made = await createEmailShare(db, {
      shareId: newShareId(),
      userId,
      name,
      subject: address.value,
      at: now,
      expiresAt,
    });
    return json({
      share: shareViewOf(made.share),
      address: shareAddress(host, "email", made.share.shareId),
      renewed: made.renewed,
      invites: await invites(),
    });
  };

  // What the tenant rechecks on every read: the incarnation, and the account read permission
  // where that is the only grant the caller holds.
  const reviewTargetOf = (granted: Granted): ReviewTarget => ({
    userId: granted.record.ownerUserId,
    name: granted.record.name,
    artifactId: granted.record.artifactId,
    accountOnly: granted.accountOnly,
  });

  // The artifact a read, a comment or a revert means, or the answer that says why there is none.
  const readTarget = async (
    account: AccountDb,
    store: ArtifactReads,
    userId: string,
    name: string,
    now: number,
  ): Promise<Granted | Response> => {
    const readable = await resolveReadable(account, store, userId, name, now);
    if (readable.kind === "found") return { record: readable.record, accountOnly: readable.accountOnly };
    if (readable.kind === "ambiguous") {
      return error(409, `${name} is shared with you by 2 accounts; ask one owner to remove the invite`);
    }
    return error(404, `no artifact named ${name}`);
  };

  // One file of the current version, or of a kept one named by `artifactVersion`. `artifactId`
  // pins the incarnation, so a cursor resumed after the name moved to another owner reads nothing.
  const versionFile = async (
    request: Request,
    url: URL,
    store: ArtifactStore,
    bucket: R2Bucket,
    granted: Granted,
    path: string,
    lost: () => Response,
  ): Promise<Response> => {
    const { record } = granted;
    const pinned = url.searchParams.get("artifactId");
    if (pinned !== null && pinned !== record.artifactId) return lost();
    const asked = url.searchParams.get("artifactVersion");
    if (asked === null) return artifactFile(request, bucket, record, path, lost);
    const rev = Number(asked);
    if (asked === "" || !isInteger(rev, 0, MAX_INT32)) {
      return error(400, "artifactVersion must be a whole number of 0 or more");
    }
    const version = await store.artifactVersion(reviewTargetOf(granted), rev);
    if (version === null) return lost();
    return artifactFile(request, bucket, { ...record, rev: version.rev, files: version.files }, path, lost);
  };

  const versionRoutes = async (
    request: Request,
    account: AccountDb,
    store: ArtifactStore,
    host: ArtifactSurface,
    caller: Caller,
    name: string,
    tail: readonly string[],
    now: number,
  ): Promise<Response> => {
    const [rawVersion, action, ...extra] = tail;
    if (rawVersion === undefined) {
      if (request.method !== "GET") return error(405, "method not allowed");
      const granted = await readTarget(account, store, caller.userId, name, now);
      if (granted instanceof Response) return granted;
      const versions = await store.artifactVersions(reviewTargetOf(granted));
      if (versions === null) return error(404, `no artifact named ${name}`);
      const owner = granted.record.ownerUserId;
      return json({
        versions: await Promise.all(versions.map((one) => versionViewOf(host, owner, caller.userId, one, now))),
      });
    }
    if (action !== "revert" || extra.length > 0) return error(404, "not found");
    if (request.method !== "POST") return error(405, "method not allowed");
    const rev = Number(rawVersion);
    if (!/^\d+$/.test(rawVersion) || !isInteger(rev, 0, MAX_INT32)) return error(404, "not found");
    return revert(account, store, host, caller, name, rev, now);
  };

  // A revert copies a kept version's files into a new revision and commits it the way a publish
  // does, so history only grows. The record the resolver found goes to the commit as the one it
  // must land on, which keeps a revert off another owner's artifact a write would otherwise find.
  const revert = async (
    account: AccountDb,
    store: ArtifactStore,
    host: ArtifactSurface,
    caller: Caller,
    name: string,
    rev: number,
    now: number,
  ): Promise<Response> => {
    const granted = await readTarget(account, store, caller.userId, name, now);
    if (granted instanceof Response) return granted;
    const { record } = granted;
    if (record.ownerUserId !== caller.userId && !(record.read === "account" && record.write === "account")) {
      if (record.read !== "account") return error(404, `no artifact named ${name}`);
      return error(403, "this artifact's write permission is owner, and only its owner reverts it");
    }
    const version = await store.artifactVersion(reviewTargetOf(granted), rev);
    if (version === null) return error(404, `${name} keeps no version ${rev}`);
    const manifest: Manifest = {
      type: version.type,
      title: record.title,
      description: record.description,
      read: record.read,
      write: record.write,
      files: version.files.map((file) => ({ path: file.path, keep: true })),
    };
    const saved = await commitArtifact(
      account,
      store,
      host,
      caller,
      name,
      manifest,
      { kind: "replace" },
      async () => null,
      record,
      version,
      null,
    );
    if (saved instanceof Response) return saved;
    return json(
      await versionViewOf(
        host,
        saved.ownerUserId,
        caller.userId,
        {
          name: saved.name,
          rev: saved.rev,
          type: saved.type,
          files: saved.files,
          bytes: saved.bytes,
          lastWriter: saved.lastWriter,
          createdAt: saved.updatedAt,
        },
        now,
      ),
    );
  };

  const reviewLimit = (url: URL): Parsed<{ limit: number; cursor: string }> => {
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit === null ? DEFAULT_REVIEW_PAGE : Number(rawLimit);
    if (rawLimit === "" || !isInteger(limit, 1, MAX_REVIEW_PAGE)) {
      return fail(`limit must be a whole number from 1 to ${MAX_REVIEW_PAGE}`);
    }
    const cursor = url.searchParams.get("cursor") ?? "";
    if (cursor.length > MAX_REVIEW_CURSOR) return fail(`cursor holds at most ${MAX_REVIEW_CURSOR} characters`);
    return { ok: true, value: { limit, cursor } };
  };

  const firstIssue = (issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string => {
    const [issue] = issues;
    if (issue === undefined) return "the body does not match the contract";
    const field = issue.path.map(String).join(".");
    return field === "" ? issue.message : `${field}: ${issue.message}`;
  };

  // The comments of one artifact. Anyone the read resolver lets read the artifact comments on it and
  // replies, and the rows live in the owner's tenant object beside the artifact.
  const commentRoutes = async (
    request: Request,
    url: URL,
    account: AccountDb,
    store: ArtifactStore,
    caller: Caller,
    name: string,
    tail: readonly string[],
    now: number,
  ): Promise<Response> => {
    const [artifactCommentId, replies, ...extra] = tail;
    if (extra.length > 0 || (replies !== undefined && replies !== "replies")) return error(404, "not found");
    const allowed =
      artifactCommentId === undefined ? ["GET", "POST"] : replies === undefined ? ["PATCH"] : ["GET", "POST"];
    if (!allowed.includes(request.method)) return error(405, "method not allowed");
    const granted = await readTarget(account, store, caller.userId, name, now);
    if (granted instanceof Response) return granted;
    const target = reviewTargetOf(granted);
    const author = async () => ({
      userId: caller.userId,
      email: await emailForUser(account, caller.userId),
      device: caller.name,
    });
    if (artifactCommentId === undefined && request.method === "GET") {
      const page = reviewLimit(url);
      if (!page.ok) return error(400, page.error);
      const rawVersion = url.searchParams.get("artifactVersion");
      const rev = rawVersion === null ? null : Number(rawVersion);
      if (rev !== null && (rawVersion === "" || !isInteger(rev, 0, MAX_INT32))) {
        return error(400, "artifactVersion must be a whole number of 0 or more");
      }
      const rawStatus = url.searchParams.get("status");
      const status = rawStatus === null ? null : ArtifactCommentStatusSchema.safeParse(rawStatus);
      if (status !== null && !status.success) return error(400, "status must be Open or Resolved");
      return reviewAnswer(
        await store.commentPage({
          ...target,
          artifactVersion: rev,
          status: status === null ? null : status.data,
          ...page.value,
        }),
      );
    }
    if (artifactCommentId === undefined) {
      const parsed = ArtifactCommentCreateSchema.safeParse(await readJson(request));
      if (!parsed.success) return error(400, firstIssue(parsed.error.issues));
      return reviewAnswer(
        await store.postComment({
          ...target,
          artifactVersion: parsed.data.artifactVersion ?? null,
          body: parsed.data.body,
          quote: parsed.data.quote ?? null,
          author: await author(),
          sessionId: parsed.data.sessionId ?? null,
          at: now,
        }),
        201,
      );
    }
    if (replies === undefined) {
      const parsed = ArtifactCommentStatusChangeSchema.safeParse(await readJson(request));
      if (!parsed.success) return error(400, firstIssue(parsed.error.issues));
      return reviewAnswer(
        await store.setCommentStatus({
          ...target,
          artifactCommentId,
          status: parsed.data.status,
          callerUserId: caller.userId,
          at: now,
        }),
      );
    }
    if (request.method === "GET") {
      const page = reviewLimit(url);
      if (!page.ok) return error(400, page.error);
      return reviewAnswer(await store.replyPage({ ...target, artifactCommentId, ...page.value }));
    }
    const parsed = ArtifactReplyCreateSchema.safeParse(await readJson(request));
    if (!parsed.success) return error(400, firstIssue(parsed.error.issues));
    return reviewAnswer(
      await store.postReply({
        ...target,
        artifactCommentId,
        body: parsed.data.body,
        author: await author(),
        sessionId: parsed.data.sessionId ?? null,
        at: now,
      }),

      201,
    );
  };

  const artifacts = async (
    request: Request,
    url: URL,
    account: AccountDb,
    store: ArtifactStore,
    caller: Caller,
    rawName: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    const host = deps.artifacts;
    if (host === null) {
      return error(404, "this recall publishes no artifacts; its deployment names no artifact hostname");
    }
    const { bucket } = host;
    const { userId } = caller;
    const now = deps.now();
    if (rawName === undefined) {
      if (request.method !== "GET") return error(405, "method not allowed");
      return artifactsListing(url, account, store, host, userId, now, true);
    }
    // An artifact answers a PUT, a GET and a DELETE and never a POST, so the adopt cannot be
    // shadowed by an artifact named adopt.
    if (rawName === "adopt" && rest.length === 0 && request.method === "POST") {
      return json({ adopted: await store.adoptArtifacts(userId) });
    }
    const name = parseName(decodeSegment(rawName) ?? "");
    if (!name.ok) return error(400, name.error);
    // Under a name the next segment is a route word and nothing else, which is what frees `shares`
    // beside `files` and is the same rule the artifact hostname holds: no position where a name or
    // a file path meets a route.
    const [word, ...tail] = rest;
    if (word === "shares") {
      if (tail.length > 1) return error(404, "not found");
      return artifactShareRoutes(request, url, account, store, host, userId, name.value, tail[0], now);
    }
    if (word === "files") {
      if (request.method !== "GET") return error(405, "method not allowed");
      const decoded = tail.map(decodeSegment);
      const subpath = decoded.every((segment) => segment !== null) ? decoded.join("/") : "";
      const lost = (): Response => error(404, `no file ${subpath} in artifact ${name.value}`);
      if (subpath === "") return lost();
      const granted = await readTarget(account, store, userId, name.value, now);
      if (granted instanceof Response) return granted.status === 404 ? lost() : granted;
      return versionFile(request, url, store, bucket, granted, subpath, lost);
    }
    if (word === "versions") return versionRoutes(request, account, store, host, caller, name.value, tail, now);
    if (word === "comments") return commentRoutes(request, url, account, store, caller, name.value, tail, now);
    if (word !== undefined) return error(404, "not found");
    if (request.method === "PUT") return publish(request, url, account, store, host, caller, name.value, null);
    if (request.method === "DELETE") return unpublish(account, store, bucket, caller, name.value, false);

    if (request.method !== "GET") return error(405, "method not allowed");
    // The same artifact a read of one of its files names, so a shared artifact never answers its
    // files over the API while refusing to say anything about itself.
    const granted = await readTarget(account, store, userId, name.value, now);
    if (granted instanceof Response) return granted;
    const { record } = granted;
    return json({ artifact: viewOf(host, record, await sharesHeld(account, host, record, userId, now)) });
  };

  const vectorScores = async (
    db: TenantDb,
    userId: string,
    input: SearchInput,
    types: MemoryType[],
  ): Promise<Scored[]> => {
    const [vector] = await deps.embedder.embed([input.query]);
    if (!vector) throw new Error("the embedder answered the query with no vector");
    const scored: Scored[] = [];
    for (const candidate of await vectorCandidates(db, userId, input.scope, types)) {
      const score = dot(vector, candidate.embedding);
      if (score >= input.minScore) scored.push({ memoryId: candidate.memoryId, score });
    }
    return scored.sort((left, right) => right.score - left.score);
  };

  const textScores = async (
    db: TenantDb,
    userId: string,
    input: SearchInput,
    types: MemoryType[],
  ): Promise<string[]> => {
    const match = ftsQuery(input.query);
    return match === null ? [] : textCandidates(db, userId, input.scope, types, match);
  };

  // Every memory the query matches, best first, before scope has anything to say about it. The
  // whole match set comes back rather than a page of it, because what a search answers with counts
  // the matches and divides them by scope; the cap below bounds only what is ranked and shown.
  const matches = async (db: TenantDb, userId: string, input: SearchInput, types: MemoryType[]): Promise<Scored[]> => {
    if (input.mode === "vector") return vectorScores(db, userId, input, types);
    if (input.mode === "text") {
      const text = await textScores(db, userId, input, types);
      return reciprocalRankFusion([text]).map(([memoryId, score]) => ({ memoryId, score }));
    }
    const [vector, text] = await Promise.all([
      vectorScores(db, userId, input, types),
      textScores(db, userId, input, types),
    ]);
    return reciprocalRankFusion([vector.map(({ memoryId }) => memoryId), text]).map(([memoryId, score]) => ({
      memoryId,
      score,
    }));
  };

  const hydrate = async (db: TenantDb, userId: string, ranked: Scored[], inScope: ReadonlySet<string>) => {
    if (ranked.length === 0) return [];
    const described = await describeMemories(
      db,
      userId,
      ranked.map(({ memoryId }) => memoryId),
    );
    const byId = new Map(described.map((memory) => [memory.memoryId, memory]));
    return ranked.flatMap(({ memoryId, score }) => {
      const memory = byId.get(memoryId);
      return memory ? [{ memory, score, inScope: inScope.has(memoryId) }] : [];
    });
  };

  // One search, cut once. Every match is scored, the tags of every match are read in one seek per
  // memory, and the head of the ranking is read back whole: three statements whatever the corpus
  // holds, and the last of them reads at most as many rows as the caller asked to see.
  //
  // The scope read covers the whole match set and not a window of it, because the two things it
  // feeds both have to: a count per scope that does not sum to the count beside it tells a caller
  // to narrow on a number that was never true, and a sort key resolved for only part of the list
  // is a filter wearing a sort key's name.
  //
  // So the match set is what this costs, and `minScore` is what sets it. On a corpus of four
  // hundred, ten matches read 468 rows and four hundred read 2384 — the tags of a match are read
  // whether or not it is shown. A caller that wants the floor low wants a corpus it has already
  // narrowed with `scope`.
  const searched = async (
    db: TenantDb,
    userId: string,
    input: SearchInput,
    types: MemoryType[],
  ): Promise<SearchResults> => {
    const found = await matches(db, userId, input, types);
    const tags =
      found.length === 0
        ? []
        : await tagsOfMemories(
            db,
            found.map(({ memoryId }) => memoryId),
          );
    const inScope = new Set(tags.filter(([, tag]) => input.preferScope.includes(tag)).map(([memoryId]) => memoryId));
    const counts = new Map<string, number>();
    for (const [, tag] of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return {
      count: found.length,
      results: await hydrate(db, userId, rankByScope(found, inScope, input.limit), inScope),
      scopes: [...counts]
        .map(([scope, count]) => ({ scope, count }))
        .sort((left, right) => right.count - left.count || left.scope.localeCompare(right.scope)),
    };
  };

  // What goes in front of a prompt: the same search, by meaning alone, over everything, with the
  // count and the scopes dropped because the hook prints what it is given and never pages.
  //
  // It inherits that search's cost, and this is the path that runs on every prompt, so `minScore`
  // is doing more work here than its name suggests: the hook's 0.65 leaves single digits of a
  // four-hundred-memory corpus to read tags for, and a floor near zero leaves all of it. The
  // ceiling on `limit` bounds what comes back, not what is read.
  const injected = async (db: TenantDb, userId: string, input: InjectInput): Promise<MemoryHit[]> =>
    (await searched(db, userId, { ...input, scope: [], mode: "vector" }, [])).results;

  const v2MemoriesList = async (url: URL, db: TenantDb, caller: Caller): Promise<Response> => {
    const input = parseMemoryList(url.searchParams, sortInForce(url, MEMORY_SORTS).sort);
    if (!input.ok) return error(400, input.error);
    const cursor = decodeCursor(input.value.cursor, memoryCursorDirection(input.value.sort));
    if (!cursor) return error(400, "cursor is malformed; pass the nextCursor of a previous page");
    const page = await listMemories(db, caller.userId, input.value, cursor);
    return json({ memories: page.memories.map(memoryView), nextCursor: page.nextCursor });
  };

  const v2MemorySearch = async (request: Request, db: TenantDb, caller: Caller): Promise<Response> => {
    const input = parseSearchMemories(await readJson(request));
    if (!input.ok) return error(400, input.error);
    return json(searchResultsView(await searched(db, caller.userId, input.value.search, input.value.types)));
  };

  // What the prompt hook calls on every prompt, kept apart from the search beside it because the
  // two want different things: this one is bounded, carries no body and never pages, and a person
  // searching deliberately wants the count and the scopes that one leaves out.
  const v2MemoryInject = async (request: Request, db: TenantDb, caller: Caller): Promise<Response> => {
    const input = parseInjectMemories(await readJson(request));
    if (!input.ok) return error(400, input.error);
    const found = await injected(db, caller.userId, input.value);
    return json({ hits: found.map(injectedMemoryView) });
  };

  const v2MemorySave = async (request: Request, db: TenantDb, caller: Caller, name: string): Promise<Response> => {
    const input = parseSaveMemory(await readJson(request));
    if (!input.ok) return error(400, input.error);
    const [vector] = await deps.embedder.embed([embeddingText(name, input.value.description, input.value.body)]);
    if (!vector) throw new Error("the embedder answered the memory with no vector");
    const saved = await saveMemory(db, caller.userId, name, input.value, quantize(vector), deps.now());
    return json({ memory: memoryView(saved.memory) }, saved.created ? 201 : 200);
  };

  // Recalling a memory is a write, so it is a POST and the GET beside it is a read and nothing
  // more. `/v1` folded the two into one GET behind a query parameter, which left every reader of a
  // memory deciding whether it meant to count as one.
  const v2MemoryRecall = async (db: TenantDb, caller: Caller, name: string): Promise<Response> => {
    const memory = await getMemory(db, caller.userId, name);
    if (!memory) return error(404, `no memory named ${name}`);
    const [recalled] = await recall(db, caller.userId, [memory.memoryId], deps.now());
    if (!recalled) return error(404, `no memory named ${name}`);
    return json({ memory: memoryView(recalled) });
  };

  // A memory answers a GET, a PUT and a DELETE at its own name and never a POST, which is what
  // frees `search` beside it and `recall` below it: no position where a slug meets a route word.
  const v2Memories = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    rawName: string | undefined,
    word: string | undefined,
  ): Promise<Response> => {
    const db = env.DB;
    if (rawName === undefined) {
      return request.method === "GET" ? v2MemoriesList(url, db, caller) : error(405, "method not allowed");
    }
    if (rawName === "search" && word === undefined && request.method === "POST") {
      return v2MemorySearch(request, db, caller);
    }
    if (rawName === "inject" && word === undefined && request.method === "POST") {
      return v2MemoryInject(request, db, caller);
    }
    const name = parseMemoryName(decodeSegment(rawName) ?? "");
    if (!name.ok) return error(400, name.error);
    if (word === "recall") {
      if (request.method !== "POST") return error(405, "method not allowed");
      return v2MemoryRecall(db, caller, name.value);
    }
    if (word !== undefined) return error(404, "not found");
    if (request.method === "PUT") return v2MemorySave(request, db, caller, name.value);
    if (request.method !== "GET" && request.method !== "DELETE") return error(405, "method not allowed");
    const memory = await getMemory(db, caller.userId, name.value);
    if (!memory) return error(404, `no memory named ${name.value}`);
    if (request.method === "GET") return json({ memory: memoryView(memory) });
    await deleteMemory(db, caller.userId, memory.memoryId);
    return new Response(null, { status: 204 });
  };

  // One peek asked of one session: the row this ask placed and what the bus made of handing it to
  // the host the session runs on, or the peek the session already held, which cost this ask
  // nothing and so has no outcome of its own to report. A session this account is not running
  // right now is no peek at all, since the transcript the summariser reads lives on that host.
  type AskedPeek = { placed: true; peek: V2Peek; outcome: Outcome } | { placed: false; peek: V2Peek };

  const askPeek = async (env: TenantEnv, userId: string, sessionId: string, now: number): Promise<AskedPeek | null> => {
    const toDeviceId = await liveSessionDevice(env.DB, userId, sessionId, now);
    if (toDeviceId === null) return null;
    // A digest the session already holds is the answer to this ask too, and a request a summariser
    // is still working on is the one to wait on: either way nothing summarises that transcript
    // twice.
    const held = reusablePeek(await listPeeks(env.DB, userId, sessionId), now);
    if (held !== null) return { placed: false, peek: peekView(held) };
    const peek = await requestPeek(env.DB, userId, sessionId, crypto.randomUUID(), now);
    const outcome = await mailboxFor(env, userId).peek({
      peekId: peek.peekId,
      sessionId,
      toDeviceId,
      requestedAt: now,
    });
    // Nothing is going to answer a peek no host took, and a pending row is what the next ask waits
    // on, so the row goes with the refusal rather than holding the asks behind it to a request
    // that was never summarised.
    if (outcome.state === "untaken") await dropPeek(env.DB, userId, sessionId, peek.peekId);
    return { placed: true, peek: peekView(peek), outcome };
  };

  // The wait a read back takes between reads. The Worker has no thread to sleep, so it waits on the
  // timer src/mailbox.ts already waits on for a receipt.
  const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  // Who a tool is addressing, read off the two listings a send and a peek both resolve against.
  // api::resolve_target reads the same two in the same order on the stdio side.
  const addressed = async (env: TenantEnv, userId: string, to: string, now: number): Promise<Parsed<SendTarget>> => {
    const [devices, sessions, labels] = await Promise.all([
      listDevices(env.ACCOUNT, userId),
      listSessions(env.DB, userId, now),
      readLabels(env.DB, userId),
    ]);
    return resolveTarget(devices, labels, sessions, to);
  };

  // A usage call names a repository by a tail of the tag it was recorded under, so the name is
  // resolved against the ones on record before anything is counted.
  const forRepo = async (db: TenantDb, userId: string, named: string | null): Promise<Parsed<string | null>> =>
    named === null ? { ok: true, value: null } : matchRepo(await usageRepos(db, userId), named);

  // The two usage readings read what the stats page and the session page read, under a window the
  // caller names rather than the fixed ones those pages hold. The recall_usage and
  // recall_session_usage tools answer with them, and so do `GET /v2/usage` and `/v2/usage/sessions`.
  const usage = async (db: TenantDb, userId: string, args: Record<string, unknown>): Promise<Parsed<UsageReport>> => {
    const asked = parseUsageArgs(args, deps.now());
    if (!asked.ok) return asked;
    const repo = await forRepo(db, userId, asked.value.repo);
    if (!repo.ok) return repo;
    const query = { ...asked.value, repo: repo.value };
    return { ok: true, value: usageReport(query, await readUsage(db, userId, query)) };
  };

  const sessionUsage = async (
    db: TenantDb,
    userId: string,
    args: Record<string, unknown>,
  ): Promise<Parsed<{ from: string; to: string; repo: string | null; sessions: SessionUsageReport[] }>> => {
    const now = deps.now();
    const asked = parseSessionUsageArgs(args, now);
    if (!asked.ok) return asked;
    const repo = await forRepo(db, userId, asked.value.repo);
    if (!repo.ok) return repo;
    const { window, session, limit } = asked.value;
    // A session is named by its id, by the name its harness gave it or by the handle every
    // listing shows, live or long over, which is what findSession resolves for the CLI.
    const found = session === "" ? null : findSessionRow(db, userId, session, now);
    if (session !== "" && found === null) return { ok: false, error: `no session named ${session}` };
    const query = { window, sessionId: found === null ? "" : found.row.sessionId, repo: repo.value, limit };
    const sessions = await readSessionUsage(db, userId, query, now);
    if (session !== "" && sessions.length === 0) return { ok: false, error: `${session} spent nothing in this window` };
    return {
      ok: true,
      value: {
        from: window?.from ?? usageDay(0),
        to: window?.to ?? usageDay(now),
        repo: query.repo,
        sessions: sessions.map(sessionUsageReport),
      },
    };
  };

  const runTool = (env: TenantEnv, caller: Caller, origin: string): RunTool => {
    // Every tool but the two listings and the send one reads or writes a memory, which is a row of
    // this account's own.
    const db = env.DB;
    const { userId } = caller;
    const refused = (reason: string): ToolResult => ({ ok: false, error: `recall: ${reason}` });
    const document = (value: unknown): ToolResult => ({ ok: true, text: JSON.stringify(value) });
    const saved = async (name: string, input: SaveInput): Promise<ToolResult> => {
      const [vector] = await deps.embedder.embed([embeddingText(name, input.description, input.body)]);
      if (!vector) throw new Error("the embedder answered the memory with no vector");
      const written = await saveMemory(db, userId, name, input, quantize(vector), deps.now());
      return document({ name: written.memory.name, created: written.created, tags: written.memory.tags });
    };
    const reported = (read: Parsed<unknown>): ToolResult => (read.ok ? document(read.value) : refused(read.error));
    const route = (method: string, path: string, body?: unknown): Promise<Response> => {
      const init: RequestInit =
        body === undefined
          ? { method }
          : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
      return api(new Request(`${origin}${path}`, init), env, caller);
    };
    const failed = async (response: Response): Promise<ToolResult> => {
      const answer: { error: string } = await response.json();
      return refused(answer.error);
    };
    // A route that answers 204 has no document of its own, so the tool answers `done` for it.
    const routed = async (method: string, path: string, body?: unknown, done?: unknown): Promise<ToolResult> => {
      const response = await route(method, path, body);
      if (!response.ok) return failed(response);
      return document(response.status === 204 ? done : await response.json());
    };
    return async (call: ToolCall): Promise<ToolResult> => {
      const definition = TOOLS.find((tool) => tool.name === call.name);
      if (definition === undefined) return refused(`no tool named ${call.name}`);
      const args = toolArguments(definition, call.arguments);
      if (!args.ok) return refused(args.error);
      if (call.name === "recall_inbox_post") return routed("POST", "/v2/inbox", args.value);
      if (call.name === "recall_inbox_mark_read") return routed("POST", "/v2/inbox/read", args.value);
      if (call.name === "recall_inbox_thread") {
        const { id, ...filters } = args.value;
        const query = new URLSearchParams(Object.entries(filters).map(([key, value]) => [key, String(value)]));
        return routed("GET", `/v2/inbox/${encodeURIComponent(String(id))}?${query}`);
      }
      if (call.name === "recall_inbox_archive") return routed("POST", "/v2/inbox/archive", args.value, { done: true });
      if (call.name === "recall_inbox_delete") return routed("POST", "/v2/inbox/delete", args.value, { done: true });
      if (call.name === "recall_inbox_threads") {
        const query = new URLSearchParams(Object.entries(args.value).map(([key, value]) => [key, String(value)]));
        return routed("GET", `/v2/inbox/threads?${query}`);
      }
      if (call.name === "recall_inbox_withdraw") {
        const { id, session_id: sessionId } = args.value;
        return routed("POST", `/v2/inbox/${encodeURIComponent(String(id))}/withdraw`, { sessionId });
      }
      if (call.name === "recall_inbox_thread_read") {
        const { id, ...context } = args.value;
        return routed("POST", `/v2/inbox/${encodeURIComponent(String(id))}/read`, context, { done: true });
      }
      if (call.name === "recall_inbox_unread") {
        const query = new URLSearchParams(Object.entries(args.value).map(([key, value]) => [key, String(value)]));
        return routed("GET", `/v2/inbox?${query}`);
      }
      if (call.name.startsWith("recall_work_")) {
        const { session_id: sessionId, itemId, projectId, referenceId, questionId, ...input } = args.value;
        const segment = (id: unknown) => encodeURIComponent(String(id));
        const item = `/v2/work/items/${segment(itemId)}`;
        const questions = `${item}/questions`;
        const project = `/v2/work/projects/${segment(projectId)}`;
        const body = { ...input, sessionId };
        const get = (path: string) => {
          const query = new URLSearchParams(Object.entries(input).map(([key, value]) => [key, String(value)]));
          return routed("GET", `${path}?${query}`);
        };
        switch (call.name) {
          case "recall_work_projects":
            return get("/v2/work/projects");
          case "recall_work_items":
            return get("/v2/work/items");
          case "recall_work_targets":
            return get("/v2/work/reference-targets");
          case "recall_work_project_create":
            return routed("POST", "/v2/work/projects", body);
          case "recall_work_project_archive":
            return routed("POST", `${project}/archive`, body);
          case "recall_work_project_add":
            return routed("POST", `${project}/items`, body);
          case "recall_work_project_remove":
            return routed("DELETE", `${project}/items/${segment(itemId)}`, body);
          case "recall_work_item_create":
            return routed("POST", "/v2/work/items", body);
          case "recall_work_item":
            return routed("GET", questionId === undefined ? item : `${item}?question=${segment(questionId)}`);
          case "recall_work_timeline":
            return get(`${item}/timeline`);
          case "recall_work_brief":
            return routed("GET", `${item}/brief`);
          case "recall_work_item_edit":
            return routed("PATCH", item, body);
          case "recall_work_transition":
            return routed("POST", `${item}/transitions`, body);
          case "recall_work_assign":
            return routed("PUT", `${item}/assignment`, body);
          case "recall_work_note":
            return routed("POST", `${item}/notes`, body);
          case "recall_work_reference_add":
            return routed("POST", `${item}/references`, body);
          case "recall_work_reference_remove":
            return routed("DELETE", `${item}/references/${segment(referenceId)}`, body, { done: true });
          case "recall_work_decisions":
            return routed("GET", "/v2/work/decisions");
          case "recall_work_ask":
            return routed("POST", questions, body);
          case "recall_work_answer":
            return routed("PUT", `${questions}/${segment(questionId)}/answer`, body);
          case "recall_work_withdraw":
            return routed("POST", `${questions}/${segment(questionId)}/withdraw`, body, { done: true });
          case "recall_work_columns":
            return routed("GET", "/v2/work/columns");
          case "recall_work_column_create":
            return routed("POST", "/v2/work/columns", input);
          case "recall_work_columns_reorder":
            return routed("PUT", "/v2/work/columns/order", input);
          case "recall_work_column_rename":
          case "recall_work_column_hide": {
            const { columnId, ...fields } = input;
            const field = call.name === "recall_work_column_rename" ? "name" : "hidden";
            return routed("PUT", `/v2/work/columns/${segment(columnId)}/${field}`, fields);
          }
          case "recall_work_place":
            return routed("PUT", `${item}/column`, body);
        }
      }
      if (call.name === "recall_search") {
        const input = parseSearchArgs(args.value);
        if (!input.ok) return refused(input.error);
        const { query, scope, mode } = input.value;
        // No `preferScope`: this connector runs in no working copy, so there is no scope to rank
        // by and score alone settles the order. The stdio server has a repo tag and passes one.
        const found = await searched(
          db,
          userId,
          { query, scope, preferScope: [], mode, limit: SEARCH_LIMIT, minScore: DEFAULT_MIN_SCORE },
          [],
        );
        return document(searchResultsView(found));
      }
      if (call.name === "recall_get") {
        const input = parseNameArgs(args.value);
        if (!input.ok) return refused(input.error);
        const memory = await getMemory(db, userId, input.value.name);
        if (memory === null) return refused(`no memory named ${input.value.name}`);
        const [recalled] = await recall(db, userId, [memory.memoryId], deps.now());
        return { ok: true, text: renderMemory(recalled ?? memory) };
      }
      if (call.name === "recall_list") {
        const input = parseListArgs(args.value);
        if (!input.ok) return refused(input.error);
        const sort = "newest";
        const cursor = decodeCursor(input.value.cursor, memoryCursorDirection(sort));
        if (!cursor) return refused("cursor is malformed; pass the nextCursor of a previous page");
        const page = await listMemories(db, userId, { ...input.value, types: [], sort }, cursor);
        return document({ memories: page.memories, nextCursor: page.nextCursor });
      }
      if (call.name === "recall_save") {
        const input = parseSaveArgs(args.value);
        if (!input.ok) return refused(input.error);
        const name = parseName(input.value.name);
        if (!name.ok) return refused(name.error);
        return saved(name.value, input.value);
      }
      if (call.name === "recall_edit") {
        const input = parseEditArgs(args.value);
        if (!input.ok) return refused(input.error);
        const memory = await getMemory(db, userId, input.value.name);
        if (memory === null) return refused(`no memory named ${input.value.name}`);
        return saved(memory.name, editedMemory(memory, input.value));
      }
      if (call.name === "recall_delete") {
        const input = parseNameArgs(args.value);
        if (!input.ok) return refused(input.error);
        const memory = await getMemory(db, userId, input.value.name);
        if (memory === null) return refused(`no memory named ${input.value.name}`);
        await deleteMemory(db, userId, memory.memoryId);
        return document({ deleted: memory.name });
      }
      // The two listings read what the routes behind `recall sessions` and `recall devices` read,
      // cut to the fields the tool descriptions name.
      if (call.name === "recall_sessions") {
        return document((await listedSessions(db, caller)).map(sessionDigest));
      }
      if (call.name === "recall_devices") {
        return document((await listedDevices(env, caller)).map(deviceDigest));
      }
      // A peek asks and then reads back, since the digest is written by the host and never by the
      // call that asked for it. A peek no host took is an error: nothing is kept for a host that
      // attaches later, so there is nothing to read back and the caller is told why.
      if (call.name === "recall_peek") {
        const asking = parsePeekArgs(args.value);
        if (!asking.ok) return refused(asking.error);
        const { session } = asking.value;
        const at = deps.now();
        const peeked = await addressed(env, userId, session, at);
        if (!peeked.ok) return refused(peeked.error);
        const { toSessionId } = peeked.value;
        if (toSessionId === "") {
          return refused(
            `${session} names a host, and a peek asks one session; name a session as recall_sessions shows it`,
          );
        }
        const asked = await askPeek(env, userId, toSessionId, at);
        if (asked === null) return refused(`no session ${toSessionId} running on this account`);
        if (asked.placed && asked.outcome.state === "untaken") {
          return refused(`no host took the peek of ${session}: ${asked.outcome.reason}`);
        }
        const peek = await readBackPeek(
          asked.peek,
          async () => {
            const read = await readPeek(db, userId, toSessionId, asked.peek.peekId);
            return read === null ? null : peekView(read);
          },
          delay,
        );
        return document({ sessionId: toSessionId, peek });
      }
      // These four ask the /v2 route `recall sessions` and `recall devices` call, so its owner
      // checks, its name resolution and the document it answers hold here unchanged.
      if (call.name === "recall_session_find") {
        const { session, file, since } = args.value;
        if (
          typeof session !== "string" ||
          session === "" ||
          session === "." ||
          session === ".." ||
          session.includes("/")
        ) {
          return refused("session must be a session id, a name or a handle, and cannot be empty, . or .. or hold /");
        }
        if (file !== undefined && typeof file !== "string") return refused("file must be a string");
        const cursor = parseRecordCursor(since === undefined ? "0" : typeof since === "number" ? String(since) : null);
        if (!cursor.ok) return refused(cursor.error);
        const found = await route("GET", `/v2/sessions/${encodeURIComponent(session)}`);
        if (!found.ok) return failed(found);
        const stored: { session: { sessionId: string }; files: RecordedFile[] } = await found.json();
        // One window of one file, read forward as the dashboard follows a file, and where to read
        // on from: the rest of this file, then the next file the session holds.
        const at = file === undefined ? 0 : stored.files.findIndex((held) => held.file === file);
        const held = stored.files[at];
        if (held === undefined) {
          if (file === undefined) return document({ ...stored, transcript: null });
          return refused(`session ${stored.session.sessionId} has no ${file} on record`);
        }
        const { sessionId } = stored.session;
        const bucket = env.TRANSCRIPTS;
        const spans = await recordSpansSince(bucket, userId, sessionId, held.file, cursor.value);
        if (cursor.value > 0 && spans[0]?.from !== cursor.value) {
          return refused(`since must be 0 or a since next gave; no append of ${held.file} starts at ${cursor.value}`);
        }
        const window = followedRecords(spans, cursor.value, TRANSCRIPT_STEP_BYTES);
        let records = "";
        if (window.through > window.from) {
          const read = await readRecordWindow(bucket, userId, sessionId, held.file, window.from, window.through);
          if (read === null) {
            return refused(
              `the archive holds no unbroken run of ${held.file} from ${window.from} to ${window.through}`,
            );
          }
          records = await new Response(read).text();
        }
        const following = stored.files[at + 1];
        const next =
          window.through < held.records
            ? { session: sessionId, file: held.file, since: window.through }
            : following === undefined
              ? null
              : { session: sessionId, file: following.file, since: 0 };
        const { from, through } = window;
        return document({ ...stored, transcript: { file: held.file, from, through, records, next } });
      }
      if (call.name === "recall_session_search") {
        const { query, limit } = args.value;
        if (typeof query !== "string") return refused("query must be a string");
        if (limit !== undefined && typeof limit !== "number") return refused("limit must be a number");
        const params = new URLSearchParams({ q: query });
        if (limit !== undefined) params.set("limit", String(limit));
        return routed("GET", `/v2/history?${params}`);
      }
      // A label names a session as a send or a peek names one, which is how `recall sessions
      // --label` resolves it before it calls the route.
      if (call.name === "recall_session_label") {
        const { session, label } = args.value;
        if (typeof session !== "string" || typeof label !== "string") {
          return refused("session and label must be strings");
        }
        const target = await addressed(env, userId, session, deps.now());
        if (!target.ok) return refused(target.error);
        const { toSessionId } = target.value;
        if (toSessionId === "") {
          return refused(
            `${session} names a host, and a label names one session; name a session as recall_sessions shows it`,
          );
        }
        return routed("PUT", `/v2/sessions/${toSessionId}/label`, { label }, { sessionId: toSessionId, label });
      }
      if (call.name === "recall_device_revoke") {
        const { device } = args.value;
        if (typeof device !== "string") return refused("device must be a string");
        return routed("DELETE", `/v2/devices/${encodeURIComponent(device)}`, undefined, { revoked: device });
      }
      if (call.name === "recall_usage") return reported(await usage(db, userId, args.value));
      if (call.name === "recall_session_usage") return reported(await sessionUsage(db, userId, args.value));
      const input = parseSendArgs(args.value);
      if (!input.ok) return refused(input.error);
      const now = deps.now();
      const target = await addressed(env, userId, input.value.to, now);
      if (!target.ok) return refused(target.error);
      if (new TextEncoder().encode(input.value.message).byteLength > MAX_BODY_BYTES) {
        return refused(`message must hold at most ${MAX_BODY_BYTES} bytes`);
      }
      const sender: Sender = { deviceId: caller.deviceId, host: caller.host, name: caller.name };
      const message: SendInput = {
        kind: "news",
        toDeviceId: target.value.toDeviceId,
        toSessionId: target.value.toSessionId,
        fromSessionId: "",
        body: input.value.message,
      };
      const sent = await mailboxFor(env, userId).publish(message, sender, now);
      return document({
        messageId: sent.message.messageId,
        toDeviceId: sent.message.toDeviceId,
        toSessionId: sent.message.toSessionId,
        sessions: target.value.handles.length,
        handles: target.value.handles,
      });
    };
  };

  // The API a host speaks, which is the first version with its sentinels and its epoch integers
  // taken out.
  //
  // A caller is proved once, here, and handed to every handler below with the database it reads.
  // No handler under this branch reaches back into the environment for a binding once the caller
  // is known, which is what lets the whole branch move behind a Durable Object unchanged.
  const listedDevices = async (env: TenantEnv, caller: Caller): Promise<V2Device[]> => {
    const [listed, labels] = await Promise.all([
      listDevices(env.ACCOUNT, caller.userId),
      readLabels(env.DB, caller.userId),
    ]);
    return listed.map((device) => deviceView(device, labels.hosts, caller.deviceId));
  };

  const listedSessions = async (db: TenantDb, caller: Caller): Promise<V2Session[]> => {
    const [listed, labels] = await Promise.all([
      listSessions(db, caller.userId, deps.now()),
      readLabels(db, caller.userId),
    ]);
    return listed.map((session) => sessionView(session, labels, caller.deviceId));
  };

  const v2Devices = async (
    request: Request,
    env: TenantEnv,
    caller: Caller,
    deviceId: string | undefined,
  ): Promise<Response> => {
    if (deviceId === undefined) {
      if (request.method !== "GET") return error(405, "method not allowed");
      return json({ devices: await listedDevices(env, caller) });
    }
    // No `current`: a client revokes its own login by reading its row off the listing, where
    // `current` already says which one it is. A path segment that means a different device
    // depending on who sent the request is one `curl` cannot be used to reason about.
    if (request.method !== "DELETE") return error(405, "method not allowed");
    if (!(await revokeDevice(env.ACCOUNT, caller.userId, deviceId))) return error(404, `no device ${deviceId}`);
    await mailboxFor(env, caller.userId).revoke(deviceId);
    return new Response(null, { status: 204 });
  };

  const v2SessionsList = async (db: TenantDb, caller: Caller): Promise<Response> =>
    json({ sessions: await listedSessions(db, caller) });

  // Every file of a session the archive holds, which is the files the records hold and nothing
  // else.
  const v2FilesOf = async (bucket: R2Bucket, userId: string, sessionId: string): Promise<RecordedFile[]> =>
    (await recordFiles(bucket, userId, sessionId)).sort((left, right) => left.file.localeCompare(right.file));

  const v2Session = async (bucket: R2Bucket, db: TenantDb, caller: Caller, target: string): Promise<Response> => {
    const found = await findSession(db, caller.userId, target, deps.now());
    if (!found) return error(404, `no session named ${target}`);
    const [files, labels, peeks] = await Promise.all([
      v2FilesOf(bucket, caller.userId, found.session.sessionId),
      readLabels(db, caller.userId),
      listPeeks(db, caller.userId, found.session.sessionId),
    ]);
    return json({
      session: pastSessionView(found.session, labels),
      matches: found.matches,
      files,
      peeks: peeks.map(peekView),
    });
  };

  // The transcript files a session has on record. One path, one shape.
  const v2Files = async (
    request: Request,
    bucket: R2Bucket,
    db: TenantDb,
    caller: Caller,
    sessionId: string,
  ): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    if (!(await sessionOnRecord(db, caller.userId, sessionId))) return error(404, `no session ${sessionId}`);
    const [files, counted] = await Promise.all([
      v2FilesOf(bucket, caller.userId, sessionId),
      countedFiles(db, caller.userId, sessionId),
    ]);
    return json({ files, counted });
  };

  // One file of a session's transcript, read back. A host sends records, and the records endpoint
  // is the one way prose enters the archive.
  const v2Transcript = async (
    request: Request,
    url: URL,
    bucket: R2Bucket,
    db: TenantDb,
    caller: Caller,
    sessionId: string,
  ): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    if (!(await sessionOnRecord(db, caller.userId, sessionId))) return error(404, `no session ${sessionId}`);
    const file = parseTranscriptFile(url.searchParams.get("file"));
    if (!file.ok) return error(400, file.error);
    const recorded = await readRecords(bucket, caller.userId, sessionId, file.value);
    if (recorded === null) return error(404, `session ${sessionId} has no ${file.value} on record`);
    return new Response(recorded, {
      headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" },
    });
  };

  const v2Usage = async (request: Request, db: TenantDb, caller: Caller, sessionId: string): Promise<Response> => {
    if (request.method !== "POST") return error(405, "method not allowed");
    const now = deps.now();
    const input = parseUsageDelta(await readJson(request), now, USAGE_EPOCH, DAY_MS);
    if (!input.ok) return error(400, input.error);
    await recordUsage(db, caller.userId, sessionId, input.value, now);
    return new Response(null, { status: 204 });
  };

  // A stretch of a session's transcript as the records it holds, and the whole of what that costs:
  // the records are stored, read for turns, chunked, embedded and written to the index before the
  // response goes back. Embedding is a subrequest and so is wall clock rather than billed CPU,
  // which is what makes indexing in the request affordable where reading a megabyte of archive
  // back was not.
  //
  // Ordering is total and carries no clock. The record at index `i` has ordinal `from + i`, so an
  // ordinal is a position and never a field; `from` has to equal the next ordinal the file is
  // waiting for, which makes a replayed call a 409 carrying the real `next` and never a second
  // write of prose already indexed.
  const v2Records = async (
    request: Request,
    bucket: R2Bucket,
    db: TenantDb,
    caller: Caller,
    sessionId: string,
  ): Promise<Response> => {
    if (request.method !== "POST") return error(405, "method not allowed");
    const tooLarge = error(413, `an append must hold at most ${MAX_RECORDS_BYTES} bytes`);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_RECORDS_BYTES) return tooLarge;
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_RECORDS_BYTES) return tooLarge;
    const sent = jsonOrNull(new TextDecoder().decode(body));
    // Counted before the contract's own schema reads it: the schema bounds the array too, but a
    // body past the ceiling is refused for being too large rather than for being malformed, and a
    // host told 400 would retry it forever.
    if (isRecord(sent) && Array.isArray(sent.records) && sent.records.length > MAX_RECORDS_PER_APPEND) {
      return error(413, `an append must carry at most ${MAX_RECORDS_PER_APPEND} records`);
    }
    const input = parseAppendRecords(sent);
    if (!input.ok) return error(400, input.error);
    const file = parseTranscriptFile(input.value.file);
    if (!file.ok) return error(400, file.error);
    // The account is what a session belongs to, and the key prefix below is built from the
    // caller's own user id, so neither a read nor an append can reach another account's session.
    if (!(await sessionOnRecord(db, caller.userId, sessionId))) return error(404, `no session ${sessionId}`);
    const { userId } = caller;
    const { from, records, closed } = input.value;
    const fault = recordsFault(records);
    if (fault !== "") return error(400, fault);
    // Every 409 this endpoint answers carries the ordinal to send from, because the only thing a
    // host can do with one is send again from there.
    const conflict = (next: number, error: string): Response => {
      const refused: V2RecordsConflict = { error, next };
      return json(refused, 409);
    };
    const refuse = (next: number): Response =>
      conflict(next, `${file.value} holds ${next} records; send the records starting at ${next}`);
    const accepted = (next: number): Response => {
      const taken: V2RecordsAccepted = { file: file.value, next };
      return json(taken);
    };
    // The mark says where the file is waiting, and the objects are the arbiter: the two part
    // company only where a writer stored records and did not live to write the mark. The objects
    // also carry the one thing the mark cannot, which is whether a break closed the record in
    // front of this append, so they are read on every call rather than on the conflicting one.
    const marked = await recordReach(db, userId, sessionId, file.value);
    const end = await recordsEnd(bucket, userId, sessionId, file.value);
    if (from !== marked && from !== end.reach) return refuse(end.reach);
    // A record the session stopped writing part way through is the last record its file takes. An
    // append behind it would store its bytes under an ordinal of their own, and the file would
    // read back with the two run together under the first of them — one line where the archive
    // counts two, which is a restore calling a whole file a part for ever.
    if (from === end.reach && !end.closes) {
      return conflict(end.reach, `${file.value} ends on a record no break closed; it takes no more records`);
    }
    // A put that does not land means the archive already holds an append at this ordinal. The
    // conditional put weighs presence and never content, so what is stored there is read back
    // before the writer is sent anywhere: two appends starting in the same place and agreeing as
    // far as they overlap are one host sending a different number of records, and it is told the
    // real reach and sends from there. Records that disagree at an ordinal are a transcript being
    // rewritten, and neither side's prose may be dropped for the other's without the host hearing
    // of it.
    if (!(await putRecords(bucket, userId, sessionId, file.value, from, records, closed))) {
      const stored = await readRecordAppend(bucket, userId, sessionId, file.value, from);
      if (stored !== null && !recordsAgree(stored, records)) {
        const reach = await recordsReach(bucket, userId, sessionId, file.value);
        return conflict(reach, `${file.value} holds other records at ordinal ${from}; a record is written once`);
      }
      return refuse(await recordsReach(bucket, userId, sessionId, file.value));
    }
    const next = from + records.length;
    // Only the session's own file reaches the index. A delegated turn is the model talking to
    // itself and derives nothing.
    if (file.value !== MAIN_FILE) {
      const commit = {
        userId,
        sessionId,
        file: file.value,
        held: marked,
        next,
        chunkFrom: 0,
        chunks: [],
        open: [],
        takeover: false,
      };
      if (!(await commitRecords(db, commit))) return refuse(await recordReach(db, userId, sessionId, file.value));
      return accepted(next);
    }
    // Every record the index has not read yet, which is this append and the span between the mark
    // and it. That span is what an append landing ahead of the mark leaves behind: another writer
    // stored records and lost the file before it could index them, or this one did and is sending
    // again. The prose is in the archive either way, and the append carrying the mark past it is
    // the one that has to index it, or nothing ever will.
    const behind = await readRecordsBetween(bucket, userId, sessionId, file.value, marked, from);
    const text = [...behind, ...records].join("\n");
    const carried = await openChunks(db, userId, sessionId, file.value);
    const { closed: shut, open } = chunkTurnsCarrying(readTurns(text, file.value), carried);
    const carriedChunks = await chunkReach(db, userId, sessionId);
    const takeover = takesOver(marked, carriedChunks);
    const chunkFrom = takeover ? 0 : carriedChunks;
    const indexed = await embedChunks(shut);
    // The mark the work above was read against, still standing. A host knows its next `from`
    // without asking and pipelines two appends, and the second read the chunks and the open chunk
    // of a file the first had not finished writing; it is told the real `next` and sends again.
    const commit = {
      userId,
      sessionId,
      file: file.value,
      held: marked,
      next,
      chunkFrom,
      chunks: indexed,
      open,
      takeover,
    };
    if (!(await commitRecords(db, commit))) return refuse(await recordReach(db, userId, sessionId, file.value));
    // The span this append indexed opens the session wherever the mark stood at nothing, which is
    // not the same as the call carrying ordinal 0: a first append that lost its commit leaves the
    // name to whichever later one carries the mark off zero. A losing append names nothing.
    if (marked === 0) {
      const named = agentName(text.slice(0, HEAD_BYTES));
      if (named !== "") await nameSession(db, userId, sessionId, named);
    }
    return accepted(next);
  };

  // What a session leaves behind when it ends. A chunk closes where the conversation turns or
  // where the character ceiling runs out, so the one a file is still holding closes nowhere at all
  // unless the end of the session closes it — and a short session, which turns nowhere, would be
  // unfindable entirely. `/v1` closed everything at the end of every indexing bite.
  //
  // It is also the last chance the span past the mark has. An append that stored its records and
  // lost its commit leaves the archive ahead of the mark, and the gap fold that would have carried
  // the index over it only runs on another append; where the session ended there, the end of it is
  // the append that never came.
  const closeSession = async (bucket: R2Bucket, db: TenantDb, userId: string, sessionId: string): Promise<void> => {
    const [open, held, chunkFrom, reach] = await Promise.all([
      openChunks(db, userId, sessionId, MAIN_FILE),
      recordReach(db, userId, sessionId, MAIN_FILE),
      chunkReach(db, userId, sessionId),
      recordsReach(bucket, userId, sessionId, MAIN_FILE),
    ]);
    const next = Math.max(held, reach);
    if (open.length === 0 && next === held) return;
    const behind = await readRecordsBetween(bucket, userId, sessionId, MAIN_FILE, held, next);
    const tail = chunkTurnsCarrying(readTurns(behind.join("\n"), MAIN_FILE), open);
    const indexed = await embedChunks([...tail.closed, ...closeChunks(tail.open)]);
    const takeover = takesOver(held, chunkFrom);
    await commitRecords(db, {
      userId,
      sessionId,
      file: MAIN_FILE,
      held,
      next,
      chunkFrom: takeover ? 0 : chunkFrom,
      chunks: indexed,
      open: [],
      takeover,
    });
  };

  // What one running session is doing, asked for and read back. The asker writes the row and the
  // host's summariser fills it in: the two never meet, so the row is written before the peek goes
  // out and a digest put back the moment the host reads the frame lands on a peek that is there.
  //
  // Nothing here runs a model. The digest is written by the host the session runs on, which is
  // what keeps the summary out of that session's own context.
  const v2Peek = async (
    request: Request,
    env: TenantEnv,
    caller: Caller,
    sessionId: string,
    rawPeekId: string | undefined,
  ): Promise<Response> => {
    const db = env.DB;
    const { userId } = caller;
    if (rawPeekId !== undefined) {
      if (request.method !== "PUT") return error(405, "method not allowed");
      const peekId = decodeSegment(rawPeekId);
      if (peekId === null) return error(400, "the peek id is not a valid path segment");
      const written = parseWritePeek(await readJson(request));
      if (!written.ok) return error(400, written.error);
      // The digest is the host's to write, and the host is the device the session runs on. Another
      // device of the same account holds no transcript of it and so has nothing to summarise from.
      if (!(await sessionOnDevice(db, userId, sessionId, caller.deviceId, deps.now()))) {
        return error(404, `no session ${sessionId} running on this device`);
      }
      const landed = await writePeek(db, userId, sessionId, peekId, written.value.digest);
      if (landed === "written") return new Response(null, { status: 204 });
      if (landed === "missing") return error(404, `no peek ${peekId} on session ${sessionId}`);
      return error(409, `peek ${peekId} already holds a digest`);
    }
    if (request.method === "GET") {
      if (!(await sessionOnRecord(db, userId, sessionId))) return error(404, `no session ${sessionId}`);
      return json({ peeks: (await listPeeks(db, userId, sessionId)).map(peekView) });
    }
    if (request.method !== "POST") return error(405, "method not allowed");
    // A peek reads the tail of a transcript on the host the session runs on, so a session that is
    // over or that this account never had is a 404 and never a request nobody can answer.
    const asked = await askPeek(env, userId, sessionId, deps.now());
    if (asked === null) return error(404, `no session ${sessionId} running on this account`);
    // An ask answered off a peek the session already held handed nothing to the bus, so it carries
    // no outcome; a caller reads the digest or waits on the request, as it does for one it placed.
    return json(asked.placed ? { peek: asked.peek, outcome: asked.outcome } : { peek: asked.peek }, 201);
  };

  // The name its owner gives one session, which every listing then prints over the name Claude Code
  // gave it. It is the row the Labels tab writes for a host, kept under the session id, so the two
  // are cleared the same way: a label of no characters removes the one on record.
  const v2Label = async (request: Request, db: TenantDb, caller: Caller, sessionId: string): Promise<Response> => {
    if (request.method !== "PUT") return error(405, "method not allowed");
    const written = parseWriteLabel(await readJson(request));
    if (!written.ok) return error(400, written.error);
    if (!(await sessionOnRecord(db, caller.userId, sessionId))) return error(404, `no session ${sessionId}`);
    await writeLabels(db, caller.userId, [{ kind: "session", value: sessionId, label: written.value.label.trim() }]);
    return new Response(null, { status: 204 });
  };

  const v2Sessions = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    rawSessionId: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    const bucket = env.TRANSCRIPTS;
    const db = env.DB;
    // One peek of a session is the only address below a subresource here, so every deeper one is
    // nothing this collection answers.
    const [subresource, rawPeekId] = rest;
    if (rest.length > 2 || (rest.length === 2 && subresource !== "peek")) return error(404, "not found");
    if (rawSessionId === undefined) {
      return request.method === "GET" ? v2SessionsList(db, caller) : error(405, "method not allowed");
    }
    const target = decodeSegment(rawSessionId);
    if (target === null) return error(400, `${rawSessionId} is not a percent-encoded path segment`);
    // One session is read by any name a listing shows for it, and a handle carries the device
    // name, spaces and dots and all. Every other address here takes the session id alone.
    if (subresource === undefined && request.method === "GET") return v2Session(bucket, db, caller, target);
    const sessionId = parseSessionId(target);
    if (!sessionId.ok) return error(400, sessionId.error);
    if (subresource === "usage") {
      return request.method === "GET"
        ? v2Spend(db, caller, sessionId.value)
        : v2Usage(request, db, caller, sessionId.value);
    }
    if (subresource === "manifest") {
      if (request.method !== "GET") return error(405, "method not allowed");
      return v2Manifest(url, env, caller, sessionId.value);
    }
    if (subresource === "reach") {
      if (request.method !== "GET") return error(405, "method not allowed");
      if (!(await sessionOnRecord(db, caller.userId, sessionId.value)))
        return error(404, `no session ${sessionId.value}`);
      return transcriptTail(url, env, caller.userId, sessionId.value);
    }
    if (subresource === "records") return v2Records(request, bucket, db, caller, sessionId.value);
    if (subresource === "files") return v2Files(request, bucket, db, caller, sessionId.value);
    if (subresource === "peek") return v2Peek(request, env, caller, sessionId.value, rawPeekId);
    if (subresource === "label") return v2Label(request, db, caller, sessionId.value);
    if (subresource === "transcript") {
      return v2Transcript(request, url, bucket, db, caller, sessionId.value);
    }
    if (subresource !== undefined) return error(404, "not found");
    if (request.method === "PUT") {
      const sync = parseSessionSync(await readJson(request));
      if (!sync.ok) return error(400, sync.error);
      const { input, spineItem, providerSessionId } = sync.value;
      return answerWork(
        env,
        caller,
        putSession(db, caller, sessionId.value, input, deps.now(), spineItem, providerSessionId),
        204,
      );
    }
    if (request.method !== "DELETE") return error(405, "method not allowed");
    await closeSession(bucket, db, caller.userId, sessionId.value);
    if (!(await endSession(db, caller.userId, sessionId.value))) return error(404, `no session ${sessionId.value}`);
    return new Response(null, { status: 204 });
  };

  // Every session the account has on record, and the ones a query finds by meaning. It is its own
  // collection rather than a scope of the sessions listing because `history` is a legal session id
  // and `/v2/sessions/history` would have answered two things depending on which one was meant.
  const v2History = async (request: Request, url: URL, db: TenantDb, caller: Caller): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const { userId } = caller;
    if (url.searchParams.get("q") === null) {
      return json(await listSessionHistoryIds(db, userId, url.searchParams.get("cursor") ?? ""));
    }
    const hits = await sessionSearchHits(url, db, userId);
    if (!hits.ok) return error(400, hits.error);
    const labels = await readLabels(db, userId);
    return json({ hits: hits.value.map((hit) => sessionHitView(hit, labels)) });
  };

  // The history the dashboard pages through, and the hosts and repositories it filters on.
  const v2HistoryPages = async (
    request: Request,
    url: URL,
    db: TenantDb,
    caller: Caller,
    rawName: string,
  ): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const { userId } = caller;
    if (rawName === "filters") return json(await sessionHistoryFilters(db, userId));
    if (rawName !== "sessions") return error(404, "not found");
    const input = parseHistory(url.searchParams, sortInForce(url, HISTORY_SORTS).sort);
    if (!input.ok) return error(400, input.error);
    if (decodeCursor(input.value.cursor, historyCursorDirection(input.value.sort)) === null) {
      return error(400, "cursor is malformed; pass the nextCursor of a previous page");
    }
    const [page, labels] = await Promise.all([historyRows(db, userId, input.value), readLabels(db, userId)]);
    return json({ ...page, sessions: page.sessions.map((session) => pastSessionView(session, labels)) });
  };

  // Who is reading and the line on now, which every dashboard page carries.
  const v2Me = async (request: Request, env: TenantEnv, caller: Caller): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const { userId } = caller;
    const [email, live] = await Promise.all([
      caller.deviceId === DASHBOARD_DEVICE ? caller.name : emailForUser(env.ACCOUNT, userId),
      liveTally(env.DB, userId, deps.now()),
    ]);
    const host = deps.artifacts;
    return json({
      accountId: userId,
      email,
      artifacts: host !== null,
      sharing: host?.sharing ?? false,
      live: liveView(live),
    });
  };

  const v2Stats = async (request: Request, db: TenantDb, caller: Caller, rawName: string | undefined) => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const now = deps.now();
    if (rawName === "memories")
      return json(memoryCountsView(await memoryCounts(db, caller.userId, now - FRESH_WINDOW_MS)));
    if (rawName !== undefined) return error(404, "not found");
    return json(statsView(await readStats(db, caller.userId, statsWindows(now))));
  };

  const v2Insights = async (request: Request, db: TenantDb, caller: Caller): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const now = deps.now();
    return json(insightsView(await readInsights(db, caller.userId, dayWindow(now, USAGE_CHART_DAYS), now)));
  };

  // The Labels tab's book: every host and account on record with the name it carries, read and
  // written whole, as the tab's one form posts it.
  const v2Labels = async (request: Request, db: TenantDb, caller: Caller): Promise<Response> => {
    const { userId } = caller;
    if (request.method === "GET") {
      const [targets, labels] = await Promise.all([labelTargets(db, userId), readLabels(db, userId)]);
      return json(labelBookView(targets, labels));
    }
    if (request.method !== "PUT") return error(405, "method not allowed");
    const written = parseWriteLabels(await readJson(request));
    if (!written.ok) return error(400, written.error);
    await writeLabels(db, userId, written.value);
    return new Response(null, { status: 204 });
  };

  // What a session spent over its whole life, which is what the session page prints.
  const v2Spend = async (db: TenantDb, caller: Caller, sessionId: string): Promise<Response> => {
    const [described, spent] = await Promise.all([
      describeSessions(db, caller.userId, [sessionId], deps.now()),
      sessionSpend(db, caller.userId, [sessionId], null),
    ]);
    const session = described.get(sessionId);
    if (session === undefined) return error(404, `no session ${sessionId}`);
    return json(sessionUsageReport({ session, spend: spent.get(sessionId) ?? [] }));
  };

  // Where every object of one transcript file sits: the session page's own plan, as JSON.
  const v2Manifest = async (url: URL, env: TenantEnv, caller: Caller, sessionId: string): Promise<Response> => {
    if (!(await sessionOnRecord(env.DB, caller.userId, sessionId))) return error(404, `no session ${sessionId}`);
    const plan = await transcriptPlan(env, caller.userId, sessionId, url);
    if (!plan.ok) return error(400, plan.error);
    const transcript = plan.value;
    if (transcript.kind === "missing") return error(404, `session ${sessionId} has no ${transcript.file} on record`);
    if (transcript.kind === "records") {
      const { files, file, records, spans } = transcript;
      return json({ files, file, records, spans });
    }
    return json({ files: [], file: url.searchParams.get("file") ?? MAIN_FILE, records: 0, spans: [] });
  };

  // The usage readings over HTTP, for the CLI. A query string carries text, so the one whole-number
  // argument is read as a number before it meets the parser the tools share.
  const v2Readings = async (request: Request, url: URL, db: TenantDb, caller: Caller, rawName: string | undefined) => {
    if (rawName !== undefined && rawName !== "sessions") return error(404, "not found");
    if (request.method !== "GET") return error(405, "method not allowed");
    const args: Record<string, unknown> = Object.fromEntries(url.searchParams);
    if (typeof args.limit === "string") args.limit = Number(args.limit);
    const read =
      rawName === undefined ? await usage(db, caller.userId, args) : await sessionUsage(db, caller.userId, args);
    return read.ok ? json(read.value) : error(400, read.error);
  };

  const v2SendMessage = async (request: Request, env: TenantEnv, caller: Caller): Promise<Response> => {
    const input = parseV2Send(await readJson(request));
    if (!input.ok) return error(400, input.error);
    if (new TextEncoder().encode(input.value.body).byteLength > MAX_BODY_BYTES) {
      return error(413, `body must hold at most ${MAX_BODY_BYTES} bytes`);
    }
    const { scope, target } = input.value.address;
    const now = deps.now();
    // A session is addressed by itself and the device it runs on is read off it, where `/v1` had
    // the caller name both and an empty session id meant every session on the device.
    const toDeviceId =
      scope === "host"
        ? (await hasDevice(env.ACCOUNT, caller.userId, target))
          ? target
          : null
        : await liveSessionDevice(env.DB, caller.userId, target, now);
    if (toDeviceId === null) {
      return error(404, scope === "host" ? `no device ${target}` : `no session ${target} running on this account`);
    }
    const sender = await senderOf(env.DB, caller, input.value.fromSessionId, now);
    const sent = await mailboxFor(env, caller.userId).publish(sendInputOf(input.value, toDeviceId), sender, now);
    return json(sent, 201);
  };

  const answerWork = async <T>(
    env: TenantEnv,
    caller: Caller,
    write: InboxWorkWrite<T>,
    status = 200,
    view: (value: T) => unknown = (value) => value,
  ): Promise<Response> => {
    if (!write.ok) return error(write.status, write.error);
    await publishWorkEvent(env, caller.userId, write.change);
    return status === 204 ? new Response(null, { status }) : json(await view(write.value), status);
  };

  const decide = async (request: Request, env: TenantEnv, caller: Caller, scope: QuestionScope): Promise<Response> => {
    const input = DecideInputSchema.safeParse(await readJson(request));
    if (!input.success) return error(400, firstIssue(input.error.issues));
    const { text } = input.data;
    const issue = boundedText("text", text, INBOX_BODY_BYTES);
    if (issue !== null) return error(400, issue);

    const { via } = caller;
    const clientName =
      via.kind === "connector" ? ((await clientFor(env.ACCOUNT, via.clientId))?.clientName ?? via.clientId) : "";
    const { itemId, questionId } = scope;
    const result = decideInboxQuestion(env.DB, caller, {
      ...scope,
      ...input.data,
      clientName,
      targetKind: itemId === undefined ? "you" : undefined,
    });
    if (!result.ok) return error(result.status, result.error);
    const { answer } = result.value;
    if (answer.body !== text) {
      const [author] = await partiesOf(env.ACCOUNT, [answer]);
      const name =
        author.kind === "ChatAgent" ? author.clientName : author.kind === "Session" ? author.sessionId : author.kind;
      return error(409, `already answered by ${name}: ${answer.body}`);
    }

    if (itemId !== undefined) {
      return answerWork(
        env,
        caller,
        result,
        200,
        async () => (await itemQuestions(env.DB, env.ACCOUNT, caller.userId, itemId, questionId))[0],
      );
    }
    return answerWork(env, caller, result, 200, () => viewDecision(env.DB, env.ACCOUNT, caller.userId, questionId));
  };

  const withdraw = async (
    request: Request,
    env: TenantEnv,
    caller: Caller,
    scope: QuestionScope,
  ): Promise<Response> => {
    const context = WorkWriteContextSchema.safeParse(request.body === null ? {} : await readJson(request));
    if (!context.success) return error(400, context.error.message);
    const withdrawn = withdrawInboxQuestion(env.DB, caller, { ...scope, ...context.data });
    if (!withdrawn.ok) return inboxResponse(withdrawn);
    const { message, archived, change } = withdrawn.value;
    await publishWorkEvent(env, caller.userId, change);
    if (scope.itemId !== undefined) return new Response(null, { status: 204 });
    return json(await inboxMessageOf(env.ACCOUNT, message, archived));
  };

  const workReferences = async (
    request: Request,
    env: TenantEnv,
    caller: Caller,
    itemId: string,
    rawReferenceId: string | undefined,
  ): Promise<Response> => {
    const now = deps.now();
    if (rawReferenceId === undefined && request.method === "POST") {
      const input = ReferenceAddSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      const { via } = caller;
      const clientName =
        via.kind === "connector" ? ((await clientFor(env.ACCOUNT, via.clientId))?.clientName ?? via.clientId) : "";
      const write = await addReference(
        env.DB,
        caller,
        itemId,
        input.data,
        {
          hostname: new URL(request.url).hostname,
          artifactHostname: deps.artifacts?.hostname,
        },
        clientName,
        now,
      );
      return answerWork(env, caller, write);
    }
    if (rawReferenceId !== undefined && request.method === "DELETE") {
      const referenceId = decodeSegment(rawReferenceId);
      if (referenceId === null || !/^[0-9a-f]{64}$/.test(referenceId)) {
        return error(400, "referenceId must be a SHA-256 reference id");
      }
      const body = await request.text();
      const context = WorkWriteContextSchema.safeParse(body === "" ? {} : jsonOrNull(body));
      if (!context.success) return error(400, firstIssue(context.error.issues));
      return answerWork(
        env,
        caller,
        removeReference(env.DB, caller, itemId, referenceId, context.data.sessionId, now),
        204,
      );
    }
    return error(405, "method not allowed");
  };

  const referenceTargetQuery = z.object({
    q: z.string().max(2000),
    type: ReferenceTypeSchema.optional(),
  });

  const workReferenceTargets = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
  ): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const input = referenceTargetQuery.safeParse(Object.fromEntries(url.searchParams));
    if (!input.success) return error(400, firstIssue(input.error.issues));
    const { q, type } = input.data;
    return json(await searchReferenceTargets(env.DB, caller.userId, q, type, deps.artifacts !== null));
  };

  const workColumns = async (
    request: Request,
    env: TenantEnv,
    caller: Caller,
    path: readonly string[],
  ): Promise<Response> => {
    const [rawColumnId, subresource] = path;
    const { method } = request;
    const db = env.DB;
    if (rawColumnId === undefined) {
      if (method === "GET") return json(listBoardColumns(db, caller.userId));
      if (method !== "POST") return error(405, "method not allowed");
      const input = ColumnCreateSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, editBoardColumns(db, caller, { kind: "create", ...input.data }, deps.now()), 201);
    }

    if (rawColumnId === "order" && subresource === undefined) {
      if (method !== "PUT") return error(405, "method not allowed");
      const input = ColumnOrderSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, editBoardColumns(db, caller, { kind: "reorder", ...input.data }, deps.now()));
    }
    if (path.length !== 2 || (subresource !== "name" && subresource !== "hidden")) return error(404, "not found");
    if (method !== "PUT") return error(405, "method not allowed");
    const columnId = ItemPlacementSchema.shape.columnId.safeParse(decodeSegment(rawColumnId));
    if (!columnId.success) return error(400, "columnId must be a column id");
    const body = await readJson(request);
    if (subresource === "name") {
      const input = ColumnRenameSchema.safeParse(body);
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(
        env,
        caller,
        editBoardColumns(db, caller, { kind: "rename", columnId: columnId.data, ...input.data }, deps.now()),
      );
    }

    const input = ColumnVisibilitySchema.safeParse(body);
    if (!input.success) return error(400, firstIssue(input.error.issues));
    return answerWork(
      env,
      caller,
      editBoardColumns(db, caller, { kind: "hide", columnId: columnId.data, ...input.data }, deps.now()),
    );
  };

  const workItems = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    path: readonly string[],
  ): Promise<Response> => {
    const [rawItemId, subresource, rawEntryId, action] = path;
    const { method } = request;
    const db = env.DB;
    if (rawItemId === undefined) {
      if (method === "GET") {
        const query = itemListQuery.safeParse(Object.fromEntries(url.searchParams));
        if (!query.success) return error(400, firstIssue(query.error.issues));
        const { cursor: rawCursor = "", ...filters } = query.data;
        const cursor = decodeCursor(rawCursor, "desc");
        if (cursor === null) return error(400, "invalid item cursor");
        return json(listItems(db, caller.userId, filters, cursor, deps.now()));
      }
      if (method !== "POST") return error(405, "method not allowed");
      const input = CreateItemRequestSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, createItem(db, caller, input.data, deps.now()), 201);
    }

    if (
      path.length > (subresource === "questions" ? 4 : subresource === "references" ? 3 : 2) ||
      (subresource !== undefined &&
        !["transitions", "notes", "questions", "timeline", "brief", "column", "assignment", "references"].includes(
          subresource,
        ))
    ) {
      return error(404, "not found");
    }
    const itemId = TaskCreateSchema.shape.parentItemId.safeParse(decodeSegment(rawItemId));
    if (!itemId.success) return error(400, "itemId must be an item id");
    if (subresource === "references") return workReferences(request, env, caller, itemId.data, rawEntryId);
    if (subresource === "questions" && rawEntryId !== undefined) {
      if (action !== "answer" && action !== "withdraw") return error(404, "not found");
      if (method !== (action === "answer" ? "PUT" : "POST")) return error(405, "method not allowed");
      if (!/^\d+$/.test(rawEntryId)) return error(400, "questionId must contain only digits");
      const id = parseInboxThread({ id: Number(rawEntryId) });
      if (!id.ok) return inboxResponse(id);
      const scope = { questionId: id.value, itemId: itemId.data, now: deps.now() };
      return action === "answer" ? decide(request, env, caller, scope) : withdraw(request, env, caller, scope);
    }
    if (subresource === undefined && method === "GET") {
      const [rawQuestion, duplicate] = url.searchParams.getAll("question");
      if (duplicate !== undefined) return error(400, "question may be given once");
      const question = rawQuestion === undefined ? undefined : Number(rawQuestion);
      if (question !== undefined && !isInteger(question, 1, Number.MAX_SAFE_INTEGER)) {
        return error(400, "question must be an inbox id");
      }
      const item = await getItem(db, env.ACCOUNT, caller.userId, itemId.data, deps.now(), question);
      return item === null ? error(404, `no item ${itemId.data}`) : json(item);
    }
    if (subresource === undefined && method === "PATCH") {
      const input = itemPatchSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, patchItem(db, caller, itemId.data, input.data, deps.now()));
    }
    if (subresource === "transitions" && method === "POST") {
      const input = itemTransitionSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, transitionItem(db, caller, itemId.data, input.data, deps.now()));
    }
    if (subresource === "assignment" && method === "PUT") {
      const input = AssignItemRequestSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, assignItem(db, caller, itemId.data, input.data, deps.now()));
    }
    if (subresource === "column" && method === "PUT") {
      const input = ItemPlacementSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, placeItem(db, caller, itemId.data, input.data, deps.now()));
    }
    if (subresource === "notes" && method === "POST") {
      const input = NoteCreateSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      const write = appendNote(db, caller, itemId.data, input.data, deps.now());
      return answerWork(env, caller, write, 200, async ({ author: party, ...note }) => {
        const [author] = await partiesOf(env.ACCOUNT, [party]);
        return { ...note, author };
      });
    }
    if (subresource === "questions" && method === "POST") {
      const input = AskInputSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      const { text, sessionId } = input.data;
      const issue =
        boundedText("text", text, INBOX_BODY_BYTES) ??
        (sessionId === undefined ? null : boundedText("sessionId", sessionId, 64));
      if (issue !== null) return error(400, issue);
      const write = askItem(db, caller, itemId.data, input.data, deps.now());
      return answerWork(
        env,
        caller,
        write,
        201,
        async (row) => (await itemQuestions(db, env.ACCOUNT, caller.userId, itemId.data, row.id))[0],
      );
    }
    if (subresource === "timeline" && method === "GET") {
      const entry = TimelineEntryKindSchema.optional().safeParse(url.searchParams.get("entry") ?? undefined);
      const kind = NoteKindSchema.optional().safeParse(url.searchParams.get("kind") ?? undefined);
      if (!entry.success) return error(400, firstIssue(entry.error.issues));
      if (!kind.success) return error(400, firstIssue(kind.error.issues));
      const cursor = url.searchParams.get("cursor");
      const key = decodeCursor(cursor ?? "", "desc");
      if (key === null || (cursor && key[1] !== itemId.data))
        return error(400, "cursor is malformed; pass the nextCursor of a previous page");
      const page = listTimeline(
        db,
        caller.userId,
        itemId.data,
        {
          entry: entry.data,
          kind: kind.data,
        },
        key,
      );
      if (page === undefined) return error(404, `no item ${itemId.data}`);
      const withActor = page.entries.filter(({ entry }) => entry !== "Bind");
      const parties = await partiesOf(
        env.ACCOUNT,
        withActor.map(({ actorKind, actorId }) => ({ partyKind: actorKind, partyId: actorId })),
      );
      const actors = new Map(withActor.map(({ seq }, index) => [seq, parties[index]]));
      const schema = TimelinePageSchema.shape.entries.element;
      const entries = page.entries.map(({ itemId, entry, kind, text, seq, at, detail }) => {
        if (entry === "Note") {
          const author = actors.get(seq);
          return schema.parse({ entry, note: { itemId, seq, kind, text, author, createdAt: at } });
        }
        const { sessionLabel: _label, ...fields } = JSON.parse(detail) as Record<string, unknown>;
        if (entry === "Bind") return schema.parse({ ...fields, entry, seq, at });
        return schema.parse({ ...fields, entry, seq, at, actor: actors.get(seq) });
      });
      return json({ entries, nextCursor: page.nextCursor });
    }
    if (subresource === "brief" && method === "GET") {
      const brief = buildBrief(db, caller.userId, itemId.data, deps.now());
      return brief.ok ? json(brief.value) : error(brief.status, brief.error);
    }
    return error(405, "method not allowed");
  };

  const v2Projects = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    rest: readonly string[],
  ): Promise<Response> => {
    const db = env.DB;

    if (rest.length === 0) {
      if (request.method === "GET") {
        const state = ProjectStateSchema.safeParse(url.searchParams.get("state") ?? "Open");
        if (!state.success) return error(400, "state must be Open or Archived");
        const level = ItemLevelSchema.optional().safeParse(url.searchParams.get("level") ?? undefined);
        if (!level.success) {
          return error(400, "level must be Epic, Story or Task");
        }
        return json({ projects: listProjects(db, caller.userId, { state: state.data }, deps.now(), level.data) });
      }
      if (request.method !== "POST") return error(405, "method not allowed");
      const input = CreateProjectRequestSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(env, caller, createProject(db, caller, input.data, deps.now()), 201);
    }

    const [rawProjectId, action, rawItemId] = rest;
    const validAction = action === "items" || (action === "archive" && rawItemId === undefined);
    if (rawProjectId === undefined || rest.length > 3 || !validAction) return error(404, "not found");
    if (request.method !== (rawItemId === undefined ? "POST" : "DELETE")) return error(405, "method not allowed");
    const projectId = ProjectSchema.shape.projectId.safeParse(decodeSegment(rawProjectId));
    if (!projectId.success) return error(400, "projectId must be a project id");
    if (action === "items" && rawItemId === undefined) {
      const input = AddProjectItemsRequestSchema.safeParse(await readJson(request));
      if (!input.success) return error(400, firstIssue(input.error.issues));
      return answerWork(
        env,
        caller,
        editProjectItems(
          db,
          caller,
          projectId.data,
          { add: input.data.itemIds, sessionId: input.data.sessionId },
          deps.now(),
        ),
      );
    }
    const body = await request.text();
    const context = WorkWriteContextSchema.safeParse(body === "" ? {} : jsonOrNull(body));
    if (!context.success) return error(400, firstIssue(context.error.issues));
    if (rawItemId === undefined) {
      return answerWork(env, caller, archiveProject(db, caller, projectId.data, context.data.sessionId, deps.now()));
    }
    const itemId = TaskCreateSchema.shape.parentItemId.safeParse(decodeSegment(rawItemId));
    if (!itemId.success) return error(400, "itemId must be an item id");
    return answerWork(
      env,
      caller,
      editProjectItems(
        db,
        caller,
        projectId.data,
        { remove: itemId.data, sessionId: context.data.sessionId },
        deps.now(),
      ),
    );
  };

  // The tenant half of the API, which is every collection below the device token. The Worker
  // weighed the shape of the address and proved the caller; nothing here reaches back for a
  // binding.
  const routeV2 = async (
    request: Request,
    url: URL,
    env: TenantEnv,
    caller: Caller,
    collection: string | undefined,
    rawName: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    const db = env.DB;
    if (collection === "devices") return v2Devices(request, env, caller, rawName);
    if (collection === "work" && rawName === "decisions" && rest.length === 0) {
      if (request.method !== "GET") return error(405, "method not allowed");
      return json(await readDecisionQueue(db, env.ACCOUNT, caller.userId, deps.now()));
    }
    if (collection === "inbox") return inbox(request, url, env, caller, rawName, rest);
    if (collection === "work" && rawName === "items") return workItems(request, url, env, caller, rest);
    if (collection === "work" && rawName === "reference-targets" && rest.length === 0)
      return workReferenceTargets(request, url, env, caller);
    if (collection === "work" && rawName === "columns") return workColumns(request, env, caller, rest);
    if (collection === "work" && rawName === "projects") return v2Projects(request, url, env, caller, rest);
    if (collection === "webhooks") return v2Webhooks(request, url, env, caller, rawName, rest);
    if (collection === "board") return board(request, url, env, caller, rawName, parseV2Post);
    if (collection === "sessions") return v2Sessions(request, url, env, caller, rawName, rest);
    if (collection === "history") {
      if (rawName !== undefined) return v2HistoryPages(request, url, db, caller, rawName);
      return v2History(request, url, db, caller);
    }
    if (collection === "me" && rawName === undefined) return v2Me(request, env, caller);
    if (collection === "stats") return v2Stats(request, db, caller, rawName);
    if (collection === "insights" && rawName === undefined) return v2Insights(request, db, caller);
    if (collection === "labels" && rawName === undefined) return v2Labels(request, db, caller);
    if (collection === "usage") return v2Readings(request, url, db, caller, rawName);
    if (collection === "memories") return v2Memories(request, url, env, caller, rawName, rest[0]);
    if (collection !== "messages") return error(404, "not found");
    if (rawName !== undefined) return error(404, "not found");
    return request.method === "POST" ? v2SendMessage(request, env, caller) : error(405, "method not allowed");
  };

  const api = (request: Request, env: TenantEnv, caller: Caller): Promise<Response> => {
    const url = new URL(request.url);
    const [, collection, rawName, ...rest] = url.pathname.split("/").filter((part) => part !== "");
    return routeV2(request, url, env, caller, collection, rawName, rest);
  };

  return {
    api,
    artifacts,
    async publishContent(account, store, caller, input) {
      const host = deps.artifacts;
      if (host === null) return noArtifacts();
      const { name, type, bytes, title, description, sessionId } = input;
      const manifest = parseManifest({
        type,
        title: title ?? name,
        description: description ?? "",
        read: "private",
        write: "owner",
        files: [{ path: type === "document" ? "index.md" : "index.html", bytes: bytes.byteLength }],
      });
      if (!manifest.ok) return error(400, manifest.error);
      const mode: PublishMode = { kind: "own", title, description };
      const send = async (_file: unknown, into: WritableStream<Uint8Array>) => {
        const writer = into.getWriter();
        await writer.write(bytes);
        await writer.close();
        return { ok: true, bytes: bytes.byteLength };
      };
      return publishArtifact(account, store, host, caller, name, manifest.value, mode, send, sessionId);
    },
    // A ticket names one artifact and the connector sign-in that asked for it, so the token stops
    // working when that connector is signed out as well as when it expires.
    async publishTicket(caller, name, sessionId, origin) {
      const host = deps.artifacts;
      if (host === null) return noArtifacts();
      if (caller.via.kind !== "connector") return error(403, "only a connector session mints an upload ticket");
      const { clientId, signInId } = caller.via;
      const expiresAt = deps.now() + UPLOAD_TTL_MS;
      const uploadToken = await signUploadToken(host.siteKey, {
        userId: caller.userId,
        clientId,
        signInId,
        name,
        sessionId,
        expiresAt,
      });
      return json({ name, uploadUrl: `${origin}/v2/artifacts/${name}`, uploadToken, expiresAt });
    },
    async publishUpload(request, url, account, store, caller, name, sessionId) {
      const host = deps.artifacts;
      if (host === null) return noArtifacts();
      if (request.method !== "PUT")
        return error(405, "an upload token sends PUT /v2/artifacts/{name} and nothing else");
      return publish(request, url, account, store, host, caller, name, { sessionId });
    },
    async unpublishOwn(account, store, caller, name) {
      const host = deps.artifacts;
      if (host === null) return noArtifacts();
      return unpublish(account, store, host.bucket, caller, name, true);
    },
    async listArtifacts(account, store, caller, params) {
      const host = deps.artifacts;
      if (host === null)
        return error(404, "this recall publishes no artifacts; its deployment names no artifact hostname");
      const url = new URL("https://recall/v2/artifacts");
      url.search = params.toString();
      return artifactsListing(url, account, store, host, caller.userId, deps.now(), false);
    },
    // Read changes only through a publish, so the name-claim rules of a publish apply unchanged.
    async setArtifactRead(account, store, caller, name, read) {
      const host = deps.artifacts;
      if (host === null)
        return error(404, "this recall publishes no artifacts; its deployment names no artifact hostname");
      const record = await resolveArtifact(account, store, caller.userId, name);
      if (record === null) return error(404, `no artifact named ${name}`);
      if (record.ownerUserId !== caller.userId) return error(403, "only an artifact's owner shares it");
      if (record.read === read) {
        return json({
          artifact: viewOf(host, record, await sharesHeld(account, host, record, caller.userId, deps.now())),
        });
      }
      const manifest: Manifest = {
        type: record.type,
        title: record.title,
        description: record.description,
        read,
        write: record.write,
        files: record.files.map((file) => ({ path: file.path, keep: true })),
      };
      return publishArtifact(
        account,
        store,
        host,
        caller,
        name,
        manifest,
        { kind: "replace" },
        async () => null,
        null,
        record,
      );
    },
    tool(made: ToolCall, env: TenantEnv, caller: Caller, origin: string): Promise<ToolResult> {
      return runTool(env, caller, origin)(made);
    },
  };
};

export const createApp = (deps: Deps): App => {
  const connectorForToken = async (db: AccountDb, token: string): Promise<Caller | null> => {
    const signIn = await signInForAccessToken(db, token, deps.now());
    return signIn === null ? null : connectorDevice(db, signIn, deps.now());
  };

  const authenticate = async (request: Request, db: AccountDb): Promise<Caller | Response> => {
    const authorization = request.headers.get("authorization") ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!TOKEN_PATTERN.test(token)) {
      return error(401, "missing or malformed Authorization: Bearer <token>; run recall login");
    }
    const device = await deviceForToken(db, token, deps.now());
    if (device !== null) return device;
    return (
      (await connectorForToken(db, token)) ?? error(401, "this token is unknown, expired or revoked; run recall login")
    );
  };

  const grantError = (code: string, description: string): Response =>
    json({ error: code, error_description: description }, 400);

  const readParams = async (request: Request): Promise<Record<string, unknown>> => {
    if ((request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded")) {
      return Object.fromEntries(new URLSearchParams(await request.text()));
    }
    const body = await readJson(request);
    return typeof body === "object" && body !== null && !Array.isArray(body) ? { ...body } : {};
  };

  const startDevice = async (request: Request, url: URL, db: AccountDb): Promise<Response> => {
    const { device_name: deviceName } = await readParams(request);
    if (typeof deviceName !== "string" || !/^[\p{L}\p{N} ._'()-]{1,100}$/u.test(deviceName)) {
      return grantError("invalid_request", "device_name must hold 1 to 100 letters, digits, spaces or . _ ' ( ) -");
    }
    const clientIp = request.headers.get("cf-connecting-ip") ?? "unknown";
    const started = await startDeviceCode(db, deviceName, clientIp, deps.deviceCodeLimits, deps.now());
    if (!started) {
      return json(
        {
          error: "slow_down",
          error_description: "too many sign-ins are waiting for approval; try again in ten minutes",
        },
        429,
      );
    }
    const userCode = formatUserCode(started.userCode);
    return json({
      device_code: started.deviceCode,
      user_code: userCode,
      verification_uri: `${url.origin}/device`,
      verification_uri_complete: `${url.origin}/device?code=${userCode}`,
      expires_in: DEVICE_CODE_TTL_MS / 1000,
      interval: POLL_INTERVAL_S,
    });
  };

  const pollDevice = async (request: Request, db: AccountDb): Promise<Response> => {
    const { grant_type: grantType, device_code: deviceCode } = await readParams(request);
    if (grantType !== DEVICE_GRANT) return grantError("unsupported_grant_type", `grant_type must be ${DEVICE_GRANT}`);
    if (typeof deviceCode !== "string" || !TOKEN_PATTERN.test(deviceCode)) {
      return grantError("invalid_request", "device_code is missing or malformed");
    }
    const outcome = await pollDeviceCode(db, deviceCode, deps.now());
    if (outcome.ok) return json({ access_token: outcome.accessToken, token_type: "Bearer" });
    return grantError(outcome.error, GRANT_ERRORS[outcome.error]);
  };

  const listen = (
    request: Request,
    env: WorkerEnv,
    userId: string,
    headers: Record<string, string>,
  ): Promise<Response> =>
    mailboxFor(env, userId).fetch(new Request(request.url, { headers: { upgrade: "websocket", ...headers } }));

  const approver = async (
    request: Request,
    verify: Verify,
    refuse: Refusal = messagePage,
  ): Promise<string | Response> => {
    const assertion = request.headers.get("cf-access-jwt-assertion");
    if (!assertion) return refuse(401, "Sign in first", "This page needs a Cloudflare Access sign-in.");
    const verified = await verify(assertion);
    if (!verified.ok) return refuse(401, "Sign in again", `Cloudflare Access sign-in rejected: ${verified.reason}.`);
    if (verified.principal.kind !== "email") {
      return refuse(401, "Sign in again", `Cloudflare Access sign-in rejected: ${EMAIL_ONLY}.`);
    }
    return verified.principal.email;
  };

  const invited = async (db: AccountDb, email: string, refuse: Refusal): Promise<string | Response> => {
    const userId = await userForEmail(db, email);
    return userId ?? refuse(403, "Not invited", `${email} is not invited to this recall. Ask its owner to add it.`);
  };

  const entryBody = async (bucket: R2Bucket, record: ArtifactRecord): Promise<R2ObjectBody> => {
    const object = await readArtifactFile(bucket, record.ownerUserId, record.name, record.rev, record.entryPath);
    if (object === null) {
      throw new Error(`artifact ${record.name} names ${record.entryPath} and storage holds no such file`);
    }
    return object;
  };

  // The start of the entry, and no more. The raw view is the fallback for a document too long to
  // render, so it is the one view handed a file of up to 32 MB: it reads a bounded range rather
  // than the whole object, because the page escapes what it prints and concatenates it into one
  // string. A range can cut a UTF-8 sequence in half, and a decoder left mid-stream holds the
  // trailing bytes back rather than printing a replacement character for them.
  const entryHead = async (bucket: R2Bucket, record: ArtifactRecord, bytes: number): Promise<string> => {
    const object = await bucket.get(fileKey(record.ownerUserId, record.name, record.rev, record.entryPath), {
      range: { offset: 0, length: bytes },
    });
    if (object === null) {
      throw new Error(`artifact ${record.name} names ${record.entryPath} and storage holds no such file`);
    }
    return new TextDecoder().decode(await object.arrayBuffer(), { stream: true });
  };

  // The rendered view, the raw view, and the redirect that stands in for a render too long to
  // spend the CPU on. Both views are recall's own HTML off the publisher's markdown, so neither
  // carries a script and the renderer escapes every character it prints.
  const documentView = async (
    request: Request,
    url: URL,
    host: ArtifactHost,
    record: ArtifactRecord,
    chrome: ArtifactChrome,
  ): Promise<Response> => {
    const entry = record.files[0];
    if (entry === undefined) throw new Error(`artifact ${record.name} names no file`);
    if (url.searchParams.get("view") === EDIT_VIEW && chrome.editable) {
      const source = await (await entryBody(host.bucket, record)).text();
      const plan: EditorPlan = {
        base: chrome.base,
        publish: `/v2/artifacts/${encodeURIComponent(record.name)}?replace=true`,
        csrf: readCookie(request.headers.get("cookie"), CSRF_COOKIE) ?? randomToken(),
        entry: entry.path,
        files: record.files.map((file) => file.path),
        fileBase: `${chrome.base}/${FILE_SEGMENT}`,
        meta: {
          type: record.type,
          title: record.title,
          description: record.description,
          read: record.read,
          write: record.write,
        },
      };
      return editorPage(record, chrome, source, plan);
    }
    if (url.searchParams.get("view") === RAW_VIEW) {
      const source = await entryHead(host.bucket, record, RAW_INLINE_BYTES);
      return rawDocumentPage(record, chrome, source, entry.bytes > RAW_INLINE_BYTES);
    }
    if (entry.bytes > RENDER_CEILING_BYTES) {
      return new Response(null, {
        status: 302,
        headers: { location: `${chrome.base}?view=${RAW_VIEW}`, "cache-control": "no-store" },
      });
    }
    const source = await (await entryBody(host.bucket, record)).text();
    return documentPage(record, chrome, render(source, chrome.base));
  };

  // The player, with every entry the manifest names checked against storage as the page is drawn:
  // a track whose file is gone keeps its row and its mark rather than failing silently when a
  // reader presses play.
  const playerView = async (host: ArtifactHost, record: ArtifactRecord, chrome: ArtifactChrome): Promise<Response> => {
    const held = await Promise.all(
      record.files.map((file) => headArtifactFile(host.bucket, record.ownerUserId, record.name, record.rev, file.path)),
    );
    const missing = record.files.filter((_file, index) => held[index] === null).map((file) => file.path);
    return playerPage(record, chrome, missing);
  };

  // Which of the three routes under a base the tail names. An empty tail and one empty segment are
  // both the page, because recipients copy addresses with a trailing slash; the script answers
  // directly under the base and a file under the file segment, so no file path and no name can
  // reach either position.
  type UnderBase =
    | { kind: "page" }
    | { kind: "script" }
    | { kind: "editor" }
    | { kind: "file"; path: string }
    | { kind: "elsewhere" };

  const underBase = (tail: readonly string[]): UnderBase => {
    if (tail.length === 0 || (tail.length === 1 && tail[0] === "")) return { kind: "page" };
    if (tail.length === 1 && tail[0] === PLAYER_SEGMENT) return { kind: "script" };
    if (tail.length === 1 && tail[0] === EDITOR_SEGMENT) return { kind: "editor" };
    if (tail.length > 1 && tail[0] === FILE_SEGMENT) return { kind: "file", path: tail.slice(1).join("/") };
    return { kind: "elsewhere" };
  };

  // The one place a record is turned into a page. The chrome says what address space the page sits
  // in and who is reading it, and every address the page draws is built from its base, which is
  // what keeps a shared page inside its share without a check anywhere.
  //
  // A site's page and files answer a redirect to a view address, signed for this reader and this
  // revision, so a stylesheet, a module script or a font the page loads reaches its own file with no
  // Access cookie.
  const artifactView = async (
    request: Request,
    url: URL,
    host: ArtifactHost,
    record: ArtifactRecord,
    chrome: ArtifactChrome,
    route: UnderBase,
    lost: () => Response,
    lane: ViewClaims["lane"],
  ): Promise<Response> => {
    if (route.kind === "elsewhere") return lost();
    if (route.kind === "script") return playerScript();
    if (route.kind === "editor") return editorScript();
    if (route.kind === "page" && url.searchParams.get("view") === FILES_VIEW) return filesPage(record, chrome);
    // An adopted revision-0 site is one bare object with no content type of its own, so it keeps
    // the serving it had before view addresses.
    if (record.type === "site" && record.rev > 0 && (route.kind === "page" || route.kind === "file")) {
      const token = await signViewToken(host.siteKey, {
        ownerUserId: record.ownerUserId,
        name: record.name,
        rev: record.rev,
        expiresAt: deps.now() + VIEW_TTL_MS,
        lane,
      });
      const path = route.kind === "page" ? encodePath(record.entryPath) : route.path;
      return new Response(null, {
        status: 302,
        headers: { location: `${VIEW_PREFIX}/${token}/${path}`, "cache-control": "no-store" },
      });
    }
    if (route.kind === "file") {
      const path = decodePath(route.path);
      return path === null ? lost() : artifactFile(request, host.bucket, record, path, lost);
    }
    if (record.type === "document") return documentView(request, url, host, record, chrome);
    if (record.type === "audio") return playerView(host, record, chrome);
    return entryBody(host.bucket, record).then((object) => artifactPage(object.body));
  };

  // The artifact a view token names, or null once the lane it was minted through no longer opens it:
  // an account that can no longer read it, a share revoked or expired, or an unpublish.
  const viewed = async (
    env: WorkerEnv,
    claims: ViewClaims,
    now: number,
  ): Promise<{ record: ArtifactRecord; accountOnly: boolean } | null> => {
    const store = artifactStoreFor(env);
    const { lane, ownerUserId, name } = claims;
    if (lane.kind === "browser") {
      if ((await emailForUser(env.DB, lane.userId)) === "") return null;
      const record = await resolveArtifact(env.DB, store, lane.userId, name);
      if (record === null || record.ownerUserId !== ownerUserId) return null;
      return { record, accountOnly: record.ownerUserId !== lane.userId };
    }
    if (lane.kind === "account") {
      if ((await emailForUser(env.DB, lane.userId)) === "") return null;
      return readsOwnersArtifact(env.DB, store, lane.userId, ownerUserId, name, now);
    }

    const share = await viewShare(env.DB, lane.shareId);
    if (share === null || share.expiresAt <= now || share.userId !== ownerUserId || share.name !== name) return null;
    const record = await store.artifact(ownerUserId, name);
    return record === null ? null : { record, accountOnly: false };
  };

  // One file of one revision of any artifact, outside Access. The token is the credential, and every
  // request repeats the check of the lane that minted it.
  const viewFile = async (request: Request, url: URL, env: WorkerEnv, host: ArtifactHost): Promise<Response> => {
    const gone = (): Response => shareNotice({ kind: "gone" });
    if (request.method !== "GET" && request.method !== "HEAD") return shareNotice({ kind: "method" });
    const [token = "", ...rest] = url.pathname.slice(VIEW_PREFIX.length + 1).split("/");
    const now = deps.now();
    const claims = await readViewToken(host.siteKey, token, now);
    const path = decodePath(rest.join("/"));
    if (claims === null || path === null) return gone();
    const found = await viewed(env, claims, now);
    if (found === null) return gone();
    const { record, accountOnly } = found;
    const files =
      record.rev === claims.rev
        ? record.files
        : (
            await artifactStoreFor(env).artifactVersion(
              { userId: record.ownerUserId, name: record.name, artifactId: record.artifactId, accountOnly },
              claims.rev,
            )
          )?.files;
    if (files === undefined) return gone();
    const base = `https://${host.hostname}${VIEW_PREFIX}/${token}/`;
    return artifactFile(request, host.bucket, { ...record, rev: claims.rev, files }, askedPath(path), gone, {
      "content-security-policy": viewCsp(base),
      "access-control-allow-origin": "*",
      "cache-control": "private, max-age=43200, immutable",
    });
  };

  // An artifact published before a row carried its type. Its bytes are at the bare key and no row
  // names them, so the address keeps working and the tab lists it once the operator adopts it.
  // A name an unpublish is still deleting answers nothing, so a bare key whose delete failed stays
  // unreadable until the owner finishes the unpublish.
  const legacySite = async (
    host: ArtifactHost,
    store: ArtifactStore,
    userId: string,
    name: string,
  ): Promise<Response | null> => {
    if ((await store.pendingDeletion(userId, name)) !== null) return null;
    const object = await host.bucket.get(fileKey(userId, name, 0, ""));
    return object === null ? null : artifactPage(object.body);
  };

  // Who the reader is, which is what the band draws and what decides whether the share count is
  // read at all. The bar is the artifact's owner's, on recall's own page for a document or an
  // audio artifact, in a deployment that has turned sharing on; everything else is an account
  // reading somebody's artifact and gets an empty slot.
  const audienceFor = async (
    db: AccountDb,
    host: ArtifactHost,
    record: ArtifactRecord,
    userId: string,
    now: number,
  ): Promise<Audience> => {
    const owned = host.sharing !== null && record.ownerUserId === userId;
    if (!owned || (record.type !== "document" && record.type !== "audio")) {
      return { kind: "account", dashboard: host.dashboard };
    }
    return {
      kind: "owner",
      shares: await shareCount(db, userId, record.name, now),
      sharesUrl: new URL(sharesPath(record.name), host.dashboard).toString(),
      dashboard: host.dashboard,
    };
  };

  const artifactSite = async (request: Request, url: URL, env: WorkerEnv, host: ArtifactHost): Promise<Response> => {
    const db = env.DB;
    const notice = (refusal: ArtifactRefusal): Response => artifactNotice(refusal, host.dashboard);
    const lost = (): Response => notice({ kind: "lost" });
    if (request.method !== "GET") return notice({ kind: "method" });
    const address = `${url.pathname}${url.search}`;
    const assertion = request.headers.get("cf-access-jwt-assertion");
    if (!assertion) {
      return notice({ kind: "unauthorized", reason: "this host saw no sign-in at all", address });
    }
    const verified = await host.verify(assertion);
    if (!verified.ok) return notice({ kind: "unauthorized", reason: verified.reason, address });
    const email = emailOf(verified.principal);
    if (email === null) return notice({ kind: "unauthorized", reason: EMAIL_ONLY, address });
    const userId = await userForEmail(db, email);
    if (userId === null) return notice({ kind: "forbidden", email });
    // Every artifact address begins with the artifact prefix, so no name occupies the hostname's
    // first segment and no path a publisher controls can name a route.
    const [prefix, rawName, ...tail] = url.pathname.slice(1).split("/");
    if (prefix !== ARTIFACT_PREFIX.slice(1) || rawName === undefined) return lost();
    const name = parseName(decodeSegment(rawName) ?? "");
    if (!name.ok) return lost();
    const route = underBase(tail);
    if (route.kind === "elsewhere") return lost();
    const record = await resolveArtifact(db, artifactStoreFor(env), userId, name.value);
    if (record === null) {
      return route.kind === "page"
        ? ((await legacySite(host, artifactStoreFor(env), userId, name.value)) ?? lost())
        : lost();
    }
    const audience = await audienceFor(db, host, record, userId, deps.now());
    const editable = record.type === "document" && (record.ownerUserId === userId || record.write === "account");
    const chrome: ArtifactChrome = { base: artifactBase(name.value), audience, editable };
    return artifactView(request, url, host, record, chrome, route, lost, { kind: "browser", userId });
  };

  const SHARE_PREFIXES: ReadonlyArray<readonly [ShareMode, string]> = [
    ["link", SHARE_LINK_PREFIX],
    ["email", SHARE_EMAIL_PREFIX],
  ];

  const underSharePrefix = (pathname: string): boolean =>
    SHARE_PREFIXES.some(([, prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  // Which share lane an address sits in, and the credential it carries. A prefix with nothing
  // under it carries no credential at all and answers the share's own 404.
  const shareLane = (
    pathname: string,
  ): { mode: ShareMode; base: string; credential: string; tail: string[] } | null => {
    for (const [mode, prefix] of SHARE_PREFIXES) {
      if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) continue;
      const [credential, ...tail] = pathname.slice(prefix.length + 1).split("/");
      if (credential === undefined || credential === "") return null;
      return { mode, base: `${prefix}/${credential}`, credential, tail };
    }
    return null;
  };

  // Cloudflare serves the logout at the edge and the Worker never sees it. It is host-wide, so the
  // copy beside the control says so; there is no prefix-scoped logout to ask for.
  const signInAgainAt = (url: URL): string =>
    `https://${url.hostname}/cdn-cgi/access/logout?returnTo=${encodeURIComponent(url.toString())}`;

  // The share a credential resolves to, or the refusal a recipient sees instead. Every dead end is
  // the same 404, because a page that told an unknown token from a revoked one would tell its
  // holder the artifact exists. An unknown credential costs one read and no write.
  const shareFor = async (
    request: Request,
    url: URL,
    db: AccountDb,
    sharing: { verify: Verify },
    lane: { mode: ShareMode; credential: string },
    now: number,
  ): Promise<{ ok: true; share: ShareRecord } | { ok: false; refusal: ShareRefusal }> => {
    const gone = { ok: false as const, refusal: { kind: "gone" as const } };
    const live = async (share: ShareRecord | null): Promise<ShareRecord | null> => {
      if (share === null) return null;
      if (share.expiresAt > now) return share;
      await deleteExpiredShare(db, share.shareId, now);
      return null;
    };
    if (lane.mode === "link") {
      const share = await live(await shareByToken(db, await hashShareToken(lane.credential)));
      return share === null ? gone : { ok: true, share };
    }
    const assertion = request.headers.get("cf-access-jwt-assertion");
    if (!assertion) return gone;
    const verified = await sharing.verify(assertion);
    if (!verified.ok) return gone;
    const share = await live(await shareById(db, lane.credential));
    if (share === null) return gone;
    // The proven address and the one the share names, compared and neither printed: one is on the
    // reader's own screen and naming the other would say who the artifact was shared with.
    if (share.subject !== emailOf(verified.principal)) {
      return { ok: false, refusal: { kind: "elsewhere", signInAgain: signInAgainAt(url) } };
    }
    return { ok: true, share };
  };

  // Both share lanes, which differ only in how a credential is proven. From the artifact row on
  // they are one path: a share names its owner and the row is read directly rather than through
  // the account-readable fallback, so a share can never reach another account's artifact of the
  // same name.
  const sharedSite = async (request: Request, url: URL, env: WorkerEnv, host: ArtifactHost): Promise<Response> => {
    const db = env.DB;
    const gone = (): Response => shareNotice({ kind: "gone" });
    if (request.method !== "GET") return shareNotice({ kind: "method" });
    const { sharing } = host;
    if (sharing === null) return gone();
    const lane = shareLane(url.pathname);
    if (lane === null) return gone();
    const route = underBase(lane.tail);
    if (route.kind === "elsewhere") return gone();
    const now = deps.now();
    const resolved = await shareFor(request, url, db, sharing, lane, now);
    if (!resolved.ok) return shareNotice(resolved.refusal);
    const { share } = resolved;
    const record = await artifactStoreFor(env).artifact(share.userId, share.name);
    if (record === null) return gone();
    const chrome: ArtifactChrome = {
      base: lane.base,
      audience: { kind: "recipient", expiresAt: share.expiresAt },
      editable: false,
    };
    if (route.kind === "page") await recordShareUse(db, share.shareId, now);
    return artifactView(request, url, host, record, chrome, route, gone, { kind: "share", shareId: share.shareId });
  };

  const devicePage = async (request: Request, url: URL, db: AccountDb): Promise<Response> => {
    if (request.method !== "GET" && request.method !== "POST") return error(405, "method not allowed");
    const email = await approver(request, deps.verify);
    if (email instanceof Response) return email;
    const userId = await invited(db, email, messagePage);
    if (userId instanceof Response) return userId;
    if (request.method === "GET") {
      const raw = url.searchParams.get("code");
      if (raw === null || raw === "") return enterCodePage(email);
      const userCode = parseUserCode(raw);
      const pending = userCode ? await pendingDeviceCode(db, userCode, deps.now()) : null;
      if (!pending)
        return messagePage(404, "Code not found", "The code is wrong, expired or used. Run recall login again.");
      return confirmPage(email, formatUserCode(pending.userCode), pending.deviceName, randomToken());
    }
    const form = new URLSearchParams(await request.text());
    const cookie = readCookie(request.headers.get("cookie"), CSRF_COOKIE);
    const csrf = form.get("csrf") ?? "";
    if (request.headers.get("origin") !== url.origin || cookie === null || !sameSecret(cookie, csrf)) {
      return messagePage(403, "Request refused", "The form did not come from this page. Reload it and try again.");
    }
    const action = form.get("action");
    if (action !== "approve" && action !== "deny") return messagePage(400, "Bad request", "Choose approve or deny.");
    const userCode = parseUserCode(form.get("user_code") ?? "");
    const decision = action === "approve" ? "approved" : "denied";
    if (
      !userCode ||
      !(await decideDeviceCode(db, userCode, decision, decision === "approved" ? userId : "", deps.now()))
    ) {
      return messagePage(404, "Code not found", "The code is wrong, expired or used. Run recall login again.");
    }
    return decision === "approved"
      ? messagePage(200, "Device approved", "Return to your terminal. You can close this page.")
      : messagePage(200, "Device denied", "The device gets no access. You can close this page.");
  };

  // What a browser-side client is answered with so its own page may read the answer. The list of
  // origins is closed and echoed one at a time rather than widened to `*`, and nothing here allows
  // credentials: a web client carries a bearer token and never this host's Access cookie.
  const corsHeaders = (request: Request): Record<string, string> => {
    const origin = request.headers.get("origin");
    if (origin === null || !CONNECTOR_ORIGINS.includes(origin)) return {};
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name",
      "access-control-expose-headers": "www-authenticate",
      "access-control-max-age": "86400",
      vary: "origin",
    };
  };

  const withHeaders = (answer: Response, extra: Record<string, string>): Response => {
    if (Object.keys(extra).length === 0) return answer;
    const headers = new Headers(answer.headers);
    for (const [name, value] of Object.entries(extra)) headers.set(name, value);
    return new Response(answer.body, { status: answer.status, headers });
  };

  const preflight = (request: Request): Response =>
    new Response(null, { status: 204, headers: { ...corsHeaders(request), "cache-control": "no-store" } });

  const seeOther = (location: string): Response =>
    new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });

  // A bearer token the OAuth flow issued is the whole of what this endpoint takes. Access used to
  // front it and admit a browser session or a service token; it no longer can, because the flow a
  // web client walks starts from this endpoint's own 401 and an Access application here would
  // answer that 401 itself, stripping the header the flow turns on. Access still proves the person
  // at the consent step, which is the one address of the connector behind the login.
  const mcpCaller = async (request: Request, env: WorkerEnv): Promise<Caller | Response> => {
    const own = new URL(request.url).origin;
    const metadata = resourceMetadataUrl(own);
    // Origin validation is a MUST on every incoming connection. The widened list is safe because
    // no answer here ever carries `Access-Control-Allow-Credentials`: a page on one of these hosts
    // reaches the endpoint with a bearer token it already holds and never with a cookie of this
    // host, so admitting the origin grants nothing a stolen token would not have granted anyway.
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== own && !CONNECTOR_ORIGINS.includes(origin)) {
      return mcpRefusal(
        403,
        `${MCP_PATH} answers ${[own, ...CONNECTOR_ORIGINS].join(", ")} and this request declared the origin ${origin}; a client that is not a browser sends no Origin header`,
      );
    }
    const authorization = request.headers.get("authorization") ?? "";
    // `resource_metadata` is the one header a web MCP client starts its whole connect flow from: it
    // names the document that leads to the authorization server, the registration endpoint and the
    // sign-in, so it rides every refusal made for want of a credential.
    if (!authorization.startsWith("Bearer ")) {
      return mcpRefusal(
        401,
        `no bearer token reached ${MCP_PATH}: add it as a custom connector, which registers itself and takes you through the sign-in`,
        { "www-authenticate": `Bearer resource_metadata="${metadata}"`, ...corsHeaders(request) },
      );
    }
    const caller = await connectorForToken(env.DB, authorization.slice(7));
    if (caller === null) {
      return mcpRefusal(401, "this access token is unknown, expired or revoked; connect the connector again", {
        "www-authenticate": `Bearer error="invalid_token", resource_metadata="${metadata}"`,
        ...corsHeaders(request),
      });
    }
    return caller;
  };

  const oauthError = (error: string, description: string, status = 400): Response =>
    json({ error, error_description: description }, status, { "cache-control": "no-store" });

  // Each discovery document answers at its own address and at that address with the connector's
  // path appended: a client that builds the second out of the resource URL finds the same bytes
  // either way. They are public and uncredentialed, so they answer any origin.
  const WELL_KNOWN: ReadonlyArray<readonly [string, (origin: string) => unknown]> = [
    [PROTECTED_RESOURCE_PATH, protectedResourceMetadata],
    [AUTHORIZATION_SERVER_PATH, authorizationServerMetadata],
  ];

  const metadataFor = (pathname: string): ((origin: string) => unknown) | null => {
    for (const [path, document] of WELL_KNOWN) {
      if (pathname === path || pathname === `${path}${MCP_PATH}`) return document;
    }
    return null;
  };

  const registerOauthClient = async (request: Request, db: AccountDb): Promise<Response> => {
    if (request.method !== "POST") return oauthError("invalid_request", `${REGISTER_PATH} answers a POST`, 405);
    const read = readRegistration(await readJson(request));
    if (!read.ok) return oauthError(read.error, read.description);
    const now = deps.now();
    const client = await registerClient(db, read.clientName, read.redirectUris, now);
    return json(registrationResponse(client, now), 201, { "cache-control": "no-store" });
  };

  // The authorize address, which carries no credential and renders no sign-in: it judges what the
  // client asked for and sends the browser on to the consent path, which is the one address of the
  // connector that sits behind Access. A refusal the client could act on goes back to its callback
  // as an error; one that would need an address recall cannot trust is a page instead.
  const authorize = async (request: Request, url: URL, db: AccountDb): Promise<Response> => {
    if (request.method !== "GET") {
      return messagePage(405, "Not allowed", `${AUTHORIZE_PATH} answers a GET.`);
    }
    const ask: AuthorizeAsk = readAuthorizeAsk(url);
    const client = ask.clientId === "" ? null : await clientFor(db, ask.clientId);
    if (client === null) {
      return messagePage(
        400,
        "Unknown client",
        "The client asking for access has not registered with this recall. Remove the connector and add it again.",
      );
    }
    const redirectUri = redirectFor(ask, client);
    if (redirectUri === null) {
      return messagePage(
        400,
        "Wrong callback",
        "The address the client asked to be sent back to is not one it registered. Remove the connector and add it again.",
      );
    }
    const refused = askRefusal(ask, url.origin);
    if (refused !== null) {
      const back = redirectBack(redirectUri, ask.state, url.origin, {
        error: refused.error,
        error_description: refused.description,
      });
      return seeOther(back);
    }
    const requestId = await startAuthorization(db, ask, redirectUri, deps.now());
    return seeOther(`${url.origin}${CONSENT_PATH}?request=${requestId}`);
  };

  const consent = async (request: Request, url: URL, env: WorkerEnv, host: McpHost): Promise<Response> => {
    if (request.method !== "GET" && request.method !== "POST") {
      return messagePage(405, "Not allowed", `${CONSENT_PATH} answers a GET and the form it draws.`);
    }
    const email = await approver(request, host.verify);
    if (email instanceof Response) return email;
    const userId = await invited(env.DB, email, messagePage);
    if (userId instanceof Response) return userId;
    const expired = (): Response =>
      messagePage(
        404,
        "Nothing to connect",
        "This sign-in has expired or was already finished. Start again from the client.",
      );
    if (request.method === "GET") {
      const asked = await pendingAuthorization(env.DB, url.searchParams.get("request") ?? "", deps.now());
      if (asked === null) return expired();
      return grantPage(email, asked.clientName, asked.requestId, randomToken());
    }
    const form = new URLSearchParams(await request.text());
    const cookie = readCookie(request.headers.get("cookie"), CONNECT_CSRF_COOKIE);
    const csrf = form.get("csrf") ?? "";
    if (request.headers.get("origin") !== url.origin || cookie === null || !sameSecret(cookie, csrf)) {
      return messagePage(403, "Request refused", "The form did not come from this page. Reload it and try again.");
    }
    const now = deps.now();
    const asked = await pendingAuthorization(env.DB, form.get("request") ?? "", now);
    if (asked === null) return expired();
    const action = form.get("action");
    if (action !== "approve" && action !== "deny") {
      return messagePage(400, "Bad request", "Choose Connect or Cancel.");
    }
    if (!(await consumeAuthorization(env.DB, asked.requestId))) return expired();
    if (action === "deny") {
      return seeOther(
        redirectBack(asked.redirectUri, asked.state, url.origin, {
          error: "access_denied",
          error_description: "the sign-in was cancelled",
        }),
      );
    }
    const signIn = { userId, clientId: asked.clientId, signInId: randomToken() };
    const code = await grantCode(env.DB, asked, signIn, now);
    return seeOther(redirectBack(asked.redirectUri, asked.state, url.origin, { code }));
  };

  const oauthToken = async (request: Request, url: URL, db: AccountDb): Promise<Response> => {
    if (request.method !== "POST") return oauthError("invalid_request", `${TOKEN_PATH} answers a POST`, 405);
    const params = await readParams(request);
    const read = (name: string): string => (typeof params[name] === "string" ? params[name] : "");
    const resources = read("resource") === "" ? [] : [read("resource")];
    const grantType = read("grant_type");
    const now = deps.now();
    if (grantType === "authorization_code") {
      const outcome = await redeemCode(
        db,
        {
          code: read("code"),
          codeVerifier: read("code_verifier"),
          clientId: read("client_id"),
          redirectUri: read("redirect_uri"),
          resources,
        },
        url.origin,
        now,
      );
      if (!outcome.ok) return oauthError(outcome.error, outcome.description);
      return json(tokenResponse(outcome.issued), 200, { "cache-control": "no-store" });
    }
    if (grantType === "refresh_token") {
      const outcome = await refreshGrant(db, read("refresh_token"), read("client_id"), url.origin, resources, now);
      if (!outcome.ok) return oauthError(outcome.error, outcome.description);
      return json(tokenResponse(outcome.issued), 200, { "cache-control": "no-store" });
    }
    return oauthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
  };

  // The connector's OAuth surface, which every deployment serves, as it serves /mcp. Everything
  // but the consent path carries no credential of this host at all, which is why only that one
  // sits behind the Access application.
  const oauth = async (request: Request, url: URL, env: WorkerEnv): Promise<Response | null> => {
    const path = url.pathname;
    const document = metadataFor(path);
    const endpoints = [REGISTER_PATH, TOKEN_PATH, AUTHORIZE_PATH, CONSENT_PATH];
    if (document === null && !endpoints.includes(path)) return null;
    if (request.method === "OPTIONS") return preflight(request);
    if (document !== null) {
      if (request.method !== "GET") return error(405, "method not allowed");
      return json(document(url.origin), 200, {
        "cache-control": "public, max-age=3600",
        "access-control-allow-origin": "*",
      });
    }
    if (path === REGISTER_PATH) return withHeaders(await registerOauthClient(request, env.DB), corsHeaders(request));
    if (path === TOKEN_PATH) return withHeaders(await oauthToken(request, url, env.DB), corsHeaders(request));
    if (path === AUTHORIZE_PATH) return authorize(request, url, env.DB);
    return consent(request, url, env, deps.mcpHost);
  };

  const mcp = async (request: Request, env: WorkerEnv): Promise<Response> => {
    const { origin } = new URL(request.url);
    const answered = await mcpEndpoint(request, async () => {
      const caller = await mcpCaller(request, env);
      if (caller instanceof Response) return caller;
      const tenant = tenantOf(env, caller.userId);
      const store = artifactStoreFor(env);
      return authenticatedTools(
        {
          publish: (input) => account.publishContent(env.DB, store, caller, input),
          ticket: (name, sessionId) => account.publishTicket(caller, name, sessionId, origin),
          unpublish: (name) => account.unpublishOwn(env.DB, store, caller, name),
          list: (params) => account.listArtifacts(env.DB, store, caller, params),
          route: (made, name, rest) => account.artifacts(made, new URL(made.url), env.DB, store, caller, name, rest),
          setRead: (name, read) => account.setArtifactRead(env.DB, store, caller, name, read),
        },
        (made) =>
          made.name === "recall_inbox_wait"
            ? waitInbox(
                made.arguments,
                async ({ after, limit }) => {
                  const response = await tenant.api(
                    new Request(`https://recall/v2/inbox?after=${after}&limit=${limit}`),
                    caller,
                    handed(),
                  );
                  if (response.ok) return { ok: true, value: await response.json<InboxPage>() };
                  return {
                    ok: false,
                    status: response.status,
                    error: (await response.json<{ error: string }>()).error,
                  };
                },
                request.signal,
                deps.now,
              )
            : tenant.tool(made, caller, handed(), origin),
      );
    });
    return withHeaders(answered, corsHeaders(request));
  };

  // The half the Worker answers out of itself, for the paths that read no tenant row. Its clock is
  // a function rather than a moment, so one of these serves every request the Worker takes.
  const account = createTenant({
    embedder: deps.embedder,
    artifacts:
      deps.artifactHost === null
        ? null
        : {
            hostname: deps.artifactHost.hostname,
            bucket: deps.artifactHost.bucket,
            dashboard: deps.artifactHost.dashboard,
            sharing: deps.artifactHost.sharing !== null,
            siteKey: deps.artifactHost.siteKey,
          },
    now: deps.now,
    waitUntil,
  });

  // What a tenant object is handed on every call: the clock the Worker read, the embedder it was
  // built with, and the artifact surface of this deployment. They are built once, here, so the
  // object has nothing of its own to construct and nothing to disagree with the Worker about.
  const handed = (): TenantCall => ({
    now: deps.now(),
    embed: (texts: string[]): Promise<Float32Array[]> => deps.embedder.embed(texts),
    artifacts:
      deps.artifactHost === null
        ? null
        : {
            hostname: deps.artifactHost.hostname,
            dashboard: deps.artifactHost.dashboard,
            sharing: deps.artifactHost.sharing !== null,
          },
  });

  const routeV2 = async (
    request: Request,
    url: URL,
    env: WorkerEnv,
    collection: string | undefined,
    rawName: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    if (
      rest.length > 0 &&
      collection !== "sessions" &&
      collection !== "artifacts" &&
      collection !== "memories" &&
      collection !== "inbox" &&
      collection !== "webhooks" &&
      collection !== "work"
    ) {
      return error(404, "not found");
    }
    if (
      rest.length > 1 &&
      collection !== "artifacts" &&
      collection !== "sessions" &&
      collection !== "webhooks" &&
      collection !== "work"
    ) {
      return error(404, "not found");
    }
    // The device grant is RFC 8628 and its snake_case is the standard rather than a slip, so it is
    // carried over as it stands.
    if (collection === "device") {
      if (request.method !== "POST") return error(405, "method not allowed");
      if (rawName === "code") return startDevice(request, url, env.DB);
      if (rawName === "token") return pollDevice(request, env.DB);
      return error(404, "not found");
    }
    const authorization = request.headers.get("authorization") ?? "";
    const bearer = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (isSignedToken(bearer)) return uploadPublish(request, url, env, collection, rawName, rest, bearer);
    const caller = await authenticate(request, env.DB);
    if (caller instanceof Response) return caller;
    return dispatchV2(request, url, env, caller, collection, rawName, rest);
  };

  // A publish under an upload token from recall_publish_ticket. The token names one artifact and the
  // connector sign-in that minted it, and the publish runs as that connector would.
  const uploadPublish = async (
    request: Request,
    url: URL,
    env: WorkerEnv,
    collection: string | undefined,
    rawName: string | undefined,
    rest: readonly string[],
    bearer: string,
  ): Promise<Response> => {
    const host = deps.artifactHost;
    if (host === null)
      return error(404, "this recall publishes no artifacts; its deployment names no artifact hostname");
    const claims = await readUploadToken(host.siteKey, bearer);
    if (claims === null) {
      return error(401, "this upload token was not minted by this recall; call recall_publish_ticket again");
    }
    const now = deps.now();
    if (claims.expiresAt <= now || !(await signInLive(env.DB, claims.userId, claims.signInId, now))) {
      return error(401, "this upload token expired or its connector was signed out; call recall_publish_ticket again");
    }
    const name = rawName === undefined ? null : decodeSegment(rawName);
    if (collection !== "artifacts" || name === null || rest.length > 0) {
      return error(403, `this upload token publishes PUT /v2/artifacts/${claims.name} and nothing else`);
    }
    if (name !== claims.name) return error(403, `this upload token publishes ${claims.name} and no other name`);
    const caller = await connectorDevice(env.DB, claims, now);
    return account.publishUpload(request, url, env.DB, artifactStoreFor(env), caller, claims.name, claims.sessionId);
  };

  // Every authenticated `/v2` operation, whichever credential proved the caller.
  const dispatchV2 = async (
    request: Request,
    url: URL,
    env: WorkerEnv,
    caller: Caller,
    collection: string | undefined,
    rawName: string | undefined,
    rest: readonly string[],
  ): Promise<Response> => {
    // A window of a transcript comes off the archive and reads no row, as the session page's does.
    if (
      collection === "sessions" &&
      rawName !== undefined &&
      rest.length === 1 &&
      rest[0] === "transcript" &&
      request.method === "GET" &&
      url.searchParams.has("records")
    ) {
      return transcriptRecords(url, env.TRANSCRIPTS, caller.userId, rawName);
    }
    // The bus is the Worker's: a listener holds a socket open against its own object for as long
    // as the host runs, and nothing it does reads a row of this account.
    if (collection === "messages" && rawName === "listen") {
      if (request.method !== "GET") return error(405, "method not allowed");
      if ((request.headers.get("upgrade") ?? "").toLowerCase() !== "websocket") {
        return error(426, "/v2/messages/listen only answers a WebSocket upgrade; send Upgrade: websocket");
      }
      return listen(request, env, caller.userId, {
        [DEVICE_HEADER]: caller.deviceId,
        [ORDERS_HEADER]: request.headers.get(ORDERS_HEADER) ?? "",
      });
    }
    if (collection === "artifacts") {
      return account.artifacts(request, url, env.DB, artifactStoreFor(env), caller, rawName, rest);
    }
    return tenantOf(env, caller.userId).api(request, caller, handed());
  };

  // The dashboard app calling the API under the dashboard's Access application, which proves the
  // sign-in at the edge; the Worker checks the assertion and the invitation as every dashboard page
  // does, then hands the call to the same handlers a token reaches.
  //
  // The sign-in rides a cookie, and a cookie rides every request the browser makes to this host,
  // whichever page started it. So every call must also carry the token the app's page was served
  // with, in a header, matching the cookie that page set: a page on another origin can neither read
  // that token nor send a custom header without a preflight this Worker never grants. A call that
  // changes something must also name this origin.
  const dashboardApi = async (request: Request, url: URL, env: WorkerEnv): Promise<Response> => {
    const path = url.pathname.slice(DASHBOARD_API_PATH.length);
    const workEvents = path === "/v2/work/events";
    if (!DASHBOARD_OPERATIONS.some((operation) => operation.test(`${request.method} ${path}`))) {
      return error(404, "the dashboard calls no such operation");
    }
    const refuse = (status: number, _title: string, text: string): Response => error(status, text);
    const email = await approver(request, deps.verify, refuse);
    if (email instanceof Response) return email;
    const userId = await invited(env.DB, email, refuse);
    if (userId instanceof Response) return userId;
    const cookie = readCookie(request.headers.get("cookie"), CSRF_COOKIE) ?? "";
    if (workEvents) {
      if ((request.headers.get("upgrade") ?? "").toLowerCase() !== "websocket") {
        return error(426, "/v2/work/events only answers a WebSocket upgrade; send Upgrade: websocket");
      }
      const protocol = `${CSRF_META}.${cookie}`;
      const offered = (request.headers.get(SOCKET_PROTOCOL_HEADER) ?? "").split(",");
      if (
        request.headers.get("origin") !== url.origin ||
        !TOKEN_PATTERN.test(cookie) ||
        !offered.some((value) => sameSecret(protocol, value.trim()))
      ) {
        return error(
          403,
          "the work socket requires this origin and a recall-csrf subprotocol matching the dashboard's",
        );
      }
      return listen(request, env, userId, { [SOCKET_PROTOCOL_HEADER]: protocol });
    }
    const token = request.headers.get(CSRF_HEADER) ?? "";
    const reading = request.method === "GET" || request.method === "HEAD";
    if (
      !TOKEN_PATTERN.test(token) ||
      !sameSecret(cookie, token) ||
      (!reading && request.headers.get("origin") !== url.origin)
    ) {
      // Its own header, so the app tells this refusal, which only a reload mends, from an operation's.
      const text = `the request carries no ${CSRF_HEADER} matching the dashboard's; reload the dashboard`;
      return json({ error: text }, 403, { [CSRF_HEADER]: "stale" });
    }
    const caller: Caller = {
      userId,
      deviceId: DASHBOARD_DEVICE,
      name: email,
      host: DASHBOARD_DEVICE,
      via: { kind: "dashboard" },
    };
    const routed = new URL(`${path}${url.search}`, url.origin);
    const [, collection, rawName, ...rest] = path.split("/").filter((part) => part !== "");
    return dispatchV2(new Request(routed, request), routed, env, caller, collection, rawName, rest);
  };

  // The dashboard app's page. Its scripts and styles are files it names under /assets;
  // the page itself is answered here so it carries the token every API call sends back, and the
  // cookie that token is checked against.
  const dashboardApp = async (request: Request, url: URL, env: WorkerEnv, assets: Fetcher): Promise<Response> => {
    if (request.method !== "GET") return error(405, "method not allowed");
    const email = await approver(request, deps.verify);
    if (email instanceof Response) return email;
    const userId = await invited(env.DB, email, messagePage);
    if (userId instanceof Response) return userId;
    const page = await assets.fetch(new Request(`${url.origin}/index.html`));
    if (!page.ok) return page;
    // An open tab of the old pages holds the same cookie, so the token it arrived with is the one kept.
    const held = readCookie(request.headers.get("cookie"), CSRF_COOKIE) ?? "";
    const csrf = TOKEN_PATTERN.test(held) ? held : randomToken();
    const served = new HTMLRewriter()
      .on("head", {
        element(head) {
          head.append(`<meta name="${CSRF_META}" content="${csrf}">`, { html: true });
        },
      })
      .transform(page);
    return new Response(served.body, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": APP_CSP,
        "set-cookie": `${CSRF_COOKIE}=${csrf}; Path=/; Secure; HttpOnly; SameSite=Strict`,
      },
    });
  };

  // The publish an edit page sends. It is the API's own PUT, answered on the artifact hostname so
  // the page calls it on its own origin, with the Access sign-in standing in for the device token
  // and the page's token proving the request came from an edit page of this host.
  const browserPublish = async (request: Request, url: URL, env: WorkerEnv, host: ArtifactHost): Promise<Response> => {
    const [, collection, rawName, ...rest] = url.pathname.split("/").filter((part) => part !== "");
    if (collection !== "artifacts" || rawName === undefined || rest.length > 0) return error(404, "not found");
    if (request.method !== "PUT") return error(405, "this host answers a publish and nothing else under /v2");
    const refuse = (status: number, _title: string, text: string): Response => error(status, text);
    const email = await approver(request, host.verify, refuse);
    if (email instanceof Response) return email;
    const userId = await invited(env.DB, email, refuse);
    if (userId instanceof Response) return userId;
    const cookie = readCookie(request.headers.get("cookie"), CSRF_COOKIE);
    const token = request.headers.get(CSRF_HEADER) ?? "";
    if (request.headers.get("origin") !== url.origin || cookie === null || !sameSecret(cookie, token)) {
      return error(403, "the publish did not come from an edit page of this host; reload the page and try again");
    }
    const caller: Caller = { userId, deviceId: "", name: "browser", host: url.hostname, via: { kind: "dashboard" } };
    return account.artifacts(request, url, env.DB, artifactStoreFor(env), caller, rawName, rest);
  };

  const route = async (request: Request, env: WorkerEnv): Promise<Response> => {
    const url = new URL(request.url);
    const host = deps.artifactHost;
    if (host !== null && url.hostname === host.hostname) {
      if (url.pathname.startsWith("/v2/")) return browserPublish(request, url, env, host);
      if (url.pathname.startsWith(`${VIEW_PREFIX}/`)) return viewFile(request, url, env, host);
      return underSharePrefix(url.pathname)
        ? sharedSite(request, url, env, host)
        : artifactSite(request, url, env, host);
    }
    if (url.pathname === MCP_PATH) {
      return request.method === "OPTIONS" ? preflight(request) : mcp(request, env);
    }
    if (url.pathname === OPENAPI_PATH) {
      if (request.method !== "GET") return error(405, "method not allowed");
      return json(openapi, 200, { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" });
    }
    const connecting = await oauth(request, url, env);
    if (connecting !== null) return connecting;
    if (url.pathname === "/device") return devicePage(request, url, env.DB);
    if (url.pathname.startsWith(`${DASHBOARD_API_PATH}/v2/`)) return dashboardApi(request, url, env);
    if (url.pathname === "/v2" || url.pathname.startsWith("/v2/")) {
      const [, collection, rawName, ...rest] = url.pathname.split("/").filter((part) => part !== "");
      return routeV2(request, url, env, collection, rawName, rest);
    }
    const assets = deps.dashboardAssets;
    if (assets === null) return error(404, "not found");
    if (url.pathname.startsWith("/assets/")) {
      if (request.method !== "GET" && request.method !== "HEAD") return error(405, "method not allowed");
      return assets.fetch(request);
    }
    return dashboardApp(request, url, env, assets);
  };

  return {
    async fetch(request: Request, env: AppEnv): Promise<Response> {
      return route(request, workerEnv(env)).catch((failure: unknown) => {
        const requestId = crypto.randomUUID();
        const message = failure instanceof Error ? failure.message : String(failure);
        console.error(
          JSON.stringify({ requestId, error: message, stack: failure instanceof Error ? failure.stack : "" }),
        );
        return json({ error: "internal error", requestId }, 500);
      });
    },
  };
};
