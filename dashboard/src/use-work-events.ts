import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { dashboardCsrf } from "./api";

// How long a closed socket waits before it opens again: one fixed pause, so a Worker that restarts
// or a dropped network comes back on its own without the tab hammering it.
const RECONNECT_MS = 5_000;

export const useWorkEvents = (enabled: boolean) => {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled) return;

    let socket: WebSocket;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const refresh = () => {
      void client.invalidateQueries({ queryKey: ["pm"] });
    };

    const connect = () => {
      socket = new WebSocket("/dashboard/api/v2/work/events", `recall-csrf.${dashboardCsrf}`);
      socket.onopen = refresh;
      socket.onmessage = refresh;
      socket.onclose = () => {
        timer = setTimeout(connect, RECONNECT_MS);
      };
    };

    connect();
    return () => {
      clearTimeout(timer);
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    };
  }, [client, enabled]);
};
