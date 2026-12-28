import assert from "node:assert/strict";
import { test } from "node:test";
import { CALL_LIMIT_MS, limitedFetch } from "./limited-fetch.ts";

const REQUEST = new Request("https://recall.test/api/v2/me");

test("a call whose body stops halfway ends at the limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reading = () => {};
  const started = new Promise<void>((resolve) => {
    reading = resolve;
  });
  t.mock.method(globalThis, "fetch", async (_request: Request, { signal }: { signal: AbortSignal }) => {
    const body = new ReadableStream({
      start: (controller) => signal.addEventListener("abort", () => controller.error(signal.reason)),
      pull: () => reading(),
    });
    return new Response(body);
  });
  const answer = limitedFetch(REQUEST);
  await started;
  t.mock.timers.tick(CALL_LIMIT_MS);
  await assert.rejects(answer, { name: "TimeoutError", message: "no answer within 15 seconds" });
});

test("an answer keeps its body, and its timer does not run on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, "fetch", async (_request: Request, { signal }: { signal: AbortSignal }) => {
    signals.push(signal);
    return Response.json({ email: "you@example.com" });
  });
  const answer = await limitedFetch(REQUEST);
  t.mock.timers.tick(CALL_LIMIT_MS);
  assert.deepEqual(await answer.json(), { email: "you@example.com" });
  assert.deepEqual(
    signals.map(({ aborted }) => aborted),
    [false],
  );
});

test("a page that stops a read still ends it before the limit", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    (_request: Request, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );
  const page = new AbortController();
  const answer = limitedFetch(new Request(REQUEST, { signal: page.signal }));
  page.abort();
  await assert.rejects(answer, { name: "AbortError" });
});
