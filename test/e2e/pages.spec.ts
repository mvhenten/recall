import { expect, test } from "@playwright/test";
import { accountFor, assertionFor, epic, publish, signIn, syncSession, unique } from "./support";

test("a decision is answered by pressing its option's key", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const created = await account.v2<{ itemId: string }>("POST", "/work/items", { item: epic(unique("Decide epic")) });
  const choice = unique("Ship it");
  await account.v2("POST", `/work/items/${created.itemId}/questions`, {
    text: "Which way?",
    options: [choice, "Hold"],
    target: { kind: "You" },
  });

  await page.goto("/decisions");
  await expect(page.getByText("Which way?")).toBeVisible();
  await page.keyboard.press("1");

  await expect(page.getByText("Nothing is waiting.")).toBeVisible();
  await expect(page.getByRole("region", { name: "History" }).getByText(choice)).toBeVisible();
});

test("an expired sign-in shows the banner and sends nothing", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  await syncSession(account, `e2e-${unique("lapse").replaceAll(" ", "-")}`, "lapse-host");
  await page.goto("/settings/hosts");
  await expect(page.getByRole("textbox").first()).toBeVisible();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") sent.push(`${request.method()} ${request.url()}`);
  });

  await signIn(context, account, await assertionFor(account.email, Math.floor(Date.now() / 1000) - 60));
  await page.getByRole("link", { name: "Sessions" }).first().click();

  await expect(page.getByRole("alert").filter({ hasText: "Your sign-in expired" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  expect(sent).toEqual([]);
});

test("a message being typed survives a session read that fails", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const id = unique("e2e-draft").replaceAll(" ", "-");
  await syncSession(account, id, "draft-host");
  await page.goto(`/sessions/${id}`);
  const box = page.getByLabel("Message to this session");
  await expect(box).toBeVisible();
  await page.getByRole("link", { name: "Sessions" }).first().click();
  await expect(page.getByRole("heading", { name: "Sessions" })).toBeVisible();

  let fail = (): void => {};
  const typed = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(`**/api/v2/sessions/${id}`, async (route) => {
    await typed;
    await route.abort();
  });
  await page.goBack();
  await box.fill("half a message");
  fail();

  await expect(page.getByText("The session did not load")).toBeVisible();
  await expect(box).toHaveValue("half a message");
});

test("a new share link shows once and is revoked after typing link", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const name = `site-${crypto.randomUUID().slice(0, 8)}`;
  await publish(account, name, "<p>hello</p>");

  await page.goto(`/artifacts?artifact=${name}`);
  const panel = page.getByRole("complementary", { name });
  await panel.getByRole("button", { name: "Create a link" }).click();
  await expect(panel.getByText("Copy it now")).toBeVisible();
  await expect(panel.locator("code")).toContainText("http");
  await page.reload();
  await expect(panel.getByText("Copy it now")).toHaveCount(0);

  await panel.getByRole("button", { name: "Revoke", exact: true }).click();
  const confirm = panel.getByRole("button", { name: "Revoke the share" });
  await expect(confirm).toBeDisabled();
  await panel.getByLabel(/Type/).fill("link");
  await confirm.click();
  await expect(panel.getByText("is not shared")).toBeVisible();
});

test("a host name saves when the field loses focus", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const host = `host-${crypto.randomUUID().slice(0, 8)}`;
  await syncSession(account, `e2e-${host}`, host);
  const label = unique("Work laptop");

  await page.goto("/settings/hosts");
  const field = page.getByLabel(host);
  await field.fill(label);
  await field.blur();
  await page.reload();

  await expect(page.getByLabel(host)).toHaveValue(label);
});

test("typing a colon and a few letters offers emoji in the message box", async ({ page, context }, info) => {
  const account = await accountFor(info.project.name);
  await signIn(context, account);
  const id = `e2e-emoji-${crypto.randomUUID().slice(0, 8)}`;
  await syncSession(account, id, "emoji-host");

  await page.goto(`/sessions/${id}`);
  const box = page.getByLabel("Message to this session");
  await box.fill("done :tad");
  await expect(page.getByRole("option", { name: /:tada:/ })).toBeVisible();
  await box.press("Enter");

  await expect(box).toHaveValue("done :tada: ");
});
