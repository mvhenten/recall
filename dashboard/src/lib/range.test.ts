import assert from "node:assert/strict";
import { test } from "node:test";
import { daysInRange } from "./range.ts";

const days = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"];

test("a range keeps the days inside it, ends included", () => {
  assert.deepEqual(daysInRange(days, "2026-01-02", "2026-01-03"), ["2026-01-02", "2026-01-03"]);
});

test("no range shows every day", () => {
  assert.deepEqual(daysInRange(days, "", ""), days);
});

test("a range that holds no day shows every day instead of an empty chart", () => {
  assert.deepEqual(daysInRange(days, "2025-01-01", "2025-01-02"), days);
});

test("one open end keeps everything on the other side", () => {
  assert.deepEqual(daysInRange(days, "2026-01-03", ""), ["2026-01-03", "2026-01-04"]);
});
