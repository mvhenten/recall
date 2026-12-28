import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { ok } from "node:assert/strict";
import { Webhook as StandardWebhook } from "standardwebhooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrateDurableObject } from "../src/durable-migrate";
import { TENANT_MIGRATIONS } from "../src/tenant-migrations";
import { newWebhookSecret, WEBHOOK_DELIVERY_RETENTION_MS, type Webhook, type WebhookDelivery } from "../src/webhooks";
import type { components } from "../typespec/generated/paths";
import { type Client, harness, tenantRows } from "./harness";

const text = "Postgres or SQLite for the cache?";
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

const itemQuestions = async (client: Client) => {
  const created = await client.request("POST", "/v2/work/items", {
    item: { kind: "Epic", title: "Cache database", endCondition: "Database selected" },
    assignee: { kind: "You" },
  });
  expect(created.status).toBe(201);
  const { itemId }: components["schemas"]["Item"] = await created.json();
  const path = `/v2/work/items/${itemId}/questions`;
  return {
    itemId,
    ask: async (input: Partial<components["schemas"]["AskInput"]> = {}) => {
      const response = await client.request("POST", path, { text, ...input });
      expect(response.status).toBe(201);
      const question: components["schemas"]["ItemQuestion"] = await response.json();
      return question.questionId;
    },
    answer: async (questionId: number) => {
      const response = await client.request("PUT", `${path}/${questionId}/answer`, { text: "SQLite" });
      expect(response.status).toBe(200);
      const { answer }: components["schemas"]["ItemQuestion"] = await response.json();
      ok(answer);
      return answer;
    },
  };
};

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
    const { ask, answer, itemId } = await itemQuestions(client);
    await answer(await ask());
    const target = { kind: "Session", sessionId: "session-7" } as const;
    const second = await ask({ target });
    const third = await ask({ target });
    const hook = await register(client, HOOK, ["question.asked"]);

    const path = `/v2/webhooks/${hook.id}/events?after=2`;
    const response = await client.request("GET", path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      events: [
        [4, second],
        [5, third],
      ].map(([seq, id]) => ({
        seq,
        type: "question.asked",
        actor: { kind: "you", id: "" },
        items: [itemId],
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

const realSetTimeout = globalThis.setTimeout;

// Settles the deliveries started so far, moving the faked clock past each retry's wait. The waits
// fire inside the object, because the retry after each one does that object's I/O.
const watchDeliveries = (client: Client) => {
  const tenant = env.TENANT.get(env.TENANT.idFromName(client.userId));
  return runInDurableObject(tenant, (_tenant, ctx) => {
    const waitUntil = vi.spyOn(ctx, "waitUntil");
    return async () => {
      const promises = waitUntil.mock.calls.map(([promise]) => promise);
      waitUntil.mockClear();
      let settled = false;
      const all = Promise.all(promises).finally(() => {
        settled = true;
      });
      while (!settled) {
        await runInDurableObject(tenant, () => vi.advanceTimersToNextTimerAsync());
        await new Promise((resolve) => realSetTimeout(resolve, 1));
      }
      await all;
    };
  });
};

describe("an answer.posted delivery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Every outbound request to a hook lands here, and a hook whose URL ends in /down refuses while
  // `down` holds; anything else answers the next of `statuses`, then 204, or goes out as it would
  // have. The clock is the harness's, which the reference verifier holds a delivery's timestamp to.
  const hooked = (now: number) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(now);
    const delivered: Delivered[] = [];
    const state: { down: boolean; statuses: number[]; beforeResponse?: () => Promise<void> } = {
      down: true,
      statuses: [],
    };
    const real = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.startsWith("https://hooks.example.com/")) return real(input, init);
      delivered.push({ url: request.url, headers: Object.fromEntries(request.headers), body: await request.text() });
      await state.beforeResponse?.();
      if (request.url.endsWith("/down") && state.down) throw new Error("connection refused");
      return new Response(null, { status: state.statuses.shift() ?? 204 });
    });
    return { delivered, state };
  };

  it("migrates the old tenant and replays only the surviving answer deliveries", async () => {
    const h = await harness();
    const userId = "retire-inbox";
    const email = await h.invite("retire-inbox@example.com", userId);
    const client = h.clientWithToken(await h.login(email), userId);
    const secret = newWebhookSecret();
    const tenant = env.TENANT.get(env.TENANT.idFromName(userId));
    await runInDurableObject(tenant, async (_instance, { storage }) => {
      // Re-create the legacy schema in this test's tenant, then upgrade through the registered list.
      await storage.deleteAll();
      const cutover = TENANT_MIGRATIONS.findIndex(({ name }) => name === "0019_retire_inbox");
      expect(cutover).toBeGreaterThanOrEqual(0);
      migrateDurableObject(storage, TENANT_MIGRATIONS.slice(0, cutover));
      const read = (query: string) => storage.sql.exec(query).toArray();
      storage.sql.exec(
        `
        INSERT INTO inbox_messages
          (user_id, id, kind, about_item_id, answer_id, withdrawn_at, reply_to,
           sender, subject, body, created_at, expires_at)
        VALUES
          ('retire-inbox', 1, 'question', 'item', 0, 0, NULL, 'Asker', 'Work', 'Open?', 1, 100),
          ('retire-inbox', 2, 'question', 'item', 3, 0, NULL, 'Asker', 'Work', 'Answered?', 1, 100),
          ('retire-inbox', 3, 'message', '', 0, 0, 2, 'You', 'Work', 'Answer', 1, 100),
          ('retire-inbox', 4, 'message', '', 0, 0, 2, 'You', 'Work', 'Ordinary reply', 1, 100),
          ('retire-inbox', 5, 'question', 'item', 0, 2, NULL, 'Asker', 'Work', 'Withdrawn?', 1, 100),
          ('retire-inbox', 6, 'question', '', 7, 0, NULL, 'Asker', 'Work', 'No item?', 1, 100),
          ('retire-inbox', 7, 'message', '', 0, 0, 6, 'You', 'Work', 'Answer without item', 1, 100),
          ('retire-inbox', 8, 'message', '', 0, 0, NULL, 'Asker', 'Work', 'Plain message', 1, 100),
          ('other', 4, 'question', 'item', 0, 0, NULL, 'Asker', 'Work', 'Other open?', 1, 100);

        INSERT INTO inbox_counters (user_id, high_water) VALUES ('retire-inbox', 8), ('other', 4);
        INSERT INTO work_change_seq (user_id, seq) VALUES ('retire-inbox', 12), ('other', 8);

        WITH seed(user_id, seq, type, data) AS (VALUES
          ('retire-inbox', 2, 'answer.posted', '{"sessionId":"asker","questionId":2,"answerId":3}'),
          ('retire-inbox', 4, 'answer.posted', '{"sessionId":"asker","questionId":2,"answerId":4}'),
          ('retire-inbox', 6, 'answer.posted', '{"sessionId":"asker","questionId":6,"answerId":7}'),
          ('retire-inbox', 7, 'reply.posted', '{"seq":7}'),
          ('retire-inbox', 8, 'thread.archived', '{"seq":8}'),
          ('retire-inbox', 9, 'question.asked', '{"seq":9}'),
          ('retire-inbox', 12, 'thread.deleted', '{"seq":12}'),
          ('other', 7, 'question.asked', '{"seq":7}'),
          ('other', 8, 'answer.posted', '{"sessionId":"asker","questionId":2,"answerId":3}')
        )
        INSERT INTO work_events
          (user_id, seq, type, data, actor_kind, actor_id, items, threads, sessions, created_at)
        SELECT user_id, seq, type, json(data), 'you', '', '[]', '[]', '[]', 1
        FROM seed;

        `,
      );
      storage.sql.exec(
        `INSERT INTO webhooks (user_id, id, events, url, secret, created_at) VALUES
          ('retire-inbox', 'mixed', '["answer.posted","reply.posted"]', ?, ?, 1),
          ('retire-inbox', 'emptied', '["thread.deleted"]', 'https://example.com', 'secret', 1),
          ('other', 'emptied', '["question.asked"]', 'https://example.com', 'secret', 1)`,
        HOOK,
        secret,
      );
      storage.sql.exec(`
        INSERT INTO webhook_deliveries
          (user_id, id, webhook_id, event, body, status, response_code, created_at, attempted_at)
        SELECT user_id, 'msg_' || webhook_id || '_' || seq, webhook_id, type,
          json_object('type', type, 'timestamp', '1970-01-01T00:00:00.001Z', 'data', json(data)),
          'delivered', 200, 1, 1
        FROM (
          SELECT user_id, seq, type, data, 'mixed' AS webhook_id
          FROM work_events WHERE user_id = 'retire-inbox' AND seq IN (2, 4, 6, 7, 8)
          UNION ALL
          SELECT user_id, seq, type, data, 'emptied'
          FROM work_events WHERE (user_id = 'retire-inbox' AND seq IN (2, 12)) OR (user_id = 'other' AND seq = 7)
        );
      `);

      const workSequence = read("SELECT * FROM work_change_seq ORDER BY user_id");
      const inboxCounters = read("SELECT * FROM inbox_counters ORDER BY user_id");
      const keptDeliveries = read(
        "SELECT * FROM webhook_deliveries WHERE id IN ('msg_mixed_2', 'msg_emptied_7') ORDER BY id",
      );
      const columns = () =>
        storage.sql
          .exec<{ name: string }>("SELECT name FROM pragma_table_info('inbox_messages') ORDER BY cid")
          .toArray();
      const keptColumns = columns().filter(
        ({ name }) => !["sender", "subject", "link", "read_at", "expires_at"].includes(name),
      );

      migrateDurableObject(storage, TENANT_MIGRATIONS);

      expect(read("SELECT user_id, id, answer_id, body FROM inbox_messages ORDER BY user_id, id")).toEqual([
        { user_id: "other", id: 4, answer_id: 0, body: "Other open?" },
        { user_id: "retire-inbox", id: 1, answer_id: 0, body: "Open?" },
        { user_id: "retire-inbox", id: 2, answer_id: 3, body: "Answered?" },
        { user_id: "retire-inbox", id: 3, answer_id: 0, body: "Answer" },
      ]);
      expect(read("SELECT user_id, seq, type FROM work_events ORDER BY user_id, seq")).toEqual([
        { user_id: "other", seq: 7, type: "question.asked" },
        { user_id: "retire-inbox", seq: 2, type: "answer.posted" },
        { user_id: "retire-inbox", seq: 9, type: "question.asked" },
      ]);
      expect(read("SELECT user_id, id, events FROM webhooks ORDER BY user_id, id")).toEqual([
        { user_id: "other", id: "emptied", events: '["question.asked"]' },
        { user_id: "retire-inbox", id: "mixed", events: '["answer.posted"]' },
      ]);
      expect(read("SELECT * FROM webhook_deliveries ORDER BY id")).toEqual(keptDeliveries);
      expect(read("SELECT * FROM work_change_seq ORDER BY user_id")).toEqual(workSequence);
      expect(read("SELECT * FROM inbox_counters ORDER BY user_id")).toEqual(inboxCounters);
      expect(columns()).toEqual(keptColumns);
      expect(
        read("SELECT name FROM sqlite_master WHERE name IN ('inbox_thread_reads', 'inbox_thread_archives')"),
      ).toEqual([]);
    });

    const { delivered } = hooked(h.now());
    const settle = await watchDeliveries(client);
    const { ask, answer } = await itemQuestions(client);
    const sessionId = "asking-session";
    const questionId = await ask({ sessionId });
    const { answerId, at } = await answer(questionId);
    expect([questionId, answerId]).toEqual([9, 10]);
    await settle();

    const [first] = delivered;
    ok(first);
    const deliveryId = first.headers["webhook-id"];
    expect(deliveryId).toBe("msg_mixed_15");
    const payload = {
      type: "answer.posted",
      timestamp: new Date(at).toISOString(),
      data: { sessionId, questionId, answerId },
    };
    expect(new StandardWebhook(secret).verify(first.body, first.headers)).toEqual(payload);
    const deliveries = "/v2/webhooks/mixed/deliveries";
    const redelivery = await client.request("POST", `${deliveries}/${deliveryId}/redeliver`);
    expect(redelivery.status).toBe(200);
    const [, replayed] = delivered;
    ok(replayed);
    expect(replayed.body).toBe(first.body);
    expect(replayed.headers["webhook-id"]).toBe(deliveryId);
    expect(new StandardWebhook(secret).verify(replayed.body, replayed.headers)).toEqual(payload);
    expect((await client.request("POST", `${deliveries}/msg_mixed_4/redeliver`)).status).toBe(404);
    expect(delivered).toHaveLength(2);
  });

  it("signs one Standard Webhooks delivery per webhook, only when a question is answered", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const hooks = [await register(client, HOOK), await register(client, `${HOOK}/second`)];
    const receiver = deferred();
    const { delivered, state } = hooked(h.now());
    state.beforeResponse = () => receiver.promise;
    const settle = await watchDeliveries(client);
    const { ask, answer } = await itemQuestions(client);
    const questionId = await ask({ sessionId: "session-7" });
    expect(delivered).toEqual([]);
    const answered = await answer(questionId);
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
        timestamp: new Date(answered.at).toISOString(),
        data: { sessionId: "session-7", questionId, answerId: answered.answerId },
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
    const { ask, answer } = await itemQuestions(client);
    await answer(await ask({ sessionId: "session-7" }));
    await settle();
    const deliveries = `/v2/webhooks/${id}/deliveries`;
    const [failed] = ((await (await client.request("GET", deliveries)).json()) as { deliveries: WebhookDelivery[] })
      .deliveries;
    expect(failed).toMatchObject({ status: "failed", responseCode: null });
    expect(delivered).toHaveLength(11);
    state.down = false;
    h.tick(60_000);
    vi.setSystemTime(h.now());
    const redeliver = `${deliveries}/${failed?.id}/redeliver`;
    const resent = await client.request("POST", redeliver);
    expect(await resent.json()).toEqual({ ...failed, status: "delivered", responseCode: 204, attemptedAt: h.now() });
    const [first] = delivered;
    const again = delivered.at(-1);
    expect(again?.headers["webhook-id"]).toBe(failed?.id);
    expect(again?.body).toBe(first?.body);
    expect(new StandardWebhook(secret).verify(again?.body ?? "", again?.headers ?? {})).toBeTruthy();
    const twice = await client.request("POST", redeliver);
    expect(await twice.json()).toEqual({ ...failed, status: "delivered", responseCode: 204, attemptedAt: h.now() });
    expect(delivered.map(({ headers }) => headers["webhook-id"])).toEqual(Array(13).fill(failed?.id));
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
    const { ask, answer } = await itemQuestions(client);
    await answer(await ask({ sessionId: "session-7" }));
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
    const { ask, answer } = await itemQuestions(client);
    const { id } = await register(client, `${HOOK}/down`);
    const unsubscribed = await register(client, HOOK, ["item.created"]);
    const { delivered, state } = hooked(h.now());
    const settle = await watchDeliveries(client);
    await answer(await ask({ sessionId: "session-7" }));
    await settle();
    const [first] = delivered;
    const deliveryId = first?.headers["webhook-id"];
    const deliveries = `/v2/webhooks/${id}/deliveries`;
    expect(deliveryId).toBeDefined();

    h.tick(WEBHOOK_DELIVERY_RETENTION_MS);
    vi.setSystemTime(h.now());
    const later = await register(client);
    expect(await (await client.request("GET", deliveries)).json()).toEqual({ deliveries: [] });

    state.down = false;
    const retried = await client.request("POST", `${deliveries}/${deliveryId}/redeliver`);
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ id: deliveryId, status: "delivered" });
    expect(delivered.at(-1)?.headers["webhook-id"]).toBe(deliveryId);
    expect(delivered.at(-1)?.body).toBe(first?.body);

    for (const webhookId of [unsubscribed.id, later.id]) {
      const otherId = deliveryId?.replace(id, webhookId);
      expect((await client.request("POST", `/v2/webhooks/${webhookId}/deliveries/${otherId}/redeliver`)).status).toBe(
        404,
      );
    }
    const noncanonical = deliveryId?.replace(`msg_${id}_`, `msg_${id}_0`);
    expect((await client.request("POST", `${deliveries}/${noncanonical}/redeliver`)).status).toBe(404);
    expect(delivered).toHaveLength(12);
  });

  it("retries a delivery that got no 2xx under the same webhook-id until it is delivered", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const { id, secret } = await register(client);
    const { delivered, state } = hooked(h.now());
    state.statuses = [500];
    const settle = await watchDeliveries(client);
    const { ask, answer } = await itemQuestions(client);
    await answer(await ask({ sessionId: "session-7" }));
    await settle();
    const [first, retry] = delivered;
    expect(delivered).toHaveLength(2);
    expect(retry?.headers["webhook-id"]).toBe(first?.headers["webhook-id"]);
    expect(retry?.body).toBe(first?.body);
    expect(Number(retry?.headers["webhook-timestamp"])).toBe(Number(first?.headers["webhook-timestamp"]) + 1);
    expect(new StandardWebhook(secret).verify(retry?.body ?? "", retry?.headers ?? {})).toBeTruthy();
    const { deliveries } = (await (await client.request("GET", `/v2/webhooks/${id}/deliveries`)).json()) as {
      deliveries: WebhookDelivery[];
    };
    expect(deliveries).toMatchObject([{ id: first?.headers["webhook-id"], status: "delivered", responseCode: 204 }]);
  });

  it("does not retry a delivery that a redelivery delivered during the wait", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const { id } = await register(client);
    const { delivered, state } = hooked(h.now());
    state.statuses = [500];
    const settle = await watchDeliveries(client);
    const { ask, answer } = await itemQuestions(client);
    await answer(await ask({ sessionId: "session-7" }));
    const path = `/v2/webhooks/${id}/deliveries`;
    const logged = async () =>
      ((await (await client.request("GET", path)).json()) as { deliveries: WebhookDelivery[] }).deliveries;
    while ((await logged())[0]?.status !== "failed") await new Promise((resolve) => realSetTimeout(resolve, 1));

    const redelivery = await client.request("POST", `${path}/${delivered[0]?.headers["webhook-id"]}/redeliver`);
    expect(await redelivery.json()).toMatchObject({ status: "delivered" });
    await settle();
    expect(delivered).toHaveLength(2);
    expect(await logged()).toMatchObject([{ status: "delivered", responseCode: 204 }]);
  });

  it("keeps a redelivery's success when an attempt already in flight fails after it", async () => {
    const h = await harness();
    const client = await h.user("owner");
    const { id } = await register(client);
    const { delivered, state } = hooked(h.now());
    state.statuses = [204, 500];
    const started = deferred();
    const receiver = deferred();
    state.beforeResponse = () => {
      started.resolve();
      return receiver.promise;
    };
    const settle = await watchDeliveries(client);
    const { ask, answer } = await itemQuestions(client);
    await answer(await ask({ sessionId: "session-7" }));
    await started.promise;
    state.beforeResponse = undefined;

    const path = `/v2/webhooks/${id}/deliveries`;
    const redelivery = await client.request("POST", `${path}/${delivered[0]?.headers["webhook-id"]}/redeliver`);
    expect(await redelivery.json()).toMatchObject({ status: "delivered" });
    receiver.resolve();
    await settle();
    expect(delivered).toHaveLength(2);
    expect(await (await client.request("GET", path)).json()).toMatchObject({
      deliveries: [{ status: "delivered", responseCode: 204 }],
    });
  });
});

describe("/openapi.json", () => {
  it("serves an OpenAPI 3.1 event catalog whose webhooks map and x-webhook-subscription a client follows", async () => {
    const h = await harness();
    const served = await h.send("/openapi.json");
    expect(served.status).toBe(200);
    expect(served.headers.get("access-control-allow-origin")).toBe("*");
    const document = (await served.json()) as {
      openapi: string;
      webhooks: Record<string, { post: { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }>;
      "x-webhook-subscription": { create: string; delete: string };
      "x-cde-webhooks": { register: string; deregister: string };
      paths: Record<string, Record<string, { operationId: string }>>;
      components: {
        schemas: Record<string, { enum?: string[]; required: string[]; properties: Record<string, { $ref?: string }> }>;
      };
    };
    expect(document.openapi).toBe("3.1.0");
    expect(Object.keys(document.paths).filter((path) => path.includes("/inbox"))).toEqual([]);
    const events = document.components.schemas.WorkEventBellType?.enum ?? [];
    expect(events).toHaveLength(14);
    for (const removed of ["reply.posted", "thread.archived", "thread.deleted"]) {
      expect(events).not.toContain(removed);
      expect(Object.keys(document.webhooks)).not.toContain(removed);
    }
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
    expect(document.paths["/v2/webhooks"]?.post?.operationId).toBe(document["x-webhook-subscription"].create);
    expect(document.paths["/v2/webhooks/{id}"]?.delete?.operationId).toBe(document["x-webhook-subscription"].delete);
    expect(document.paths["/v2/webhooks"]?.post?.operationId).toBe(document["x-cde-webhooks"].register);
    expect(document.paths["/v2/webhooks/{id}"]?.delete?.operationId).toBe(document["x-cde-webhooks"].deregister);
  });
});
