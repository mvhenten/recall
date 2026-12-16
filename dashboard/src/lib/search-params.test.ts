import assert from "node:assert/strict";
import { test } from "node:test";
import { all, one, parseSearch, stringifySearch } from "./search-params.ts";

test("a parameter given once is one value and given twice is every value", () => {
  assert.deepEqual(parseSearch("?q=a&tag=x&tag=y"), { q: "a", tag: ["x", "y"] });
});

test("a blank parameter is a parameter not given", () => {
  assert.equal(stringifySearch({ q: "", tag: ["x", "", "y"], sort: undefined }), "?tag=x&tag=y");
  assert.equal(stringifySearch({}), "");
});

test("one takes the first value and all drops blanks", () => {
  assert.equal(one(["a", "b"]), "a");
  assert.equal(one(undefined), "");
  assert.deepEqual(all(["a", "", "b"]), ["a", "b"]);
  assert.deepEqual(all("a"), ["a"]);
});
