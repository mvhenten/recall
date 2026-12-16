import { QueryClient } from "@tanstack/react-query";

// Nothing is read again on a timer, on focus or on reconnect, and a failed read is never retried: a
// page reads what it shows when it opens, the work events name what changed, and the one live box, a
// session's transcript, follows its own file.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false },
    mutations: { retry: false },
  },
});

// Reread cached work data on mount if an event invalidated it while the view was closed.
queryClient.setQueryDefaults(["pm"], { refetchOnMount: ({ state }) => state.isInvalidated });

queryClient.setQueryDefaults(["transcript"], { gcTime: 0 });

// A transcript's manifest is the fixed snapshot its walk back and its follow share as a boundary.
queryClient.setQueryDefaults(["transcript", "manifest"], { staleTime: Number.POSITIVE_INFINITY });
