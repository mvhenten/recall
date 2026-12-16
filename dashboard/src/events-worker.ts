import { createRelay, type RelaySocket } from "./lib/relay.ts";

declare const self: SharedWorkerGlobalScope;

const relay = createRelay({
  open: (csrf) => {
    const socket = new WebSocket(
      `${self.location.origin.replace(/^http/, "ws")}/api/v2/work/events`,
      `recall-csrf.${csrf}`,
    );
    const handle: RelaySocket = { onopen: null, onmessage: null, onclose: null };
    socket.onopen = () => handle.onopen?.();
    socket.onmessage = () => handle.onmessage?.();
    socket.onclose = () => handle.onclose?.();
    return handle;
  },
  later: (run, ms) => void setTimeout(run, ms),
});

self.onconnect = (event) => {
  const [port] = event.ports;
  if (port === undefined) return;
  port.onmessage = (message: MessageEvent<{ csrf: string } | "leave">) => {
    if (message.data === "leave") relay.leave(port);
    else relay.join(port, message.data.csrf);
  };
};
