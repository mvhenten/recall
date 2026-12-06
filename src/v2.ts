// What `/v2` answers with and what it takes, which is `/v1`'s vocabulary with its sentinels and
// its epoch integers taken out. Nothing here talks to the database or to storage: a view is a
// function of a row the store already read, and a parser is a function of a body, so both are read
// in one place and tested without a request.
//
// Every request body is validated by the zod the TypeSpec contract generates, and no shape is
// restated beside it: the contract is the source of truth, and a validator written here would be a
// second one to keep in step.
import type { z } from "zod";
import {
  AppendRecordsSchema,
  type DeviceSchema,
  type InjectedMemorySchema,
  InjectMemoriesSchema,
  type InsightsReportSchema,
  type LabelSetSchema,
  LabelsWriteSchema,
  ListMemoriesSchema,
  type MemoryCountsSchema,
  type MemoryHitSchema,
  MemoryPathSchema,
  type MemorySchema,
  type MemoryTypeSchema,
  type PastSessionSchema,
  type PeekSchema,
  type RecordsAcceptedSchema,
  type RecordsConflictSchema,
  SaveMemorySchema,
  SearchMemoriesSchema,
  type SearchModeSchema,
  type SearchResultsSchema,
  SendMessageSchema,
  type SessionHitSchema,
  type SessionModeSchema,
  type SessionSchema,
  SessionSyncSchema,
  type StatsReportSchema,
  UsageDeltaSchema,
  WriteLabelSchema,
  WritePeekSchema,
} from "../typespec/generated/schemas";
import type { Device } from "./device";
import type { SendInput } from "./mailbox";
import {
  type DayWindow,
  DEFAULT_PAGE_ROWS,
  fail,
  type InjectInput,
  type Insights,
  type Label,
  type Labels,
  type LabelTargets,
  type ListInput,
  type Memory,
  type MemoryCounts,
  type MemoryHit,
  type MemoryType,
  type Mode,
  type Parsed,
  type PastSession,
  type Peek,
  pending,
  type SaveInput,
  type SearchInput,
  type SearchResults,
  type Session,
  type SessionHit,
  type SessionInput,
  type SessionMode,
  type Stats,
  type UsageInput,
} from "./model";

// Everything `/v2` answers with, taken from the contract rather than restated beside it. A client
// is generated off the same models, so a field the service adds and the contract does not know
// about is a type error here and never a shape only this service speaks.
export type V2Device = z.infer<typeof DeviceSchema>;
export type V2Session = z.infer<typeof SessionSchema>;
export type V2PastSession = z.infer<typeof PastSessionSchema>;
export type V2SessionHit = z.infer<typeof SessionHitSchema>;
export type V2RecordsAccepted = z.infer<typeof RecordsAcceptedSchema>;
export type V2RecordsConflict = z.infer<typeof RecordsConflictSchema>;
export type V2SendInput = z.infer<typeof SendMessageSchema>;
export type V2AppendRecords = z.infer<typeof AppendRecordsSchema>;
export type V2Memory = z.infer<typeof MemorySchema>;
export type V2MemoryHit = z.infer<typeof MemoryHitSchema>;
export type V2SearchResults = z.infer<typeof SearchResultsSchema>;
export type V2InjectedMemory = z.infer<typeof InjectedMemorySchema>;
export type V2Peek = z.infer<typeof PeekSchema>;
export type V2WritePeek = z.infer<typeof WritePeekSchema>;
export type V2WriteLabel = z.infer<typeof WriteLabelSchema>;
export type V2LabelSet = z.infer<typeof LabelSetSchema>;
export type V2StatsReport = z.infer<typeof StatsReportSchema>;
export type V2InsightsReport = z.infer<typeof InsightsReportSchema>;
export type V2MemoryCounts = z.infer<typeof MemoryCountsSchema>;

// The three things a session's mode can be. `/v1` said "the host could not tell" with an empty
// string, which reads as a missing field rather than as an answer.
type V2SessionMode = z.infer<typeof SessionModeSchema>;

const MODE_OUT: Record<SessionMode, V2SessionMode> = {
  interactive: "Interactive",
  headless: "Headless",
  "": "Unknown",
};

const MODE_IN: Record<V2SessionMode, SessionMode> = {
  Interactive: "interactive",
  Headless: "headless",
  Unknown: "",
};

type V2MemoryType = z.infer<typeof MemoryTypeSchema>;
type V2SearchMode = z.infer<typeof SearchModeSchema>;

const MEMORY_TYPE_OUT: Record<MemoryType, V2MemoryType> = {
  user: "User",
  feedback: "Feedback",
  project: "Project",
  reference: "Reference",
};

const MEMORY_TYPE_IN: Record<V2MemoryType, MemoryType> = {
  User: "user",
  Feedback: "feedback",
  Project: "project",
  Reference: "reference",
};

const SEARCH_MODE_IN: Record<V2SearchMode, Mode> = {
  Hybrid: "hybrid",
  Vector: "vector",
  Text: "text",
};

// A business date as `/v2` writes one: an instant with its offset named, never a count of
// milliseconds a reader has to know the epoch of. The archive keeps epoch milliseconds, so the
// conversion is here and nowhere else.
export const isoOf = (at: number): string => new Date(at).toISOString();

export const epochOf = (iso: string): number => Date.parse(iso);

const EPOCH_ISO = isoOf(0);

// The name to print for a host: the label its owner gave it, and the host's own name where there
// is none. `/v1` answered an empty string there, which every reader then had to notice and
// substitute the host for — and the CLI that forgot printed a blank column.
export const hostLabelOf = (labels: Map<string, string>, host: string): string => {
  const label = labels.get(host);
  return label === undefined || label === "" ? host : label;
};

// The name to print for a session, resolved here as a host's is: the label its owner gave it, the
// name Claude Code gave it where it carries none, and the handle `recall send` takes where it
// carries neither. It is never empty, so no reader picks between three names of its own accord and
// no two of them can disagree about which one wins.
export const sessionNameOf = (
  labels: Labels,
  session: { sessionId: string; agentName: string; name: string },
): string => {
  const label = labels.sessions.get(session.sessionId);
  if (label !== undefined && label !== "") return label;
  return session.agentName === "" ? session.name : session.agentName;
};

export const deviceView = (device: Device, labels: Map<string, string>, callerDeviceId: string): V2Device => ({
  deviceId: device.deviceId,
  name: device.name,
  host: device.host,
  hostLabel: hostLabelOf(labels, device.host),
  createdAt: device.createdAt,
  lastUsedAt: device.lastUsedAt,
  current: device.deviceId === callerDeviceId,
});

export const sessionView = (session: Session, labels: Labels, callerDeviceId: string): V2Session => ({
  sessionId: session.sessionId,
  name: session.name,
  agentName: session.agentName,
  label: sessionNameOf(labels, session),
  deviceId: session.deviceId,
  host: session.host,
  hostLabel: hostLabelOf(labels.hosts, session.host),
  cwd: session.cwd,
  repo: session.repo,
  branch: session.branch,
  commit: session.commit,
  startedAt: isoOf(session.startedAt),
  lastActivityAt: isoOf(session.lastActivityAt),
  prompts: session.prompts,
  focus: session.focus,
  mode: MODE_OUT[session.mode],
  permissionMode: session.permissionMode,
  pid: session.pid,
  current: session.deviceId === callerDeviceId,
});

export const pastSessionView = (session: PastSession, labels: Labels): V2PastSession => ({
  sessionId: session.sessionId,
  name: session.name,
  agentName: session.agentName,
  label: sessionNameOf(labels, session),
  host: session.host,
  hostLabel: hostLabelOf(labels.hosts, session.host),
  cwd: session.cwd,
  repo: session.repo,
  branch: session.branch,
  startedAt: isoOf(session.startedAt),
  lastActivityAt: isoOf(session.lastActivityAt),
  prompts: session.prompts,
  focus: session.focus,
  running: session.running,
});

export const sessionHitView = (hit: SessionHit, labels: Labels): V2SessionHit => ({
  session: pastSessionView(hit.session, labels),
  score: hit.score,
  excerpt: { speaker: hit.excerpt.speaker, text: hit.excerpt.text, at: isoOf(hit.excerpt.at) },
});

// A peek as `/v2` answers with one. The state is read off the digest rather than kept beside it: a
// row a summariser has not answered holds none, and the two words the contract names are what that
// reads as. Nothing stores the state, so nothing can store one the digest disagrees with.
export const peekView = (peek: Peek): V2Peek => ({
  peekId: peek.peekId,
  state: pending(peek) ? "Pending" : "Ready",
  digest: peek.digest,
  requestedAt: isoOf(peek.requestedAt),
});

// A memory as `/v2` answers with one. `lastRecalledAt` is off the wire: `recallCount` already says
// whether a memory has ever been recalled, and the zero a never-recalled row carries read as an
// instant in 1970 to every client that printed it. The column stays where it is.
export const memoryView = (memory: Memory): V2Memory => ({
  memoryId: memory.memoryId,
  memoryName: memory.name,
  description: memory.description,
  type: MEMORY_TYPE_OUT[memory.type],
  body: memory.body,
  tags: memory.tags,
  createdAt: memory.createdAt,
  updatedAt: memory.updatedAt,
  recallCount: memory.recallCount,
});

export const memoryHitView = (hit: MemoryHit): V2MemoryHit => ({
  memory: memoryView(hit.memory),
  score: hit.score,
  inScope: hit.inScope,
});

export const searchResultsView = (found: SearchResults): V2SearchResults => ({
  count: found.count,
  results: found.results.map(memoryHitView),
  scopes: found.scopes,
});

// A memory worth putting in front of a prompt, without its body. The hook prints a line per
// memory and the agent reads the ones it wants in full, so the body would be spend for nothing.
export const injectedMemoryView = (hit: MemoryHit): V2InjectedMemory => ({
  score: hit.score,
  memoryName: hit.memory.name,
  type: MEMORY_TYPE_OUT[hit.memory.type],
  tags: hit.memory.tags,
  description: hit.memory.description,
  inScope: hit.inScope,
});

// The hosts and accounts on record, each with the name it carries and an empty one where it
// carries none, so the form that edits them draws a field per value.
export const labelSetView = (targets: LabelTargets, labels: Labels): V2LabelSet => ({
  hosts: targets.hosts.map((value) => ({ value, label: labels.hosts.get(value) ?? "" })),
  accounts: targets.accounts.map((value) => ({ value, label: labels.accounts.get(value) ?? "" })),
});

export const memoryCountsView = (counts: MemoryCounts): V2MemoryCounts => ({
  total: counts.total,
  recalled: counts.recalled,
  fresh: counts.fresh,
  byType: counts.byType.map((entry) => ({ type: MEMORY_TYPE_OUT[entry.type], count: entry.count })),
});

// A run of days names its days and its two ends. The instants it is read between are the server's
// to know, since only the server reads the rollup against them.
const dayRunOf = (window: DayWindow): V2StatsReport["windows"]["month"] => ({
  from: window.from,
  to: window.to,
  days: window.days,
});

export const statsView = (stats: Stats): V2StatsReport => ({
  windows: {
    month: dayRunOf(stats.windows.month),
    fortnight: dayRunOf(stats.windows.fortnight),
    week: dayRunOf(stats.windows.week),
    prior: dayRunOf(stats.windows.prior),
  },
  usage: stats.usage,
  splits: stats.splits,
  sessions: stats.sessions,
});

// A memory never recalled carries no time it was last recalled, rather than the zero the column
// holds for it.
export const insightsView = (insights: Insights): V2InsightsReport => ({
  fortnight: dayRunOf(insights.fortnight),
  usage: insights.usage,
  monthly: insights.monthly,
  working: {
    recalls: insights.working.recalls,
    entries: insights.working.entries.map((entry) => ({ memoryName: entry.name, recalls: entry.recalls })),
  },
  stale: {
    atRisk: insights.stale.atRisk,
    total: insights.stale.total,
    entries: insights.stale.entries.map((entry) => ({
      memoryName: entry.name,
      lastRecalledAt: entry.recalled ? isoOf(entry.lastRecalledAt) : null,
      createdAt: isoOf(entry.createdAt),
    })),
  },
  repos: insights.repos,
  allTime: insights.allTime,
  rhythm: insights.rhythm,
});

// What a zod refusal reads as. The issues are joined in the order the schema raised them, so the
// same body is always refused with the same sentence.
const complaint = (error: z.ZodError): string =>
  error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; ");

const validated = <T extends Record<string, unknown>>(schema: z.ZodType<T>, body: unknown): Parsed<T> => {
  const read = schema.safeParse(body);
  if (!read.success) return fail(complaint(read.error));
  return { ok: true, value: read.data };
};

export const parseAppendRecords = (body: unknown): Parsed<V2AppendRecords> => validated(AppendRecordsSchema, body);

export const parseWritePeek = (body: unknown): Parsed<V2WritePeek> => validated(WritePeekSchema, body);

export const parseWriteLabel = (body: unknown): Parsed<V2WriteLabel> => validated(WriteLabelSchema, body);

// The names the Labels page saves. A name is trimmed, and one trimmed to nothing clears the name on
// record rather than storing a blank.
export const parseLabelsWrite = (body: unknown): Parsed<Label[]> => {
  const read = validated(LabelsWriteSchema, body);
  if (!read.ok) return read;
  return {
    ok: true,
    value: read.value.labels.map((entry) => ({ kind: entry.kind, value: entry.value, label: entry.label.trim() })),
  };
};

// What one call of the session copy is told. It is a body rather than a query string because both
// of its fields are the run's own state carried between calls, and a contract is what says so.

export const parseSessionSync = (body: unknown): Parsed<SessionInput> => {
  const read = validated(SessionSyncSchema, body);
  if (!read.ok) return read;
  const input = read.value;
  const startedAt = epochOf(input.startedAt);
  const lastActivityAt = epochOf(input.lastActivityAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(lastActivityAt)) {
    return fail("startedAt and lastActivityAt must each be an ISO 8601 instant with its offset named");
  }
  return {
    ok: true,
    value: {
      host: input.host,
      cwd: input.cwd,
      repo: input.repo,
      branch: input.branch,
      commit: input.commit,
      startedAt,
      lastActivityAt,
      prompts: input.prompts,
      focus: input.focus,
      mode: MODE_IN[input.mode],
      permissionMode: input.permissionMode,
      pid: input.pid,
    },
  };
};

// `at` is bounded against the clock rather than against the schema, since how far ahead a host may
// date a delta is a function of now and no contract can say it.
export const parseUsageDelta = (body: unknown, now: number, epoch: number, ahead: number): Parsed<UsageInput> => {
  const read = validated(UsageDeltaSchema, body);
  if (!read.ok) return read;
  const input = read.value;
  const at = epochOf(input.at);
  if (!Number.isFinite(at) || at < epoch || at > now + ahead) {
    return fail("at must be an ISO 8601 instant with its offset named, no earlier than 2020 and at most a day ahead");
  }
  return {
    ok: true,
    value: {
      seq: input.seq,
      host: input.host,
      repo: input.repo,
      provider: input.provider,
      account: input.account,
      model: input.model,
      prompts: input.prompts,
      at,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheWriteTokens: input.cacheWriteTokens,
      cacheReadTokens: input.cacheReadTokens,
      durable: input.durable,
      files: input.files,
    },
  };
};

// Where a bus message is addressed, in the vocabulary the board already resolves. `/v1` addressed
// one to a device and said "every session on it" with an empty session id, so the two scopes were
// one field that meant two things depending on whether it was filled in.
export const parseV2Send = (body: unknown): Parsed<V2SendInput> => validated(SendMessageSchema, body);

// The address resolved to the pair the mailbox publishes on. A message to a host reaches every
// session it has attached; one to a session reaches that session alone, and the device it runs on
// is read from the session rather than named twice by the caller.
// The slug in the path, read against the contract rather than against a second copy of the rule.
export const parseMemoryName = (name: string): Parsed<string> => {
  const read = MemoryPathSchema.safeParse({ memoryName: name });
  if (!read.success) return fail(complaint(read.error));
  return { ok: true, value: read.data.memoryName };
};

// Tags name a set, so the same tag twice is the same tag and the order a caller sent them in says
// nothing. The charset is the contract's; this is what is left once it has read them.
const tagSet = (tags: readonly string[]): string[] => [...new Set(tags)].sort();

export const parseSaveMemory = (body: unknown): Parsed<SaveInput> => {
  const read = validated(SaveMemorySchema, body);
  if (!read.ok) return read;
  const input = read.value;
  return {
    ok: true,
    value: {
      description: input.description,
      type: MEMORY_TYPE_IN[input.type],
      body: input.body,
      tags: tagSet(input.tags),
    },
  };
};

// No `any`. `/v1` took a boolean that had to disagree with the tag list, so the two fields were
// cross-validated by hand and either one alone was a refusal. Breadth is the default now: an empty
// `scope` searches every memory, and `preferScope` ranks rather than narrows.
export const parseSearchMemories = (body: unknown): Parsed<SearchInput> => {
  const read = validated(SearchMemoriesSchema, body);
  if (!read.ok) return read;
  const input = read.value;
  return {
    ok: true,
    value: {
      query: input.query,
      scope: tagSet(input.scope),
      preferScope: tagSet(input.preferScope),
      limit: input.limit,
      minScore: input.minScore,
      mode: SEARCH_MODE_IN[input.mode],
    },
  };
};

export const parseInjectMemories = (body: unknown): Parsed<InjectInput> => {
  const read = validated(InjectMemoriesSchema, body);
  if (!read.ok) return read;
  const input = read.value;
  return {
    ok: true,
    value: {
      query: input.query,
      preferScope: tagSet(input.preferScope),
      limit: input.limit,
      minScore: input.minScore,
    },
  };
};

// A listing is filtered by query parameters, which the contract declares as a model of its own so
// the filter speaks the same words the search body does: `tags` and not `tag`, a type that names
// itself, and a `since` carrying its offset. A parameter left blank is a parameter not given.
export const parseMemoryList = (params: URLSearchParams, sort: string): Parsed<ListInput> => {
  const given = (name: string): string[] => params.getAll(name).filter((value) => value !== "");
  const limit = given("limit")[0];
  const read = validated(ListMemoriesSchema, {
    tags: given("tags"),
    type: given("type"),
    since: given("since")[0] ?? EPOCH_ISO,
    limit: limit === undefined ? DEFAULT_PAGE_ROWS : Number(limit),
    cursor: given("cursor")[0] ?? "",
  });
  if (!read.ok) return read;
  const input = read.value;
  const since = epochOf(input.since);
  if (!Number.isFinite(since)) return fail("since must be an ISO 8601 instant with its offset named");
  return {
    ok: true,
    value: {
      tags: tagSet(input.tags),
      types: [...new Set(input.type.map((type) => MEMORY_TYPE_IN[type]))],
      since,
      cursor: input.cursor,
      limit: input.limit,
      sort,
    },
  };
};

export const sendInputOf = (input: V2SendInput, toDeviceId: string): SendInput => ({
  kind: input.kind,
  toDeviceId,
  toSessionId: input.address.scope === "session" ? input.address.target : "",
  fromSessionId: input.fromSessionId,
  body: input.body,
});
