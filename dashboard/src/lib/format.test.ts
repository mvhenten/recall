import assert from "node:assert/strict";
import { test } from "node:test";
import { age, cost, repoAtBranch, sessionDuration, sizeText, tokens } from "./format.ts";

test("age names the largest whole unit", () => {
  assert.equal(age(0, 45_000), "45s");
  assert.equal(age(0, 125_000), "2m");
  assert.equal(age(0, 3 * 3_600_000), "3h");
  assert.equal(age(0, 2 * 86_400_000 + 5), "2d");
  assert.equal(age(10_000, 0), "0s");
});

test("a session with no repo is global and a branch follows an at sign", () => {
  assert.equal(repoAtBranch("", "main"), "global");
  assert.equal(repoAtBranch("recall", ""), "recall");
  assert.equal(repoAtBranch("recall", "main"), "recall@main");
});

test("tokens shorten to k and M", () => {
  assert.equal(tokens(999), "999");
  assert.equal(tokens(1_500), "1.5k");
  assert.equal(tokens(25_000), "25k");
  assert.equal(tokens(2_500_000), "2.5M");
});

test("a sum that leaves an unpriced model out is marked as a floor", () => {
  assert.equal(cost(null), "unpriced");
  assert.equal(cost(1.5, true), "≈ $1.50");
  assert.equal(cost(1.5), "$1.50");
});

test("sizes and durations read the way the CLI prints them", () => {
  assert.equal(sizeText(512), "512 B");
  assert.equal(sizeText(2_048), "2 kB");
  assert.equal(sizeText(3_145_728), "3.0 MB");
  assert.equal(sessionDuration(90 * 60_000), "1h 30m");
  assert.equal(sessionDuration(26 * 3_600_000), "1d 2h");
});
