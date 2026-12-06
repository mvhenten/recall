import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { dashboardCsrf, type Schemas } from "./api";

// How long a closed socket waits before it opens again: one fixed pause, so a Worker that restarts
// or a dropped network comes back on its own without the tab hammering it.
const RECONNECT_MS = 5_000;

export const useWorkEvents = (enabled: boolean) => {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled) return;

    let socket: WebSocket;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSeq: number | undefined;

    // With no replay, a fresh socket or a gap in the sequence may have missed any change, so the
    // open pm reads are read again once.
    const refreshAll = () => client.invalidateQueries({ queryKey: ["pm"] });

    const connect = () => {
      socket = new WebSocket("/dashboard/api/v2/work/events", `recall-csrf.${dashboardCsrf}`);
      socket.onopen = () => {
        lastSeq = undefined;
        void refreshAll();
      };
      socket.onmessage = ({ data }) => {
        const change = JSON.parse(data) as Schemas["WorkChanged"];
        const contiguous = lastSeq === undefined || change.seq === lastSeq + 1;
        lastSeq = change.seq;
        if (!contiguous) {
          void refreshAll();
          return;
        }

        // A frame invalidates only the items and threads it names.
        const items = new Set<unknown>(change.items);
        const threads = new Set<unknown>(change.threads);
        void client.invalidateQueries({
          queryKey: ["pm"],
          predicate: ({ queryKey: [, resource, id] }) =>
            (resource === "item" && items.has(id)) || (resource === "thread" && threads.has(id)),
        });
      };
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
