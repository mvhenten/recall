import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Webhook as StandardWebhook } from "standardwebhooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INBOX_RETENTION_MS, type InboxMessage } from "../src/inbox";
import type { Webhook, WebhookDelivery } from "../src/webhooks";
import { type Client, harness, tenantRows } from "./harness";

const post = { sender: "build agent", subject: "Which database?", body: "Postgres or SQLite for the cache?" };
const HOOK = "https://hooks.example.com/recall";

interface Created {
  id: string;
  secret: string;
}

// What a hook received, read where it was sent: a request body belongs to the object that made it.
interface Delivered {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const posted = async (client: Client, body: unknown): Promise<InboxMessage> =>
  ((await (await client.request("POST", "/v2/inbox", body)).json()) as { message: InboxMessage }).message;

const register = async (client: Client, url = HOOK, events: Webhook["events"] = ["answer.posted"]): Promise<Created> =>
  (await (await client.request("POST", "/v2/webhooks", { url, events })).json()) as Created;

describe("/v2/webhooks", () => {
  it("answers {id, secret} once, lists registrations without the secret, and deletes one", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const created = await client.request("POST", "/v2/webhooks", { url: HOOK, events: ["answer.posted"] });
    expect(created.status).toBe(201);
    const { id, secret } = (await created.json()) as Created;
    expect(id).toMatch(/^whk_[0-9a-f]{32}$/);
    expect(Object.keys(await register(client, `${HOOK}/second`)).sort()).toEqual(["id", "secret"]);
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    const { webhooks } = (await (await client.request("GET", "/v2/webhooks")).json()) as { webhooks: Webhook[] };
    expect(webhooks.find((webhook) => webhook.id === id)).toEqual({
      id,
      url: HOOK,
      events: ["answer.posted"],
      createdAt: h.now(),
    });
    expect(JSON.stringify(webhooks)).not.toContain("whsec_");
    const bob = await h.user("bob");
    expect(await (await bob.request("GET", "/v2/webhooks")).json()).toEqual({ webhooks: [] });
    expect((await bob.request("DELETE", `/v2/webhooks/${id}`)).status).toBe(404);
    expect((await client.request("DELETE", `/v2/webhooks/${id}`)).status).toBe(204);
    expect((await client.request("DELETE", `/v2/webhooks/${id}`)).status).toBe(404);
    expect(
      ((await (await client.request("GET", "/v2/webhooks")).json()) as { webhooks: Webhook[] }).webhooks,
    ).toHaveLength(1);
  });

  it("registers with the connector's OAuth access token", async () => {
    const h = await harness();
    const email = await h.invite("webhook-connector@example.com");
    const client = h.clientWithToken((await h.connect(email)).accessToken);
    expect((await client.request("POST", "/v2/webhooks", { url: HOOK, events: ["answer.posted"] })).status).toBe(201);
  });

  it("reads only the webhook's subscribed events after the cursor, in sequence order", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const first = await posted(client, { ...post, kind: "question" });
    await posted(client, { ...post, reply_to: first.id });
    const target = { kind: "Session", sessionId: "session-7" };
    const second = await posted(client, { ...post, kind: "question", target });
    const third = await posted(client, { ...post, kind: "question", target });
    const hook = await register(client, HOOK, ["question.asked"]);

    const path = `/v2/webhooks/${hook.id}/events?after=1`;
    const response = await client.request("GET", path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      events: [
        [3, second.id],
        [4, third.id],
      ].map(([seq, id]) => ({
        seq,
        type: "question.asked",
        actor: { kind: "you", id: "" },
        items: [],
        threads: [id],
        sessions: [{ sessionId: "session-7" }],
      })),
    });
    expect((await (await h.user("bob")).request("GET", path)).status).toBe(404);
    expect(await (await client.request("GET", "/v2/me")).json()).toMatchObject({ accountId: client.userId });
  });

  it("authenticates and rejects malformed registrations", async () => {
    const h = await harness();
    for (const [method, path] of [
      ["POST", "/v2/webhooks"],
      ["GET", "/v2/webhooks"],
      ["DELETE", "/v2/webhooks/x"],
      ["POST", "/v2/webhooks/x/deliveries/y/redeliver"],
    ] as const) {
      expect((await h.send(path, { method, headers: { authorization: "Bearer invalid" } })).status).toBe(401);
    }
    const client = await h.user("owner");
    for (const invalid of [
      { url: "http://hooks.example.com", events: ["answer.posted"] },
      { url: "HTTPS://hooks.example.com", events: ["answer.posted"] },
      { url: "https://hooks example.com", events: ["answer.posted"] },
      { url: HOOK, events: [] },
      { url: HOOK, events: ["message.posted"] },
      { url: HOOK, events: ["answer.posted"], extra: true },
      { url: HOOK },
      null,
    ]) {
      expect((await client.request("POST", "/v2/webhooks", invalid)).status).toBe(400);
    }
    const { id } = await register(client);
    expect((await client.request("PUT", "/v2/webhooks")).status).toBe(405);
    expect((await client.request("GET", `/v2/webhooks/${id}`)).status).toBe(405);
    expect((await client.request("POST", `/v2/webhooks/${id}/deliveries`)).status).toBe(405);
    expect((await client.request("GET", `/v2/webhooks/${id}/deliveries/x/redeliver`)).status).toBe(405);
    expect((await client.request("GET", `/v2/webhooks/${id}/other`)).status).toBe(404);
    expect((await client.request("POST", `/v2/webhooks/${id}/deliveries/x/other`)).status).toBe(404);
    expect((await client.request("GET", "/v2/webhooks/missing/deliveries")).status).toBe(404);
  });
});

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const watchDeliveries = (client: Client) =>
  runInDurableObject(env.TENANT.get(env.TENANT.idFromName(client.userId)), (_tenant, ctx) => {
    const waitUntil = vi.spyOn(ctx, "waitUntil");
    return async () => {
      const promises = waitUntil.mock.calls.map(([promise]) => promise);
      waitUntil.mockClear();
      await Promise.all(promises);
    };
  });

describe("an answer.posted delivery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Every outbound request to a hook lands here, and a hook whose URL ends in /down refuses while
  // `down` holds; anything else goes out as it would have. The clock is the harness's, which the
  // reference verifier holds a delivery's timestamp to.
  const hooked = (now: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    const delivered: Delivered[] = [];
    const state: { down: boolean; beforeResponse?: () => Promise<void> } = { down: true };
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://hooks.example.com/")) return real(input, init);
      delivered.push({ url: request.url, headers: Object.fromEntries(request.headers), body: await request.text() });
      await state.beforeResponse?.();
      if (request.url.endsWith("/down") && state.down) throw new Error("connection refused");
      return new Response(null, { status: 204 });
    });
    return { delivered, state };
  };

  it("marks the tied asking session read on delivery or redelivery and leaves an untied asker alone", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const sessionId = "asking-session";
    expect((await client.v2.sync(sessionId)).status).toBe(204);
    const { id } = await register(client, `${HOOK}/down`);
    const { delivered, state } = hooked(h.now());
    const settle = await watchDeliveries(client);
    const deliveriesPath = `/v2/webhooks/${id}/deliveries`;
    const toMe = () => client.request("GET", `/v2/inbox/threads?box=to-me&session_id=${sessionId}`);
    const thread = (id: number) => client.request("GET", `/v2/inbox/${id}?session_id=${sessionId}`);
    const deliveries = async (): Promise<WebhookDelivery[]> =>
      ((await (await client.request("GET", deliveriesPath)).json()) as { deliveries: WebhookDelivery[] }).deliveries;

    const question = await posted(client, { ...post, kind: "question", session_id: sessionId });
    await posted(client, { ...post, reply_to: question.id });
    await settle();
    const [failed] = await deliveries();
    expect(failed).toMatchObject({ status: "failed" });
    expect(await (await toMe()).json()).toMatchObject({ threads: [{ id: question.id, unread: true }] });
    expect(await (await thread(question.id)).json()).toMatchObject({ message: { unread: true } });

    state.down = false;
    const redelivery = await client.request("POST", `${deliveriesPath}/${failed?.id}/redeliver`);
    expect(await redelivery.json()).toMatchObject({ status: "delivered" });
    expect(await (await toMe()).json()).toMatchObject({ threads: [] });
    expect(await (await thread(question.id)).json()).toMatchObject({ message: { unread: false } });

    const next = await posted(client, { ...post, kind: "question", session_id: sessionId });
    await posted(client, { ...post, reply_to: next.id });
    await settle();
    expect(await (await toMe()).json()).toMatchObject({ threads: [] });
    expect(await (await thread(next.id)).json()).toMatchObject({ message: { unread: false } });

    const untied = await posted(client, { ...post, kind: "question", session_id: "untied-session" });
    await posted(client, { ...post, reply_to: untied.id });
    await settle();
    expect(delivered).toHaveLength(4);
    expect(await deliveries()).toContainEqual(
      expect.objectContaining({ id: delivered.at(-1)?.headers["webhook-id"], status: "delivered" }),
    );
    expect(
      await tenantRows(
        client.userId,
        "SELECT * FROM inbox_thread_reads WHERE user_id = ? AND question_id = ?",
        client.userId,
        untied.id,
      ),
    ).toEqual([]);
  });

  it("signs one Standard Webhooks delivery per webhook, only when a question is answered", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const hooks = [await register(client, HOOK), await register(client, `${HOOK}/second`)];
    const receiver = deferred();
    const { delivered, state } = hooked(h.now());
    state.beforeResponse = () => receiver.promise;
    const settle = await watchDeliveries(client);
    const question = await posted(client, { ...post, kind: "question", session_id: "session-7" });
    const plain = await posted(client, post);
    await posted(client, { ...post, reply_to: plain.id });
    expect(delivered).toEqual([]);
    const answer = await posted(client, { ...post, body: "SQLite", reply_to: question.id });
    receiver.resolve();
    await settle();
    expect(delivered.map(({ url }) => url).sort()).toEqual([HOOK, `${HOOK}/second`]);
    const [event] = await tenantRows<{ seq: number }>(
      client.userId,
      "SELECT seq FROM work_events WHERE user_id = ? AND type = 'answer.posted'",
      client.userId,
    );
    for (const { url, headers, body } of delivered) {
      const hook = hooks[url === HOOK ? 0 : 1];
      const secret = hook?.secret ?? "";
      expect(new StandardWebhook(secret).verify(body, headers)).toEqual({
        type: "answer.posted",
        timestamp: new Date(answer.createdAt).toISOString(),
        data: { sessionId: "session-7", questionId: question.id, answerId: answer.id },
      });
      expect(headers["webhook-id"]).toBe(`msg_${hook?.id}_${event?.seq}`);
      expect(() => new StandardWebhook(secret).verify(body.replace("session-7", "session-8"), headers)).toThrow();
      expect(() =>
        new StandardWebhook(secret).verify(body, { ...headers, "webhook-timestamp": String(h.now() / 1000 + 1) }),
      ).toThrow();
    }
    const { deliveries } = (await (await client.request("GET", `/v2/webhooks/${hooks[0]?.id}/deliveries`)).json()) as {
      deliveries: WebhookDelivery[];
    };
    expect(deliveries).toEqual([
      {
        id: delivered.find(({ url }) => url === HOOK)?.headers["webhook-id"],
        event: "answer.posted",
        status: "delivered",
        responseCode: 204,
        attemptedAt: h.now(),
      },
    ]);
  });

  it("logs a failed delivery and redelivers it, again and again, with its original webhook-id", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const { id, secret } = await register(client, `${HOOK}/down`);
    const { delivered, state } = hooked(h.now());
    const settle = await watchDeliveries(client);
    await posted(client, { ...post, kind: "question", session_id: "session-7" });
    const answered = await client.request("POST", "/v2/inbox", { ...post, reply_to: 1 });
    expect(answered.status).toBe(201);
    await settle();
    const deliveries = `/v2/webhooks/${id}/deliveries`;
    const [failed] = ((await (await client.request("GET", deliveries)).json()) as { deliveries: WebhookDelivery[] })
      .deliveries;
    expect(failed).toMatchObject({ status: "failed", responseCode: null });
    const thread = (await (await client.request("GET", "/v2/inbox/1")).json()) as { replies: InboxMessage[] };
    expect(thread.replies.map((reply) => reply.id)).toEqual([2]);

    state.down = false;
    h.tick(60_000);
    vi.setSystemTime(h.now());
    const redeliver = `${deliveries}/${failed?.id}/redeliver`;
    const resent = await client.request("POST", redeliver);
    expect(await resent.json()).toEqual({ ...failed, status: "delivered", responseCode: 204, attemptedAt: h.now() });
    const [first, again] = delivered;
    expect(again?.headers["webhook-id"]).toBe(failed?.id);
    expect(again?.body).toBe(first?.body);
    expect(new StandardWebhook(secret).verify(again?.body ?? "", again?.headers ?? {})).toBeTruthy();
    const twice = await client.request("POST", redeliver);
    expect(await twice.json()).toEqual({ ...failed, status: "delivered", responseCode: 204, attemptedAt: h.now() });
    expect(delivered.map(({ headers }) => headers["webhook-id"])).toEqual([failed?.id, failed?.id, failed?.id]);
    expect((await client.request("POST", `${deliveries}/msg_missing/redeliver`)).status).toBe(404);
    expect((await (await h.user("bob")).request("POST", redeliver)).status).toBe(404);
    expect((await client.request("DELETE", `/v2/webhooks/${id}`)).status).toBe(204);
    expect((await client.request("POST", redeliver)).status).toBe(404);
  });

  it("leaves no delivery row when its webhook is deleted before the receiver settles", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const { id } = await register(client);
    const { state, delivered } = hooked(h.now());
    const settle = await watchDeliveries(client);
    const question = await posted(client, { ...post, kind: "question", session_id: "session-7" });
    await posted(client, { ...post, reply_to: question.id });
    await settle();

    const started = deferred();
    const receiver = deferred();
    state.beforeResponse = () => {
      started.resolve();
      return receiver.promise;
    };
    const deliveryId = delivered[0]?.headers["webhook-id"];
    const redelivery = client
      .request("POST", `/v2/webhooks/${id}/deliveries/${deliveryId}/redeliver`)
      .then(async (response) => ({ status: response.status, body: await response.json() }));
    await started.promise;
    const removed = await client.request("DELETE", `/v2/webhooks/${id}`);
    receiver.resolve();

    expect(removed.status).toBe(204);
    expect(await redelivery).toEqual({ status: 404, body: { error: "no such webhook" } });
    expect(
      await tenantRows(
        client.userId,
        "SELECT id FROM webhook_deliveries WHERE user_id = ? AND webhook_id = ?",
        client.userId,
        id,
      ),
    ).toEqual([]);
  });

  it("rebuilds a purged delivery only for a webhook subscribed when the event occurred", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const { id } = await register(client, `${HOOK}/down`);
    const unsubscribed = await register(client, HOOK, ["item.created"]);
    const { delivered, state } = hooked(h.now());
    const settle = await watchDeliveries(client);
    await posted(client, { ...post, kind: "question", session_id: "session-7" });
    await posted(client, { ...post, reply_to: 1 });
    await settle();
    const [first] = delivered;
    const deliveryId = first?.headers["webhook-id"];
    const deliveries = `/v2/webhooks/${id}/deliveries`;
    expect(deliveryId).toBeDefined();

    h.tick(INBOX_RETENTION_MS);
    vi.setSystemTime(h.now());
    const later = await register(client);
    expect(await (await client.request("GET", deliveries)).json()).toEqual({ deliveries: [] });

    state.down = false;
    const retried = await client.request("POST", `${deliveries}/${deliveryId}/redeliver`);
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ id: deliveryId, status: "delivered" });
    expect(delivered[1]?.headers["webhook-id"]).toBe(deliveryId);
    expect(delivered[1]?.body).toBe(first?.body);

    for (const webhookId of [unsubscribed.id, later.id]) {
      const otherId = deliveryId?.replace(id, webhookId);
      expect((await client.request("POST", `/v2/webhooks/${webhookId}/deliveries/${otherId}/redeliver`)).status).toBe(
        404,
      );
    }
    const noncanonical = deliveryId?.replace(`msg_${id}_`, `msg_${id}_0`);
    expect((await client.request("POST", `${deliveries}/${noncanonical}/redeliver`)).status).toBe(404);
    expect(delivered).toHaveLength(2);
  });
});

describe("/openapi.json", () => {
  it("serves an OpenAPI 3.1 event catalog whose webhooks map and x-cde-webhooks a client follows", async () => {
    const h = await harness();
    const served = await h.send("/openapi.json");
    expect(served.status).toBe(200);
    expect(served.headers.get("access-control-allow-origin")).toBe("*");
    const document = (await served.json()) as {
      openapi: string;
      webhooks: Record<string, { post: { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }>;
      "x-cde-webhooks": { register: string; deregister: string };
      paths: Record<string, Record<string, { operationId: string }>>;
      components: {
        schemas: Record<string, { enum?: string[]; required: string[]; properties: Record<string, { $ref?: string }> }>;
      };
    };
    expect(document.openapi).toBe("3.1.0");
    const events = document.components.schemas.WorkEventBellType?.enum ?? [];
    expect(events).toHaveLength(17);
    expect(Object.keys(document.webhooks).sort()).toEqual(
      [...events, "answer.posted", "comment.posted", "comment.replied"].sort(),
    );
    for (const event of ["comment.posted", "comment.replied"]) {
      expect(document.webhooks[event]?.post.requestBody.content["application/json"]?.schema.$ref).toBe(
        "#/components/schemas/ArtifactCommented",
      );
    }
    for (const event of events) {
      expect(document.webhooks[event]?.post.requestBody.content["application/json"]?.schema.$ref).toBe(
        "#/components/schemas/WorkEventBell",
      );
    }
    const ref = document.webhooks["answer.posted"]?.post.requestBody.content["application/json"]?.schema.$ref ?? "";
    const schemaOf = (pointer: string) => document.components.schemas[pointer.split("/").at(-1) ?? ""];
    const payload = schemaOf(ref);
    expect(payload?.required).toEqual(expect.arrayContaining(["type", "timestamp", "data"]));
    expect(schemaOf(payload?.properties.data?.$ref ?? "")?.required).toContain("sessionId");
    expect(document.paths["/v2/webhooks"]?.post?.operationId).toBe(document["x-cde-webhooks"].register);
    expect(document.paths["/v2/webhooks/{id}"]?.delete?.operationId).toBe(document["x-cde-webhooks"].deregister);
  });
});
