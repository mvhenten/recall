import assert from "node:assert/strict";
import { test } from "node:test";
import { emojify } from "./emoji.ts";

test("a known shortcode becomes its emoji and an unknown one stays as typed", () => {
  assert.equal(emojify("done :tada:"), "done 🎉");
  assert.equal(emojify("keep :not-a-code: as is"), "keep :not-a-code: as is");
});

test("a lone symbol-block character takes the emoji presentation selector", () => {
  assert.equal(emojify(":warning:"), "⚠️");
});
