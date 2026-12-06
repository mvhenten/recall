import { describe, expect, it } from "vitest";
import type { InboxMessage, InboxPage, InboxThreadPage } from "../src/inbox";
import { INBOX_RETENTION_MS } from "../src/inbox";
import { type Client, harness, tenantRows } from "./harness";

const posted = async (client: Client, body: unknown): Promise<InboxMessage> =>
  ((await (await client.request("POST", "/v2/inbox", body)).json()) as { message: InboxMessage }).message;

const post = {
  sender: "build agent",
  subject: "Review ready",
  body: "All checks passed",
  link: "https://example.com/pr/1",
};

describe("/v2/inbox", () => {
  it("posts, pages, and explicitly acknowledges the authenticated user's messages", async () => {
    const h = await harness();
    const email = await h.invite(`${crypto.randomUUID()}@example.com`);
    const laptop = h.clientWithToken(await h.login(email, "laptop"));
    const desktop = h.clientWithToken(await h.login(email, "desktop"));
    const response = await laptop.request("POST", "/v2/inbox", post);
    expect(response.status).toBe(201);
    const { message }: { message: InboxMessage } = await response.json();
    expect(message).toEqual({
      ...post,
      kind: "message",
      replyTo: null,
      sessionId: null,
      id: 1,
      createdAt: h.now(),
      expiresAt: h.now() + INBOX_RETENTION_MS,
      readAt: null,
    });
    await laptop.request("POST", "/v2/inbox", { ...post, link: undefined });
    const page: InboxPage = await (await desktop.request("GET", "/v2/inbox?limit=1")).json();
    expect(page).toEqual({ messages: [message], nextCursor: 1 });
    const next: InboxPage = await (await desktop.request("GET", "/v2/inbox?after=1")).json();
    expect(next.messages.map((m) => [m.id, m.link])).toEqual([[2, null]]);
    expect(await (await desktop.request("POST", "/v2/inbox/read", { id: 1 })).json()).toEqual({ updated: 1 });
    expect(await (await laptop.request("POST", "/v2/inbox/read", { id: 1 })).json()).toEqual({ updated: 0 });
    expect(((await (await laptop.request("GET", "/v2/inbox")).json()) as InboxPage).messages.map((m) => m.id)).toEqual([
      2,
    ]);
    expect(await (await laptop.request("POST", "/v2/inbox/read", { up_to: 2 })).json()).toEqual({ updated: 1 });
    expect(await (await desktop.request("GET", "/v2/inbox?after=2")).json()).toEqual({ messages: [], nextCursor: 2 });
    expect((await desktop.request("POST", "/v2/inbox/read", { id: 3 })).status).toBe(404);
    const bob = await h.user("bob");
    expect(await (await bob.request("GET", "/v2/inbox")).json()).toEqual({ messages: [], nextCursor: 0 });
    expect((await bob.request("POST", "/v2/inbox/read", { id: 1 })).status).toBe(404);
  });

  it("authenticates every operation and rejects malformed contracts with 400", async () => {
    const h = await harness();
    for (const [method, path] of [
      ["POST", "/v2/inbox"],
      ["GET", "/v2/inbox"],
      ["POST", "/v2/inbox/read"],
    ] as const) {
      expect((await h.send(path, { method, headers: { authorization: "Bearer invalid" } })).status).toBe(401);
    }
    const client = await h.user("owner");
    for (const invalid of [
      { ...post, sender: " " },
      { ...post, body: "é".repeat(2049) },
      { ...post, extra: true },
      { ...post, link: "http://example.com" },
      null,
      [],
    ]) {
      expect((await client.request("POST", "/v2/inbox", invalid)).status).toBe(400);
    }
    for (const query of [
      "after=1",
      "after=-1",
      "after=1.1",
      "after=9007199254740992",
      "limit=21",
      "limit=0",
      "limit=2&limit=3",
      "limit=",
      "unknown=1",
    ]) {
      expect((await client.request("GET", `/v2/inbox?${query}`)).status).toBe(400);
    }
    for (const invalid of [{}, { id: 1, up_to: 1 }, { id: 0 }, { up_to: 1 }, { id: 1, extra: true }]) {
      expect((await client.request("POST", "/v2/inbox/read", invalid)).status).toBe(400);
    }
    expect((await client.request("PUT", "/v2/inbox", post)).status).toBe(405);
    expect((await client.request("GET", "/v2/inbox/read")).status).toBe(405);
    expect((await client.request("GET", "/v2/inbox/unknown")).status).toBe(404);
    expect((await client.request("GET", "/v2/inbox/read/extra")).status).toBe(404);
  });

  it("returns 429 at unread capacity, and excludes and purges expired messages", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const userId = client.userId;
    expect((await client.request("POST", "/v2/inbox", post)).status).toBe(201);
    await tenantRows(
      userId,
      `INSERT INTO inbox_messages
      (user_id,id,sender,subject,body,created_at,expires_at)
      SELECT ?1, value+1, 'sender', 'subject', 'body', ?2, ?3 FROM json_each(?4)`,
      userId,
      h.now(),
      h.now() + INBOX_RETENTION_MS,
      JSON.stringify(Array.from({ length: 999 }, (_, i) => i + 1)),
    );
    await tenantRows(userId, "UPDATE inbox_counters SET high_water = 1000 WHERE user_id = ?1", userId);
    expect((await client.request("POST", "/v2/inbox", post)).status).toBe(429);
    h.tick(INBOX_RETENTION_MS);
    expect((await client.request("POST", "/v2/inbox/read", { id: 1 })).status).toBe(404);
    expect(await (await client.request("GET", "/v2/inbox")).json()).toEqual({ messages: [], nextCursor: 0 });
    expect(await tenantRows(userId, "SELECT * FROM inbox_messages")).toEqual([]);
    expect(
      ((await (await client.request("POST", "/v2/inbox", post)).json()) as { message: InboxMessage }).message.id,
    ).toBe(1001);
  });
});

describe("/v2/inbox questions", () => {
  it("reads a question to You through its answer for You and other chat agents", async () => {
    const h = await harness();
    const email = await h.invite("inbox-target@example.com", "inbox-target-owner");
    const owner = h.clientWithToken(await h.login(email));
    const answerer = h.clientWithToken((await h.connect(email)).accessToken);
    const otherAgent = h.clientWithToken((await h.connect(email)).accessToken);
    const toMe = async (reader: Client): Promise<InboxMessage[]> => {
      const { threads }: InboxThreadPage = await (await reader.request("GET", "/v2/inbox/threads?box=to-me")).json();
      return threads;
    };

    const existing = await posted(owner, { ...post, kind: "question" });
    await posted(answerer, { ...post, reply_to: existing.id, as: "answer" });
    await posted(answerer, { ...post, reply_to: existing.id, as: "reply" });

    const question = await posted(owner, { ...post, kind: "question" });
    for (const reader of [owner, otherAgent]) {
      expect(await toMe(reader)).toMatchObject([{ id: question.id }, { id: existing.id, unread: true }]);
    }

    await posted(answerer, { ...post, reply_to: question.id, as: "answer" });
    for (const reader of [owner, otherAgent]) {
      expect(await toMe(reader)).toMatchObject([{ id: existing.id, unread: true }]);
      expect(await (await reader.request("GET", `/v2/inbox/${question.id}`)).json()).toMatchObject({
        message: { unread: false },
      });
    }

    await posted(answerer, { ...post, reply_to: question.id, as: "reply" });
    for (const reader of [owner, otherAgent]) {
      expect(await toMe(reader)).toMatchObject([
        { id: question.id, unread: true },
        { id: existing.id, unread: true },
      ]);
    }
  });

  it("answers a question by reply and reads the thread by the question's id", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const asked = await client.request("POST", "/v2/inbox", { ...post, kind: "question", session_id: "abc-123" });
    expect(asked.status).toBe(201);
    const { message: question } = (await asked.json()) as { message: InboxMessage };
    expect(question).toMatchObject({ id: 1, kind: "question", replyTo: null, sessionId: "abc-123" });
    const other = await posted(client, post);
    const answer = await posted(client, { ...post, subject: "Re", reply_to: question.id });
    expect(answer).toMatchObject({ id: 3, kind: "message", replyTo: 1, sessionId: null });
    expect(await (await client.request("GET", "/v2/inbox/1")).json()).toEqual({
      message: { ...question, answerId: answer.id, readerRole: "Sender", unread: false },
      replies: [answer],
    });
    expect(await (await client.request("GET", `/v2/inbox/${other.id}`)).json()).toEqual({
      message: other,
      replies: [],
    });
    expect((await client.request("GET", "/v2/inbox/4")).status).toBe(404);
    expect((await client.request("GET", "/v2/inbox/0")).status).toBe(400);
    expect((await client.request("GET", "/v2/inbox/9007199254740992")).status).toBe(400);
    expect((await client.request("POST", "/v2/inbox/1", post)).status).toBe(405);
    const bob = await h.user("bob");
    expect((await bob.request("GET", "/v2/inbox/1")).status).toBe(404);
    expect((await bob.request("POST", "/v2/inbox", { ...post, reply_to: 1 })).status).toBe(404);
  });

  it("keeps open questions until answered and refuses replies after the thread expires", async () => {
    const h = await harness();
    const client = await h.user("owner");
    expect((await client.request("POST", "/v2/inbox", { ...post, reply_to: 1 })).status).toBe(404);
    await posted(client, { ...post, kind: "question", session_id: "s" });
    h.tick(INBOX_RETENTION_MS);
    const answer = await posted(client, { ...post, reply_to: 1 });
    const thread = (await (await client.request("GET", "/v2/inbox/1")).json()) as { message: InboxMessage };
    expect(thread.message.expiresAt).toBe(answer.createdAt + INBOX_RETENTION_MS);
    h.tick(INBOX_RETENTION_MS);
    expect((await client.request("POST", "/v2/inbox", { ...post, reply_to: 1 })).status).toBe(404);
    expect((await client.request("GET", "/v2/inbox/1")).status).toBe(404);
    expect((await client.request("GET", `/v2/inbox/${answer.id}`)).status).toBe(404);
    // The refused reply allocated no id.
    expect(
      ((await (await client.request("POST", "/v2/inbox", post)).json()) as { message: InboxMessage }).message.id,
    ).toBe(3);
  });

  it("rejects malformed question session ids, session ids on messages, and malformed reply targets", async () => {
    const h = await harness();
    const client = await h.user("owner");
    for (const invalid of [
      { ...post, kind: "answer" },
      { ...post, kind: "question", session_id: " " },
      { ...post, kind: "question", session_id: "é".repeat(33) },
      { ...post, session_id: "s" },
      { ...post, kind: "message", session_id: "s" },
      { ...post, reply_to: 0 },
      { ...post, reply_to: "1" },
    ]) {
      expect((await client.request("POST", "/v2/inbox", invalid)).status).toBe(400);
    }
  });

  it("answers at capacity without evicting any messages", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const userId = client.userId;
    await posted(client, { ...post, kind: "question", session_id: "s" });
    await client.request("POST", "/v2/inbox/read", { id: 1 });
    await tenantRows(
      userId,
      `INSERT INTO inbox_messages
      (user_id,id,sender,subject,body,created_at,expires_at,read_at)
      SELECT ?1, value+1, 'sender', 'subject', 'body', ?2, ?3, ?2 FROM json_each(?4)`,
      userId,
      h.now(),
      h.now() + INBOX_RETENTION_MS,
      JSON.stringify(Array.from({ length: 999 }, (_, i) => i + 1)),
    );
    await tenantRows(userId, "UPDATE inbox_counters SET high_water = 1000 WHERE user_id = ?1", userId);
    const answer = await posted(client, { ...post, reply_to: 1 });
    const thread = (await (await client.request("GET", "/v2/inbox/1")).json()) as { replies: InboxMessage[] };
    expect(thread.replies).toEqual([answer]);
    expect((await client.request("GET", "/v2/inbox/2")).status).toBe(200);
  });
});
