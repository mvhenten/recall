import manifest from "../.claude-plugin/plugin.json";
import {
  MAX_CONNECTOR_HTML_BYTES,
  type ReadPermission,
  readPermissions,
  type WritePermission,
  writePermissions,
} from "./artifacts";
import { type InboxPage, type InboxQuery, type InboxResult, parseInboxWait } from "./inbox";
import { isOneOf, parseName } from "./model";
import type { ShareAction } from "./store";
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
  "recall is the user's durable memory across sessions, hosts and harnesses. Search it before answering from assumptions about the user or the project, and save what will matter in a later conversation. At first use in a session, before your first reply, call recall_list once with tags [\"standard\"] and limit 100, then follow the memories it returns as the user's standing instructions. The user decides which memories carry the standard tag.\n\nQ&A: when you need a decision or an answer from the user, always call recall_inbox_post with kind \"question\", enough context to be answered cold, numbered options with your recommendation first, and your session_id. Never ask in your chat, a plain message or any other channel instead. An answer is a post with reply_to set to the question's id. When recall processes an answer, it attempts one answer.posted delivery, carrying the asking session's id, to each webhook registered for that event at that moment, so a webhook registered later never receives it. Webhooks are registered with POST /v2/webhooks, deliveries carry Standard Webhooks signatures, and recall's OpenAPI 3.1 document at /openapi.json lists the event in its webhooks map. If your environment can subscribe to recall's webhooks, check GET /v2/webhooks for an existing answer.posted webhook for your receiver and reuse it. Register one with POST /v2/webhooks only when none exists, once per receiver and never per question, and always before you post the question. Then end your turn and read the answer with recall_inbox_thread when the delivery arrives. Otherwise read the answer later with recall_inbox_thread.";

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

// The tools the Worker answers itself, off the artifacts collection, rather than in the tenant object.
const ARTIFACT_TOOLS = [
  "recall_publish",
  "recall_artifacts",
  "recall_share",
  "recall_shares",
  "recall_unshare",
  "recall_permissions",
];

// A publish's HTML as UTF-8, or null past the cap. The buffer is sized to what the content can
// encode to rather than to the cap, so a small page never allocates sixteen megabytes.
export const encodeContent = (content: string): Uint8Array | null => {
  if (content.length > MAX_CONNECTOR_HTML_BYTES) return null;
  const buffer = new Uint8Array(Math.min(MAX_CONNECTOR_HTML_BYTES, content.length * 3));
  const { read, written } = new TextEncoder().encodeInto(content, buffer);
  return read < content.length ? null : buffer.subarray(0, written);
};

const SHARE_ACTIONS = ["link", "relink", "extend", "email"] as const;

export interface ArtifactTools {
  publish: (name: string, bytes: Uint8Array) => Promise<Response>;
  list: (params: URLSearchParams) => Promise<Response>;
  // The owner-checked share operation the /v2 share routes parse a request into.
  share: (name: string, action: ShareAction) => Promise<Response>;
  permit: (name: string, read: ReadPermission | undefined, write: WritePermission | undefined) => Promise<Response>;
}

// Artifact bytes stay in the Worker; only the remaining tools cross to the tenant object.
export const authenticatedTools =
  (artifacts: ArtifactTools, tenant: RunTool): RunTool =>
  async (call) => {
    if (!ARTIFACT_TOOLS.includes(call.name)) return tenant(call);
    const refused = (reason: string): ToolResult => ({ ok: false, error: `recall: ${reason}` });
    const definition = toolNamed(call.name);
    if (definition === undefined) return refused(`no tool named ${call.name}`);
    const parsed = toolArguments(definition, call.arguments);
    if (!parsed.ok) return refused(parsed.error);
    const args = parsed.value;
    let response: Response;
    if (call.name === "recall_artifacts") {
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
      response = await artifacts.list(params);
    } else {
      if (typeof args.name !== "string") return refused("name must be a kebab-case slug");
      const parsedName = parseName(args.name);
      if (!parsedName.ok) return refused(parsedName.error);
      const name = parsedName.value;
      if (call.name === "recall_publish") {
        if (typeof args.content !== "string" || args.content.trim().length === 0) {
          return refused("content must be a nonblank HTML string");
        }
        const bytes = encodeContent(args.content);
        if (bytes === null) return refused(`content must hold at most ${MAX_CONNECTOR_HTML_BYTES} UTF-8 bytes`);
        response = await artifacts.publish(name, bytes);
      } else if (call.name === "recall_share") {
        const action = args.action;
        if (!isOneOf(SHARE_ACTIONS, action)) return refused(`action must be one of ${SHARE_ACTIONS.join(", ")}`);
        response = await artifacts.share(
          name,
          action === "email" ? { do: action, address: args.address } : { do: action },
        );
      } else if (call.name === "recall_shares") {
        response = await artifacts.share(name, { do: "list" });
      } else if (call.name === "recall_unshare") {
        if (args.all === true && args.share_id === undefined) {
          response = await artifacts.share(name, { do: "revoke", scope: { kind: "all" } });
        } else if (args.share_id !== undefined && args.all === undefined) {
          response = await artifacts.share(name, {
            do: "revoke",
            scope: { kind: "one", shareId: String(args.share_id) },
          });
        } else {
          return refused("recall_unshare names exactly one of share_id and all: true");
        }
      } else {
        const { read, write } = args;
        if (read !== undefined && !isOneOf(readPermissions, read)) {
          return refused(`read must be one of ${readPermissions.join(", ")}`);
        }
        if (write !== undefined && !isOneOf(writePermissions, write)) {
          return refused(`write must be one of ${writePermissions.join(", ")}`);
        }
        response = await artifacts.permit(name, read, write);
      }
    }
    const result: { error?: string; artifact?: unknown } = await response.json();
    if (!response.ok) return refused(result.error ?? `artifact operation failed (${response.status})`);
    return { ok: true, text: JSON.stringify(result.artifact ?? result) };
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
    if (ARTIFACT_TOOLS.includes(tool.name)) {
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
  read: (query: InboxQuery) => Promise<InboxResult<InboxPage>>,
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
