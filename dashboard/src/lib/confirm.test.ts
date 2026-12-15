import assert from "node:assert/strict";
import { test } from "node:test";
import { revokeAllWord, revokeWord, typedMatches } from "./confirm.ts";

test("a link share is taken back by typing link and an email share by typing its address", () => {
  assert.equal(revokeWord({ mode: "link" }), "link");
  assert.equal(revokeWord({ mode: "email", address: "ada@example.com" }), "ada@example.com");
});

test("revoking every share asks for revoke and the count", () => {
  assert.equal(revokeAllWord(3), "revoke 3");
});

test("typing matches only the exact word, ignoring surrounding spaces", () => {
  assert.equal(typedMatches(" revoke 3 ", "revoke 3"), true);
  assert.equal(typedMatches("revoke 2", "revoke 3"), false);
  assert.equal(typedMatches("Link", "link"), false);
  assert.equal(typedMatches("", ""), false);
});
