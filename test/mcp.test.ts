import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { ContentPublish } from "../src/app";
import { type ArtifactView, artifactPrefix, MAX_CONNECTOR_HTML_BYTES } from "../src/artifacts";
import { sha256Hex } from "../src/device";
import { NO_PEEK_LISTENING, ORDERS, ORDERS_HEADER, type PeekFrame, type PeekOrder } from "../src/mailbox";
import { authenticatedTools, MCP_PATH, waitInbox } from "../src/mcp";
import { LIVE_WITHIN_MS, type Peek, SESSION_TTL_MS } from "../src/model";
import {
  PEEK_ATTACH_MS,
  PEEK_FRESH_MS,
  PEEK_READS,
  PEEK_WAIT_MS,
  readBackPeek,
  reusablePeek,
  TOOLS,
  type ToolDefinition,
} from "../src/tools";
import type { V2Peek } from "../src/v2";
import {
  ARTIFACT_AUDIENCE,
  ARTIFACT_HOSTNAME,
  type Client,
  harness,
  MCP_PROTOCOL_VERSION,
  ORIGIN,
  tenantRows,
} from "./harness";

const MODERN = "2026-07-28";
const MODERN_META = { "io.modelcontextprotocol/protocolVersion": MODERN };

const artifactToolSchemas = (tools: ToolDefinition[]): void => {
  expect(tools.find((tool) => tool.name === "recall_publish")).toMatchObject({
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name", "content"],
      properties: {
        name: { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" },
        content: { type: "string", minLength: 1, maxLength: 16_777_216, description: expect.stringContaining("UTF-8") },
      },
    },
  });
  expect(tools.find((tool) => tool.name === "recall_artifacts")).toMatchObject({
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", maxLength: 2_000, default: "" },
        type: { enum: ["site", "document", "audio"] },
        sort: { enum: ["newest", "name", "largest"], default: "newest" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        cursor: { type: "string", maxLength: 2_048, default: "" },
        shares: { type: "boolean", default: false },
      },
    },
  });
  for (const [name, modes] of [
    ["recall_share", ["account", "link", "email", "invite"]],
    ["recall_unshare", ["account", "link", "email", "invite", "all"]],
  ] as const) {
    const tool = tools.find((one) => one.name === name);
    expect(tool).toMatchObject({
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["name", "mode"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 100, pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" },
          mode: { type: "string", enum: modes },
          address: { type: "string" },
        },
      },
    });
    expect(tool?.inputSchema.properties.mode).not.toHaveProperty("default");
    expect(tool?.description).toContain("another user's artifact is refused");
    expect(tool?.description).toContain("stays private unless its owner says otherwise");
    expect(tool?.description).toContain("opens with no sign-in for anyone holding the URL");
  }
};

const signedIn = async () => {
  const h = await harness();
  const email = await h.invite(`owner-${crypto.randomUUID()}@example.com`);
  return { h, email, mcp: await h.connector(email) };
};

type Harness = Awaited<ReturnType<typeof harness>>;

// One live session on one host of the same account, which is what a peek is asked of.
const peekable = async () => {
  const signed = await signedIn();
  const token = await signed.h.login(signed.email, "laptop");
  const laptop = signed.h.clientWithToken(token);
  const sessionId = `laptop-${crypto.randomUUID()}`;
  expect((await laptop.sync(sessionId, { host: "laptop", lastActivityAt: signed.h.now() })).status).toBe(204);
  return { ...signed, laptop, token, sessionId };
};

// A host that takes every peek it is handed and writes the digest its summariser would have
// written, one per peek in the order they arrive. A peek past the digests given is taken and left
// pending, which is a host whose summariser has not answered yet. `written` carries each write, so
// a test reads what the service made of it rather than watching the read back time out.
interface Summariser {
  handed: PeekOrder[];
  written: Array<Promise<Response>>;
}

const summarising = async (h: Harness, token: string, host: Client, digests: string[]): Promise<Summariser> => {
  const response = await h.send("/v2/messages/listen", {
    headers: { authorization: `Bearer ${token}`, upgrade: "websocket", [ORDERS_HEADER]: ORDERS },
  });
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  if (!socket) throw new Error("the listen upgrade carried no socket");
  socket.accept();
  const summariser: Summariser = { handed: [], written: [] };
  socket.addEventListener("message", (event) => {
    const frame: PeekFrame = JSON.parse(String(event.data));
    if (frame.type !== "peek") return;
    summariser.handed.push(frame.peek);
    socket.send(JSON.stringify({ type: "peek-took", peekId: frame.peek.peekId, token: frame.token }));
    const digest = digests[summariser.handed.length - 1];
    if (digest === undefined) return;
    summariser.written.push(
      host.request("PUT", `/v2/sessions/${frame.peek.sessionId}/peek/${frame.peek.peekId}`, { digest }),
    );
  });
  return summariser;
};

// One peek asked of a session the way a host asks for one, which answers with the row the service
// gave the ask and waits for no digest.
const ask = async (host: Client, sessionId: string): Promise<V2Peek> => {
  const response = await host.request("POST", `/v2/sessions/${sessionId}/peek`);
  expect(response.status).toBe(201);
  const asked: { peek: V2Peek } = await response.json();
  return asked.peek;
};

const history = async (host: Client, sessionId: string): Promise<V2Peek[]> => {
  const response = await host.request("GET", `/v2/sessions/${sessionId}/peek`);
  expect(response.status).toBe(200);
  const read: { peeks: V2Peek[] } = await response.json();
  return read.peeks;
};

describe("the connector handshake", () => {
  it("negotiates the version the client opened with and names its tools", async () => {
    const { mcp } = await signedIn();
    const opened = await mcp.call("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "desktop", version: "1" },
    });
    const result = opened.result as Record<string, unknown>;
    expect(result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect(result.capabilities).toEqual({ tools: {} });
    expect((result.serverInfo as { name: string }).name).toBe("recall");
    expect(result.instructions).toContain("durable memory");
    expect(result.instructions).toContain('call recall_list once with tags ["standard"] and limit 100');
    expect(result.instructions).toContain("ask it on the work item it is about with recall_work_ask");
    expect(result.instructions).toContain(
      "Report results as a Supervisor note on the item (recall_work_note with kind Supervisor); ask the user about a blocker with recall_work_ask.",
    );
    expect(result.instructions).toContain("read the answer with recall_work_item, passing the item and the questionId");
    expect(result.instructions).not.toContain("inbox");

    const listed = await mcp.call("tools/list");
    const tools = (listed.result as { tools: ToolDefinition[] }).tools;
    expect(tools.find((tool) => tool.name === "recall_inbox_post")?.description).toContain(
      "Every question for the user always goes here, never in chat: post kind question with enough context to be answered cold, numbered options with your recommendation first, and your session_id.",
    );
    artifactToolSchemas(tools);
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "recall_artifacts",
      "recall_comment",
      "recall_comment_replies",
      "recall_comment_reply",
      "recall_comment_status",
      "recall_comments",
      "recall_delete",
      "recall_device_revoke",
      "recall_devices",
      "recall_edit",
      "recall_get",
      "recall_inbox_archive",
      "recall_inbox_delete",
      "recall_inbox_mark_read",
      "recall_inbox_post",
      "recall_inbox_thread",
      "recall_inbox_thread_read",
      "recall_inbox_threads",
      "recall_inbox_unread",
      "recall_inbox_wait",
      "recall_inbox_withdraw",
      "recall_list",
      "recall_peek",
      "recall_publish",
      "recall_publish_ticket",
      "recall_read",
      "recall_revert",
      "recall_save",
      "recall_search",
      "recall_send",
      "recall_session_find",
      "recall_session_label",
      "recall_session_search",
      "recall_session_usage",
      "recall_sessions",
      "recall_share",
      "recall_unpublish",
      "recall_unshare",
      "recall_usage",
      "recall_versions",
      "recall_work_answer",
      "recall_work_ask",
      "recall_work_assign",
      "recall_work_brief",
      "recall_work_column_create",
      "recall_work_column_hide",
      "recall_work_column_rename",
      "recall_work_columns",
      "recall_work_columns_reorder",
      "recall_work_decisions",
      "recall_work_item",
      "recall_work_item_create",
      "recall_work_item_edit",
      "recall_work_items",
      "recall_work_note",
      "recall_work_place",
      "recall_work_project_add",
      "recall_work_project_archive",
      "recall_work_project_create",
      "recall_work_project_remove",
      "recall_work_projects",
      "recall_work_reference_add",
      "recall_work_reference_remove",
      "recall_work_targets",
      "recall_work_timeline",
      "recall_work_transition",
      "recall_work_withdraw",
    ]);
    expect(tools.every((tool) => tool.inputSchema !== undefined)).toBe(true);
  });

  it("answers an unknown handshake version with the latest it serves", async () => {
    const { mcp } = await signedIn();
    const opened = await mcp.call("initialize", { protocolVersion: "1999-01-01" });
    expect((opened.result as { protocolVersion: string }).protocolVersion).toBe("2025-11-25");
  });

  it("takes a notification without answering and refuses anything but a POST", async () => {
    const { h, mcp } = await signedIn();
    const accepted = await h.rpc({ method: "notifications/initialized" }, mcp.headers);
    expect(accepted.status).toBe(202);
    expect(await accepted.text()).toBe("");

    const nulled = await h.rpc({ id: null, method: "notifications/initialized" }, mcp.headers);
    expect(nulled.status).toBe(202);
    expect(await nulled.text()).toBe("");

    const opened = await h.send(MCP_PATH, { method: "GET", headers: mcp.headers });
    expect(opened.status).toBe(405);
    expect(((await opened.json()) as { error: { code: number } }).error.code).toBe(-32600);
  });

  // The era before a JSON body: the client accepts a stream and nothing else, so the one answer it
  // asked for arrives as the one event of that stream.
  it("answers a client that takes only a stream with the same message as an SSE event", async () => {
    const { h, mcp } = await signedIn();
    const streamed = await h.send(MCP_PATH, {
      method: "POST",
      headers: { ...mcp.headers, "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
    });
    expect(streamed.status).toBe(200);
    expect(streamed.headers.get("content-type")).toBe("text/event-stream");
    const body = await streamed.text();
    expect(body.startsWith("event: message\ndata: ")).toBe(true);
    const framed = JSON.parse(body.slice("event: message\ndata: ".length)) as {
      id: number;
      result: { tools: unknown[] };
    };
    expect(framed.id).toBe(7);
    expect(framed.result.tools).toHaveLength(TOOLS.length);

    // A client that takes no JSON cannot read a refusal out of a JSON body either.
    const refused = await h.send(MCP_PATH, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/list" }),
    });
    expect(refused.status).toBe(401);
    expect(refused.headers.get("content-type")).toBe("text/event-stream");
    expect(await refused.text()).toContain("no bearer token reached /mcp");
  });

  it("refuses a malformed message and an unknown method with JSON-RPC errors", async () => {
    const { h, mcp } = await signedIn();
    const unparsed = await h.send(MCP_PATH, { method: "POST", headers: mcp.headers, body: "{oops" });
    expect(unparsed.status).toBe(400);
    expect(((await unparsed.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const batched = await h.send(MCP_PATH, {
      method: "POST",
      headers: { ...mcp.headers, "content-type": "application/json" },
      body: "[]",
    });
    expect(((await batched.json()) as { error: { code: number } }).error.code).toBe(-32600);

    const unknown = await h.rpc({ id: 9, method: "resources/list" }, mcp.headers);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { error: { code: number } }).error.code).toBe(-32601);
  });

  it("reports an unknown tool as invalid params and a failing tool in the result", async () => {
    const { h, mcp } = await signedIn();
    const unknown = await h.rpc({ id: 1, method: "tools/call", params: { name: "recall_drop" } }, mcp.headers);
    expect(((await unknown.json()) as { error: { code: number; message: string } }).error).toMatchObject({
      code: -32602,
      message: "Unknown tool: recall_drop",
    });

    const missing = await mcp.call("tools/call", { name: "recall_get", arguments: { name: "nothing-here" } });
    const result = missing.result as { content: Array<{ text: string }>; isError: boolean };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe("recall: no memory named nothing-here");
  });
});

describe("the per-request protocol revision", () => {
  const modern = (method: string, params: Record<string, unknown> = {}) => ({
    id: 1,
    method,
    params: { ...params, _meta: MODERN_META },
  });
  const headers = (token: string, method: string, extra: Record<string, string> = {}) => ({
    authorization: `Bearer ${token}`,
    "mcp-protocol-version": MODERN,
    "mcp-method": method,
    ...extra,
  });

  it("discovers the server and lists tools when the headers mirror the body", async () => {
    const { h, mcp } = await signedIn();
    const token = mcp.accessToken;
    const discovered = await h.rpc(modern("server/discover"), headers(token, "server/discover"));
    const result = ((await discovered.json()) as { result: Record<string, unknown> }).result;
    expect(result.resultType).toBe("complete");
    expect(result.supportedVersions).toEqual([MODERN, "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);

    const listed = await h.rpc(modern("tools/list"), headers(token, "tools/list"));
    const tools = ((await listed.json()) as { result: { tools: ToolDefinition[] } }).result.tools;
    expect(tools).toHaveLength(TOOLS.length);
    artifactToolSchemas(tools);
  });

  it("refuses a header that does not match the body, and a version it does not serve", async () => {
    const { h, mcp } = await signedIn();
    const token = mcp.accessToken;
    const mismatched = await h.rpc(
      modern("tools/call", { name: "recall_list", arguments: {} }),
      headers(token, "tools/call", { "mcp-name": "recall_search" }),
    );
    expect(mismatched.status).toBe(400);
    expect(((await mismatched.json()) as { error: { code: number } }).error.code).toBe(-32020);

    const old = await h.rpc(
      { id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2025-06-18" } } },
      headers(token, "tools/list", { "mcp-protocol-version": "2025-06-18" }),
    );
    expect(old.status).toBe(400);
    const refusal = (await old.json()) as { error: { code: number; data: { supported: string[] } } };
    expect(refusal.error.code).toBe(-32022);
    expect(refusal.error.data.supported).toContain(MODERN);
  });

  it("takes a tools/call whose Mcp-Name is base64 encoded", async () => {
    const { h, mcp } = await signedIn();
    const token = mcp.accessToken;
    const encoded = `=?base64?${btoa("recall_list")}?=`;
    const answered = await h.rpc(
      modern("tools/call", { name: "recall_list", arguments: {} }),
      headers(token, "tools/call", { "mcp-name": encoded }),
    );
    expect(answered.status).toBe(200);
    expect(((await answered.json()) as { result: { isError?: boolean } }).result.isError).toBeUndefined();
  });
});

describe("what the connector endpoint refuses", () => {
  it("names the credential it wanted when none reached the Worker", async () => {
    const h = await harness();
    const bare = await h.rpc({ id: 1, method: "tools/list" });
    expect(bare.status).toBe(401);
    expect(((await bare.json()) as { error: { message: string } }).error.message).toContain(
      "no bearer token reached /mcp",
    );
  });

  it("refuses a request carried from another origin", async () => {
    const { h, mcp } = await signedIn();
    const refused = await h.rpc({ id: 1, method: "tools/list" }, { ...mcp.headers, origin: "https://evil.test" });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain("https://evil.test");
  });
});

describe("the connector's tools", () => {
  it("asks, answers, reads and withdraws questions on a work item", async () => {
    const { mcp } = await signedIn();
    const { itemId } = await mcp.json("recall_work_item_create", {
      item: { kind: "Epic", title: "Release", endCondition: "The release is published" },
    });
    const options = ["Publish now", "Wait for review"];
    const target = { kind: "Session", sessionId: "reviewer" };
    const asked = await mcp.json("recall_work_ask", {
      itemId,
      text: "When should we publish the release?",
      options,
      target,
      session_id: "release-session",
    });
    expect(asked).toMatchObject({ options, target, sessionId: "release-session", answer: null });
    const other = await mcp.json("recall_work_ask", { itemId, text: "Should we announce the release?" });

    const answered = await mcp.json("recall_work_answer", {
      itemId,
      questionId: asked.questionId,
      text: options[0],
      session_id: "reviewer",
    });
    expect(answered).toMatchObject({ questionId: asked.questionId, answer: { text: options[0] } });
    const exact = await mcp.json("recall_work_item", { itemId, questionId: asked.questionId });
    expect(exact.questions).toEqual([answered]);

    expect(
      await mcp.json("recall_work_withdraw", { itemId, questionId: other.questionId, session_id: "release-session" }),
    ).toEqual({ done: true });
    const detail = await mcp.json("recall_work_item", { itemId });
    expect(detail.questions).toEqual([answered]);
  });

  it("saves, reads, edits, lists, searches and deletes a memory", async () => {
    const { h, mcp } = await signedIn();
    const saved = await mcp.json("recall_save", {
      name: "indent-style",
      description: "how the user wants code indented",
      type: "feedback",
      body: "Two spaces, never tabs.",
    });
    expect(saved).toMatchObject({ name: "indent-style", created: true, tags: ["global"] });

    expect(await mcp.tool("recall_get", { name: "indent-style" })).toContain("tags: [global]");

    const edited = await mcp.json("recall_edit", {
      name: "indent-style",
      body: "Tabs after all.",
      add_tags: ["style"],
    });
    expect(edited).toMatchObject({ name: "indent-style", created: false });
    expect(await mcp.tool("recall_get", { name: "indent-style" })).toContain("Tabs after all.");

    expect(await mcp.json("recall_list")).toEqual({
      memories: [expect.objectContaining({ name: "indent-style" })],
      nextCursor: "",
    });

    const found = (await mcp.json("recall_search", { query: "indented" })) as {
      count: number;
      results: Array<{ memory: { memoryName: string } }>;
      scopes: Array<{ scope: string; count: number }>;
    };
    expect(found.results.map((hit) => hit.memory.memoryName)).toEqual(["indent-style"]);
    expect(found.count).toBe(1);
    expect(found.scopes).toContainEqual({ scope: "style", count: 1 });

    h.advance(1);
    await mcp.json("recall_save", {
      name: "review-order",
      description: "how to order reviews",
      type: "feedback",
      body: "Review behavior first.",
    });
    h.advance(1);
    await mcp.json("recall_save", {
      name: "line-length",
      description: "how long lines should be",
      type: "feedback",
      body: "Wrap at 100 columns.",
      tags: ["style"],
    });

    const filter = { tags: ["style"], limit: 1 };
    const first = (await mcp.json("recall_list", filter)) as { memories: Array<{ name: string }>; nextCursor: string };
    expect(first.memories.map((memory) => memory.name)).toEqual(["line-length"]);
    expect(first.nextCursor).toMatch(/.+/);
    expect(await mcp.json("recall_list", { ...filter, cursor: first.nextCursor })).toEqual({
      memories: [expect.objectContaining({ name: "indent-style" })],
      nextCursor: "",
    });
    await expect(mcp.tool("recall_list", { cursor: "not a cursor" })).rejects.toThrow(
      "cursor is malformed; pass the nextCursor of a previous page",
    );

    expect(await mcp.json("recall_delete", { name: "indent-style" })).toEqual({ deleted: "indent-style" });
  });

  it("scopes a save by the repo tag it names, by global, and refuses one that names neither", async () => {
    const { mcp } = await signedIn();
    const refused = await mcp
      .tool("recall_save", { name: "deploy-steps", description: "d", type: "project", body: "b" })
      .catch((error: Error) => error.message);
    expect(refused).toContain("a project memory needs a scope");

    const prefix = await mcp
      .tool("recall_save", { name: "deploy-steps", description: "d", type: "project", body: "b", tags: ["repo:"] })
      .catch((error: Error) => error.message);
    expect(prefix).toContain("a project memory needs a scope");

    const inRepo = (await mcp.json("recall_save", {
      name: "deploy-steps",
      description: "d",
      type: "project",
      body: "b",
      tags: ["repo:github.com/acme/widget", "mcp"],
    })) as { tags: string[] };
    expect(inRepo.tags).toEqual(["mcp", "repo:github.com/acme/widget"]);

    const scoped = (await mcp.json("recall_save", {
      name: "release-steps",
      description: "d",
      type: "project",
      body: "b",
      global: true,
      tags: ["repo:github.com/acme/widget"],
    })) as { tags: string[] };
    expect([...scoped.tags].sort()).toEqual(["global", "repo:github.com/acme/widget"]);
  });

  it("refuses an argument the tool does not take", async () => {
    const { mcp } = await signedIn();
    const extra = await mcp.tool("recall_get", { name: "x", depth: 2 }).catch((error: Error) => error.message);
    expect(extra).toBe("recall: recall_get takes no argument depth");

    const gone = await mcp
      .tool("recall_search", { query: "q", tags: ["style"] })
      .catch((error: Error) => error.message);
    expect(gone).toBe("recall: recall_search takes no argument tags");
  });

  it("lists the live sessions and the hosts a send can be addressed to", async () => {
    const { h, email, mcp } = await signedIn();
    const client = h.clientWithToken(await h.login(email, "laptop"));
    expect((await client.sync("s-ship", { host: "laptop", lastActivityAt: h.now() })).status).toBe(204);
    const named = JSON.stringify({ type: "agent-name", agentName: "kisuvpalas" });
    expect((await client.v2.records("s-ship", "main", 0, [named])).status).toBe(200);

    const sessions = (await mcp.json("recall_sessions")) as Array<{
      name: string;
      handle: string;
      host: string;
      cwd: string;
      focus: string;
    }>;
    expect(sessions.map((session) => [session.name, session.host, session.cwd, session.focus])).toEqual([
      ["kisuvpalas", "laptop", "/home/you/src/recall", "why is the worker test red"],
    ]);
    expect(await mcp.json("recall_send", { to: sessions[0]?.handle ?? "", message: "ship it" })).toMatchObject({
      toSessionId: "s-ship",
    });

    const devices = (await mcp.json("recall_devices")) as Array<{ name: string; host: string }>;
    expect(devices.map((device) => [device.name, device.host])).toEqual([["laptop", "laptop"]]);
  });

  // The listing hands the model one name per session, and the one its owner gave it leads the name
  // Claude Code gave it. That name is an address too, so the model sends to what it was shown.
  it("names a session by the label its owner gave it, and takes that label as an address", async () => {
    const { h, email, mcp } = await signedIn();
    const client = h.clientWithToken(await h.login(email, "laptop"));
    expect((await client.sync("s-ship", { host: "laptop", lastActivityAt: h.now() })).status).toBe(204);
    const named = JSON.stringify({ type: "agent-name", agentName: "kisuvpalas" });
    expect((await client.v2.records("s-ship", "main", 0, [named])).status).toBe(200);
    expect((await client.request("PUT", "/v2/sessions/s-ship/label", { label: "deal sync" })).status).toBe(204);

    const sessions = (await mcp.json("recall_sessions")) as Array<{ name: string; handle: string }>;
    expect(sessions.map((session) => session.name)).toEqual(["deal sync"]);
    expect(sessions[0]?.handle).not.toBe("deal sync");

    expect(await mcp.json("recall_send", { to: "Deal Sync", message: "ship it" })).toMatchObject({
      toSessionId: "s-ship",
    });
  });

  // A host and a session are named by the same owner out of one vocabulary, so a name that answers
  // in both is refused and names what it found. Letting the host win would leave the session with
  // no address at all for as long as that host is signed in.
  it("refuses a name that answers for a host and for a session alike", async () => {
    const { h, email, mcp } = await signedIn();
    const client = h.clientWithToken(await h.login(email, "laptop"));
    expect((await client.sync("s-ship", { host: "laptop", lastActivityAt: h.now() })).status).toBe(204);
    expect((await client.request("PUT", "/v2/sessions/s-ship/label", { label: "laptop" })).status).toBe(204);

    const refused = await mcp
      .tool("recall_send", { to: "Laptop", message: "ship it" })
      .catch((error: Error) => error.message);

    expect(refused).toContain("ambiguous target Laptop: it names 1 hosts and 1 sessions");
    expect(refused).toContain("(s-ship)");
  });

  it("sends a message to a host and never reads as one itself", async () => {
    const { h, email, mcp } = await signedIn();
    const token = await h.login(email, "laptop");
    const client = h.clientWithToken(token);
    const sent = (await mcp.json("recall_send", { to: "laptop", message: "ship it" })) as { toDeviceId: string };

    const devices = await client.request("GET", "/v2/devices");
    const listed = (await devices.json()) as { devices: Array<{ deviceId: string; name: string }> };
    expect(listed.devices.map((device) => device.name)).toEqual(["laptop"]);
    expect(sent.toDeviceId).toBe(listed.devices[0]?.deviceId);

    const unknown = await mcp
      .tool("recall_send", { to: "desktop", message: "hi" })
      .catch((error: Error) => error.message);
    expect(unknown).toContain("no host or session named desktop");
  });

  it("reaches a host however its name is capitalised and names the sessions it reached", async () => {
    const { h, email, mcp } = await signedIn();
    const client = h.clientWithToken(await h.login(email, "sandbox"));
    for (const sessionId of ["s-one", "s-two"]) {
      expect((await client.sync(sessionId, { host: "sandbox", lastActivityAt: h.now() })).status).toBe(204);
    }
    const sessions = await client.request("GET", "/v2/sessions");
    const listed = (await sessions.json()) as { sessions: Array<{ sessionId: string; name: string }> };

    const everywhere = await mcp.json("recall_send", { to: "Sandbox", message: "ship it" });
    expect(everywhere).toMatchObject({
      toSessionId: "",
      sessions: 2,
      handles: listed.sessions.map((session) => session.name),
    });

    const one = listed.sessions[0];
    const answered = await mcp.json("recall_send", { to: (one?.name ?? "").toUpperCase(), message: "ship it" });
    expect(answered).toMatchObject({ toSessionId: one?.sessionId, sessions: 1, handles: [one?.name] });
  });
});

describe("stored sessions and hosts from the connector", () => {
  // Two accounts named for the case, each with a connector, and one host of the first. `rest` is
  // the first connector's own bearer on `/v2`, which a tool's answer is compared with.
  const hosted = async (slug: string, host: string) => {
    const h = await harness();
    const userId = `user-${slug}`;
    const email = await h.invite(`${slug}@example.com`, userId);
    const mcp = await h.connector(email);
    const laptop = h.clientWithToken(await h.login(email, host), userId);
    const other = await h.connector(await h.invite(`other-${slug}@example.com`, `user-other-${slug}`));
    return { h, userId, mcp, laptop, other, rest: h.clientWithToken(mcp.accessToken, userId) };
  };

  // Whether the live row past its time a case planted is still on record, which only a write deletes.
  const staleHeld = async (userId: string): Promise<number> =>
    (await tenantRows(userId, "SELECT session_id FROM sessions WHERE session_id = 's-stale'")).length;

  it("finds a session by the handle a listing shows, reads its archive a window at a time, and searches it", async () => {
    const { h, userId, mcp, laptop, rest } = await hosted("find", "work laptop.local");
    const record = (content: string): string =>
      JSON.stringify({
        type: "user",
        timestamp: new Date(h.now()).toISOString(),
        origin: { kind: "human" },
        message: { content },
      });
    const said = "the quarterly reconciliation runs against the ledger snapshot";
    const long = record("ledger ".repeat(6_000));
    expect((await laptop.sync("s-ship", { host: "work laptop.local", lastActivityAt: h.now() })).status).toBe(204);
    for (const [from, records] of [
      [0, [record(said)]],
      [1, [long]],
      [2, [long]],
      [3, [long]],
    ] as const) {
      expect((await laptop.v2.records("s-ship", "main", from, [...records])).status).toBe(200);
    }
    expect((await laptop.v2.records("s-ship", "agent-a", 0, [record("a delegated turn")])).status).toBe(200);
    const [listed] = (await mcp.json("recall_sessions")) as Array<{ handle: string }>;
    const handle = listed?.handle ?? "";
    expect(handle).toMatch(/^work laptop\.local-/);
    expect((await laptop.v2.end("s-ship")).status).toBe(204);
    const at = h.now() - SESSION_TTL_MS - 1;
    expect((await laptop.sync("s-stale", { host: "laptop", startedAt: at, lastActivityAt: at })).status).toBe(204);

    for (const session of ["", ".", "..", "s-ship/files"]) {
      expect(await mcp.tool("recall_session_find", { session }).catch((error: Error) => error.message)).toContain(
        "cannot be empty, . or .. or hold /",
      );
    }
    interface Window {
      file: string;
      records: string;
      next: { file: string; since: number } | null;
    }
    const read: Record<string, string> = {};
    let windows = 0;
    let asked: Record<string, unknown> = { session: handle };
    for (;;) {
      const found = (await mcp.json("recall_session_find", asked)) as { transcript: Window };
      const { transcript, ...stored } = found;
      expect(stored).toEqual(await (await rest.v2.session(handle)).json());
      read[transcript.file] = (read[transcript.file] ?? "") + transcript.records;
      windows += 1;
      if (transcript.next === null) break;
      asked = transcript.next;
    }
    const hits = await mcp.json("recall_session_search", { query: "reconciliation ledger snapshot", limit: 5 });

    expect(await staleHeld(userId)).toBe(1);
    expect(windows).toBe(3);
    const main = await (await rest.v2.transcript("s-ship", "main")).text();
    expect(main).toContain(said);
    expect(read).toEqual({ "agent-a": await (await rest.v2.transcript("s-ship", "agent-a")).text(), main });
    expect(hits).toEqual(await (await rest.v2.searchHistory("reconciliation ledger snapshot", 5)).json());
    expect(
      (hits as { hits: Array<{ session: { sessionId: string } }> }).hits.map((hit) => hit.session.sessionId),
    ).toEqual(["s-ship"]);
    expect((await rest.request("GET", "/v2/sessions/%E0")).status).toBe(400);
    expect(await mcp.tool("recall_session_find", { session: "s-gone" }).catch((error: Error) => error.message)).toBe(
      "recall: no session named s-gone",
    );
    expect(
      await mcp.tool("recall_session_find", { session: handle, file: "agent-b" }).catch((e: Error) => e.message),
    ).toBe("recall: session s-ship has no agent-b on record");
    expect(await mcp.tool("recall_session_search", { query: "x", limit: [5] }).catch((e: Error) => e.message)).toBe(
      "recall: limit must be a number",
    );
    expect(await mcp.tool("recall_session_search", { query: "x", limit: 51 }).catch((e: Error) => e.message)).toBe(
      "recall: limit must be a whole number from 1 to 50",
    );
  });

  it("reads the next window of the session the first one read, whichever namesake synced since", async () => {
    const { h, mcp, laptop } = await hosted("namesake", "laptop");
    const record = (content: string): string =>
      JSON.stringify({
        type: "user",
        timestamp: new Date(h.now()).toISOString(),
        origin: { kind: "human" },
        message: { content },
      });
    const named = JSON.stringify({ type: "agent-name", agentName: "kisuvpalas" });
    const long = record("ledger ".repeat(6_000));
    expect((await laptop.sync("s-first", { host: "laptop", lastActivityAt: h.now() })).status).toBe(204);
    expect((await laptop.v2.records("s-first", "main", 0, [named])).status).toBe(200);
    for (const from of [1, 2, 3]) {
      expect((await laptop.v2.records("s-first", "main", from, [long])).status).toBe(200);
    }
    expect((await laptop.sync("s-second", { host: "laptop", lastActivityAt: h.now() - 1 })).status).toBe(204);
    expect((await laptop.v2.records("s-second", "main", 0, [named])).status).toBe(200);

    const first = (await mcp.json("recall_session_find", { session: "kisuvpalas" })) as {
      session: { sessionId: string };
      transcript: { next: Record<string, unknown> & { session: string } };
    };
    expect(first.session.sessionId).toBe("s-first");
    expect((await laptop.sync("s-second", { host: "laptop", lastActivityAt: h.now() + 1 })).status).toBe(204);
    const second = (await mcp.json("recall_session_find", first.transcript.next)) as { session: { sessionId: string } };

    const renamed = (await mcp.json("recall_session_find", { session: "kisuvpalas" })) as {
      session: { sessionId: string };
    };
    expect(renamed.session.sessionId).toBe("s-second");
    expect(first.transcript.next.session).toBe("s-first");
    expect(second.session.sessionId).toBe("s-first");
  });

  it("refuses a since inside an append", async () => {
    const { h, mcp, laptop } = await hosted("inside", "laptop");
    const record = JSON.stringify({
      type: "user",
      timestamp: new Date(h.now()).toISOString(),
      message: { content: "x" },
    });
    expect((await laptop.sync("s-ship", { host: "laptop", lastActivityAt: h.now() })).status).toBe(204);
    expect((await laptop.v2.records("s-ship", "main", 0, [record, record, record])).status).toBe(200);

    expect(await mcp.tool("recall_session_find", { session: "s-ship", since: 1 }).catch((e: Error) => e.message)).toBe(
      "recall: since must be 0 or a since next gave; no append of main starts at 1",
    );
  });

  it("labels a session of its own account and no other, expiring nothing", async () => {
    const { h, userId, mcp, laptop, other, rest } = await hosted("label", "laptop");
    expect((await laptop.sync("s-ship", { host: "laptop", lastActivityAt: h.now() })).status).toBe(204);
    const at = h.now() - SESSION_TTL_MS - 1;
    expect((await laptop.sync("s-stale", { host: "laptop", startedAt: at, lastActivityAt: at })).status).toBe(204);
    h.tick(LIVE_WITHIN_MS);

    const label = { session: "s-ship", label: "deal sync" };
    expect(await other.tool("recall_session_label", label).catch((error: Error) => error.message)).toContain(
      "no host or session named s-ship",
    );
    expect(
      await mcp.tool("recall_session_label", { ...label, session: "s-stale" }).catch((error: Error) => error.message),
    ).toContain("no host or session named s-stale");
    expect(await staleHeld(userId)).toBe(1);

    expect(await mcp.json("recall_session_label", label)).toEqual({ sessionId: "s-ship", label: "deal sync" });
    const read = (await (await rest.v2.session("s-ship")).json()) as { session: { label: string } };
    expect(read.session.label).toBe("deal sync");
    expect(await staleHeld(userId)).toBe(1);
  });

  it("revokes a host of its own account, never another's and never itself", async () => {
    const { userId, mcp, laptop, other, rest } = await hosted("revoke", "laptop");
    const listed = (await (await rest.request("GET", "/v2/devices")).json()) as {
      devices: Array<{ deviceId: string }>;
    };
    expect(listed.devices).toHaveLength(1);
    const deviceId = listed.devices[0]?.deviceId ?? "";
    const [connector] = (
      await env.DB.prepare("SELECT device_id FROM devices WHERE user_id = ? AND kind = 'connector'")
        .bind(userId)
        .all<{ device_id: string }>()
    ).results;
    const self = connector?.device_id ?? "";

    expect(await other.tool("recall_device_revoke", { device: deviceId }).catch((e: Error) => e.message)).toBe(
      `recall: no device ${deviceId}`,
    );
    expect((await rest.request("DELETE", `/v2/devices/${self}`)).status).toBe(404);
    expect(await mcp.tool("recall_device_revoke", { device: self }).catch((e: Error) => e.message)).toBe(
      `recall: no device ${self}`,
    );
    expect((await rest.request("GET", "/v2/devices")).status).toBe(200);

    expect(await mcp.json("recall_device_revoke", { device: deviceId })).toEqual({ revoked: deviceId });
    expect((await laptop.request("GET", "/v2/devices")).status).toBe(401);
    expect(await mcp.json("recall_devices")).toEqual([]);
  });
});

describe("peeking from the connector", () => {
  // Each call past the freshness bound asks once and reads the answer back, so two such calls are
  // two peeks and the history holds what each one answered with.
  it("asks one session and answers the digest its host wrote", async () => {
    const { h, mcp, laptop, token, sessionId } = await peekable();
    const host = await summarising(h, token, laptop, ["running the tenant migration", "reading the transcript"]);
    const [session] = (await mcp.json("recall_sessions")) as Array<{ handle: string }>;

    const first = (await mcp.json("recall_peek", { session: session?.handle ?? "" })) as {
      sessionId: string;
      peek: V2Peek;
    };
    expect(first.sessionId).toBe(sessionId);
    expect(first.peek).toMatchObject({ state: "Ready", digest: "running the tenant migration" });

    // A second ask inside the freshness bound reads the first digest back, so the one that is to
    // cost a summarise of its own is asked once the bound has passed.
    h.advance(PEEK_FRESH_MS);
    const second = (await mcp.json("recall_peek", { session: sessionId })) as { sessionId: string; peek: V2Peek };
    expect(second.peek).toMatchObject({ state: "Ready", digest: "reading the transcript" });
    expect(second.peek.peekId).not.toBe(first.peek.peekId);

    const written = await Promise.all(host.written);
    expect(written.map((response) => response.status)).toEqual([204, 204]);
    expect(host.handed.map((peek) => peek.peekId)).toEqual([first.peek.peekId, second.peek.peekId]);
    expect(await history(laptop, sessionId)).toEqual([second.peek, first.peek]);
  }, 30_000);

  // A summarise costs a Haiku call, so a session that already holds an answer from the last minute
  // is handed that one: the host is asked nothing, and the digest comes back with no wait at all.
  it("answers a fresh digest off the session rather than paying for a second summarise", async () => {
    const { h, mcp, laptop, token, sessionId } = await peekable();
    const host = await summarising(h, token, laptop, ["running the tenant migration"]);

    const first = (await mcp.json("recall_peek", { session: sessionId })) as { peek: V2Peek };
    expect(first.peek).toMatchObject({ state: "Ready", digest: "running the tenant migration" });

    h.advance(PEEK_FRESH_MS - 1);
    const second = (await mcp.json("recall_peek", { session: sessionId })) as { peek: V2Peek };

    expect(second.peek).toEqual(first.peek);
    expect(host.handed).toHaveLength(1);
    expect(await history(laptop, sessionId)).toEqual([first.peek]);
  }, 30_000);

  // The summariser was handed one peek and writes onto that row whenever it finishes, so a caller
  // told Pending has left something behind: the next ask attaches to the same run rather than
  // starting a second, and the one after it collects the digest that run paid for.
  it("attaches to the summarise already running and collects the digest it leaves", async () => {
    const { h, laptop, token, sessionId } = await peekable();
    const host = await summarising(h, token, laptop, []);

    const asked = await ask(laptop, sessionId);
    h.advance(PEEK_FRESH_MS - 1);
    const again = await ask(laptop, sessionId);

    expect(asked.state).toBe("Pending");
    expect(again).toEqual(asked);
    expect(host.handed).toHaveLength(1);

    const written = await laptop.request("PUT", `/v2/sessions/${sessionId}/peek/${asked.peekId}`, {
      digest: "rebasing the branch",
    });
    expect(written.status).toBe(204);
    const collected = await ask(laptop, sessionId);

    expect(collected).toMatchObject({ peekId: asked.peekId, state: "Ready", digest: "rebasing the branch" });
    expect(host.handed).toHaveLength(1);
  }, 30_000);

  // A peek reads the same address book a send does, so a session its owner named is peeked at by
  // that name, in whatever case it was dictated in.
  it("asks the session its owner labelled, however the label is capitalised", async () => {
    const { h, mcp, laptop, token, sessionId } = await peekable();
    await summarising(h, token, laptop, ["running the tenant migration"]);
    expect((await laptop.request("PUT", `/v2/sessions/${sessionId}/label`, { label: "deal sync" })).status).toBe(204);

    const peeked = (await mcp.json("recall_peek", { session: "Deal Sync" })) as { sessionId: string; peek: V2Peek };

    expect(peeked.sessionId).toBe(sessionId);
    expect(peeked.peek).toMatchObject({ state: "Ready", digest: "running the tenant migration" });
  }, 30_000);

  // Nothing is kept for a host that attaches later, so a peek nobody took has nothing to read back
  // and the caller is told what the bus made of it.
  it("names the reason no host took the peek", async () => {
    const { mcp, sessionId } = await peekable();

    const refused = await mcp.tool("recall_peek", { session: sessionId }).catch((error: Error) => error.message);

    expect(refused).toBe(`recall: no host took the peek of ${sessionId}: ${NO_PEEK_LISTENING}`);
  });

  it("refuses a host, which recall_send takes and one summariser cannot answer for", async () => {
    const { h, mcp, laptop, token } = await peekable();
    await summarising(h, token, laptop, []);

    const refused = await mcp.tool("recall_peek", { session: "laptop" }).catch((error: Error) => error.message);

    expect(refused).toContain("laptop names a host, and a peek asks one session");
  });

  it("refuses a session this account is not running", async () => {
    const { mcp } = await peekable();

    const refused = await mcp.tool("recall_peek", { session: "s-gone" }).catch((error: Error) => error.message);

    expect(refused).toContain("no host or session named s-gone");
  });
});

// The read back itself, which the tool runs with a two second wait and a test with none.
describe("reading a peek back", () => {
  const pending: V2Peek = { peekId: "p-1", state: "Pending", digest: "", requestedAt: "2026-01-01T00:00:00Z" };
  const ready: V2Peek = { ...pending, state: "Ready", digest: "running the tenant migration" };

  it("waits before every read and stops at the digest", async () => {
    const waits: number[] = [];
    const reads = [pending, pending, ready];

    const peek = await readBackPeek(
      pending,
      () => Promise.resolve(reads.shift() ?? null),
      (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    );

    expect(peek).toEqual(ready);
    expect(waits).toEqual([PEEK_WAIT_MS, PEEK_WAIT_MS, PEEK_WAIT_MS]);
  });

  it("answers the request it asked where the digest never lands", async () => {
    let reads = 0;

    const peek = await readBackPeek(
      pending,
      () => {
        reads += 1;
        return Promise.resolve(pending);
      },
      () => Promise.resolve(),
    );

    expect(peek).toEqual(pending);
    expect(reads).toBe(PEEK_READS);
  });

  // A peek trimmed out of the history while its host was still summarising has nothing left to
  // read, and the request the caller asked for is what it reads as.
  it("answers the request it asked where the peek is gone", async () => {
    const peek = await readBackPeek(
      pending,
      () => Promise.resolve(null),
      () => Promise.resolve(),
    );

    expect(peek).toEqual(pending);
  });

  // An ask answered off a digest the session already held is the answer, so there is nothing to
  // wait for and nothing to read.
  it("answers a digest the ask already carried without waiting", async () => {
    let reads = 0;
    let waits = 0;

    const peek = await readBackPeek(
      ready,
      () => {
        reads += 1;
        return Promise.resolve(pending);
      },
      () => {
        waits += 1;
        return Promise.resolve();
      },
    );

    expect(peek).toEqual(ready);
    expect([reads, waits]).toEqual([0, 0]);
  });
});

// Which peek on record an ask takes rather than paying a summariser for another.
describe("reusing a peek the session already holds", () => {
  const NOW = Date.parse("2026-01-01T01:00:00Z");
  const pending = (ago: number): Peek => ({ peekId: `p-${ago}`, digest: "", requestedAt: NOW - ago });
  const ready = (ago: number): Peek => ({ ...pending(ago), digest: "running the migration" });

  it("asks for a peek of its own where the session holds none", () => {
    expect(reusablePeek([], NOW)).toBeNull();
  });

  // A digest a minute old describes a session that has moved on since, and is worth asking again.
  it("answers off a digest inside the freshness bound and asks where it is older", () => {
    expect(reusablePeek([ready(PEEK_FRESH_MS - 1)], NOW)).toEqual(ready(PEEK_FRESH_MS - 1));
    expect(reusablePeek([ready(PEEK_FRESH_MS)], NOW)).toBeNull();
  });

  // A request is waited on for as long as the summariser handed it has to answer, which outlasts
  // the bound a digest is read off: a run still going is one no second summarise may double.
  it("waits on a request inside the summariser's own window and asks where it is past it", () => {
    expect(reusablePeek([pending(PEEK_FRESH_MS)], NOW)).toEqual(pending(PEEK_FRESH_MS));
    expect(reusablePeek([pending(PEEK_ATTACH_MS - 1)], NOW)).toEqual(pending(PEEK_ATTACH_MS - 1));
    expect(reusablePeek([pending(PEEK_ATTACH_MS)], NOW)).toBeNull();
  });
});

describe("publishing from the connector", () => {
  it("keeps a tiny publish's encoding buffer below the full cap", async () => {
    const publish = vi.fn(async ({ bytes }: ContentPublish) => {
      expect(bytes.buffer.byteLength).toBeLessThan(MAX_CONNECTOR_HTML_BYTES);
      return Response.json({ artifact: { bytes: bytes.byteLength } });
    });
    const run = authenticatedTools(
      { publish, ticket: vi.fn(), unpublish: vi.fn(), list: vi.fn(), route: vi.fn(), setRead: vi.fn() },
      vi.fn(),
    );

    expect(await run({ name: "recall_publish", arguments: { name: "tiny", content: "<p>x</p>" } })).toEqual({
      ok: true,
      text: JSON.stringify({ bytes: 8 }),
    });
    expect(publish).toHaveBeenCalledOnce();
  });

  it("publishes, lists and replaces verbatim HTML at one URL", async () => {
    const { h, email, mcp } = await signedIn();
    const content = "  <!doctype html><p>café 🌍</p>\n";
    const first = (await mcp.json("recall_publish", { name: "my-page", content })) as ArtifactView;
    expect(first).toMatchObject({
      name: "my-page",
      type: "site",
      title: "my-page",
      description: "",
      read: "private",
      write: "owner",
      fileCount: 1,
      bytes: new TextEncoder().encode(content).length,
      shareCount: 0,
      createdAt: h.now(),
      updatedAt: h.now(),
      lastWriter: email,
    });
    expect(Object.keys(first).sort()).toEqual(
      [
        "name",
        "url",
        "type",
        "title",
        "description",
        "read",
        "write",
        "fileCount",
        "bytes",
        "createdAt",
        "updatedAt",
        "lastWriter",
        "artifactId",
        "artifactVersion",
        "shareCount",
      ].sort(),
    );
    const assertion = await h.assertionFor(email, ARTIFACT_AUDIENCE);
    const served = await h.openArtifact(new URL(first.url).pathname, assertion);
    expect(await served.text()).toBe(content);
    expect(served.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(served.headers.get("content-security-policy")).toContain("sandbox allow-scripts allow-downloads");
    expect(await mcp.json("recall_artifacts")).toEqual({ artifacts: [first], nextCursor: "", total: 1, cut: false });
    h.advance(1000);
    const second = (await mcp.json("recall_publish", { name: "my-page", content: "<p>updated</p>" })) as ArtifactView;
    expect(second).toMatchObject({ url: first.url, createdAt: first.createdAt, updatedAt: h.now(), bytes: 14 });
    expect(await (await h.openArtifact(new URL(first.url).pathname, assertion)).text()).toBe("<p>updated</p>");
    expect((await mcp.json("recall_artifacts")).total).toBe(1);
  });

  it.each([
    ["é", 2],
    ["漢", 3],
  ] as const)(
    "enforces the inclusive UTF-8 byte cap with %s and preserves the live revision on rejection",
    async (character, width) => {
      const { h, email, mcp } = await signedIn();
      const content = `${character.repeat(Math.floor(MAX_CONNECTOR_HTML_BYTES / width))}${"a".repeat(MAX_CONNECTOR_HTML_BYTES % width)}`;
      const first = (await mcp.json("recall_publish", { name: "boundary", content })) as ArtifactView;
      expect(first.bytes).toBe(MAX_CONNECTOR_HTML_BYTES);
      for (const oversized of [
        `${content}a`,
        character.repeat(MAX_CONNECTOR_HTML_BYTES - 1),
        "a".repeat(MAX_CONNECTOR_HTML_BYTES + 1),
      ]) {
        await expect(mcp.tool("recall_publish", { name: "boundary", content: oversized })).rejects.toThrow(
          "16777216 UTF-8 bytes",
        );
      }
      expect((await mcp.json("recall_artifacts")).artifacts).toEqual([first]);
      const assertion = await h.assertionFor(email, ARTIFACT_AUDIENCE);
      expect(await (await h.openArtifact("/a/boundary", assertion)).text()).toBe(content);
    },
    30_000,
  );

  it("rejects malformed inputs without creating artifacts", async () => {
    const { h, email, mcp } = await signedIn();
    const publishInputs: Record<string, unknown>[] = [
      {},
      { name: "x" },
      { name: "Bad Name", content: "x" },
      { name: "x", content: "" },
      { name: "x", content: " \n\t" },
      { name: "x", content: 7 },
      { name: "x", content: "x", extra: true },
      { name: "x", content: "x", constructor: "unexpected" },
      { name: "a".repeat(101), content: "x" },
    ];
    const listInputs: Record<string, unknown>[] = [
      { query: "x".repeat(2001) },
      { query: 1 },
      { type: "" },
      { type: "video" },
      { sort: "oldest" },
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { limit: "1" },
      { cursor: "bad" },
      { cursor: "x".repeat(2049) },
      { cursor: 1 },
      { extra: true },
    ];
    for (const [name, inputs] of [
      ["recall_publish", publishInputs],
      ["recall_artifacts", listInputs],
    ] as const) {
      for (const args of inputs) {
        const answer = await mcp.call("tools/call", { name, arguments: args });
        expect(answer.result).toMatchObject({
          isError: true,
          content: [{ type: "text", text: expect.stringContaining("recall:") }],
        });
      }
      for (const args of [null, [], "wrong"]) {
        expect((await mcp.call("tools/call", { name, arguments: args })).result).toMatchObject({ isError: true });
      }
    }
    expect((await mcp.json("recall_artifacts")).artifacts).toEqual([]);
    const userId = await h.userIdFor(email);
    expect((await env.ARTIFACTS.list({ prefix: `${userId}/` })).objects).toEqual([]);
  });

  it("uses the existing search, filters, sorts and pagination", async () => {
    const { h, email, mcp } = await signedIn();
    for (const name of ["report-a", "report-b"]) await mcp.json("recall_publish", { name, content: name });
    const client = h.clientWithToken(await h.login(email));
    await client.publishArtifact("report-document", {
      type: "document",
      files: [{ path: "notes.md", body: "# notes" }],
    });
    const args = { type: "site", sort: "name", limit: 1 };
    const first = await mcp.json("recall_artifacts", args);
    expect(first).toMatchObject({ artifacts: [{ name: "report-a" }], total: 3, cut: false });
    expect(first.nextCursor).not.toBe("");
    const next = await mcp.json("recall_artifacts", { ...args, cursor: first.nextCursor });
    expect(next).toMatchObject({ artifacts: [{ name: "report-b" }], nextCursor: "", total: 3 });
    const http = await client.request("GET", "/v2/artifacts?q=report&type=site&sort=largest&limit=1");
    const { byType: _chips, ...listing }: Record<string, unknown> = await http.json();
    expect(await mcp.json("recall_artifacts", { ...args, query: "report", sort: "largest" })).toEqual(listing);
  });

  it("isolates tenants and refuses replacing another owner's writable site", async () => {
    const { h, email, mcp } = await signedIn();
    const bob = await h.invite(`bob-${crypto.randomUUID()}@example.com`);
    const other = await h.connector(bob);
    const client = h.clientWithToken(await h.login(email));
    await client.publishArtifact("shared-page", {
      read: "account",
      write: "account",
      files: [{ path: "index.html", body: "original" }],
    });
    await expect(other.tool("recall_publish", { name: "shared-page", content: "changed" })).rejects.toThrow(
      "shared-page holds a site; publish under another name",
    );
    await mcp.json("recall_publish", { name: "private-page", content: "alice" });
    expect((await other.json("recall_artifacts")).artifacts).toEqual([]);
    await other.json("recall_publish", { name: "private-page", content: "bob" });
    expect((await mcp.json("recall_artifacts", { query: "private-page" })).artifacts[0].bytes).toBe(5);
    expect((await other.json("recall_artifacts")).artifacts[0].bytes).toBe(3);
  });

  it("reports concurrent replacement conflicts, collects the losing revision and keeps the replaced one", async () => {
    const { h, email, mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "race", content: "original" });
    const userId = await h.userIdFor(email);
    let release = (): void => {};
    let reached = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const put = env.ARTIFACTS.put.bind(env.ARTIFACTS);
    const held = vi.spyOn(env.ARTIFACTS, "put").mockImplementationOnce(async (...args: Parameters<typeof put>) => {
      const stored = await put(...args);
      reached();
      await gate;
      return stored;
    });
    const losing = mcp.call("tools/call", { name: "recall_publish", arguments: { name: "race", content: "loser" } });
    try {
      await waiting;
      await mcp.json("recall_publish", { name: "race", content: "winner" });
    } finally {
      release();
      held.mockRestore();
    }
    expect((await losing).result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("was written by another request") }],
    });
    const assertion = await h.assertionFor(email, ARTIFACT_AUDIENCE);
    expect(await (await h.openArtifact("/a/race", assertion)).text()).toBe("winner");
    const stored = (await env.ARTIFACTS.list({ prefix: artifactPrefix(userId, "race") })).objects;
    expect(stored.map((object) => object.key.split("/")[2]).sort()).toEqual(["1", "3"]);
  });

  it("returns tool errors when artifacts are disabled", async () => {
    const h = await harness({ artifacts: "off" });
    const email = await h.invite(`off-${crypto.randomUUID()}@example.com`);
    const mcp = await h.connector(email);
    for (const [name, args] of [
      ["recall_publish", { name: "x", content: "x" }],
      ["recall_artifacts", {}],
    ] as const) {
      await expect(mcp.tool(name, args)).rejects.toThrow("publishes no artifacts");
    }
  });

  it("returns the same publish, listing and error results in JSON and SSE", async () => {
    const { h, mcp } = await signedIn();
    for (const [name, args] of [
      ["recall_publish", { name: "parity", content: "<p>parity</p>" }],
      ["recall_artifacts", {}],
      ["recall_publish", { name: "parity", content: " " }],
    ] as const) {
      const message = { id: 10, method: "tools/call", params: { name, arguments: args, _meta: MODERN_META } };
      const headers = { ...mcp.headers, "mcp-protocol-version": MODERN, "mcp-method": "tools/call", "mcp-name": name };
      const json = await h.rpc(message, headers);
      const sse = await h.rpc(message, { ...headers, accept: "text/event-stream" });
      expect(sse.headers.get("content-type")).toBe("text/event-stream");
      // Each call publishes again, so the version the two answers name is one apart.
      const unversioned = (text: string): string => text.replace(/\\"artifactVersion\\":\d+/, "");
      expect(unversioned((await sse.text()).slice("event: message\ndata: ".length).trimEnd())).toEqual(
        unversioned(await json.text()),
      );
    }
  });
});

describe("sharing from the connector", () => {
  const SHARE_CALLS: Array<[string, Record<string, unknown>]> = [
    ["recall_share", { mode: "account" }],
    ["recall_share", { mode: "link" }],
    ["recall_share", { mode: "email", address: "reader@example.com" }],
    ["recall_unshare", { mode: "account" }],
    ["recall_unshare", { mode: "link" }],
    ["recall_unshare", { mode: "email", address: "reader@example.com" }],
    ["recall_unshare", { mode: "all" }],
  ];

  // Every test in this file shares one D1, and an account-readable name is claimed across accounts.
  const unique = (base: string): string => `${base}-${crypto.randomUUID().slice(0, 8)}`;

  const twoAccounts = async () => {
    const { h, email, mcp } = await signedIn();
    const bob = await h.invite(`bob-${crypto.randomUUID()}@example.com`);
    return { h, email, mcp, bob, other: await h.connector(bob), alice: h.clientWithToken(await h.login(email)) };
  };

  const sharesOn = async (name: string): Promise<number> => {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM artifact_shares WHERE name = ?")
      .bind(name)
      .first<{ n: number }>();
    return row?.n ?? 0;
  };

  it("refuses a share that names no mode or no name", async () => {
    const { mcp } = await signedIn();
    const name = unique("plan");
    await mcp.json("recall_publish", { name, content: "<p>plan</p>" });
    await expect(mcp.tool("recall_share", { name })).rejects.toThrow("recall_share needs mode");
    await expect(mcp.tool("recall_share", { mode: "link" })).rejects.toThrow("recall_share needs name");
    await expect(mcp.tool("recall_unshare", { name })).rejects.toThrow("recall_unshare needs mode");
    expect(await sharesOn(name)).toBe(0);
  });

  it("refuses an address on every mode but email, and email without one", async () => {
    const { mcp } = await signedIn();
    const name = unique("plan");
    await mcp.json("recall_publish", { name, content: "<p>plan</p>" });
    for (const tool of ["recall_share", "recall_unshare"]) {
      await expect(mcp.tool(tool, { name, mode: "email" })).rejects.toThrow("mode email needs an address");
    }
    for (const [tool, mode] of [
      ["recall_share", "account"],
      ["recall_share", "link"],
      ["recall_unshare", "account"],
      ["recall_unshare", "link"],
      ["recall_unshare", "all"],
    ] as const) {
      await expect(mcp.tool(tool, { name, mode, address: "reader@example.com" })).rejects.toThrow(
        `mode ${mode} takes no address`,
      );
    }
    expect(await sharesOn(name)).toBe(0);
    expect((await mcp.json("recall_artifacts")).artifacts).toEqual([expect.objectContaining({ read: "private" })]);
  });

  it("refuses every mode on another account's readable artifact and writes nothing", async () => {
    const { other, alice, mcp } = await twoAccounts();
    const name = unique("team-page");
    expect((await alice.publishArtifact(name, { read: "account" })).status).toBe(200);
    const before = (await mcp.json("recall_artifacts")).artifacts;
    expect(before).toEqual([expect.objectContaining({ name, read: "account" })]);
    for (const [tool, args] of SHARE_CALLS) {
      await expect(other.tool(tool, { name, ...args })).rejects.toThrow("recall: only an artifact's owner shares it");
    }
    expect(await sharesOn(name)).toBe(0);
    expect((await mcp.json("recall_artifacts")).artifacts).toEqual(before);
  });

  it("answers another account's private artifact as it answers a missing name", async () => {
    const { other, mcp } = await twoAccounts();
    const name = unique("secret");
    const absent = unique("absent");
    await mcp.json("recall_publish", { name, content: "<p>secret</p>" });
    for (const [tool, args] of SHARE_CALLS) {
      const held = await other.tool(tool, { name, ...args }).catch((failure: Error) => failure.message);
      const missing = await other.tool(tool, { name: absent, ...args }).catch((failure: Error) => failure.message);
      expect(held).toBe(`recall: no artifact named ${name}`);
      expect(missing).toBe(`recall: no artifact named ${absent}`);
    }
    expect(await sharesOn(name)).toBe(0);
  });

  it("opens an artifact to the account and closes it again, keeping its shares", async () => {
    const { h, email, mcp, bob } = await twoAccounts();
    const name = unique("plan");
    await mcp.json("recall_publish", { name, content: "<p>plan</p>" });
    const reader = await h.assertionFor(bob, ARTIFACT_AUDIENCE);
    expect((await h.sendToArtifactHost(`/a/${name}`, reader)).status).toBe(404);
    const link = await mcp.json("recall_share", { name, mode: "link" });

    const opened = await mcp.json("recall_share", { name, mode: "account" });
    expect(opened.artifact).toMatchObject({ name, read: "account", shareCount: 1 });
    expect(opened.address).toBe(opened.artifact.url);
    const served = await h.openArtifact(new URL(opened.address).pathname, reader);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe("<p>plan</p>");
    h.advance(1000);
    expect((await mcp.json("recall_share", { name, mode: "account" })).artifact.updatedAt).toBe(
      opened.artifact.updatedAt,
    );

    const closed = await mcp.json("recall_unshare", { name, mode: "account" });
    expect(closed).toEqual({ artifact: expect.objectContaining({ read: "private", shareCount: 1 }) });
    expect((await h.sendToArtifactHost(`/a/${name}`, reader)).status).toBe(404);
    const owner = await h.assertionFor(email, ARTIFACT_AUDIENCE);
    expect(await (await h.openArtifact(`/a/${name}`, owner)).text()).toBe("<p>plan</p>");
    expect((await h.openArtifact(new URL(link.address).pathname, null)).status).toBe(200);
  });

  it("refuses an account change from a non-owner with write access and leaves read alone", async () => {
    const { alice, other, mcp } = await twoAccounts();
    const name = unique("team-page");
    expect((await alice.publishArtifact(name, { read: "account", write: "account" })).status).toBe(200);
    for (const tool of ["recall_share", "recall_unshare"]) {
      await expect(other.tool(tool, { name, mode: "account" })).rejects.toThrow(
        "recall: only an artifact's owner shares it",
      );
    }
    expect((await mcp.json("recall_artifacts")).artifacts).toEqual([
      expect.objectContaining({ name, read: "account" }),
    ]);
  });

  it("refuses to open a name another account already opens, and keeps it private", async () => {
    const { h, alice, bob, mcp } = await twoAccounts();
    const name = unique("taken");
    expect((await h.clientWithToken(await h.login(bob)).publishArtifact(name, { read: "account" })).status).toBe(200);
    expect((await alice.publishArtifact(name, { read: "private" })).status).toBe(200);
    await expect(mcp.tool("recall_share", { name, mode: "account" })).rejects.toThrow(
      `recall: another account publishes ${name} for this recall to read`,
    );
    expect((await mcp.json("recall_artifacts")).artifacts).toEqual([
      expect.objectContaining({ name, read: "private" }),
    ]);
  });

  it("mints a link that opens signed out and stops opening once it is revoked", async () => {
    const { h, mcp } = await signedIn();
    const name = unique("plan");
    await mcp.json("recall_publish", { name, content: "<p>plan</p>" });
    const made = await mcp.json("recall_share", { name, mode: "link" });
    expect(made).toMatchObject({ artifact: { name, read: "private", shareCount: 1 }, replaced: false });
    expect(made.share).toMatchObject({ mode: "link" });
    const path = new URL(made.address).pathname;
    const opened = await h.openArtifact(path, null);
    expect(opened.status).toBe(200);
    expect(await opened.text()).toBe("<p>plan</p>");

    const revoked = await mcp.json("recall_unshare", { name, mode: "link" });
    expect(revoked).toEqual({
      artifact: expect.objectContaining({ shareCount: 0 }),
      revoked: 1,
      shares: [],
      invites: [],
    });
    expect((await h.sendToSharePrefix(path, null)).status).toBe(404);
  });

  it("revokes every share with all and leaves read as it was", async () => {
    const { mcp } = await signedIn();
    const name = unique("plan");
    await mcp.json("recall_publish", { name, content: "<p>plan</p>" });
    await mcp.json("recall_share", { name, mode: "account" });
    await mcp.json("recall_share", { name, mode: "link" });
    const emailed = await mcp.json("recall_share", { name, mode: "email", address: "reader@example.com" });
    expect(emailed).toMatchObject({ share: { mode: "email", address: "reader@example.com" }, renewed: false });
    const listed = await mcp.json("recall_artifacts", { shares: true });
    expect(listed.artifacts[0].shares.map((one: { mode: string }) => one.mode)).toEqual(["link", "email"]);

    const revoked = await mcp.json("recall_unshare", { name, mode: "all" });
    expect(revoked).toEqual({
      artifact: expect.objectContaining({ read: "account", shareCount: 0 }),
      revoked: 2,
      shares: [],
      invites: [],
    });
    expect(await sharesOn(name)).toBe(0);
  });
});

describe("the connector inbox", () => {
  const post = { sender: "builder", subject: "Ready", body: "Review the change" };

  it("publishes closed inbox schemas with byte and numeric bounds", async () => {
    const { mcp } = await signedIn();
    const listed = await mcp.call("tools/list");
    const tools = (listed.result as { tools: typeof TOOLS }).tools.filter((t) => t.name.startsWith("recall_inbox_"));
    expect(tools.map((t) => t.name).sort()).toEqual([
      "recall_inbox_archive",
      "recall_inbox_delete",
      "recall_inbox_mark_read",
      "recall_inbox_post",
      "recall_inbox_thread",
      "recall_inbox_thread_read",
      "recall_inbox_threads",
      "recall_inbox_unread",
      "recall_inbox_wait",
      "recall_inbox_withdraw",
    ]);
    for (const tool of tools) expect(tool.inputSchema.additionalProperties).toBe(false);
    const schema = (name: string) => tools.find((t) => t.name === name)?.inputSchema;
    expect(schema("recall_inbox_post")?.required).toEqual(["sender", "subject", "body"]);
    for (const [field, maxLength] of [
      ["sender", 64],
      ["subject", 160],
      ["body", 4096],
      ["link", 2048],
      ["session_id", 64],
    ] as const) {
      expect(schema("recall_inbox_post")?.properties[field]).toMatchObject({
        type: "string",
        maxLength,
        description: expect.stringContaining("UTF-8 bytes"),
      });
    }
    expect(schema("recall_inbox_wait")?.properties.timeout_seconds).toEqual({
      type: "integer",
      minimum: 0,
      maximum: 120,
      default: 60,
    });
    expect(schema("recall_inbox_unread")?.properties.after).toMatchObject({
      type: "integer",
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
      default: 0,
    });
    expect(schema("recall_inbox_mark_read")?.oneOf).toEqual([{ required: ["id"] }, { required: ["up_to"] }]);
  });

  it("asks a question, answers it by reply, and reads the thread back", async () => {
    const { mcp } = await signedIn();
    const asked = await mcp.json("recall_inbox_post", { ...post, kind: "question", session_id: "session-1" });
    expect(asked.message).toMatchObject({ id: 1, kind: "question", replyTo: null, sessionId: "session-1" });
    const answered = await mcp.json("recall_inbox_post", { ...post, subject: "Re: Ready", reply_to: 1 });
    expect(answered.message).toMatchObject({ id: 2, kind: "message", replyTo: 1, sessionId: null });
    expect(await mcp.json("recall_inbox_thread", { id: 1 })).toEqual({
      message: { ...asked.message, answerId: answered.message.id, readerRole: "Sender", unread: false },
      replies: [answered.message],
    });
    for (const args of [{ id: 3 }, { id: 0 }, {}]) {
      expect((await mcp.call("tools/call", { name: "recall_inbox_thread", arguments: args })).result).toMatchObject({
        isError: true,
      });
    }
    expect(
      (await mcp.call("tools/call", { name: "recall_inbox_post", arguments: { ...post, reply_to: 3 } })).result,
    ).toMatchObject({ isError: true });
  });

  it("reads shared backlog immediately, preserves unread state, and acknowledges explicitly", async () => {
    const { h, email, mcp } = await signedIn();
    const host = h.clientWithToken(await h.login(email, "laptop"));
    await host.request("POST", "/v2/inbox", post);
    const posted = await mcp.json("recall_inbox_post", { ...post, subject: "Second" });
    expect(posted.message.id).toBe(2);
    const first = await mcp.json("recall_inbox_wait", { limit: 1 });
    expect(first.messages.map((m: { id: number }) => m.id)).toEqual([1]);
    expect(await mcp.json("recall_inbox_wait", { after: 1, timeout_seconds: 0 })).toMatchObject({
      messages: [{ id: 2 }],
      nextCursor: 2,
    });
    expect(await mcp.json("recall_inbox_mark_read", { id: 2 })).toEqual({ updated: 1 });
    expect(await mcp.json("recall_inbox_unread")).toMatchObject({ messages: [{ id: 1 }], nextCursor: 1 });
    expect(await mcp.json("recall_inbox_mark_read", { up_to: 2 })).toEqual({ updated: 1 });
    expect(await mcp.json("recall_inbox_wait", { after: 2, timeout_seconds: 0 })).toEqual({
      messages: [],
      nextCursor: 2,
    });
  });

  it("uses isError for invalid operations and gives JSON/SSE the same final result", async () => {
    const { h, mcp } = await signedIn();
    for (const [name, args] of [
      ["recall_inbox_post", { ...post, body: "é".repeat(2049) }],
      ["recall_inbox_mark_read", { id: 1, up_to: 1 }],
      ["recall_inbox_mark_read", { id: 1 }],
      ["recall_inbox_unread", { after: 1 }],
      ...[-1, 121, 0.1, "1", null].map((timeout_seconds) => ["recall_inbox_wait", { timeout_seconds }]),
      ["recall_inbox_wait", { extra: true }],
    ] as Array<[string, Record<string, unknown>]>) {
      const result = (await mcp.call("tools/call", { name, arguments: args })).result;
      expect(result).toMatchObject({ isError: true });
    }
    await mcp.json("recall_inbox_post", post);
    for (const args of [{ timeout_seconds: 0 }, { after: 1, timeout_seconds: 0 }]) {
      const body = { id: 91, method: "tools/call", params: { name: "recall_inbox_wait", arguments: args } };
      const json = await (await h.rpc(body, mcp.headers)).json();
      const response = await h.rpc(body, { ...mcp.headers, accept: "text/event-stream" });
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      expect(await response.text()).toBe(`event: message\ndata: ${JSON.stringify(json)}\n\n`);
    }
  });

  it("propagates the HTTP client's abort into the Worker wait", async () => {
    const { h, mcp } = await signedIn();
    const controller = new AbortController();
    const pending = h.send(MCP_PATH, {
      method: "POST",
      signal: controller.signal,
      headers: { ...mcp.headers, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "recall_inbox_wait", arguments: {} },
      }),
    });
    controller.abort();
    expect(await (await pending).json()).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringContaining("cancelled") }] },
    });
  });

  it("defaults to sixty seconds and accepts the full 120-second wait", async () => {
    vi.useFakeTimers();
    try {
      for (const [input, seconds] of [
        [{}, 60],
        [{ timeout_seconds: 120 }, 120],
      ] as const) {
        const read = vi.fn(async () => ({ ok: true as const, value: { messages: [], nextCursor: 0 } }));
        const waited = waitInbox(input, read, new AbortController().signal, Date.now);
        let done = false;
        void waited.then(() => {
          done = true;
        });
        await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await waited).toMatchObject({ ok: true });
        expect(vi.getTimerCount()).toBe(0);
        expect(read.mock.calls.length).toBeLessThanOrEqual(66);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("polls every second through ten seconds then every two seconds, using a live deadline", async () => {
    vi.useFakeTimers();
    try {
      const start = Date.now();
      const times: number[] = [];
      const read = vi.fn(async () => {
        times.push(Date.now() - start);
        return { ok: true as const, value: { messages: [], nextCursor: 0 } };
      });
      const waited = waitInbox({ timeout_seconds: 15 }, read, new AbortController().signal, Date.now);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await waited).toEqual({ ok: true, text: JSON.stringify({ messages: [], nextCursor: 0 }) });
      expect(times).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000, 14000]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns delayed messages without claiming them and cleans up timers", async () => {
    vi.useFakeTimers();
    try {
      const message = {
        id: 2,
        ...post,
        link: null,
        kind: "message" as const,
        replyTo: null,
        sessionId: null,
        createdAt: 1,
        expiresAt: 2,
        readAt: null,
      };
      let messages: (typeof message)[] = [];
      const read = vi.fn(async () => ({ ok: true as const, value: { messages, nextCursor: messages.length ? 2 : 1 } }));
      const waited = waitInbox({ after: 1 }, read, new AbortController().signal, Date.now);
      await vi.advanceTimersByTimeAsync(1500);
      messages = [message];
      await vi.advanceTimersByTimeAsync(500);
      expect(await waited).toEqual({ ok: true, text: JSON.stringify({ messages: [message], nextCursor: 2 }) });
      expect(read).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops immediately on client abort, including before or during a tenant read", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const read = vi.fn(async () => ({ ok: true as const, value: { messages: [], nextCursor: 0 } }));
      const waited = waitInbox({}, read, controller.signal, Date.now);
      await vi.advanceTimersByTimeAsync(1500);
      controller.abort();
      expect(await waited).toMatchObject({ ok: false, error: expect.stringContaining("cancelled") });
      const count = read.mock.calls.length;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(read).toHaveBeenCalledTimes(count);
      expect(vi.getTimerCount()).toBe(0);
      expect(await waitInbox({}, read, controller.signal, Date.now)).toMatchObject({ ok: false });
      expect(read).toHaveBeenCalledTimes(count);
      const during = new AbortController();
      const abortingRead = async () => {
        during.abort();
        return { ok: true as const, value: { messages: [], nextCursor: 0 } };
      };
      expect(await waitInbox({}, abortingRead, during.signal, Date.now)).toMatchObject({ ok: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("honors a changed live clock and clears timers on store errors", async () => {
    vi.useFakeTimers();
    try {
      let now = 0;
      const read = vi.fn(async () => ({ ok: true as const, value: { messages: [], nextCursor: 0 } }));
      const waited = waitInbox({}, read, new AbortController().signal, () => now);
      await vi.advanceTimersByTimeAsync(100);
      now = 60_000;
      await vi.advanceTimersByTimeAsync(900);
      expect(await waited).toMatchObject({ ok: true });
      expect(read).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      const failure = async () => {
        throw new Error("store unavailable");
      };
      await expect(waitInbox({}, failure, new AbortController().signal, Date.now)).rejects.toThrow("store unavailable");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("publishing every artifact type from the connector", () => {
  interface Ticket {
    name: string;
    uploadUrl: string;
    uploadToken: string;
    expiresAt: number;
  }

  type Part = { path: string; body: string | Uint8Array };

  const send = (
    h: Harness,
    ticket: Ticket,
    type: string,
    files: Part[],
    path = new URL(ticket.uploadUrl).pathname,
  ): Promise<Response> => {
    const blobs = files.map((file) => ({ path: file.path, blob: new Blob([file.body]) }));
    const form = new FormData();
    form.set(
      "manifest",
      JSON.stringify({
        type,
        title: `${type} title`,
        description: "",
        read: "private",
        write: "owner",
        files: blobs.map(({ path: one, blob }) => ({ path: one, bytes: blob.size })),
      }),
    );
    for (const { path: one, blob } of blobs) form.append("f", blob, one);
    return h.send(path, { method: "PUT", headers: { authorization: `Bearer ${ticket.uploadToken}` }, body: form });
  };

  const ticketFor = async (mcp: Awaited<ReturnType<Harness["connector"]>>, name: string): Promise<Ticket> =>
    mcp.json("recall_publish_ticket", { name });

  it("publishes a five-file site, a document with an image and an audio artifact through tickets", async () => {
    const { h, mcp } = await signedIn();
    const site = await ticketFor(mcp, "holiday");
    expect(site).toEqual({
      name: "holiday",
      uploadUrl: `${ORIGIN}/v2/artifacts/holiday`,
      uploadToken: expect.stringMatching(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
      expiresAt: h.now() + 15 * 60_000,
    });
    const jpeg = new Uint8Array([255, 216, 255, 224]);
    const published = await send(h, site, "site", [
      { path: "index.html", body: '<link rel="stylesheet" href="css/site.css"><img src="img/beach.jpg">' },
      { path: "css/site.css", body: "body{margin:0}" },
      { path: "img/beach.jpg", body: jpeg },
      { path: "img/hotel.jpg", body: jpeg },
      { path: "img/dinner.jpg", body: jpeg },
    ]);
    expect(published.status).toBe(200);
    expect(((await published.json()) as { artifact: unknown }).artifact).toMatchObject({
      name: "holiday",
      type: "site",
      fileCount: 5,
    });

    const notes = await send(h, await ticketFor(mcp, "trip-notes"), "document", [
      { path: "notes.md", body: "# Trip\n\n![chart](img/chart.png)\n" },
      { path: "img/chart.png", body: new Uint8Array([137, 80, 78, 71]) },
    ]);
    expect(((await notes.json()) as { artifact: unknown }).artifact).toMatchObject({ type: "document", fileCount: 2 });

    const tracks = await send(h, await ticketFor(mcp, "playlist"), "audio", [
      { path: "01-intro.mp3", body: new Uint8Array([73, 68, 51]) },
      { path: "02-outro.mp3", body: new Uint8Array([73, 68, 51]) },
    ]);
    expect(((await tracks.json()) as { artifact: unknown }).artifact).toMatchObject({ type: "audio", fileCount: 2 });
  });

  it("refuses another name with 403, another type with 409, and an expired or signed-out token with 401", async () => {
    const { h, email, mcp } = await signedIn();
    const ticket = await ticketFor(mcp, "only-this");
    const elsewhere = await send(h, ticket, "site", [{ path: "index.html", body: "x" }], "/v2/artifacts/another");
    expect(elsewhere.status).toBe(403);
    expect((await h.send("/v2/memories", { headers: { authorization: `Bearer ${ticket.uploadToken}` } })).status).toBe(
      403,
    );

    await mcp.json("recall_publish", { name: "notes", type: "document", content: "# notes" });
    const typed = await send(h, await ticketFor(mcp, "notes"), "site", [{ path: "index.html", body: "x" }]);
    expect(typed.status).toBe(409);
    expect(((await typed.json()) as { error: string }).error).toBe(
      "notes holds a document; publish under another name",
    );

    h.advance(15 * 60_000);
    const expired = await send(h, ticket, "site", [{ path: "index.html", body: "x" }]);
    expect(expired.status).toBe(401);
    expect(((await expired.json()) as { error: string }).error).toBe(
      "this upload token expired or its connector was signed out; call recall_publish_ticket again",
    );

    const fresh = await ticketFor(mcp, "only-this");
    const other = await h.connector(email);
    const kept = await ticketFor(other, "only-this");
    await env.DB.prepare(
      "DELETE FROM oauth_tokens WHERE sign_in_id = (SELECT sign_in_id FROM oauth_tokens WHERE token_sha256 = ?)",
    )
      .bind(await sha256Hex(mcp.accessToken))
      .run();
    expect((await send(h, fresh, "site", [{ path: "index.html", body: "x" }])).status).toBe(401);
    expect((await send(h, kept, "site", [{ path: "index.html", body: "x" }])).status).toBe(200);
  });

  it("replaces its own artifact of the same type and keeps its permissions and shares", async () => {
    const { h, mcp } = await signedIn();
    await send(h, await ticketFor(mcp, "board"), "site", [{ path: "index.html", body: "one" }]);
    await mcp.json("recall_share", { name: "board", mode: "account" });
    await mcp.json("recall_share", { name: "board", mode: "link" });
    const again = await send(h, await ticketFor(mcp, "board"), "site", [{ path: "index.html", body: "two" }]);
    expect(((await again.json()) as { artifact: unknown }).artifact).toMatchObject({
      read: "account",
      shareCount: 1,
      title: "site title",
    });
  });
});

describe("publishing a document with recall_publish", () => {
  it("stores markdown as index.md and renders it at the bare address", async () => {
    const { h, email, mcp } = await signedIn();
    const published = await mcp.json("recall_publish", { name: "spec", type: "document", content: "# Hello" });
    expect(published).toMatchObject({ name: "spec", type: "document", fileCount: 1 });
    const versions = await mcp.json("recall_versions", { name: "spec" });
    expect(versions.versions[0].files.map((file: { path: string }) => file.path)).toEqual(["index.md"]);
    const page = await h.sendToArtifactHost("/a/spec", await h.assertionFor(email, ARTIFACT_AUDIENCE));
    expect(await page.text()).toContain("<h1>Hello</h1>");
  });

  it("keeps title, permissions and shares on a replace and applies a title or description given", async () => {
    const { mcp } = await signedIn();
    await mcp.json("recall_publish", {
      name: "brief",
      type: "document",
      content: "# one",
      title: "The brief",
      description: "what we agreed",
    });
    await mcp.json("recall_share", { name: "brief", mode: "account" });
    await mcp.json("recall_share", { name: "brief", mode: "link" });
    const kept = await mcp.json("recall_publish", { name: "brief", type: "document", content: "# two" });
    expect(kept).toMatchObject({ title: "The brief", description: "what we agreed", read: "account", shareCount: 1 });
    const retitled = await mcp.json("recall_publish", {
      name: "brief",
      type: "document",
      content: "# three",
      title: "The final brief",
    });
    expect(retitled).toMatchObject({ title: "The final brief", description: "what we agreed", artifactVersion: 4 });
  });

  it("refuses to replace a site with a document", async () => {
    const { mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "landing", content: "<p>site</p>" });
    await expect(mcp.tool("recall_publish", { name: "landing", type: "document", content: "# doc" })).rejects.toThrow(
      "landing holds a site; publish under another name",
    );
  });
});

describe("finding how to publish", () => {
  it("names all three types and both publish tools in the instructions, the recipe and the contract", async () => {
    const { h, mcp } = await signedIn();
    const opened = await mcp.call("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "desktop", version: "1" },
    });
    const instructions = String((opened.result as { instructions: string }).instructions);
    for (const word of ["as a document", "as a site", "as audio", "recall_publish ", "recall_publish_ticket"]) {
      expect(instructions).toContain(word);
    }
    const tools = ((await mcp.call("tools/list")).result as { tools: ToolDefinition[] }).tools;
    const ticket = tools.find((tool) => tool.name === "recall_publish_ticket");
    expect(ticket?.description).toContain('curl -X PUT "$UPLOAD_URL" -H "authorization: Bearer $UPLOAD_TOKEN"');
    expect(ticket?.description).toContain("200 files and 64 MB");
    expect(tools.find((tool) => tool.name === "recall_publish")?.description).toContain("recall_publish_ticket");
    const contract = (await (await h.send("/openapi.json")).json()) as {
      paths: Record<string, Record<string, unknown>>;
    };
    expect(contract.paths["/v2/artifacts/{name}"]).toHaveProperty("put");
  });
});

describe("artifact parity on the connector", () => {
  it("lists a download address for every file that answers its bytes", async () => {
    const { h, mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "page", content: "<p>v1</p>" });
    const { versions } = await mcp.json("recall_versions", { name: "page" });
    const url = new URL(versions[0].files[0].url);
    expect(url.hostname).toBe(ARTIFACT_HOSTNAME);
    const downloaded = await h.sendToArtifactHost(url.pathname, null);
    expect(await downloaded.text()).toBe("<p>v1</p>");
  });

  it("unpublishes the caller's own artifact and refuses another account's", async () => {
    const { h, mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "mine", content: "<p>mine</p>" });
    expect(await mcp.json("recall_unpublish", { name: "mine" })).toEqual({ unpublished: "mine" });
    expect((await mcp.json("recall_artifacts")).artifacts).toEqual([]);
    const other = await h.user("other");
    await other.publishArtifact("theirs", { read: "account", write: "account" });
    await expect(mcp.tool("recall_unpublish", { name: "theirs" })).rejects.toThrow("removes only your own artifacts");
  });

  it("filters the listing by the session that published", async () => {
    const { mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "from-a", content: "a", session_id: "session-a" });
    await mcp.json("recall_publish", { name: "from-b", content: "b", session_id: "session-b" });
    const listed = await mcp.json("recall_artifacts", { session_id: "session-a" });
    expect(listed.artifacts.map((one: ArtifactView) => one.name)).toEqual(["from-a"]);
  });

  it("records one event per comment and reply for the publishing session, and none from that session", async () => {
    const { h, email, mcp } = await signedIn();
    const userId = await h.userIdFor(email);
    await mcp.json("recall_publish", { name: "review-me", content: "<p>x</p>", session_id: "publisher" });
    const posted = await mcp.json("recall_comment", { name: "review-me", body: "looks good", session_id: "reviewer" });
    const commentId = posted.comment.artifactCommentId;
    await mcp.json("recall_comment_reply", { name: "review-me", artifactCommentId: commentId, body: "thanks" });
    await mcp.json("recall_comment", { name: "review-me", body: "a note to self", session_id: "publisher" });
    const events = await tenantRows<{ type: string; data: string }>(
      userId,
      "SELECT type, data FROM work_events WHERE user_id = ? AND type LIKE 'comment.%' ORDER BY seq",
      userId,
    );
    const data = { sessionId: "publisher", name: "review-me", artifactVersion: 1, artifactCommentId: commentId };
    expect(events.map((event) => [event.type, JSON.parse(event.data)])).toEqual([
      ["comment.posted", data],
      ["comment.replied", data],
    ]);
  });

  it("pages a read of a file whose name is outside Latin-1", async () => {
    const h = await harness();
    const email = await h.invite(`owner-${crypto.randomUUID()}@example.com`);
    const owner = h.clientWithToken(await h.login(email));
    const body = `# 資料\n${"x".repeat(70_000)}`;
    await owner.publishArtifact("records", { type: "document", files: [{ path: "資料.md", body }] });
    const mcp = await h.connector(email);
    const first = await mcp.json("recall_read", { name: "records", path: "資料.md" });
    expect(first.nextCursor).not.toBe("");
    const rest = await mcp.json("recall_read", { name: "records", cursor: first.nextCursor });
    expect(first.text + rest.text).toBe(body);
  });

  it("saves a comment of 32,768 characters", async () => {
    const { mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "long-review", content: "<p>x</p>" });
    const posted = await mcp.json("recall_comment", { name: "long-review", body: "x".repeat(32_768) });
    expect(posted.comment.body).toHaveLength(32_768);
  });

  it("takes a share expiry up to 365 days out and refuses one past it", async () => {
    const { h, mcp } = await signedIn();
    await mcp.json("recall_publish", { name: "shared", content: "<p>x</p>" });
    const at = new Date(h.now() + 365 * 86_400_000).toISOString();
    const made = await mcp.json("recall_share", { name: "shared", mode: "link", expiresAt: at });
    expect(made.share.expiresAt).toBe(Date.parse(at));
    const late = new Date(h.now() + 366 * 86_400_000).toISOString();
    await expect(mcp.tool("recall_share", { name: "shared", mode: "link", expiresAt: late })).rejects.toThrow(
      "at most 365 days out",
    );
  });
});
