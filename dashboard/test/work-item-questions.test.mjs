import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { preview } from "vite";

// Build with npm run build:dashboard. With Playwright and its Chromium installed externally,
// run NODE_PATH=/path/to/node_modules node --test dashboard/test/work-item-questions.test.mjs.
const { chromium } = createRequire(import.meta.url)("playwright");

const itemId = "itm_00000000000000000000000000000001";
const projectId = "prj_00000000000000000000000000000001";
const itemPath = `/api/v2/work/items/${itemId}`;
const now = Date.now();
const you = { kind: "You" };
const session = { kind: "Session", sessionId: "builder" };
const rollup = { metTasks: 0, allTasks: 0 };
const question = (questionId, target = session) => ({
  questionId,
  askedAt: now - 60_000 + questionId,
  asker: session,
  target,
  sessionId: session.sessionId,
  text: `Question ${questionId}`,
  options: [],
  answer: null,
});
const first = question(1);
const selected = question(101, you);
const answered = {
  ...question(2, you),
  answer: { answerId: 102, text: "Approved earlier", by: you, at: now - 1_000 },
};

test("the linked item keeps the normal questions and adds an exact question only when missing", async (t) => {
  const server = await preview({
    configFile: "dashboard/vite.config.ts",
    preview: { host: "127.0.0.1", port: 0 },
  });
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const browser = await chromium.launch();
  t.after(() => browser.close());

  for (const capped of [false, true]) {
    await t.test(capped ? "linked question beyond the first 100" : "linked question already in the list", async (t) => {
      const questions = capped
        ? Array.from({ length: 100 }, (_, index) => question(index + 1))
        : [first, selected, answered];
      const card = {
        item: {
          kind: "Epic",
          itemId,
          title: "Work item with questions",
          endCondition: "Verified",
          owner: { kind: "Owned", owner: you },
          state: { state: "Open" },
          createdAt: now,
          itemVersion: 1,
        },
        rollup,
        stall: { reason: "None" },
        upcoming: [],
        needsAssignment: false,
        openQuestions: capped ? 101 : 2,
        question: selected,
        stalledDescendants: 0,
        lastMovementAt: new Date(now).toISOString(),
        references: { blocks: 0 },
        blockedBy: { count: 0, first: null },
        column: "todo",
        memberships: [],
      };
      const detail = { ...card, ancestors: [], links: [], waitingOn: [], sessions: [], questions };
      const responses = {
        "/api/v2/me": {
          accountId: "test",
          email: "work@example.test",
          artifacts: false,
          sharing: false,
          live: { busy: 0, sessions: 0, today: { cost: null }, sessionsToday: 0 },
        },
        "/api/v2/inbox/threads": { threads: [] },
        "/api/v2/work/decisions": { entries: [] },
        "/api/v2/work/columns": { columns: [{ columnId: "todo", name: "Todo", holds: "Open", hidden: false }] },
        "/api/v2/work/projects": {
          projects: [
            {
              project: { projectId, name: "Project", state: "Open" },
              rollup,
              stalledCards: 0,
              openQuestions: card.openQuestions,
              hiddenCards: 0,
            },
          ],
        },
        "/api/v2/work/items": { items: [card] },
        [`${itemPath}/timeline`]: { entries: [] },
      };

      const page = await browser.newPage();
      t.after(() => page.close());
      await page.routeWebSocket("**/api/v2/work/events", () => {});
      await page.route("**/api/v2/**", (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        const json =
          pathname === itemPath
            ? searchParams.has("question")
              ? { ...detail, questions: [selected] }
              : detail
            : responses[pathname];
        return json === undefined ? route.abort() : route.fulfill({ json });
      });

      await page.goto(`${origin}/?level=Epic`);
      const requests = Promise.all([
        page.waitForResponse(`${origin}${itemPath}`),
        page.waitForResponse(`${origin}${itemPath}?question=${selected.questionId}`),
      ]);
      await page.getByRole("link", { name: /Question for you/ }).click();
      await requests;
      const panel = page.locator("#work-item-panel");
      await panel.getByText(first.text, { exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.id === "question-101");
      if (!capped) {
        await panel.getByText(/Answered · 1/).click();
        await panel.getByText(answered.answer.text).waitFor();
      }
      await page.waitForLoadState("networkidle");
      assert.equal(await panel.locator("article[id^=question-]").count(), capped ? 101 : 2);
      assert.equal(await panel.locator("#question-101").count(), 1);
    });
  }
});
