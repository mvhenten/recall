import assert from "node:assert/strict";
import { test } from "node:test";
import { lapseOf, problemOf, sendsNothing } from "./lapse.ts";

const answer = (status: number, headers: Record<string, string> = {}, type = "basic") => ({
  type,
  status,
  headers: { get: (name: string) => headers[name] ?? null },
});

test("the login redirect, a 401 and an unexplained 403 lapse the sign-in", () => {
  assert.equal(lapseOf(answer(0, {}, "opaqueredirect"), null), true);
  assert.equal(lapseOf(answer(401), "nope"), true);
  assert.equal(lapseOf(answer(403), null), true);
});

test("a 403 the API explains is a refusal of the operation, not a lapse", () => {
  assert.equal(lapseOf(answer(403), "this share is not yours"), false);
});

test("a 403 that marks the page token stale lapses even with a message", () => {
  assert.equal(lapseOf(answer(403, { "x-recall-csrf": "stale" }), "stale token"), true);
});

test("other failures are not lapses", () => {
  assert.equal(lapseOf(answer(500), "boom"), false);
  assert.equal(lapseOf(answer(404), null), false);
});

test("a lapsed tab sends no write, but still reads and searches memories", () => {
  assert.equal(sendsNothing(true, "PUT", "https://x/api/v2/work/items/1/column"), true);
  assert.equal(sendsNothing(true, "GET", "https://x/api/v2/work/items"), false);
  assert.equal(sendsNothing(true, "POST", "https://x/api/v2/memories/search"), false);
  assert.equal(sendsNothing(false, "PUT", "https://x/api/v2/work/items/1/column"), false);
});

test("a problem body gives its error text and nothing else does", () => {
  assert.equal(problemOf({ error: "bad" }), "bad");
  assert.equal(problemOf({ error: 4 }), null);
  assert.equal(problemOf(undefined), null);
});
