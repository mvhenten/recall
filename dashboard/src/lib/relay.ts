export interface RelaySocket {
  onopen: (() => void) | null;
  onmessage: (() => void) | null;
  onclose: (() => void) | null;
}

export interface RelayPort {
  postMessage(message: "changed"): void;
}

// How long a closed socket waits before it opens again: one fixed pause, so a Worker that restarts
// or a dropped network comes back on its own without the tabs hammering it.
export const RECONNECT_MS = 5_000;

// The shared worker's whole job: hold the one socket and tell every tab when something changed or
// the socket came back. It keeps no data; each tab reads its own queries again from the server.
export const createRelay = ({
  open,
  later,
}: {
  open: (csrf: string) => RelaySocket;
  later: (run: () => void, ms: number) => void;
}) => {
  const ports = new Set<RelayPort>();
  let csrf: string | null = null;
  let connected = false;

  const tell = (): void => {
    for (const port of ports) port.postMessage("changed");
  };

  const connect = (): void => {
    if (csrf === null) return;
    connected = true;
    const socket = open(csrf);
    socket.onopen = tell;
    socket.onmessage = tell;
    socket.onclose = () => {
      later(connect, RECONNECT_MS);
    };
  };

  return {
    join(port: RelayPort, token: string): void {
      ports.add(port);
      csrf ??= token;
      if (!connected) connect();
    },
    leave(port: RelayPort): void {
      ports.delete(port);
    },
  };
};
