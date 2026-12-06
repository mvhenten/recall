import { type InvalidateQueryFilters, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { dashboardCsrf, type Schemas } from "./api";

export const useWorkEvents = (enabled: boolean) => {
  const client = useQueryClient();
  const [disconnected, setDisconnected] = useState(false);

  useEffect(() => {
    if (!enabled || disconnected) return;

    let socket: WebSocket;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let lastSeq: number | undefined;

    const refresh = async (filters: InvalidateQueryFilters) => {
      // An initial read already in flight could have started before this change.
      await client.cancelQueries(filters);
      await client.invalidateQueries(filters);
    };
    const refreshAll = () => refresh({ queryKey: ["pm"], refetchType: "all" });

    const connect = () => {
      socket = new WebSocket("/dashboard/api/v2/work/events", `recall-csrf.${dashboardCsrf}`);
      socket.onopen = () => {
        attempts = 0;
        lastSeq = undefined;
        void refreshAll();
      };
      socket.onmessage = ({ data }) => {
        const change = JSON.parse(data) as Schemas["WorkChanged"];
        if (change.event !== "WorkChanged") return;
        const contiguous = lastSeq !== undefined && change.seq === lastSeq + 1;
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
        if (attempts === 10) {
          setDisconnected(true);
          return;
        }
        timer = setTimeout(connect, 500 * 2 ** attempts);
        attempts += 1;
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
  }, [client, disconnected, enabled]);

  return {
    disconnected,
    reconnect: () => setDisconnected(false),
  };
};
