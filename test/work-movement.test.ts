import { describe, expect, it } from "vitest";
import type { components } from "../typespec/generated/paths";
import { githubSignature, harness, ORIGIN, tenantRows } from "./harness";

type ItemDetail = components["schemas"]["ItemDetail"];
type GithubHook = components["schemas"]["GithubHook"];

const HOUR = 60 * 60 * 1000;
const REPO = "https://github.com/acme/widgets";
const PULL = `${REPO}/pull/7`;
const ISSUE = `${REPO}/issues/9`;
const iso = (at: number): string => new Date(at).toISOString();
const sha256 = async (text: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const setup = async (use: string) => {
  const h = await harness();
  const userId = `movement-${use}`;
  const email = await h.invite(`${userId}@example.com`, userId);
  const client = h.clientWithToken(await h.login(email), userId);
  const hookResponse = await client.request("PUT", "/v2/work/github-hook");
  expect(hookResponse.status).toBe(200);
  const hook: GithubHook = await hookResponse.json();

  const create = async (item: components["schemas"]["CreateItemRequest"]["item"]): Promise<string> => {
    const response = await client.request("POST", "/v2/work/items", { item });
    expect(response.status).toBe(201);
    return ((await response.json()) as components["schemas"]["Item"]).itemId;
  };
  const story = await create({ kind: "Story", title: "Ship", outcome: "Shipped", parent: { kind: "None" } });
  const task = await create({ kind: "Task", title: "Build", definitionOfDone: "Built", parentItemId: story });
  const link = async (itemId: string, kind: "PullRequest" | "Issue", url: string): Promise<void> => {
    const response = await client.request("POST", `/v2/work/items/${itemId}/references`, {
      type: "Implements",
      target: { kind, url },
    });
    expect(response.status).toBe(200);
  };
  const deliver = async (event: string, payload: unknown, secret = hook.secret, target = userId) => {
    const body = JSON.stringify(payload);
    return h.send(`/v2/github/${target}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": event,
        "x-hub-signature-256": await githubSignature(secret, body),
      },
      body,
    });
  };
  const card = async (itemId: string): Promise<ItemDetail> => {
    const response = await client.request("GET", `/v2/work/items/${itemId}`);
    expect(response.status).toBe(200);
    return response.json();
  };
  return { h, userId, client, hook, story, task, create, link, deliver, card };
};

describe("GitHub movement", () => {
  it("moves a linked task and its story on a signed pull_request delivery", async () => {
    const { h, hook, story, task, link, deliver, card } = await setup("pull");
    const created = h.now();
    await link(task, "PullRequest", PULL);
    const receivedAt = h.tick(10 * 60 * 1000);

    const forged = await deliver("pull_request", { pull_request: { html_url: PULL } }, "0".repeat(64));
    expect(forged.status).toBe(401);
    expect((await card(task)).lastMovementAt).toBe(iso(created));
    expect((await deliver("pull_request", { pull_request: { html_url: PULL } }, hook.secret, "nobody")).status).toBe(
      404,
    );

    expect((await deliver("pull_request", { action: "synchronize", pull_request: { html_url: PULL } })).status).toBe(
      204,
    );
    expect((await card(task)).lastMovementAt).toBe(iso(receivedAt));
    expect((await card(story)).lastMovementAt).toBe(iso(receivedAt));
  });

  it("ignores notes, edits, column moves, assignments, references and session activity", async () => {
    const { h, client, story, task, card } = await setup("bookkeeping");
    const created = h.now();
    const path = `/v2/work/items/${task}`;
    h.tick(60_000);
    expect((await client.request("POST", `${path}/notes`, { kind: "Supervisor", text: "Started" })).status).toBe(200);
    expect((await client.request("PATCH", path, { kind: "Task", itemVersion: 1, title: "Build it" })).status).toBe(200);
    expect((await client.request("PUT", `${path}/column`, { columnId: "in-progress", itemVersion: 2 })).status).toBe(
      200,
    );
    const assigned = await client.request("PUT", `${path}/assignment`, {
      assignment: { kind: "Owner", owner: { kind: "You" } },
    });
    expect(assigned.status).toBe(200);
    expect(
      (
        await client.request("POST", `${path}/references`, {
          type: "Mentions",
          target: { kind: "Doc", url: "https://example.com/plan" },
        })
      ).status,
    ).toBe(200);
    const sessionAt = h.tick(60_000);
    expect(
      (await client.sync("bound-session", { spineItem: `${ORIGIN}/items/${task}`, lastActivityAt: sessionAt })).status,
    ).toBe(204);
    expect((await card(task)).sessions.map(({ sessionId }) => sessionId)).toEqual(["bound-session"]);

    expect((await card(task)).lastMovementAt).toBe(iso(created));
    expect((await card(story)).lastMovementAt).toBe(iso(created));
    h.tick(created + HOUR - h.now());
    expect((await card(task)).stall).toEqual({ reason: "NoMovement", since: iso(created) });
  });

  it("holds no NoMovement stall while an open item blocks the card", async () => {
    const { h, client, story, task, create, card } = await setup("blocked");
    const created = h.now();
    const blocker = await create({
      kind: "Task",
      title: "Unblock",
      definitionOfDone: "Unblocked",
      parentItemId: story,
    });
    const blocks = await client.request("POST", `/v2/work/items/${blocker}/references`, {
      type: "Blocks",
      target: { kind: "Item", itemId: task },
    });
    expect(blocks.status).toBe(200);

    h.tick(30 * 60 * 1000);
    const waiting = await card(task);
    expect(waiting.stall).toEqual({ reason: "None" });
    expect(waiting.upcoming).toEqual([]);
    h.tick(HOUR);
    const blocked = await card(task);
    expect(blocked.blockedBy.count).toBe(1);
    expect(blocked.stall).toEqual({ reason: "None" });
    expect(blocked.upcoming).toEqual([]);
    const listed = await client.request("GET", "/v2/work/items?stalled=true&kind=Task");
    const { items }: components["schemas"]["ItemPage"] = await listed.json();
    expect(items.map((item) => item.item.itemId)).toEqual([blocker]);

    expect((await client.request("POST", `/v2/work/items/${blocker}/transitions`, { to: "DoneMet" })).status).toBe(200);
    expect((await card(task)).stall).toEqual({ reason: "NoMovement", since: iso(created) });
  });

  it("moves a card on a check suite for its merged pull request's merge commit", async () => {
    const { h, task, link, deliver, card } = await setup("deploy");
    await link(task, "PullRequest", PULL);
    const mergeSha = "a".repeat(40);
    const mergedAt = h.tick(60_000);
    const merged = await deliver("pull_request", {
      action: "closed",
      pull_request: { html_url: PULL, merged: true, merge_commit_sha: mergeSha },
    });
    expect(merged.status).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(mergedAt));

    h.tick(60_000);
    const otherSuite = await deliver("check_suite", {
      repository: { html_url: REPO },
      check_suite: { head_sha: "b".repeat(40), pull_requests: [] },
    });
    expect(otherSuite.status).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(mergedAt));

    const deployedAt = h.tick(60_000);
    const deploy = await deliver("check_suite", {
      repository: { html_url: REPO },
      check_suite: { head_sha: mergeSha, pull_requests: [] },
    });
    expect(deploy.status).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(deployedAt));
  });

  it("moves a card on a comment on its linked issue and answers ping", async () => {
    const { h, task, link, deliver, card } = await setup("issue");
    await link(task, "Issue", ISSUE);
    expect((await deliver("ping", { zen: "Keep it logically awesome." })).status).toBe(204);
    const commentedAt = h.tick(60_000);
    const comment = await deliver("issue_comment", { action: "created", issue: { html_url: ISSUE } });
    expect(comment.status).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(commentedAt));
  });

  it("answers the same GitHub hook secret on every call", async () => {
    const { userId, client, hook } = await setup("hook");
    const again: GithubHook = await (await client.request("PUT", "/v2/work/github-hook")).json();
    expect(again).toEqual(hook);
    expect(hook.secret).toMatch(/^[0-9a-f]{64}$/);
    expect(hook.url).toBe(`${ORIGIN}/v2/github/${userId}`);
    expect(hook.events).toEqual([
      "pull_request",
      "pull_request_review",
      "pull_request_review_comment",
      "issues",
      "issue_comment",
      "check_suite",
    ]);
  });
  it("matches a mixed-case link stored under the hash of its URL as entered", async () => {
    const { h, userId, task, link, deliver, card } = await setup("case");
    const entered = "https://github.com/Acme/Widgets/pull/7";
    await link(task, "PullRequest", entered);
    expect(await tenantRows(userId, "SELECT target_id FROM work_references WHERE item_id = ?", task)).toEqual([
      { target_id: await sha256(entered) },
    ]);
    const movedAt = h.tick(60_000);
    expect((await deliver("pull_request", { pull_request: { html_url: PULL } })).status).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(movedAt));
  });

  it("links a pull request whose URL differs only in case from another kind's target", async () => {
    const { h, client, story, task, create, deliver, card } = await setup("kinds");
    const other = await create({ kind: "Task", title: "Review", definitionOfDone: "Reviewed", parentItemId: story });
    const doc = await client.request("POST", `/v2/work/items/${task}/references`, {
      type: "Mentions",
      target: { kind: "Doc", url: "https://github.com/acme/widgets/pull/8" },
    });
    expect(doc.status).toBe(200);
    const pull = await client.request("POST", `/v2/work/items/${other}/references`, {
      type: "Implements",
      target: { kind: "PullRequest", url: "https://github.com/Acme/Widgets/pull/8" },
    });
    expect(pull.status).toBe(200);
    const movedAt = h.tick(60_000);
    expect((await deliver("pull_request", { pull_request: { html_url: `${REPO}/pull/8` } })).status).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(movedAt));
    expect((await card(other)).lastMovementAt).toBe(iso(movedAt));
  });

  it("answers a mixed-case link stored before 0022 when the same link is added again", async () => {
    const { h, userId, client, task } = await setup("again");
    const url = "https://github.com/Acme/Widgets/pull/9";
    const referenceId = await sha256(JSON.stringify([task, "Implements", "PullRequest", url]));
    const targetId = await sha256(url);
    await tenantRows(
      userId,
      "INSERT INTO work_reference_targets (user_id, target_id, target) VALUES (?, ?, ?)",
      userId,
      targetId,
      JSON.stringify({ target: "PullRequest", uri: url }),
    );
    await tenantRows(
      userId,
      `INSERT INTO work_references (user_id, reference_id, item_id, type, target_id, created_by_kind, created_by_id,
        client_name, created_at) VALUES (?, ?, ?, 'Implements', ?, 'you', '', '', ?)`,
      userId,
      referenceId,
      task,
      targetId,
      h.now(),
    );
    const again = await client.request("POST", `/v2/work/items/${task}/references`, {
      type: "Implements",
      target: { kind: "PullRequest", url },
    });
    expect(again.status).toBe(200);
    expect(((await again.json()) as components["schemas"]["Reference"]).referenceId).toBe(referenceId);
    expect(await tenantRows(userId, "SELECT COUNT(*) AS n FROM work_references WHERE item_id = ?", task)).toEqual([
      { n: 1 },
    ]);
  });

  it("moves every card linked to one pull request, past SQLite's bound-variable limit", async () => {
    const { h, story, create, link, deliver, card } = await setup("many");
    const tasks: string[] = [];
    for (let index = 0; index < 120; index++) {
      const task = await create({
        kind: "Task",
        title: `Part ${index}`,
        definitionOfDone: "Done",
        parentItemId: story,
      });
      await link(task, "PullRequest", PULL);
      tasks.push(task);
    }
    const movedAt = h.tick(60_000);
    expect((await deliver("pull_request_review", { pull_request: { html_url: PULL } })).status).toBe(204);
    for (const task of [tasks.slice(0, 1), tasks.slice(-1)].flat())
      expect((await card(task)).lastMovementAt).toBe(iso(movedAt));
  });

  it("refuses a body over 1 MiB that names no Content-Length before reading all of it", async () => {
    const { h, userId } = await setup("stream");
    const chunk = new Uint8Array(256 * 1024).fill(0x20);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent === 64) return controller.close();
        sent++;
        controller.enqueue(chunk);
      },
    });
    const response = await h.send(`/v2/github/${userId}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "ping", "x-hub-signature-256": "sha256=00" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(64);
  });
});
