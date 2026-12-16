import assert from "node:assert/strict";
import { test } from "node:test";
import { createRelay, RECONNECT_MS, type RelayPort, type RelaySocket } from "./relay.ts";

const harness = () => {
  const sockets: Array<RelaySocket & { csrf: string }> = [];
  const timers: Array<{ run: () => void; ms: number }> = [];
  const relay = createRelay({
    open: (csrf) => {
      const socket = { csrf, onopen: null, onmessage: null, onclose: null };
      sockets.push(socket);
      return socket;
    },
    later: (run, ms) => timers.push({ run, ms }),
  });
  const port = (): RelayPort & { heard: string[] } => {
    const heard: string[] = [];
    return { heard, postMessage: (message) => void heard.push(message) };
  };
  return { relay, sockets, timers, port };
};

test("the first tab opens the one socket with its token and later tabs share it", () => {
  const { relay, sockets, port } = harness();
  relay.join(port(), "first");
  relay.join(port(), "second");
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]?.csrf, "first");
});

test("each frame and each open reaches every tab, and a tab that left hears nothing", () => {
  const { relay, sockets, port } = harness();
  const [a, b] = [port(), port()];
  relay.join(a, "t");
  relay.join(b, "t");
  sockets[0]?.onopen?.();
  sockets[0]?.onmessage?.();
  relay.leave(b);
  sockets[0]?.onmessage?.();
  assert.deepEqual(a.heard, ["changed", "changed", "changed"]);
  assert.deepEqual(b.heard, ["changed", "changed"]);
});

test("a closed socket opens again after one fixed pause, and not before", () => {
  const { relay, sockets, timers, port } = harness();
  relay.join(port(), "t");
  sockets[0]?.onclose?.();
  assert.equal(sockets.length, 1);
  assert.equal(timers[0]?.ms, RECONNECT_MS);
  timers[0]?.run();
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1]?.csrf, "t");
});

test("a tab joining while the socket waits to reconnect opens no second socket", () => {
  const { relay, sockets, timers, port } = harness();
  relay.join(port(), "t");
  sockets[0]?.onclose?.();
  relay.join(port(), "t");
  assert.equal(sockets.length, 1);
  timers[0]?.run();
  assert.equal(sockets.length, 2);
});

test("a tab joining with a new token while the socket waits to reconnect makes the next socket use it", () => {
  const { relay, sockets, timers, port } = harness();
  relay.join(port(), "old");
  sockets[0]?.onclose?.();
  relay.join(port(), "new");
  timers[0]?.run();
  assert.equal(sockets[1]?.csrf, "new");
});
