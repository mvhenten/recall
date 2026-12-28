import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedAccessKeys } from "../src/access";
import { DELIVERY_LIMIT_MS, newWebhookSecret, sendDelivery } from "../src/webhooks";

const HOOK = { id: "whk_1", url: "https://hooks.example.com/recall", secret: newWebhookSecret() };

const deliver = () => sendDelivery(HOOK, "msg_1", "{}", Date.now());

// A server that takes the request and never answers it.
const silent = (_input: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });

describe("a call this Worker makes", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("gives up on a webhook receiver after ten seconds, as one it could not reach", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(silent);
    let code: number | null | undefined;
    const sent = deliver().then((answered) => {
      code = answered;
    });
    await vi.advanceTimersByTimeAsync(DELIVERY_LIMIT_MS - 1);
    expect(code).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await sent;
    expect(code).toBeNull();
  });

  it("leaves no timer running once a receiver answered or refused", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await deliver()).toBe(204);
    expect(vi.getTimerCount()).toBe(0);
    fetched.mockRejectedValueOnce(new Error("connection refused"));
    expect(await deliver()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer running once the Access signing keys are in", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ keys: [] }));
    const keys = await cachedAccessKeys("https://access.example.com/cdn-cgi/access/certs").keys();
    expect(keys.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
