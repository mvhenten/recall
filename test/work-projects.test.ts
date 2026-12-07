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
      assignment: { kind: "Owner", owner: { kind: "You" } },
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
