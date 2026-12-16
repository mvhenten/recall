import assert from "node:assert/strict";
import { test } from "node:test";
import { daysInRange } from "./range.ts";

const days = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"];

test("a range that holds no day shows every day instead of an empty chart", () => {
  assert.deepEqual(daysInRange(days, "2025-01-01", "2025-01-02"), days);
});
