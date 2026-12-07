import manifest from "../.claude-plugin/plugin.json";
import type { ContentPublish } from "./app";
import {
  MAX_CONNECTOR_HTML_BYTES,
  MAX_DESCRIPTION_CHARS,
  MAX_TITLE_CHARS,
  parseArtifactSession,
  type ReadPermission,
} from "./artifacts";
import { type InboxPage, type InboxQuery, type InboxResult, parseInboxWait } from "./inbox";
import { parseName } from "./model";
import { base64url } from "./shares";
import { TOOLS, toolArguments } from "./tools";

// The remote MCP endpoint, on streamable HTTP. It answers both eras of the transport: a client that
// opens with initialize is served the handshake revisions, and one that declares its version in
// _meta on every request is served the per-request revision. An answer rides the POST that asked
// for it, as a JSON body or, for a client that takes only a stream, as the one SSE event that stream carries.
// Nothing is ever sent unasked, so there is no session to keep and no standalone stream to open: a GET is
// refused the way the spec has a server decline one.

export const MCP_PATH = "/mcp";

const MODERN_VERSION = "2026-07-28";
const LATEST_LEGACY = "2025-11-25";
const LEGACY_VERSIONS = [LATEST_LEGACY, "2025-06-18", "2025-03-26", "2024-11-05"];
const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";
const BASE64_SENTINEL = /^=\?base64\?(.*)\?=$/;

const SERVER_INFO = { name: "recall", version: manifest.version };

const INSTRUCTIONS =
  "recall is the user's durable memory across sessions, hosts and harnesses. Search it before answering from assumptions about the user or the project, and save what will matter in a later conversation. At first use in a session, before your first reply, call recall_list once with tags [\"standard\"] and limit 100, then follow the memories it returns as the user's standing instructions. The user decides which memories carry the standard tag.\n\nQ&A: when you need a decision or an answer from the user, ask it on the work item it is about with recall_work_ask: the item's id, the question with enough context to be answered cold, numbered options with your recommendation first, and your session_id. If no item fits, create one first. Never ask in your chat or any other channel. Report results as a Supervisor note on the item (recall_work_note with kind Supervisor); ask the user about a blocker with recall_work_ask. When the question is answered, recall records one answer.posted event carrying the asking session's id. Webhooks are registered with POST /v2/webhooks, deliveries carry Standard Webhooks signatures, and recall's OpenAPI 3.1 document at /openapi.json lists all subscribable work events in its webhooks map. A receiver can keep its last event seq and recover missed events of its subscribed types with GET /v2/webhooks/{id}/events?after=<seq>. If your environment can subscribe to recall's webhooks, check GET /v2/webhooks for an existing answer.posted webhook for your receiver and reuse it. Register one with POST /v2/webhooks only when none exists, once per receiver and never per question, and before you ask the question. Then end your turn and read the answer with recall_work_item, passing the item and the questionId, when the delivery arrives. Otherwise read it there later.\n\nArtifacts: publish prose, notes, specs and reports as a document, markdown recall renders and readers comment on. Publish a designed or interactive page as a site, HTML with its stylesheets, scripts, fonts and images as separate files. Publish recorded tracks as audio. recall_publish takes one HTML or markdown file as content. Anything with several files or binary files goes through recall_publish_ticket, whose upload URL and token take the manifest and the files in one curl from a shell. Pass your session_id so a comment on the artifact wakes you.\n\nAn agent passes its own session_id on every tracker write.";

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;
export const UNAUTHORIZED = -32001;

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export type ToolResult = { ok: true; text: string } | { ok: false; error: string };

export type RunTool = (call: ToolCall) => Promise<ToolResult>;

export type Authorize = () => Promise<RunTool | Response>;

const ARTIFACT_TOOLS = [
  "recall_publish",
  "recall_publish_ticket",
  "recall_unpublish",
  "recall_artifacts",
  "recall_share",
  "recall_unshare",
];

const SHARE_MODES = {
  recall_share: ["account", "link", "email", "invite"],
  recall_unshare: ["account", "link", "email", "invite", "all"],
} as const;

const ADDRESSED_MODES = ["email", "invite"];

type ArtifactRoute = (request: Request, name: string, rest: readonly string[]) => Promise<Response>;

// What the connector's artifact tools reach in the Worker, which keeps artifact bytes and shares.
export interface ConnectorArtifacts {
  publish(input: ContentPublish): Promise<Response>;
  ticket(name: string, sessionId: string | null): Promise<Response>;
  unpublish(name: string): Promise<Response>;
  list(params: URLSearchParams): Promise<Response>;
  route: ArtifactRoute;
  setRead(name: string, read: ReadPermission): Promise<Response>;
}

const sessionArgument = (value: unknown): { ok: true; value: string | null } | ToolResult => {
  if (value === undefined) return { ok: true, value: null };
  const session = parseArtifactSession(value);
  return session.ok ? session : refused(`session_id: ${session.error}`);
};

const optionalText = (args: Record<string, unknown>, field: string, max: number): ToolResult | string | null => {
  const value = args[field];
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length > max) return refused(`${field} must hold at most ${max} characters`);
  return value;
};

const refused = (reason: string): ToolResult => ({ ok: false, error: `recall: ${reason}` });

const answerOf = async (response: Response): Promise<{ ok: true; value: Record<string, unknown> } | ToolResult> => {
  const body: unknown = await response.json();
  const result = isRecord(body) ? body : {};
  if (response.ok) return { ok: true, value: result };
  return refused(typeof result.error === "string" ? result.error : `artifact operation failed (${response.status})`);
};

// Link, email and all go through the shares route the dashboard and the CLI call, so its owner
// check, caps and error strings hold here unchanged. Mode account goes through setRead.
const shareTool = async (
  tool: keyof typeof SHARE_MODES,
  args: Record<string, unknown>,
  route: ArtifactRoute,
  setRead: (name: string, read: ReadPermission) => Promise<Response>,
): Promise<ToolResult> => {
  if (typeof args.name !== "string") return refused("name must be a kebab-case slug");
  const name = parseName(args.name);
  if (!name.ok) return refused(name.error);
  const modes: readonly string[] = SHARE_MODES[tool];
  const mode = modes.find((one) => one === args.mode);
  if (mode === undefined) return refused(`mode must be one of ${modes.join(", ")}`);
  const addressed = ADDRESSED_MODES.includes(mode);
  if (addressed && typeof args.address !== "string") return refused(`mode ${mode} needs an address`);
  if (!addressed && args.address !== undefined) return refused(`mode ${mode} takes no address`);
  const sharing = tool === "recall_share";
  if (mode === "account") {
    const changed = await answerOf(await setRead(name.value, sharing ? "account" : "private"));
    if (!("value" in changed)) return changed;
    const { artifact } = changed.value;
    if (!sharing) return { ok: true, text: JSON.stringify({ artifact }) };
    return { ok: true, text: JSON.stringify({ artifact, address: isRecord(artifact) ? artifact.url : undefined }) };
  }
  const collection = new URL(`https://recall/v2/artifacts/${name.value}/shares`);
  let request: Request;
  if (args.expiresAt !== undefined && mode !== "link" && mode !== "email") {
    return refused(`mode ${mode} takes no expiresAt`);
  }
  if (sharing) {
    const expiry = args.expiresAt === undefined ? {} : { expiresAt: args.expiresAt };
    const body = addressed ? { mode, address: args.address, ...expiry } : { mode, ...expiry };
    request = new Request(collection, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } else {
    if (mode === "link") collection.search = "link";
    if (addressed && typeof args.address === "string") collection.searchParams.set(mode, args.address);
    if (mode === "all") collection.searchParams.set("all", "true");
    request = new Request(collection, { method: "DELETE" });
  }
  const changed = await answerOf(await route(request, name.value, ["shares"]));
  if (!("value" in changed)) return changed;
  const read = await answerOf(await route(new Request(`https://recall/v2/artifacts/${name.value}`), name.value, []));
  if (!("value" in read)) return read;
  return { ok: true, text: JSON.stringify({ artifact: read.value.artifact, ...changed.value }) };
};

const REVIEW_TOOLS = [
  "recall_read",
  "recall_versions",
  "recall_revert",
  "recall_comments",
  "recall_comment_replies",
  "recall_comment",
  "recall_comment_reply",
  "recall_comment_status",
];

export const READ_BYTES = 65_536;

const READABLE_TYPES = ["text/", "application/json", "image/svg+xml"];

// Where one window of a file ends. A window that stops inside a character ends before that
// character, so the next window starts on it. Null means the bytes are not UTF-8.
export const utf8Cut = (bytes: Uint8Array, atEnd: boolean): { cut: number; text: string } | null => {
  let cut = bytes.length;
  if (!atEnd) {
    let start = bytes.length - 1;
    while (start > 0 && start > bytes.length - 4 && ((bytes[start] ?? 0) & 0xc0) === 0x80) start -= 1;
    const lead = bytes[start] ?? 0;
    const width = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (start + width > bytes.length) cut = start;
  }
  if (cut === 0 && bytes.length > 0) return null;
  try {
    return { cut, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, cut)) };
  } catch {
    return null;
  }
};

// The body of one window, or null once it holds more than the window asked for: a file the pins
// still name never answers with more, so the read stops rather than buffering what it would drop.
const readAtMost = async (response: Response, limit: number): Promise<Uint8Array | null> => {
  const window = new Uint8Array(limit);
  let filled = 0;
  if (response.body === null) return window.subarray(0, 0);
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return window.subarray(0, filled);
    if (filled + value.length > limit) {
      await reader.cancel();
      return null;
    }
    window.set(value, filled);
    filled += value.length;
  }
};

interface ReadCursor {
  artifactId: string;
  artifactVersion: number;
  path: string;
  offset: number;
  bytes: number;
  contentType: string;
}

// The cursor's JSON goes through UTF-8 bytes, so a path outside Latin-1 survives the base64 step.
const encodeReadCursor = (cursor: ReadCursor): string => base64url(new TextEncoder().encode(JSON.stringify(cursor)));

const decodeReadCursor = (text: string): ReadCursor | null => {
  const parsed: unknown = (() => {
    try {
      const bytes = Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
      return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch {
      return null;
    }
  })();
  if (!isRecord(parsed)) return null;
  const { artifactId, artifactVersion, path, offset, bytes, contentType } = parsed;
  if (typeof artifactId !== "string" || typeof path !== "string" || typeof contentType !== "string") return null;
  if (![artifactVersion, offset, bytes].every((value) => Number.isSafeInteger(value) && Number(value) >= 0)) {
    return null;
  }
  return {
    artifactId,
    artifactVersion: Number(artifactVersion),
    path,
    offset: Number(offset),
    bytes: Number(bytes),
    contentType,
  };
};

const filesOf = (version: unknown): Array<{ path: string; bytes: number; contentType: string }> =>
  isRecord(version) && Array.isArray(version.files)
    ? version.files.filter(
        (file): file is { path: string; bytes: number; contentType: string } =>
          isRecord(file) &&
          typeof file.path === "string" &&
          typeof file.bytes === "number" &&
          typeof file.contentType === "string",
      )
    : [];

// The first call pins the incarnation and the version; every later call sends both pins with the
// next byte range, and the file route answers 404 once either no longer holds.
const startRead = async (
  name: string,
  args: Record<string, unknown>,
  route: ArtifactRoute,
): Promise<ReadCursor | ToolResult> => {
  const viewed = await answerOf(await route(new Request(`https://recall/v2/artifacts/${name}`), name, []));
  if (!("value" in viewed)) return viewed;
  const artifact = viewed.value.artifact;
  if (!isRecord(artifact) || typeof artifact.artifactId !== "string" || typeof artifact.artifactVersion !== "number") {
    return refused(`reading ${name} answered no artifact`);
  }
  const listed = await answerOf(
    await route(new Request(`https://recall/v2/artifacts/${name}/versions`), name, ["versions"]),
  );
  if (!("value" in listed)) return listed;
  const asked = args.artifactVersion ?? artifact.artifactVersion;
  const versions = Array.isArray(listed.value.versions) ? listed.value.versions : [];
  const version = versions.find((one: unknown) => isRecord(one) && one.artifactVersion === asked);
  if (version === undefined) return refused(`${name} keeps no version ${String(asked)}`);
  const files = filesOf(version);
  const path = args.path ?? files[0]?.path;
  const file = files.find((one) => one.path === path);
  if (file === undefined) return refused(`version ${String(asked)} of ${name} holds no file ${String(path)}`);
  return {
    artifactId: artifact.artifactId,
    artifactVersion: Number(asked),
    path: file.path,
    offset: 0,
    bytes: file.bytes,
    contentType: file.contentType,
  };
};

const readTool = async (name: string, args: Record<string, unknown>, route: ArtifactRoute): Promise<ToolResult> => {
  if (args.cursor !== undefined && typeof args.cursor !== "string") return refused("cursor must be a string");
  if (args.path !== undefined && typeof args.path !== "string") return refused("path must be a string");
  const resuming = args.cursor !== undefined && args.cursor !== "";
  const pinned = resuming ? decodeReadCursor(String(args.cursor)) : await startRead(name, args, route);
  // No read of an empty file hands out a cursor, so one naming size zero is not one this tool made.
  if (pinned === null || (resuming && "bytes" in pinned && pinned.bytes === 0)) {
    return refused("cursor is malformed; pass the nextCursor of the previous call");
  }
  if ("ok" in pinned) return pinned;
  const unreadable = refused(
    `${pinned.path} of ${name} is ${pinned.contentType}, which this tool does not read as text; run recall read ${name} ${pinned.path} --out FILE`,
  );
  if (!READABLE_TYPES.some((type) => pinned.contentType.startsWith(type))) return unreadable;
  const answer = (text: string, next: number): ToolResult => ({
    ok: true,
    text: JSON.stringify({
      name,
      path: pinned.path,
      artifactVersion: pinned.artifactVersion,
      contentType: pinned.contentType,
      bytes: pinned.bytes,
      offset: pinned.offset,
      text,
      nextCursor: next < pinned.bytes ? encodeReadCursor({ ...pinned, offset: next }) : "",
    }),
  });
  if (pinned.bytes > 0 && pinned.offset >= pinned.bytes) return answer("", pinned.bytes);
  const end = Math.min(pinned.offset + READ_BYTES, pinned.bytes);
  // An empty file is still read, with both pins and no range, so a read whose artifact went away
  // since its metadata answers the error rather than empty text.
  const range: Record<string, string> = pinned.bytes === 0 ? {} : { range: `bytes=${pinned.offset}-${end - 1}` };
  const segments = pinned.path.split("/").map(encodeURIComponent);
  const address = new URL(`https://recall/v2/artifacts/${name}/files/${segments.join("/")}`);
  address.searchParams.set("artifactVersion", String(pinned.artifactVersion));
  address.searchParams.set("artifactId", pinned.artifactId);
  const response = await route(new Request(address, { headers: range }), name, ["files", ...segments]);
  if (response.status === 404 && resuming) {
    return refused(`${pinned.path} of ${name} changed since this read began; read it again from the start`);
  }
  if (!response.ok) {
    const failed = await answerOf(response);
    return "value" in failed ? refused(`reading ${pinned.path} of ${name} failed (${response.status})`) : failed;
  }
  const window = await readAtMost(response, end - pinned.offset);
  if (window === null) {
    return refused(`${pinned.path} of ${name} changed since this read began; read it again from the start`);
  }
  const decoded = utf8Cut(window, pinned.offset + window.length >= pinned.bytes);
  if (decoded === null) return unreadable;
  return answer(decoded.text, pinned.offset + decoded.cut);
};

const reviewTool = async (tool: string, args: Record<string, unknown>, route: ArtifactRoute): Promise<ToolResult> => {
  if (typeof args.name !== "string") return refused("name must be a kebab-case slug");
  const name = parseName(args.name);
  if (!name.ok) return refused(name.error);
  if (tool === "recall_read") return readTool(name.value, args, route);
  const base = `https://recall/v2/artifacts/${name.value}`;
  const commentId = typeof args.artifactCommentId === "string" ? encodeURIComponent(args.artifactCommentId) : "";
  const query = (fields: readonly string[]): string => {
    const params = new URLSearchParams();
    for (const field of fields) {
      const value = args[field];
      if (typeof value === "string" || typeof value === "number") params.set(field, String(value));
    }
    const text = params.toString();
    return text === "" ? "" : `?${text}`;
  };
  const sent = (method: string, path: string, body?: unknown): Request =>
    new Request(`${base}${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  const asked: Record<string, () => Request> = {
    recall_versions: () => sent("GET", "/versions"),
    recall_revert: () => sent("POST", `/versions/${String(args.artifactVersion)}/revert`),
    recall_comments: () => sent("GET", `/comments${query(["artifactVersion", "status", "limit", "cursor"])}`),
    recall_comment_replies: () => sent("GET", `/comments/${commentId}/replies${query(["limit", "cursor"])}`),
    recall_comment: () =>
      sent("POST", "/comments", {
        artifactVersion: args.artifactVersion,
        body: args.body,
        quote: args.quote,
        sessionId: args.session_id,
      }),
    recall_comment_reply: () =>
      sent("POST", `/comments/${commentId}/replies`, { body: args.body, sessionId: args.session_id }),
    recall_comment_status: () => sent("PATCH", `/comments/${commentId}`, { status: args.status }),
  };
  const build = asked[tool];
  if (build === undefined) return refused(`no tool named ${tool}`);
  const request = build();
  const rest = new URL(request.url).pathname.split("/").slice(4).map(decodeURIComponent);
  const answered = await answerOf(await route(request, name.value, rest));
  if (!("value" in answered)) return answered;
  return { ok: true, text: JSON.stringify(answered.value) };
};

// Artifact bytes and shares stay in the Worker; only the remaining tools cross to the tenant object.
export const authenticatedTools =
  (artifacts: ConnectorArtifacts, tenant: RunTool): RunTool =>
  async (call) => {
    if (!ARTIFACT_TOOLS.includes(call.name) && !REVIEW_TOOLS.includes(call.name)) return tenant(call);
    const definition = toolNamed(call.name);
    if (definition === undefined) return refused(`no tool named ${call.name}`);
    const parsed = toolArguments(definition, call.arguments);
    if (!parsed.ok) return refused(parsed.error);
    const args = parsed.value;
    const { route, setRead } = artifacts;
    if (call.name === "recall_share" || call.name === "recall_unshare") {
      return shareTool(call.name, args, route, setRead);
    }
    if (REVIEW_TOOLS.includes(call.name)) return reviewTool(call.name, args, route);
    const session = sessionArgument(args.session_id);
    if (!("value" in session)) return session;
    const named = (): { ok: true; value: string } | ToolResult => {
      if (typeof args.name !== "string") return refused("name must be a kebab-case slug");
      const name = parseName(args.name);
      return name.ok ? name : refused(name.error);
    };
    if (call.name === "recall_publish_ticket") {
      const name = named();
      if (!("value" in name)) return name;
      const answered = await answerOf(await artifacts.ticket(name.value, session.value));
      return "value" in answered ? { ok: true, text: JSON.stringify(answered.value) } : answered;
    }
    if (call.name === "recall_unpublish") {
      const name = named();
      if (!("value" in name)) return name;
      const response = await artifacts.unpublish(name.value);
      if (response.ok) return { ok: true, text: JSON.stringify({ unpublished: name.value }) };
      const failed = await answerOf(response);
      return "value" in failed ? refused(`unpublishing ${name.value} failed (${response.status})`) : failed;
    }
    let response: Response;
    if (call.name === "recall_publish") {
      const name = named();
      if (!("value" in name)) return name;
      const type = args.type ?? "site";
      if (type !== "site" && type !== "document") return refused("type must be site or document");
      const title = optionalText(args, "title", MAX_TITLE_CHARS);
      if (typeof title === "object" && title !== null) return title;
      const description = optionalText(args, "description", MAX_DESCRIPTION_CHARS);
      if (typeof description === "object" && description !== null) return description;
      if (typeof args.content !== "string" || args.content.trim().length === 0) {
        return refused(`content must be a nonblank ${type === "site" ? "HTML" : "markdown"} string`);
      }
      if (args.content.length > MAX_CONNECTOR_HTML_BYTES) {
        return refused(`content must hold at most ${MAX_CONNECTOR_HTML_BYTES} UTF-8 bytes`);
      }
      const buffer = new Uint8Array(Math.min(MAX_CONNECTOR_HTML_BYTES, args.content.length * 3));
      const { read, written } = new TextEncoder().encodeInto(args.content, buffer);
      if (read < args.content.length) {
        return refused(`content must hold at most ${MAX_CONNECTOR_HTML_BYTES} UTF-8 bytes`);
      }
      response = await artifacts.publish({
        name: name.value,
        type,
        bytes: buffer.subarray(0, written),
        title,
        description,
        sessionId: session.value,
      });
    } else {
      const params = new URLSearchParams();
      for (const [field, max] of [
        ["query", 2_000],
        ["cursor", 2_048],
      ] as const) {
        const value = args[field];
        if (value === undefined) continue;
        if (typeof value !== "string" || value.length > max)
          return refused(`${field} must be a string of at most ${max} characters`);
        params.set(field === "query" ? "q" : field, value);
      }
      for (const [field, choices] of [
        ["type", ["site", "document", "audio"]],
        ["sort", ["newest", "name", "largest"]],
      ] as const) {
        const value = args[field];
        if (value === undefined) continue;
        if (typeof value !== "string" || !(choices as readonly string[]).includes(value))
          return refused(`${field} must be one of ${choices.join(", ")}`);
        params.set(field, value);
      }
      if (args.limit !== undefined) {
        if (typeof args.limit !== "number" || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100)
          return refused("limit must be a whole number from 1 to 100");
        params.set("limit", String(args.limit));
      }
      if (args.shares !== undefined) {
        if (typeof args.shares !== "boolean") return refused("shares must be true or false");
        if (args.shares) params.set("shares", "true");
      }
      if (session.value !== null) params.set("sessionId", session.value);
      response = await artifacts.list(params);
    }
    const result: { error?: string; artifact?: unknown } = await response.json();
    if (!response.ok) return refused(result.error ?? `artifact operation failed (${response.status})`);
    return { ok: true, text: JSON.stringify(call.name === "recall_publish" ? result.artifact : result) };
  };

type Id = string | number | null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const reply = (id: Id, result: unknown, status = 200): Response =>
  Response.json({ jsonrpc: "2.0", id, result }, { status, headers: { "cache-control": "no-store" } });

const refuse = (id: Id, code: number, message: string, status: number, data?: unknown): Response =>
  Response.json(
    { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } },
    { status, headers: { "cache-control": "no-store" } },
  );

// An auth refusal names the scheme that failed, since a client offers several and only the message
// tells the user which one the endpoint actually saw. The headers are where `WWW-Authenticate`
// rides: a web client starts its whole connect flow from that one header on this one refusal, so
// it is carried through the SSE framing below as well as out of the JSON body.
export const mcpRefusal = (status: number, message: string, headers: Record<string, string> = {}): Response => {
  const answer = refuse(null, UNAUTHORIZED, message, status);
  for (const [name, value] of Object.entries(headers)) answer.headers.set(name, value);
  return answer;
};

// A client that accepts text/event-stream and nothing else, which no published revision describes
// but the desktop app sends: it reads its answer off a stream rather than out of a JSON body. The
// message is the same either way, so the stream carries the one event and closes — and every
// answer is framed, refusals included, since a client that takes no JSON cannot read one.
const takesEventStream = (request: Request): boolean => {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/event-stream") && !accept.includes("application/json") && !accept.includes("*/*");
};

const CARRIED_HEADERS = ["www-authenticate", "access-control-allow-origin", "vary"];

const asEventStream = async (answer: Response): Promise<Response> => {
  if (answer.body === null) return answer;
  const headers = new Headers({
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
  });
  for (const name of CARRIED_HEADERS) {
    const value = answer.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(`event: message\ndata: ${await answer.text()}\n\n`, { status: answer.status, headers });
};

const decodeHeader = (value: string): string => {
  const sentinel = BASE64_SENTINEL.exec(value);
  if (!sentinel?.[1]) return value;
  return new TextDecoder().decode(Uint8Array.from(atob(sentinel[1]), (char) => char.charCodeAt(0)));
};

const unsupportedVersion = (id: Id, requested: string): Response =>
  refuse(id, UNSUPPORTED_VERSION, "Unsupported protocol version", 400, {
    supported: SUPPORTED_VERSIONS,
    requested,
  });

const toolNamed = (name: unknown): (typeof TOOLS)[number] | undefined =>
  typeof name === "string" ? TOOLS.find((tool) => tool.name === name) : undefined;

const listResult = (): unknown => ({ tools: TOOLS });

const callResult = async (id: Id, params: unknown, run: RunTool): Promise<Response> => {
  if (!isRecord(params)) return refuse(id, INVALID_PARAMS, "tools/call takes {name, arguments}", 200);
  const tool = toolNamed(params.name);
  if (tool === undefined) return refuse(id, INVALID_PARAMS, `Unknown tool: ${String(params.name)}`, 200);
  const args = params.arguments;
  if (args !== undefined && !isRecord(args)) {
    const text = `${tool.name} takes its arguments as a JSON object`;
    if (ARTIFACT_TOOLS.includes(tool.name) || REVIEW_TOOLS.includes(tool.name)) {
      return reply(id, { content: [{ type: "text", text: `recall: ${text}` }], isError: true });
    }
    return refuse(id, INVALID_PARAMS, text, 200);
  }
  const outcome = await run({ name: tool.name, arguments: args ?? {} });
  const text = outcome.ok ? outcome.text : outcome.error;
  return reply(id, { content: [{ type: "text", text }], ...(outcome.ok ? {} : { isError: true }) });
};

const initializeResult = (params: unknown): unknown => {
  const wanted = isRecord(params) && typeof params.protocolVersion === "string" ? params.protocolVersion : "";
  return {
    protocolVersion: LEGACY_VERSIONS.includes(wanted) ? wanted : LATEST_LEGACY,
    capabilities: { tools: {} },
    serverInfo: SERVER_INFO,
    instructions: INSTRUCTIONS,
  };
};

const discoverResult = (): unknown => ({
  resultType: "complete",
  supportedVersions: SUPPORTED_VERSIONS,
  capabilities: { tools: {} },
  _meta: { [META_SERVER_INFO]: SERVER_INFO },
  instructions: INSTRUCTIONS,
});

const declaredVersion = (params: unknown): string | null => {
  if (!isRecord(params) || !isRecord(params._meta)) return null;
  const version = params._meta[META_VERSION];
  return typeof version === "string" ? version : null;
};

// A modern request mirrors its method, its version and the name it addresses into headers, and a
// mismatch is a refusal: an intermediary routing on the header must never see one thing where the
// server reads another.
const headerMismatch = (request: Request, method: string, params: unknown, declared: string): string | null => {
  const header = (name: string): string | null => request.headers.get(name);
  const version = header("mcp-protocol-version");
  if (version === null) return "MCP-Protocol-Version is missing";
  if (version !== declared) {
    return `MCP-Protocol-Version header value '${version}' does not match the _meta value '${declared}'`;
  }
  const named = header("mcp-method");
  if (named === null) return "Mcp-Method is missing";
  if (named !== method) return `Mcp-Method header value '${named}' does not match body value '${method}'`;
  if (method !== "tools/call") return null;
  const name = isRecord(params) && typeof params.name === "string" ? params.name : "";
  const carried = header("mcp-name");
  if (carried === null) return "Mcp-Name is missing";
  if (decodeHeader(carried) !== name) {
    return `Mcp-Name header value '${carried}' does not match body value '${name}'`;
  }
  return null;
};

const modern = async (
  request: Request,
  id: Id,
  method: string,
  params: unknown,
  declared: string,
  run: RunTool,
): Promise<Response> => {
  if (declared !== MODERN_VERSION) return unsupportedVersion(id, declared);
  const mismatch = headerMismatch(request, method, params, declared);
  if (mismatch !== null) return refuse(id, HEADER_MISMATCH, `Header mismatch: ${mismatch}`, 400);
  if (method === "server/discover") return reply(id, discoverResult());
  if (method === "tools/list") return reply(id, listResult());
  if (method === "tools/call") return callResult(id, params, run);
  return refuse(id, METHOD_NOT_FOUND, `Method not found: ${method}`, 404);
};

const legacy = async (request: Request, id: Id, method: string, params: unknown, run: RunTool): Promise<Response> => {
  const version = request.headers.get("mcp-protocol-version");
  if (method !== "initialize" && version !== null && !LEGACY_VERSIONS.includes(version)) {
    return unsupportedVersion(id, version);
  }
  if (method === "initialize") return reply(id, initializeResult(params));
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, listResult());
  if (method === "tools/call") return callResult(id, params, run);
  return refuse(id, METHOD_NOT_FOUND, `Method not found: ${method}`, 404);
};

const answer = async (request: Request, authorize: Authorize): Promise<Response> => {
  const run = await authorize();
  if (run instanceof Response) return run;
  const body: unknown = await request.json().catch(() => null);
  if (body === null) return refuse(null, PARSE_ERROR, "the request body is not JSON", 400);
  if (Array.isArray(body)) {
    return refuse(null, INVALID_REQUEST, "this endpoint takes one JSON-RPC message per request", 400);
  }
  if (!isRecord(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return refuse(null, INVALID_REQUEST, 'a message must be {"jsonrpc": "2.0", "method": ...}', 400);
  }
  const { method, params, id } = body;
  // A notification names no id, whether by leaving the member out or by sending it null, and is
  // answered with nothing at all.
  if (id === undefined || id === null) return new Response(null, { status: 202 });
  if (typeof id !== "string" && typeof id !== "number") {
    return refuse(null, INVALID_REQUEST, "a message id is a string or a number", 400);
  }
  const declared = declaredVersion(params);
  return declared === null
    ? legacy(request, id, method, params, run)
    : modern(request, id, method, params, declared, run);
};

export const mcpEndpoint = async (request: Request, authorize: Authorize): Promise<Response> => {
  if (request.method !== "POST") {
    return refuse(
      null,
      INVALID_REQUEST,
      `${MCP_PATH} answers a POST; it opens no stream of its own and keeps no session`,
      405,
    );
  }
  const answered = await answer(request, authorize);
  return takesEventStream(request) ? asEventStream(answered) : answered;
};

// Waiting belongs to the Worker. Each read is one short Tenant RPC, and the clock is
// read again after every await rather than carried over as TenantCall.now.
export const waitInbox = async (
  input: unknown,
  read: (query: InboxQuery) => Promise<InboxResult<InboxPage, number>>,
  signal: AbortSignal,
  now: () => number,
): Promise<ToolResult> => {
  const parsed = parseInboxWait(input);
  if (!parsed.ok) return { ok: false, error: `recall: ${parsed.error}` };
  const { after, limit, timeout_seconds } = parsed.value;
  const started = now();
  const deadline = started + timeout_seconds * 1000;
  const cancelled = (): ToolResult => ({ ok: false, error: "recall: inbox wait cancelled" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  // This wait stays in the request's response path, never ctx.waitUntil. Workers cancels
  // its tasks and timers on disconnect; request.signal adds abort cleanup when enabled.
  // The live deadline caps the wait at 120 seconds regardless of signal availability.
  const abort = (): void => {
    clearTimeout(timer);
    wake?.();
  };
  signal.addEventListener("abort", abort);
  try {
    if (signal.aborted) return cancelled();
    let page = await read({ after, limit });
    while (true) {
      if (signal.aborted) return cancelled();
      if (!page.ok) return { ok: false, error: `recall: ${page.error}` };
      if (page.value.messages.length > 0 || now() >= deadline) {
        return { ok: true, text: JSON.stringify(page.value) };
      }
      const interval = now() - started < 10_000 ? 1000 : 2000;
      await new Promise<void>((resolve) => {
        wake = resolve;
        timer = setTimeout(resolve, Math.min(interval, deadline - now()));
        if (signal.aborted) abort();
      });
      clearTimeout(timer);
      timer = undefined;
      wake = undefined;
      if (signal.aborted) return cancelled();
      if (now() >= deadline) {
        return { ok: true, text: JSON.stringify({ messages: [], nextCursor: after }) };
      }
      page = await read({ after, limit });
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
};
