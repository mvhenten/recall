import assert from "node:assert/strict";
import { test } from "node:test";
import type { Schemas } from "./api.ts";
import { shownStall, stuckReasons } from "./stuck-reasons.ts";

type Card = Schemas["ItemCard"];

const card = (over: Partial<Card> & { assignee?: Schemas["ItemAssignee"]; state?: Schemas["ItemState"] }): Card =>
  ({
    item: {
      kind: "Task",
      itemId: "i1",
      title: "t",
      definitionOfDone: "d",
      parentItemId: "p",
      assignee: over.assignee ?? { kind: "You" },
      state: over.state ?? { state: "Open" },
      itemVersion: 1,
      createdAt: 0,
    },
    stall: { reason: "None" },
    upcoming: [],
    needsAssignment: false,
    openQuestions: 0,
    question: null,
    blockedBy: { count: 0, first: null },
    ...over,
  }) as unknown as Card;

const now = Date.parse("2026-01-02T00:00:00Z");

test("an upcoming stall that is already due outranks the server's stall", () => {
  const due = card({
    stall: { reason: "NoMovement", since: "2026-01-01T00:00:00Z" },
    upcoming: [
      {
        at: "2026-01-01T12:00:00Z",
        stall: { reason: "WaitingOnQuestion", since: "2026-01-01T12:00:00Z", toYou: true, questionId: 4 },
      },
    ],
  } as Partial<Card>);
  assert.equal(shownStall(due, now)?.reason, "WaitingOnQuestion");
});

test("an upcoming stall that is not due yet shows nothing", () => {
  const later = card({
    upcoming: [{ at: "2026-02-01T00:00:00Z", stall: { reason: "NoMovement", since: "x" } }],
  } as Partial<Card>);
  assert.equal(shownStall(later, now), undefined);
});

test("a blocked item gives a reason only unblocking clears, and a step for its owner", () => {
  const blocked = card({ state: { state: "Blocked", reason: "waiting for legal" } });
  const { why, onYou } = stuckReasons(blocked, now);
  assert.equal(why[0]?.why, "Blocked: waiting for legal");
  assert.deepEqual(
    onYou.map((step) => step.kind),
    ["unblock"],
  );
});

test("an item with no assignee and no movement says assigning clears it", () => {
  const idle = card({
    assignee: { kind: "None" },
    needsAssignment: true,
    stall: { reason: "NoMovement", since: "2026-01-01T00:00:00Z" },
  } as Partial<Card>);
  const { why, onYou } = stuckReasons(idle, now);
  assert.match(why[0]?.why ?? "", /^No assignee, no movement for 1d$/);
  assert.deepEqual(
    onYou.map((step) => step.kind),
    ["assign"],
  );
});
