import { describe, expect, it } from "vitest";
import { INBOX_CAPACITY, INBOX_RETENTION_MS, type InboxMessage } from "../src/inbox";
import type { components } from "../typespec/generated/paths";
import { type Client, harness, ORIGIN, tenantRows } from "./harness";

type ItemQuestion = components["schemas"]["ItemQuestion"];

const createItem = async (client: Client): Promise<string> => {
  const response = await client.request("POST", "/v2/work/items", {
    item: { kind: "Epic", title: "Release", endCondition: "The release is published" },
    assignment: { kind: "Owner", owner: { kind: "You" } },
  });
  expect(response.status).toBe(201);
  const item: components["schemas"]["Item"] = await response.json();
  return item.itemId;
};

describe("item questions", () => {
  it.each(["/v2", "/api/v2"])("asks under %s and records the owner's waiting question", async (mount) => {
    const h = await harness();
    const userId = `ask-${mount === "/v2" ? "device" : "dashboard"}`;
    const email = await h.invite(`${userId}@example.com`, userId);
    const client = h.clientWithToken(await h.login(email), userId);
    const itemId = await createItem(client);

    let ask = (id: string, input: unknown) => client.request("POST", `/v2/work/items/${id}/questions`, input);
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
      ask = (id, input) =>
        h.send(`/api/v2/work/items/${id}/questions`, { method: "POST", headers, body: JSON.stringify(input) });
    }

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
    const decide = await client.request("PUT", `/v2/inbox/${questionId}/decision`, { text: "Publish it" });
    expect(decide.status).toBe(200);
    const { answerId }: components["schemas"]["Decision"] = await decide.json();

    const post = () => client.request("POST", "/v2/inbox", { sender: "Sender", subject: "Subject", body: "Message" });
    const overflow = await post();
    expect(overflow.status).toBe(201);
    const { message }: { message: InboxMessage } = await overflow.json();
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
    expect((await post()).status).toBe(201);
    expect((await client.request("GET", `/v2/inbox/${message.id}`)).status).toBe(404);

    h.tick(INBOX_RETENTION_MS + 1);
    expect((await post()).status).toBe(201);
    expect(
      await tenantRows(
        userId,
        "SELECT id, answer_id, reply_to, body FROM inbox_messages WHERE user_id = ? AND id IN (?, ?) ORDER BY id",
        userId,
        questionId,
        answerId,
      ),
    ).toEqual([
      { id: questionId, answer_id: answerId, reply_to: null, body: "Publish the release?" },
      { id: answerId, answer_id: 0, reply_to: questionId, body: "Publish it" },
    ]);
  });
});
