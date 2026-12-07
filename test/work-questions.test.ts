import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { ok } from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { tenantStoreOf } from "../src/db";
import { INBOX_CAPACITY, INBOX_RETENTION_MS } from "../src/inbox";
import { purgeInbox } from "../src/store";
import type { components } from "../typespec/generated/paths";
import { type Client, harness, ORIGIN, tenantRows } from "./harness";

type ItemQuestion = components["schemas"]["ItemQuestion"];

const createItem = async (
  client: Client,
  item: components["schemas"]["CreateItemRequest"]["item"] = {
    kind: "Epic",
    title: "Release",
    endCondition: "The release is published",
  },
): Promise<string> => {
  const response = await client.request("POST", "/v2/work/items", {
    item,
    assignment: { kind: "Owner", owner: { kind: "You" } },
  });
  expect(response.status).toBe(201);
  const saved: components["schemas"]["Item"] = await response.json();
  return saved.itemId;
};

const askQuestion = async (
  client: Client,
  itemId: string,
  input: components["schemas"]["AskInput"],
): Promise<ItemQuestion> => {
  const response = await client.request("POST", `/v2/work/items/${itemId}/questions`, input);
  expect(response.status).toBe(201);
  return response.json();
};

const workRequests = async (mount: "/v2" | "/api/v2", use: string) => {
  const h = await harness();
  const userId = `${use}-${mount === "/v2" ? "device" : "dashboard"}`;
  const email = await h.invite(`${userId}@example.com`, userId);
  const client = h.clientWithToken(await h.login(email), userId);
  let request: Client["request"] = (method, path, body) => client.request(method, `/v2${path}`, body);
  if (mount === "/api/v2") {
    const assertion = await h.assertionFor(email);
    const page = await h.send("/board", { headers: { "cf-access-jwt-assertion": assertion } });
    expect(page.status).toBe(200);
    const token = /<meta name="recall-csrf" content="([^"]+)">/.exec(await page.text())?.[1];
    expect(token).toBeTruthy();
    const headers = {
      origin: ORIGIN,
      "cf-access-jwt-assertion": assertion,
      cookie: page.headers.get("set-cookie")?.split(";")[0] ?? "",
      "x-recall-csrf": token ?? "",
      "content-type": "application/json",
    };
    request = (method, path, body) =>
      h.send(`/api/v2${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }
  return { h, userId, client, request };
};

const mounts = ["/v2", "/api/v2"] as const;

describe("retired inbox routes", () => {
  it.each(mounts)("returns 404 for every former inbox operation under %s", async (mount) => {
    const { request } = await workRequests(mount, "retired-inbox");
    const operations = [
      ["GET", "/inbox"],
      ["POST", "/inbox"],
      ["GET", "/inbox/threads"],
      ["GET", "/inbox/1"],
      ["POST", "/inbox/read"],
      ["POST", "/inbox/1/read"],
      ["POST", "/inbox/archive"],
      ["POST", "/inbox/delete"],
      ["POST", "/inbox/1/withdraw"],
      ["PUT", "/inbox/1/decision"],
    ] as const;
    for (const [method, path] of operations) {
      expect((await request(method, path, method === "GET" ? undefined : {})).status, `${method} ${path}`).toBe(404);
    }
  });
});

describe("item questions", () => {
  it.each(mounts)("asks under %s and records the owner's waiting question", async (mount) => {
    const { h, userId, client, request } = await workRequests(mount, "ask");
    const itemId = await createItem(client);
    const ask = (id: string, input: unknown) => request("POST", `/work/items/${id}/questions`, input);

    const text = "Which release should we publish?";
    const options = ["Stable", "Beta"];
    const sessionId = "release-session";
    const response = await ask(itemId, {
      text,
      options,
      sessionId,
      ...(mount === "/api/v2" ? { target: { kind: "ItemOwner" } } : {}),
    });
    expect(response.status).toBe(201);
    const question: ItemQuestion = await response.json();
    expect(question).toEqual({
      questionId: 1,
      askedAt: h.now(),
      asker: { kind: "You" },
      target: { kind: "You" },
      sessionId,
      text,
      options,
      answer: null,
    });
    expect(
      await tenantRows(
        userId,
        "SELECT items, threads FROM work_events WHERE user_id = ? AND type = 'question.asked'",
        userId,
      ),
    ).toEqual([{ items: JSON.stringify([itemId]), threads: JSON.stringify([question.questionId]) }]);

    h.tick(60 * 60 * 1000);
    const path = `/v2/work/items/${itemId}`;
    const detail = await client.request("GET", path);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      openQuestions: 1,
      stall: {
        reason: "WaitingOnQuestion",
        since: new Date(question.askedAt).toISOString(),
        questionId: question.questionId,
      },
    });
    expect((await ask("itm_00000000000000000000000000000000", { text })).status).toBe(404);
    expect(
      (await client.request("POST", `${path}/transitions`, { to: "DoneDropped", reason: "Cancelled" })).status,
    ).toBe(200);
    expect((await ask(itemId, { text })).status).toBe(409);
  });

  describe.each(mounts)("answering on the item under %s", (mount) => {
    it.each([
      {
        target: { kind: "You" },
        sessionId: "release-session",
        eventType: "answer.posted",
        eventData: { sessionId: "release-session", questionId: 1, answerId: 2 },
      },
      {
        target: { kind: "You" },
        sessionId: undefined,
        eventType: "item.decided",
        eventData: { seq: 4 },
      },
      {
        target: { kind: "Session", sessionId: "reviewer" },
        sessionId: "release-session",
        eventType: "answer.posted",
        eventData: { sessionId: "release-session", questionId: 1, answerId: 2 },
      },
      {
        target: { kind: "Session", sessionId: "reviewer" },
        sessionId: undefined,
        eventType: "item.decided",
        eventData: { seq: 4 },
      },
    ] as const)(
      "answers $target.kind and records $eventType once",
      async ({ target, sessionId, eventType, eventData }) => {
        const fixture = `answer-${target.kind.toLowerCase()}-${eventType.replace(".", "-")}`;
        const { h, userId, client, request } = await workRequests(mount, fixture);
        const itemId = await createItem(client);
        const otherItemId = await createItem(client);
        const question = await askQuestion(client, itemId, { text: "Publish the release?", target, sessionId });
        const { questionId } = question;
        const path = `/work/items/${itemId}/questions/${questionId}/answer`;
        const text = "Publish it";
        const malformed = await request("PUT", `/work/items/${itemId}/questions/${questionId}e0/answer`, { text });
        expect(malformed.status).toBe(mount === "/v2" ? 400 : 404);
        const response = await request("PUT", path, { text });
        expect(response.status).toBe(200);
        const answered: ItemQuestion = await response.json();
        expect(answered).toEqual({ ...question, answer: { answerId: 2, text, by: { kind: "You" }, at: h.now() } });
        h.tick(1);
        const repeated = await request("PUT", path, { text });
        expect(repeated.status).toBe(200);
        expect(await repeated.json()).toEqual(answered);
        const conflict = await request("PUT", path, { text: "Do something else" });
        expect(conflict.status).toBe(409);
        expect(await conflict.json()).toEqual({ error: "already answered by You: Publish it" });

        const wrongPath = `/work/items/${otherItemId}/questions/${questionId}`;
        expect((await request("PUT", `${wrongPath}/answer`, { text })).status).toBe(404);
        expect((await request("POST", `${wrongPath}/withdraw`)).status).toBe(404);

        expect(
          await tenantRows(
            userId,
            "SELECT question_id, answer_id, text FROM work_decisions WHERE user_id = ? AND item_id = ?",
            userId,
            itemId,
          ),
        ).toEqual(target.kind === "You" ? [{ question_id: 1, answer_id: 2, text }] : []);
        expect(
          await tenantRows(
            userId,
            "SELECT text FROM work_timeline WHERE user_id = ? AND item_id = ? AND entry = 'Note' AND kind = 'Decision'",
            userId,
            itemId,
          ),
        ).toEqual(target.kind === "You" ? [{ text }] : []);
        const events = await tenantRows<{ type: string; items: string; threads: string; data: string }>(
          userId,
          "SELECT type, items, threads, data FROM work_events WHERE user_id = ? AND type IN ('answer.posted', 'item.decided', 'reply.posted')",
          userId,
        );
        expect(
          events.map(({ type, items, threads, data }) => ({
            type,
            items: JSON.parse(items),
            threads: JSON.parse(threads),
            data: JSON.parse(data),
          })),
        ).toEqual([{ type: eventType, items: [itemId], threads: [1], data: eventData }]);
      },
    );
  });

  it.each(mounts)("withdraws only on the owning item under %s and clears its stall", async (mount) => {
    const { h, userId, client, request } = await workRequests(mount, "withdraw");
    const itemId = await createItem(client);
    const otherItemId = await createItem(client);
    const { questionId } = await askQuestion(client, itemId, { text: "Publish the release?" });
    h.tick(1);
    const item = `/work/items/${itemId}`;
    expect((await request("PATCH", item, { kind: "Epic", itemVersion: 1, title: "Publish the release" })).status).toBe(
      200,
    );
    h.tick(60 * 60 * 1000 - 1);
    const wrongPath = `/work/items/${otherItemId}/questions/${questionId}`;
    expect((await request("PUT", `${wrongPath}/answer`, { text: "Publish it" })).status).toBe(404);
    expect((await request("POST", `${wrongPath}/withdraw`)).status).toBe(404);
    expect(await (await request("GET", item)).json()).toMatchObject({
      stall: { reason: "WaitingOnQuestion", questionId },
    });

    const question = `${item}/questions/${questionId}`;
    expect((await request("POST", `${question}/withdraw`)).status).toBe(204);
    expect((await request("PUT", `${question}/answer`, { text: "Publish it" })).status).toBe(409);
    const detail: components["schemas"]["ItemDetail"] = await (await request("GET", item)).json();
    expect(detail.openQuestions).toBe(0);
    expect(detail.stall).toEqual({ reason: "None" });
    expect(
      await tenantRows(
        userId,
        "SELECT items, threads FROM work_events WHERE user_id = ? AND type = 'thread.withdrawn'",
        userId,
      ),
    ).toEqual([{ items: JSON.stringify([itemId]), threads: JSON.stringify([questionId]) }]);
  });

  it("browses 100 questions in order and reads exact questions beyond the list", async () => {
    const h = await harness();
    const userId = "read-item-questions";
    const email = await h.invite("read-item-questions@example.com", userId);
    const client = h.clientWithToken(await h.login(email), userId);
    const itemId = await createItem(client);
    const otherItemId = await createItem(client);
    const ask = (text: string) => {
      h.tick(1);
      return askQuestion(client, itemId, { text, sessionId: "release-session", options: ["Stable", "Beta"] });
    };
    const answer = async (question: ItemQuestion, text: string, answerer = client) => {
      const response = await answerer.request(
        "PUT",
        `/v2/work/items/${itemId}/questions/${question.questionId}/answer`,
        { text },
      );
      expect(response.status).toBe(200);
      const answered: ItemQuestion = await response.json();
      const { answer } = answered;
      ok(answer);
      expect(answer).toMatchObject({ text, at: h.now() });
      return { ...answered, answer };
    };

    const { clientId, accessToken } = await h.connect(email);
    const oldestAnswered = await answer(await ask("Release candidate?"), "Candidate 1", h.clientWithToken(accessToken));
    const firstOpen = await ask("Who will publish?");
    const withdrawn = await ask("Release tonight?");
    expect(
      (await client.request("POST", `/v2/work/items/${itemId}/questions/${withdrawn.questionId}/withdraw`, {})).status,
    ).toBe(204);
    const secondAnswered = await answer(await ask("Which channel?"), "Stable");
    const secondOpen = await ask("Who will announce?");
    const newestAnswered = await answer(await ask("Which version?"), "Version 2");
    const lastId = newestAnswered.answer.answerId;
    const extraOpenIds = Array.from({ length: 96 }, (_, index) => lastId + index + 1);
    await tenantRows(
      userId,
      `INSERT INTO inbox_messages
       (user_id,id,sender,subject,body,kind,party_kind,about_item_id,created_at,expires_at)
       SELECT ?1,value,'You','Release','Release question','question','you',?2,?3,?4 FROM json_each(?5)`,
      userId,
      itemId,
      h.now(),
      h.now() + INBOX_RETENTION_MS,
      JSON.stringify(extraOpenIds),
    );

    const read = async (id: string, questionId?: number): Promise<ItemQuestion[]> => {
      const query = questionId === undefined ? "" : `?question=${questionId}`;
      const response = await client.request("GET", `/v2/work/items/${id}${query}`);
      expect(response.status).toBe(200);
      const detail: components["schemas"]["ItemDetail"] = await response.json();
      return detail.questions;
    };
    const questions = await read(itemId);
    expect(questions.map(({ questionId }) => questionId)).toEqual([
      firstOpen.questionId,
      secondOpen.questionId,
      ...extraOpenIds,
      newestAnswered.questionId,
      secondAnswered.questionId,
    ]);
    expect(questions.slice(-2)).toEqual([newestAnswered, secondAnswered]);
    expect(oldestAnswered.answer.by).toEqual({ kind: "ChatAgent", clientId, clientName: "a test client" });
    expect(await read(itemId, oldestAnswered.questionId)).toEqual([oldestAnswered]);
    expect(await read(itemId, withdrawn.questionId)).toEqual([withdrawn]);
    expect(await read(otherItemId, oldestAnswered.questionId)).toEqual([]);
  });

  it("previews the oldest local question to You and rolls up descendant counts", async () => {
    const h = await harness();
    const userId = "read-card-questions";
    const email = await h.invite("read-card-questions@example.com", userId);
    const client = h.clientWithToken(await h.login(email), userId);
    const parentItemId = await createItem(client);
    const taskId = await createItem(client, {
      kind: "Task",
      title: "Publish",
      definitionOfDone: "The release is public",
      parentItemId,
    });

    const addressedToSession = await askQuestion(client, taskId, {
      text: "Are the artifacts ready?",
      target: { kind: "Session", sessionId: "build-session" },
    });
    h.tick(1);
    const oldestToYou = await askQuestion(client, taskId, {
      text: "\r\n  \nReady to publish?\r\nThe builds have passed.",
    });
    const longLine = "é".repeat(205);
    const newestToYou = await askQuestion(client, taskId, { text: `${longLine}\nWhat do you think?` });
    h.tick(60 * 60 * 1000);

    const cards = async () => {
      const response = await client.request("GET", "/v2/work/items?questions=true");
      expect(response.status).toBe(200);
      const { items }: components["schemas"]["ItemPage"] = await response.json();
      return new Map(items.map((card) => [card.item.itemId, card]));
    };
    const initial = await cards();
    expect(initial.get(parentItemId)).toMatchObject({ openQuestions: 3, question: null });
    expect(initial.get(taskId)).toMatchObject({
      openQuestions: 3,
      question: { questionId: oldestToYou.questionId, askedAt: oldestToYou.askedAt, text: "Ready to publish?" },
      stall: {
        reason: "WaitingOnQuestion",
        since: new Date(addressedToSession.askedAt).toISOString(),
        questionId: addressedToSession.questionId,
        toYou: false,
      },
    });

    expect(
      (
        await client.request("PUT", `/v2/work/items/${taskId}/questions/${oldestToYou.questionId}/answer`, {
          text: "Publish it",
        })
      ).status,
    ).toBe(200);
    expect((await cards()).get(taskId)?.question).toEqual({
      questionId: newestToYou.questionId,
      askedAt: newestToYou.askedAt,
      text: longLine.slice(0, 200),
    });
  });

  it("keeps an answered item thread through inbox admission and expiry", async () => {
    const h = await harness();
    const userId = "ask-retention";
    const email = await h.invite("ask-retention@example.com", userId);
    const client = h.clientWithToken(await h.login(email), userId);
    const itemId = await createItem(client);
    await tenantRows(
      userId,
      `INSERT INTO inbox_messages (user_id,id,sender,subject,body,created_at,expires_at,read_at)
       SELECT ?1, value, 'sender', 'subject', 'body', ?2, ?3, ?2 FROM json_each(?4)`,
      userId,
      h.now(),
      h.now() + INBOX_RETENTION_MS,
      JSON.stringify(Array.from({ length: INBOX_CAPACITY }, (_, i) => i + 1)),
    );
    await tenantRows(userId, "INSERT INTO inbox_counters (user_id, high_water) VALUES (?, ?)", userId, INBOX_CAPACITY);

    const ask = await client.request("POST", `/v2/work/items/${itemId}/questions`, { text: "Publish the release?" });
    expect(ask.status).toBe(201);
    const { questionId }: ItemQuestion = await ask.json();
    const decide = await client.request("PUT", `/v2/work/items/${itemId}/questions/${questionId}/answer`, {
      text: "Publish it",
    });
    expect(decide.status).toBe(200);
    const { answer }: ItemQuestion = await decide.json();
    ok(answer);
    expect(answer.text).toBe("Publish it");

    const tenant = env.TENANT.get(env.TENANT.idFromName(userId));
    const post = () =>
      tenant.inboxPost(
        { userId, deviceId: "retention-test", name: "test", host: "test", via: { kind: "device" } },
        { sender: "Sender", subject: "Subject", body: "Message" },
        h.now(),
      );
    const overflow = await post();
    if (!overflow.ok) throw new Error(overflow.error);
    const { message } = overflow.value;
    expect(
      await tenantRows(
        userId,
        "SELECT min(id) AS oldest, count(*) AS kept FROM inbox_messages WHERE user_id = ?",
        userId,
      ),
    ).toEqual([{ oldest: 2, kept: INBOX_CAPACITY + 2 }]);

    // At capacity, only the item thread and the newer overflow message are read.
    await tenantRows(
      userId,
      "UPDATE inbox_messages SET read_at = CASE WHEN id >= ? THEN ? ELSE NULL END WHERE user_id = ?",
      questionId,
      h.now(),
      userId,
    );
    expect(await post()).toMatchObject({ ok: true });
    expect(
      await tenantRows(userId, "SELECT id FROM inbox_messages WHERE user_id = ? AND id = ?", userId, message.id),
    ).toEqual([]);

    h.tick(INBOX_RETENTION_MS + 1);
    await runInDurableObject(tenant, (_instance, state) => purgeInbox(tenantStoreOf(state.storage), userId, h.now()));
    expect(await post()).toMatchObject({ ok: true });
    expect(
      await tenantRows(
        userId,
        "SELECT id, answer_id, reply_to, body FROM inbox_messages WHERE user_id = ? AND id IN (?, ?) ORDER BY id",
        userId,
        questionId,
        answer.answerId,
      ),
    ).toEqual([
      { id: questionId, answer_id: answer.answerId, reply_to: null, body: "Publish the release?" },
      { id: answer.answerId, answer_id: 0, reply_to: questionId, body: "Publish it" },
    ]);
  });
});
