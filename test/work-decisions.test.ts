import { describe, expect, it } from "vitest";
import type { components } from "../typespec/generated/paths";
import { harness } from "./harness";

type Item = components["schemas"]["Item"];
type CreateItemRequest = components["schemas"]["CreateItemRequest"];

const signedIn = async (userId: string) => {
  const h = await harness();
  const email = await h.invite(`${userId}@example.com`, userId);
  const client = h.clientWithToken(await h.login(email), userId);
  const create = async (input: CreateItemRequest): Promise<Item> => {
    const response = await client.request("POST", "/v2/work/items", input);
    expect(response.status).toBe(201);
    return response.json();
  };
  const queued = async (): Promise<string[]> => {
    const response = await client.request("GET", "/v2/work/decisions");
    expect(response.status).toBe(200);
    const queue: components["schemas"]["DecisionQueue"] = await response.json();
    return queue.entries.map((entry) => `${entry.kind} ${"item" in entry ? entry.item.title : entry.about.title}`);
  };
  const needsAssignment = async (itemId: string): Promise<boolean> => {
    const response = await client.request("GET", `/v2/work/items/${itemId}`);
    expect(response.status).toBe(200);
    const detail: components["schemas"]["ItemDetail"] = await response.json();
    return detail.needsAssignment;
  };
  return { client, create, queued, needsAssignment };
};

describe("decision queue", () => {
  it("leaves out a story whose foreman has no sessions row", async () => {
    const { create, queued, needsAssignment } = await signedIn("queue-foreman");
    const story = await create({
      item: { kind: "Story", title: "Directed", outcome: "Directed is done", parent: { kind: "None" } },
      assignment: { kind: "Foreman", sessionId: "cde-foreman-without-row" },
    });
    await create({
      item: { kind: "Story", title: "Undirected", outcome: "Undirected is done", parent: { kind: "None" } },
    });

    expect(await queued()).toEqual(["AssignForeman Undirected"]);
    expect(await needsAssignment(story.itemId)).toBe(false);
  });

  it("leaves out a task under a story whose foreman has no sessions row", async () => {
    const { create, queued, needsAssignment } = await signedIn("queue-task");
    const story = await create({
      item: { kind: "Story", title: "Directed", outcome: "Directed is done", parent: { kind: "None" } },
      assignment: { kind: "Foreman", sessionId: "cde-foreman-without-row" },
    });
    const task = await create({
      item: { kind: "Task", title: "Under directed", definitionOfDone: "Done", parentItemId: story.itemId },
    });

    expect(await queued()).not.toContain("AssignOwner Under directed");
    expect(await needsAssignment(task.itemId)).toBe(false);
  });

  it("drops an unassigned story while its only project is Inactive and returns it on reopening", async () => {
    const { client, create, queued, needsAssignment } = await signedIn("queue-project");
    const story = await create({
      item: { kind: "Story", title: "Parked", outcome: "Parked is done", parent: { kind: "None" } },
    });
    const created = await client.request("POST", "/v2/work/projects", { name: "Side" });
    expect(created.status).toBe(201);
    const { projectId }: components["schemas"]["Project"] = await created.json();
    const added = await client.request("POST", `/v2/work/projects/${projectId}/items`, { itemIds: [story.itemId] });
    expect(added.status).toBe(200);
    const setState = async (state: string) => {
      const response = await client.request("PUT", `/v2/work/projects/${projectId}/state`, { state });
      expect(response.status).toBe(200);
    };

    expect(await queued()).toEqual(["AssignForeman Parked"]);
    await setState("Inactive");
    expect(await queued()).toEqual([]);
    expect(await needsAssignment(story.itemId)).toBe(false);
    await setState("Open");
    expect(await queued()).toEqual(["AssignForeman Parked"]);
    expect(await needsAssignment(story.itemId)).toBe(true);
  });

  it("makes the creating session the foreman, owner or task owner when no assignment is given", async () => {
    const { create, queued } = await signedIn("queue-creator");
    const sessionId = "creator-session";
    const story = await create({
      item: { kind: "Story", title: "Story", outcome: "Story is done", parent: { kind: "None" } },
      sessionId,
    });
    const epic = await create({ item: { kind: "Epic", title: "Epic", endCondition: "Epic is done" }, sessionId });
    const yours = await create({
      item: { kind: "Epic", title: "Yours", endCondition: "Yours is done" },
      assignment: { kind: "Owner", owner: { kind: "You" } },
    });
    const underStory = await create({
      item: { kind: "Task", title: "Under story", definitionOfDone: "Done", parentItemId: story.itemId },
      sessionId: "worker-session",
    });
    const underEpic = await create({
      item: { kind: "Task", title: "Under epic", definitionOfDone: "Done", parentItemId: epic.itemId },
      sessionId: "worker-session",
    });
    const underYours = await create({
      item: { kind: "Task", title: "Under yours", definitionOfDone: "Done", parentItemId: yours.itemId },
      sessionId: "worker-session",
    });

    expect(story).toMatchObject({ direction: { sessionId } });
    expect(epic).toMatchObject({ owner: { kind: "Owned", owner: { kind: "Session", sessionId } } });
    expect(underStory).toMatchObject({ owner: { kind: "Unowned" } });
    expect(underEpic).toMatchObject({ owner: { kind: "Unowned" } });
    expect(underYours).toMatchObject({
      owner: { kind: "Owned", owner: { kind: "Session", sessionId: "worker-session" } },
    });
    expect(await queued()).toEqual(["AssignOwner Under epic"]);
  });
});
