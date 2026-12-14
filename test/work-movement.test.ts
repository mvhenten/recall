import { describe, expect, it } from "vitest";
import type { components } from "../typespec/generated/paths";
import { harness, ORIGIN } from "./harness";

type ItemDetail = components["schemas"]["ItemDetail"];

const HOUR = 60 * 60 * 1000;
const iso = (at: number): string => new Date(at).toISOString();

const setup = async (use: string) => {
  const h = await harness();
  const userId = `movement-${use}`;
  const email = await h.invite(`${userId}@example.com`, userId);
  const client = h.clientWithToken(await h.login(email), userId);

  const create = async (item: components["schemas"]["CreateItemRequest"]["item"]): Promise<string> => {
    const response = await client.request("POST", "/v2/work/items", { item });
    expect(response.status).toBe(201);
    return ((await response.json()) as components["schemas"]["Item"]).itemId;
  };
  const story = await create({ kind: "Story", title: "Ship", outcome: "Shipped", parent: { kind: "None" } });
  const task = await create({ kind: "Task", title: "Build", definitionOfDone: "Built", parentItemId: story });
  const card = async (itemId: string): Promise<ItemDetail> => {
    const response = await client.request("GET", `/v2/work/items/${itemId}`);
    expect(response.status).toBe(200);
    return response.json();
  };
  return { h, client, story, task, create, card };
};

describe("card movement", () => {
  it("counts edits, column moves, assignments, references and bound-session activity, never notes", async () => {
    const { h, client, story, task, card } = await setup("writes");
    const created = h.now();
    const path = `/v2/work/items/${task}`;

    h.tick(60_000);
    expect((await client.request("POST", `${path}/notes`, { kind: "Supervisor", text: "Started" })).status).toBe(200);
    expect((await card(task)).lastMovementAt).toBe(iso(created));

    const editedAt = h.tick(60_000);
    expect((await client.request("PATCH", path, { kind: "Task", itemVersion: 1, title: "Build it" })).status).toBe(200);
    expect((await card(task)).lastMovementAt).toBe(iso(editedAt));

    const placedAt = h.tick(60_000);
    expect((await client.request("PUT", `${path}/column`, { columnId: "in-progress", itemVersion: 2 })).status).toBe(
      200,
    );
    expect((await card(task)).lastMovementAt).toBe(iso(placedAt));

    const assignedAt = h.tick(60_000);
    const assigned = await client.request("PUT", `${path}/assignment`, {
      assignment: { kind: "Owner", owner: { kind: "You" } },
    });
    expect(assigned.status).toBe(200);
    expect((await card(task)).lastMovementAt).toBe(iso(assignedAt));

    const referencedAt = h.tick(60_000);
    const referenced = await client.request("POST", `${path}/references`, {
      type: "Mentions",
      target: { kind: "Doc", url: "https://example.com/plan" },
    });
    expect(referenced.status).toBe(200);
    expect((await card(task)).lastMovementAt).toBe(iso(referencedAt));

    const boundAt = h.tick(60_000);
    const spineItem = `${ORIGIN}/items/${task}`;
    expect(
      (await client.sync("bound-session", { spineItem, startedAt: boundAt, lastActivityAt: boundAt })).status,
    ).toBe(204);
    expect((await card(task)).sessions.map(({ sessionId }) => sessionId)).toEqual(["bound-session"]);
    expect((await card(task)).lastMovementAt).toBe(iso(boundAt));

    const promptedAt = h.tick(60_000);
    h.tick(60_000);
    expect(
      (await client.sync("bound-session", { spineItem, startedAt: boundAt, lastActivityAt: promptedAt })).status,
    ).toBe(204);
    expect((await card(task)).lastMovementAt).toBe(iso(promptedAt));
    expect((await card(story)).lastMovementAt).toBe(iso(promptedAt));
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
});
