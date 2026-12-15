import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { dashboardCsrf } from "./lib/api.ts";

// Every tab reads its work queries again when the one shared worker says something changed. A tab
// nobody is looking at does not read: it marks itself and catches up when it is shown again.
export const useWorkEvents = (enabled: boolean): void => {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled || typeof SharedWorker === "undefined") return;
    const worker = new SharedWorker(new URL("./events-worker.ts", import.meta.url), {
      type: "module",
      name: "recall-work-events",
    });
    let behind = false;
    const refresh = (): void => {
      behind = false;
      void client.invalidateQueries({ queryKey: ["pm"] });
    };
    worker.port.onmessage = () => {
      if (document.hidden) behind = true;
      else refresh();
    };
    const shown = (): void => {
      if (!document.hidden && behind) refresh();
    };
    const leave = (): void => worker.port.postMessage("leave");
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("pagehide", leave);
    worker.port.postMessage({ csrf: dashboardCsrf });
    return () => {
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("pagehide", leave);
      leave();
      worker.port.close();
    };
  }, [client, enabled]);
};
