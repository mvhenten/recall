import { type InvalidateQueryFilters, useQueryClient } from "@tanstack/react-query";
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

    const refresh = async (filters: InvalidateQueryFilters) => {
      // An initial read already in flight could have started before this change.
      await client.cancelQueries(filters);
      await client.invalidateQueries(filters);
    };
    const refreshAll = () => refresh({ queryKey: ["pm"] });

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

        const items = new Set<unknown>(change.items);
        const threads = new Set<unknown>(change.threads);
        // Lists, rollups and the seat can change even when no individual ID is named.
        void refresh({
          queryKey: ["pm"],
          predicate: ({ queryKey: [, resource, id] }) => {
            if (resource === "item") return items.has(id);
            if (resource === "thread") return threads.has(id);
            return true;
          },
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
