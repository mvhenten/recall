import { afterEach, describe, expect, it, vi } from "vitest";
import type { InboxMessage } from "../src/inbox";
import { SIGNATURE_HEADER, signDelivery, verifyDelivery, type Webhook } from "../src/webhooks";
import { type Client, harness } from "./harness";

const posted = async (client: Client, body: unknown): Promise<InboxMessage> =>
  ((await (await client.request("POST", "/v2/inbox", body)).json()) as { message: InboxMessage }).message;

interface Created {
  webhook: Webhook;
  secret: string;
}

// What a hook received, read where it was sent: a request body belongs to the object that made it.
interface Delivered {
  method: string;
  url: string;
  signature: string;
  body: string;
}

const post = { sender: "build agent", subject: "Which database?", body: "Postgres or SQLite for the cache?" };
const HOOK = "https://hooks.example.com/recall";

describe("the delivery signature", () => {
  const secret = "a-signing-secret";
  const body = JSON.stringify({ type: "answer.posted", questionId: 1 });

  it("verifies a signature over the timestamp and body", async () => {
    const header = await signDelivery(secret, 1_700_000_000, body);
    expect(header).toMatch(/^t=1700000000, v1=[0-9a-f]{64}$/);
    expect(await verifyDelivery(secret, header, body)).toBe(true);
  });

  it("fails a tampered body, a tampered timestamp or another secret", async () => {
    const header = await signDelivery(secret, 1_700_000_000, body);
    expect(await verifyDelivery(secret, header, body.replace("1", "2"))).toBe(false);
    expect(await verifyDelivery(secret, header.replace("t=1700000000", "t=1700000001"), body)).toBe(false);
    expect(await verifyDelivery("another-secret", header, body)).toBe(false);
    expect(await verifyDelivery(secret, "v1=deadbeef", body)).toBe(false);
  });
});

describe("/v2/webhooks", () => {
  it("returns the secret once, lists registrations without it, and deletes one", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const created = await client.request("POST", "/v2/webhooks", { url: HOOK, events: ["answer.posted"] });
    expect(created.status).toBe(201);
    const { webhook, secret } = (await created.json()) as Created;
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(webhook).toEqual({ id: expect.any(String), url: HOOK, events: ["answer.posted"], createdAt: h.now() });
    expect(await (await client.request("GET", "/v2/webhooks")).json()).toEqual({ webhooks: [webhook] });
    const bob = await h.user("bob");
    expect(await (await bob.request("GET", "/v2/webhooks")).json()).toEqual({ webhooks: [] });
    expect((await bob.request("DELETE", `/v2/webhooks/${webhook.id}`)).status).toBe(404);
    expect((await client.request("DELETE", `/v2/webhooks/${webhook.id}`)).status).toBe(204);
    expect((await client.request("DELETE", `/v2/webhooks/${webhook.id}`)).status).toBe(404);
    expect(await (await client.request("GET", "/v2/webhooks")).json()).toEqual({ webhooks: [] });
  });

  it("registers with the connector's OAuth access token", async () => {
    const h = await harness();
    const email = await h.invite(`${crypto.randomUUID()}@example.com`);
    const client = h.clientWithToken((await h.connect(email)).accessToken);
    expect((await client.request("POST", "/v2/webhooks", { url: HOOK, events: ["answer.posted"] })).status).toBe(201);
  });

  it("authenticates and rejects malformed registrations", async () => {
    const h = await harness();
    for (const [method, path] of [
      ["POST", "/v2/webhooks"],
      ["GET", "/v2/webhooks"],
      ["DELETE", "/v2/webhooks/x"],
    ] as const) {
      expect((await h.send(path, { method, headers: { authorization: "Bearer invalid" } })).status).toBe(401);
    }
    const client = await h.user("owner");
    for (const invalid of [
      { url: "http://hooks.example.com", events: ["answer.posted"] },
      { url: "not a url", events: ["answer.posted"] },
      { url: HOOK, events: [] },
      { url: HOOK, events: ["message.posted"] },
      { url: HOOK, events: ["answer.posted"], extra: true },
      { url: HOOK },
      null,
    ]) {
      expect((await client.request("POST", "/v2/webhooks", invalid)).status).toBe(400);
    }
    expect((await client.request("PUT", "/v2/webhooks")).status).toBe(405);
    expect((await client.request("GET", "/v2/webhooks/x")).status).toBe(405);
  });
});

describe("an answer.posted delivery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Every outbound request to a hook lands here; anything else goes out as it would have.
  const hooked = () => {
    const delivered: Delivered[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://hooks.example.com/")) return real(input, init);
      delivered.push({
        method: request.method,
        url: request.url,
        signature: request.headers.get(SIGNATURE_HEADER) ?? "",
        body: await request.text(),
      });
      if (request.url.endsWith("/down")) throw new Error("connection refused");
      return new Response(null, { status: 204 });
    });
    return delivered;
  };

  it("signs one delivery per answer.posted webhook, only when a question is answered", async () => {
    const delivered = hooked();
    const h = await harness();
    const client = await h.user("owner");
    const secrets: string[] = [];
    for (const url of [HOOK, `${HOOK}/second`]) {
      secrets.push(
        ((await (await client.request("POST", "/v2/webhooks", { url, events: ["answer.posted"] })).json()) as Created)
          .secret,
      );
    }
    const question = await posted(client, { ...post, kind: "question", session_id: "session-7" });
    const plain = await posted(client, post);
    await client.request("POST", "/v2/inbox", { ...post, reply_to: plain.id });
    expect(delivered).toEqual([]);
    h.tick(1000);
    const answer = await posted(client, { ...post, body: "SQLite", reply_to: question.id });
    expect(delivered.map((request) => [request.method, request.url]).sort()).toEqual([
      ["POST", HOOK],
      ["POST", `${HOOK}/second`],
    ]);
    for (const { url, signature, body } of delivered) {
      expect(JSON.parse(body)).toEqual({
        type: "answer.posted",
        questionId: question.id,
        answerId: answer.id,
        sessionId: "session-7",
        createdAt: answer.createdAt,
      });
      expect(signature).toMatch(new RegExp(`^t=${Math.floor(h.now() / 1000)}, `));
      expect(await verifyDelivery(secrets[url === HOOK ? 0 : 1] ?? "", signature, body)).toBe(true);
    }
  });

  it("keeps the answer when the one attempt fails", async () => {
    const delivered = hooked();
    const h = await harness();
    const client = await h.user("owner");
    await client.request("POST", "/v2/webhooks", { url: `${HOOK}/down`, events: ["answer.posted"] });
    await client.request("POST", "/v2/inbox", { ...post, kind: "question" });
    const answered = await client.request("POST", "/v2/inbox", { ...post, reply_to: 1 });
    expect(answered.status).toBe(201);
    expect(delivered).toHaveLength(1);
    const thread = (await (await client.request("GET", "/v2/inbox/1")).json()) as { replies: InboxMessage[] };
    expect(thread.replies.map((reply) => reply.id)).toEqual([2]);
  });
});
