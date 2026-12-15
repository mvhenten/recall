import assert from "node:assert/strict";
import { test } from "node:test";
import { type Placeable, placeInRows } from "./board-rows.ts";

const story = (itemId: string, epicItemId?: string): Placeable => ({
  item: { itemId, kind: "Story", parent: epicItemId === undefined ? { kind: "None" } : { kind: "Epic", epicItemId } },
});
const task = (itemId: string, parentItemId: string): Placeable => ({ item: { itemId, kind: "Task", parentItemId } });
const ids = (cards: Placeable[]): string[] => cards.map(({ item }) => item.itemId);

test("stories go to the row of their epic, in the order the API sent them", () => {
  const placed = placeInRows([story("s1", "e2"), story("s2", "e1"), story("s3", "e2")], ["e1", "e2"]);
  assert.deepEqual(placed.rows.map(ids), [["s2"], ["s1", "s3"]]);
  assert.deepEqual(ids(placed.rest), []);
});

test("a story with no epic goes to the last row", () => {
  const placed = placeInRows([story("s1"), story("s2", "e1")], ["e1"]);
  assert.deepEqual(placed.rows.map(ids), [["s2"]]);
  assert.deepEqual(ids(placed.rest), ["s1"]);
});

test("a task straight under an epic goes to the last row, because the row parents are stories", () => {
  const placed = placeInRows([task("t1", "s1"), task("t2", "e1")], ["s1", "s2"]);
  assert.deepEqual(placed.rows.map(ids), [["t1"], []]);
  assert.deepEqual(ids(placed.rest), ["t2"]);
});

test("a card whose parent is outside the project goes to the last row", () => {
  const placed = placeInRows([story("s1", "elsewhere")], ["e1"]);
  assert.deepEqual(placed.rows.map(ids), [[]]);
  assert.deepEqual(ids(placed.rest), ["s1"]);
});

test("every parent keeps a row, empty ones included", () => {
  const placed = placeInRows([], ["e1", "e2", "e3"]);
  assert.equal(placed.rows.length, 3);
});
