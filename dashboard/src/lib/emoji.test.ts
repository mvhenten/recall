import assert from "node:assert/strict";
import { test } from "node:test";
import { completed, emojify, matching, typing } from "./emoji.ts";

test("a known shortcode becomes its emoji and an unknown one stays as typed", () => {
  assert.equal(emojify("done :tada:"), "done 🎉");
  assert.equal(emojify("keep :not-a-code: as is"), "keep :not-a-code: as is");
});

test("a lone symbol-block character takes the emoji presentation selector", () => {
  assert.equal(emojify(":warning:"), "⚠️");
});

test("a shortcode is offered from two characters after a colon at the start of a word", () => {
  assert.deepEqual(typing("well :ta", 8), { from: 5, query: "ta" });
  assert.deepEqual(typing(":tada", 5), { from: 0, query: "tada" });
  assert.equal(typing("well :t", 7), null);
  assert.equal(typing("a:ta", 4), null);
  assert.deepEqual(typing("well :ta done", 8), { from: 5, query: "ta" });
});

test("codes the query starts come before codes that only hold it", () => {
  const found = matching("tad");
  assert.equal(found[0], "tada");
  const holding = matching("ada");
  assert.ok(holding.includes("tada"));
  assert.ok(holding.every((code) => code.includes("ada")));
  assert.deepEqual(matching("zzzzzz"), []);
});

test("taking a match swaps the half-typed code for the whole one and moves the caret past it", () => {
  const value = "well :ta now";
  const asked = typing(value, 8);
  assert.ok(asked !== null);
  const done = completed(value, asked, "tada");
  assert.equal(done.text, "well :tada:  now");
  assert.equal(done.caret, 12);
  assert.equal(done.text.slice(0, done.caret), "well :tada: ");
});
