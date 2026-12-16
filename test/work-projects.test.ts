import { describe, expect, it } from "vitest";
import type { components } from "../typespec/generated/paths";
import { harness, ORIGIN, tenantRows } from "./harness";

type Project = components["schemas"]["Project"];
type ProjectList = components["schemas"]["ProjectList"];

const signedIn = async (userId: string) => {
  const h = await harness();
  const email = await h.invite(`${userId}@example.com`, userId);
  const client = h.clientWithToken(await h.login(email), userId);
  const createProject = async (name: string): Promise<Project> => {
    const response = await client.request("POST", "/v2/work/projects", { name });
    expect(response.status).toBe(201);
    return response.json();
  };
  const createEpic = async (title: string): Promise<string> => {
    const response = await client.request("POST", "/v2/work/items", {
      item: { kind: "Epic", title, endCondition: `${title} is done` },
      assignee: { kind: "You" },
    });
    expect(response.status).toBe(201);
    const item: components["schemas"]["Item"] = await response.json();
    return item.itemId;
  };
  const setState = (projectId: string, state: string) =>
    client.request("PUT", `/v2/work/projects/${projectId}/state`, { state, sessionId: "state-session" });
  const listed = async (state: string): Promise<string[]> => {
    const response = await client.request("GET", `/v2/work/projects?state=${state}`);
    expect(response.status).toBe(200);
    const list: ProjectList = await response.json();
    return list.projects.map((lane) => lane.project.name);
  };
  const projectEvents = (projectId: string) =>
    tenantRows<{ type: string }>(
      userId,
      "SELECT type FROM work_events WHERE user_id = ? AND project_id = ? ORDER BY seq",
      userId,
      projectId,
    );
  const members = async (projectId: string): Promise<string[]> => {
    const response = await client.request("GET", `/v2/work/items?project=${projectId}`);
    expect(response.status).toBe(200);
    const page: components["schemas"]["ItemPage"] = await response.json();
    return page.items.map((card) => card.item.itemId);
  };
  const fromDashboard = async (method: string, path: string, body: unknown): Promise<Response> => {
    const assertion = await h.assertionFor(email);
    const page = await h.send("/", { headers: { "cf-access-jwt-assertion": assertion } });
    expect(page.status).toBe(200);
    const token = /<meta name="recall-csrf" content="([^"]+)">/.exec(await page.text())?.[1] ?? "";
    return h.send(`/api/v2${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        "cf-access-jwt-assertion": assertion,
        cookie: page.headers.get("set-cookie")?.split(";")[0] ?? "",
        "x-recall-csrf": token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  };
  return { client, fromDashboard, createProject, createEpic, members, setState, listed, projectEvents };
};

describe("project state", () => {
  it("moves a project between Open and Inactive and lists it under its state", async () => {
    const { createProject, setState, listed, projectEvents } = await signedIn("project-state");
    const parked = await createProject("Parked");
    await createProject("Running");

    const inactive = await setState(parked.projectId, "Inactive");
    expect(inactive.status).toBe(200);
    expect(await inactive.json()).toMatchObject({ projectId: parked.projectId, state: "Inactive" });
    expect(await listed("Inactive")).toEqual(["Parked"]);
    expect(await listed("Open")).toEqual(["Running"]);
    expect(await projectEvents(parked.projectId)).toEqual([{ type: "project.changed" }, { type: "project.changed" }]);

    const repeated = await setState(parked.projectId, "Inactive");
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toMatchObject({ state: "Inactive" });
    expect(await projectEvents(parked.projectId)).toHaveLength(2);

    expect((await setState(parked.projectId, "Open")).status).toBe(200);
    expect(await listed("Inactive")).toEqual([]);
    expect((await listed("Open")).toSorted()).toEqual(["Parked", "Running"]);
    expect(await projectEvents(parked.projectId)).toHaveLength(3);
  });

  it("switches the state from the dashboard", async () => {
    const { createProject, fromDashboard, listed } = await signedIn("project-state-dashboard");
    const project = await createProject("Parked from the page");

    const response = await fromDashboard("PUT", `/work/projects/${project.projectId}/state`, { state: "Inactive" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ projectId: project.projectId, state: "Inactive" });
    expect(await listed("Inactive")).toEqual(["Parked from the page"]);
  });

  it("refuses an archived project, an unknown project and a state it cannot set", async () => {
    const { client, createProject, setState, projectEvents } = await signedIn("project-state-refused");
    const project = await createProject("Finished");
    expect((await client.request("POST", `/v2/work/projects/${project.projectId}/archive`, {})).status).toBe(200);

    const archived = await setState(project.projectId, "Open");
    expect(archived.status).toBe(409);
    expect(await archived.json()).toEqual({ error: "project is archived" });
    expect(await projectEvents(project.projectId)).toHaveLength(2);

    expect((await setState("prj_00000000000000000000000000000000", "Inactive")).status).toBe(404);
    expect((await setState(project.projectId, "Archived")).status).toBe(400);
  });

  it("adds and removes work on an inactive project", async () => {
    const { client, createProject, createEpic, members, setState } = await signedIn("project-state-members");
    const project = await createProject("Later");
    const itemId = await createEpic("Draft the plan");
    expect((await setState(project.projectId, "Inactive")).status).toBe(200);

    const added = await client.request("POST", `/v2/work/projects/${project.projectId}/items`, { itemIds: [itemId] });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ project: { state: "Inactive" } });
    expect(await members(project.projectId)).toEqual([itemId]);

    const removed = await client.request("DELETE", `/v2/work/projects/${project.projectId}/items/${itemId}`);
    expect(removed.status).toBe(200);
    expect(await members(project.projectId)).toEqual([]);
  });
});

describe("dashboard links", () => {
  it("answers a card link on every item and a board link on every project", async () => {
    const { client, createProject, createEpic } = await signedIn("dashboard-links");
    const cardUrl = (itemId: string) => `${ORIGIN}/items/${itemId}`;
    const boardUrl = (projectId: string) => `${ORIGIN}/projects/${projectId}`;
    const read = async <T>(path: string): Promise<T> => {
      const response = await client.request("GET", path);
      expect(response.status).toBe(200);
      return response.json();
    };

    const release = await createProject("Release");
    const launch = await createProject("Launch");
    expect(release.url).toBe(boardUrl(release.projectId));
    const epicId = await createEpic("Ship links");
    const created = await client.request("POST", "/v2/work/items", {
      item: {
        kind: "Story",
        title: "Answer links",
        outcome: "Agents share links",
        parent: { kind: "Epic", epicItemId: epicId },
      },
    });
    expect(created.status).toBe(201);
    const story: components["schemas"]["Item"] = await created.json();
    expect(story.url).toBe(cardUrl(story.itemId));

    const added = await client.request("POST", `/v2/work/projects/${release.projectId}/items`, { itemIds: [epicId] });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ project: { url: boardUrl(release.projectId) } });
    await client.request("POST", `/v2/work/projects/${launch.projectId}/items`, { itemIds: [story.itemId] });

    const lanes = await read<ProjectList>("/v2/work/projects");
    expect(lanes.projects.map((lane) => lane.project.url).toSorted()).toEqual(
      [boardUrl(release.projectId), boardUrl(launch.projectId)].toSorted(),
    );
    const page = await read<components["schemas"]["ItemPage"]>("/v2/work/items");
    expect(page.items.map((card) => card.item.url).toSorted()).toEqual(
      [cardUrl(epicId), cardUrl(story.itemId)].toSorted(),
    );

    const blocking = await client.request("POST", "/v2/work/items", {
      item: { kind: "Task", title: "Pick a host", definitionOfDone: "A host is picked", parentItemId: epicId },
    });
    const blocker: components["schemas"]["Item"] = await blocking.json();
    const referenced = await client.request("POST", `/v2/work/items/${blocker.itemId}/references`, {
      type: "Blocks",
      target: { kind: "Item", itemId: story.itemId },
    });
    expect(referenced.status).toBe(200);
    const blockerRef = { itemId: blocker.itemId, kind: "Task", title: "Pick a host", url: cardUrl(blocker.itemId) };

    const detail = await read<components["schemas"]["ItemDetail"]>(`/v2/work/items/${story.itemId}`);
    expect(detail.item.url).toBe(cardUrl(story.itemId));
    expect(detail.blockedBy.first).toEqual(blockerRef);
    expect(detail.waitingOn).toEqual([blockerRef]);
    expect(detail.ancestors).toEqual([{ itemId: epicId, kind: "Epic", title: "Ship links", url: cardUrl(epicId) }]);
    expect(detail.memberships.toSorted((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: "Direct", projectId: launch.projectId, name: "Launch", state: "Open", url: boardUrl(launch.projectId) },
      {
        kind: "Inherited",
        projectId: release.projectId,
        name: "Release",
        state: "Open",
        ancestorItemId: epicId,
        url: boardUrl(release.projectId),
      },
    ]);

    const asked = await client.request("POST", `/v2/work/items/${story.itemId}/questions`, {
      text: "Which host?",
      target: { kind: "You" },
    });
    expect(asked.status).toBe(201);
    const queue = await read<components["schemas"]["DecisionQueue"]>("/v2/work/decisions");
    expect(queue.entries.map((entry) => entry.about.url)).toEqual([cardUrl(story.itemId)]);

    const brief = await read<components["schemas"]["Brief"]>(`/v2/work/items/${story.itemId}/brief`);
    expect(brief.url).toBe(cardUrl(story.itemId));
    const targets = await read<components["schemas"]["ReferenceTargetList"]>("/v2/work/reference-targets?q=Answer");
    expect(targets.targets).toEqual([
      { kind: "Item", itemId: story.itemId, title: "Answer links", url: cardUrl(story.itemId) },
    ]);
  });

  it("answers one project by id whatever its state", async () => {
    const { client, createProject } = await signedIn("dashboard-links-project");
    const project = await createProject("Shipped");
    expect((await client.request("POST", `/v2/work/projects/${project.projectId}/archive`, {})).status).toBe(200);

    const response = await client.request("GET", `/v2/work/projects?project=${project.projectId}`);
    expect(response.status).toBe(200);
    const list: ProjectList = await response.json();
    expect(list.projects.map((lane) => lane.project)).toEqual([
      { ...project, state: "Archived", url: `${ORIGIN}/projects/${project.projectId}` },
    ]);

    const unknown = await client.request("GET", "/v2/work/projects?project=prj_00000000000000000000000000000000");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "no project prj_00000000000000000000000000000000" });
  });
});
