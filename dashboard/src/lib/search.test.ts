import assert from "node:assert/strict";
import { test } from "node:test";
import { groupHits, type SearchHit } from "./search.ts";

const hit = (source: SearchHit["source"], id: string): SearchHit => ({ source, id, title: id, detail: "" });

test("hits group by type in a fixed order, whatever order they arrive in", () => {
  const groups = groupHits([hit("Artifacts", "a"), hit("Items", "i"), hit("Memories", "m")], 5);
  assert.deepEqual(
    groups.map((group) => group.source),
    ["Items", "Memories", "Artifacts"],
  );
});

test("a type with no hit has no group", () => {
  assert.deepEqual(groupHits([hit("Memories", "m")], 5).length, 1);
  assert.deepEqual(groupHits([], 5), []);
});

test("a group is cut to its limit and counts what it left out", () => {
  const groups = groupHits([hit("Items", "1"), hit("Items", "2"), hit("Items", "3")], 2);
  assert.deepEqual(
    groups[0]?.hits.map((one) => one.id),
    ["1", "2"],
  );
  assert.equal(groups[0]?.hidden, 1);
});
