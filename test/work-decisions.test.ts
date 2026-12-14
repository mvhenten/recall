import { describe, expect, it } from "vitest";
import type { components } from "../typespec/generated/paths";
import { harness } from "./harness";

type Item = components["schemas"]["Item"];
type CreateItemRequest = components["schemas"]["CreateItemRequest"];

const signedIn = async (label: string) => {
  const h = await harness();
  const client = await h.user(label);
  const create = async (input: CreateItemRequest): Promise<Item> => {
    const response = await client.request("POST", "/v2/work/items", input);
    expect(response.status).toBe(201);
    return response.json();
  };
  const queue = async (): Promise<components["schemas"]["DecisionQueue"]> => {
    const response = await client.request("GET", "/v2/work/decisions");
    expect(response.status).toBe(200);
    return response.json();
  };
  const queued = async (): Promise<string[]> =>
    (await queue()).entries.map((entry) => `${entry.kind} ${entry.about.title}`);
  const card = async (itemId: string): Promise<components["schemas"]["ItemDetail"]> => {
    const response = await client.request("GET", `/v2/work/items/${itemId}`);
    expect(response.status).toBe(200);
    return response.json();
  };
  const needsAssignment = async (itemId: string): Promise<boolean> => (await card(itemId)).needsAssignment;
  return { h, client, create, queue, queued, card, needsAssignment };
};

describe("decision queue", () => {
  it("leaves unowned cards out of the queue and in To do", async () => {
    const { create, queued, card } = await signedIn("queue-unowned");
    const story = await create({
      item: { kind: "Story", title: "Unowned story", outcome: "Story is done", parent: { kind: "None" } },
    });
    const epic = await create({ item: { kind: "Epic", title: "Unowned epic", endCondition: "Epic is done" } });
    const task = await create({
      item: { kind: "Task", title: "Unowned task", definitionOfDone: "Done", parentItemId: epic.itemId },
    });

    expect(await queued()).toEqual([]);
    for (const { itemId } of [story, epic, task]) {
      expect(await card(itemId)).toMatchObject({ needsAssignment: true, column: "todo" });
    }
  });

  it("queues questions to You oldest first and moves a decided one to history", async () => {
    const { h, client, create, queue, queued } = await signedIn("queue-questions");
    const ask = async (itemId: string, text: string): Promise<number> => {
      const response = await client.request("POST", `/v2/work/items/${itemId}/questions`, {
        text,
        target: { kind: "You" },
      });
      expect(response.status).toBe(201);
      const question: components["schemas"]["ItemQuestion"] = await response.json();
      return question.questionId;
    };
    const later = await create({
      item: { kind: "Epic", title: "Later", endCondition: "Later is done" },
      assignment: { kind: "Owner", owner: { kind: "You" } },
    });
    const earlier = await create({
      item: { kind: "Epic", title: "Earlier", endCondition: "Earlier is done" },
      assignment: { kind: "Owner", owner: { kind: "You" } },
    });
    const first = await ask(earlier.itemId, "Ship it?");
    h.tick(1);
    await ask(later.itemId, "Wait for it?");

    expect(await queued()).toEqual(["Question Earlier", "Question Later"]);
    const decided = await client.request("PUT", `/v2/work/items/${earlier.itemId}/questions/${first}/answer`, {
      text: "Ship it",
    });
    expect(decided.status).toBe(200);
    const { entries, history } = await queue();
    expect(entries.map(({ about }) => about.title)).toEqual(["Later"]);
    expect(history).toMatchObject([{ questionId: first, text: "Ship it" }]);
  });

  it("leaves out a story whose foreman has no sessions row", async () => {
    const { create, queued, needsAssignment } = await signedIn("queue-foreman");
    const story = await create({
      item: { kind: "Story", title: "Directed", outcome: "Directed is done", parent: { kind: "None" } },
      assignment: { kind: "Foreman", sessionId: "cde-foreman-without-row" },
    });
    await create({
      item: { kind: "Story", title: "Undirected", outcome: "Undirected is done", parent: { kind: "None" } },
    });

    expect(await queued()).toEqual([]);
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

    expect(await queued()).toEqual([]);
    expect(await needsAssignment(task.itemId)).toBe(false);
  });

  it("clears needsAssignment on an unassigned story while its only project is Inactive", async () => {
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

    expect(await queued()).toEqual([]);
    expect(await needsAssignment(story.itemId)).toBe(true);
    await setState("Inactive");
    expect(await queued()).toEqual([]);
    expect(await needsAssignment(story.itemId)).toBe(false);
    await setState("Open");
    expect(await queued()).toEqual([]);
    expect(await needsAssignment(story.itemId)).toBe(true);
  });

  it("makes the creating session the foreman, owner or task owner when no assignment is given", async () => {
    const { create, queued, needsAssignment } = await signedIn("queue-creator");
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
    expect(await queued()).toEqual([]);
    expect(await needsAssignment(underEpic.itemId)).toBe(true);
  });
});
