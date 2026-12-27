import { expect, test } from "@playwright/test";
import { accountFor, epic, seedItem, seedProject, signIn, story, unique } from "./support";

interface Columns {
  columns: Array<{ columnId: string; name: string; holds: "Open" | "Done"; hidden: boolean }>;
}

test("a project made in the wizard holds the item picked in its second step", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const title = unique("Wizard epic");
  await account.v2("POST", "/work/items", { item: epic(title) });
  const name = unique("Wizard project");

  await page.goto("/projects/new");
  await page.getByLabel("Project name").fill(name);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Search epics, stories and tasks").fill(title);
  await page.getByRole("checkbox", { name: new RegExp(title) }).check();
  await page.getByRole("button", { name: "Create project" }).click();

  await expect(page).toHaveURL(/\/projects\/prj_/);
  await page.getByRole("tab", { name: "Epics" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
});

test("a card dragged to another column stays there after a reload", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const project = await seedProject(account, unique("Drag project"));
  const title = unique("Dragged story");
  await seedItem(account, project.projectId, story(title));
  const { columns } = await account.v2<Columns>("GET", "/work/columns");
  const [from, to] = columns.filter((column) => column.holds === "Open" && !column.hidden);
  if (from === undefined || to === undefined) throw new Error("the account has fewer than two open columns");

  await page.goto(`/projects/${project.projectId}?level=Story`);
  const card = page.locator("[data-work-item]").filter({ hasText: title });
  await expect(card).toBeVisible();
  const target = page.locator(`[data-slot="kanban-column"][data-value="${to.columnId}"]`);
  const source = await card.boundingBox();
  const destination = await target.boundingBox();
  if (source === null || destination === null) throw new Error("the card or its target has no box");
  await page.mouse.move(source.x + 20, source.y + 20);
  await page.mouse.down();
  await page.mouse.move(source.x + 40, source.y + 20, { steps: 5 });
  await page.mouse.move(destination.x + destination.width / 2, destination.y + 60, { steps: 20 });
  await page.mouse.up();

  await expect(target.locator("[data-work-item]").filter({ hasText: title })).toBeVisible();
  await page.reload();
  await expect(
    page
      .locator(`[data-slot="kanban-column"][data-value="${to.columnId}"]`)
      .locator("[data-work-item]")
      .filter({ hasText: title }),
  ).toBeVisible();
});

test("a move made in one tab shows in a second tab through the shared worker", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const project = await seedProject(account, unique("Live project"));
  const title = unique("Live story");
  await seedItem(account, project.projectId, story(title));
  const { columns } = await account.v2<Columns>("GET", "/work/columns");
  const to = columns.filter((column) => column.holds === "Open" && !column.hidden)[1];
  if (to === undefined) throw new Error("the account has fewer than two open columns");
  const address = `/projects/${project.projectId}?level=Story`;
  const second = await context.newPage();

  await page.goto(address);
  await second.goto(address);
  await expect(second.locator("[data-work-item]").filter({ hasText: title })).toBeVisible();
  await page.getByRole("button", { name: `Actions for ${title}`, exact: true }).click();
  await page.getByRole("menuitem", { name: `Move to ${to.name}` }).click();

  await expect(
    second
      .locator(`[data-slot="kanban-column"][data-value="${to.columnId}"]`)
      .locator("[data-work-item]")
      .filter({ hasText: title }),
  ).toBeVisible();
});

test("the top-bar search opens an item in the panel", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const title = unique("Findable epic");
  await account.v2("POST", "/work/items", { item: epic(title) });

  await page.goto("/");
  await page.getByLabel("Search", { exact: true }).fill(title);
  await page.getByRole("link", { name: title }).first().click();

  await expect(page.getByRole("complementary", { name: title })).toBeVisible();
  await expect(page).toHaveURL(/\/items\/itm_/);
});

test("the card and board links of an item open its panel and a board outside the newest 100", async ({
  page,
  context,
}, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const name = unique("Linked project");
  const project = await seedProject(account, name);
  const title = unique("Linked epic");
  const itemId = await seedItem(account, project.projectId, epic(title));
  for (let newer = 0; newer < 100; newer++) await seedProject(account, unique("Newer project"));
  const detail = await account.v2<{ item: { url: string }; memberships: Array<{ url: string }> }>(
    "GET",
    `/work/items/${itemId}`,
  );
  const [membership] = detail.memberships;
  if (membership === undefined) throw new Error("the item answered no membership");

  await page.goto(detail.item.url);
  await expect(page.getByRole("complementary", { name: title })).toBeVisible();
  await page.goto(membership.url);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
});

test("an item draws its text and notes as markdown and runs no script in them", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const project = await seedProject(account, unique("Markdown project"));
  const outcome = "Read [the design](https://example.com/design):\n\n- first point\n- second point";
  const itemId = await seedItem(account, project.projectId, { ...story(unique("Markdown story")), outcome });
  const text = "Before <script>document.title = 'owned'</script> after";
  await account.v2("POST", `/work/items/${itemId}/notes`, { kind: "Supervisor", text });

  await page.goto(`/items/${itemId}`);
  const statement = page.getByRole("region", { name: "Statement" });
  const link = statement.getByRole("link", { name: "the design" });
  await expect(link).toHaveAttribute("href", "https://example.com/design");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(statement.getByRole("listitem")).toHaveText(["first point", "second point"]);
  await expect(page.getByRole("region", { name: "Timeline" }).getByText(text)).toBeVisible();
  await expect(page).not.toHaveTitle("owned");
});
