import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRoute, createRouter, Link, RouterProvider } from "@tanstack/react-router";
import { Shell } from "./components/shell";
import { ArtifactsPage } from "./pages/artifacts";
import { BoardPage } from "./pages/board";
import { DecisionsPage } from "./pages/decisions";
import { HistoryPage } from "./pages/history";
import { InboxPage } from "./pages/inbox";
import { InsightsPage } from "./pages/insights";
import { LabelsPage } from "./pages/labels";
import { MemoryPage } from "./pages/memory";
import { SessionPage } from "./pages/session";
import { SessionsPage } from "./pages/sessions";
import { SharesPage } from "./pages/shares";
import { StatsPage } from "./pages/stats";
import { WorkPage } from "./pages/work";
import { WORK_ROUTE_ID } from "./pages-list";

// Every page's state lives in its address, as plain query parameters, so a filtered list or a
// search is a link. A parameter left blank is a parameter not given, and one given more than once,
// such as the Memory page's tag and type filters, is kept as every value it was given.
export type Search = Record<string, string | string[] | undefined>;

// One value of a parameter, for the pages that take one.
export const one = (value: string | string[] | undefined): string =>
  Array.isArray(value) ? (value[0] ?? "") : (value ?? "");

// Every value of a parameter.
export const all = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value]).filter((given) => given !== "");

const parseSearch = (search: string): Search => {
  const params = new URLSearchParams(search);
  return Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key);
      return [key, values.length === 1 ? (values[0] ?? "") : values];
    }),
  );
};

const stringifySearch = (search: Record<string, unknown>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    for (const given of [value].flat()) if (typeof given === "string" && given !== "") params.append(key, given);
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
};

const searchOf = (raw: Record<string, unknown>): Search =>
  Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string | string[]] =>
        typeof entry[1] === "string" ||
        (Array.isArray(entry[1]) && entry[1].every((given) => typeof given === "string")),
    ),
  );

const NotFound = () => (
  <div className="grid gap-2">
    <h1 className="text-[1.75rem] font-light">No such page</h1>
    <p className="text-muted-foreground">The dashboard has no page at this address.</p>
    <Link to="/" className="text-link hover:underline">
      Back to the work board
    </Link>
  </div>
);

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

const sessionsRoute = createRoute({
  getParentRoute: () => root,
  path: "/sessions",
  component: SessionsPage,
  validateSearch: searchOf,
});
const sessionRoute = createRoute({
  getParentRoute: () => root,
  path: "/sessions/$sessionId",
  component: SessionPage,
  validateSearch: searchOf,
});
const workRoute = createRoute({
  getParentRoute: () => root,
  id: WORK_ROUTE_ID,
  component: WorkPage,
  validateSearch: searchOf,
});
const workIndexRoute = createRoute({
  getParentRoute: () => workRoute,
  path: "/",
});
// Work renders its matched item route over the board.
const workItemRoute = createRoute({
  getParentRoute: () => workRoute,
  path: "items/$id",
});
const inboxRoute = createRoute({
  getParentRoute: () => root,
  path: "/inbox",
  component: InboxPage,
  validateSearch: searchOf,
});
const inboxThreadRoute = createRoute({
  getParentRoute: () => inboxRoute,
  path: "$id",
  component: () => null,
});
const decisionsRoute = createRoute({
  getParentRoute: () => root,
  path: "/decisions",
  component: DecisionsPage,
  validateSearch: searchOf,
});
const boardRoute = createRoute({
  getParentRoute: () => root,
  path: "/board",
  component: BoardPage,
  validateSearch: searchOf,
});
const historyRoute = createRoute({
  getParentRoute: () => root,
  path: "/history",
  component: HistoryPage,
  validateSearch: searchOf,
});
const memoryRoute = createRoute({
  getParentRoute: () => root,
  path: "/memory",
  component: MemoryPage,
  validateSearch: searchOf,
});
const memoryBodyRoute = createRoute({
  getParentRoute: () => root,
  path: "/memory/$memoryName",
  component: MemoryPage,
  validateSearch: searchOf,
});
const artifactsRoute = createRoute({
  getParentRoute: () => root,
  path: "/artifacts",
  component: ArtifactsPage,
  validateSearch: searchOf,
});
const sharesRoute = createRoute({
  getParentRoute: () => root,
  path: "/artifacts/$name/shares",
  component: SharesPage,
  validateSearch: searchOf,
});
const statsRoute = createRoute({
  getParentRoute: () => root,
  path: "/stats",
  component: StatsPage,
  validateSearch: searchOf,
});
const insightsRoute = createRoute({
  getParentRoute: () => root,
  path: "/insights",
  component: InsightsPage,
  validateSearch: searchOf,
});
const labelsRoute = createRoute({
  getParentRoute: () => root,
  path: "/labels",
  component: LabelsPage,
  validateSearch: searchOf,
});

const router = createRouter({
  routeTree: root.addChildren([
    sessionsRoute,
    sessionRoute,
    workRoute.addChildren([workIndexRoute, workItemRoute]),
    inboxRoute.addChildren([inboxThreadRoute]),
    decisionsRoute,
    boardRoute,
    historyRoute,
    memoryRoute,
    memoryBodyRoute,
    artifactsRoute,
    sharesRoute,
    statsRoute,
    insightsRoute,
    labelsRoute,
  ]),
  parseSearch,
  stringifySearch,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// Nothing is read again on a timer, on focus or on reconnect, and a failed read is never retried: a
// page reads what it shows when it opens, the work events name what changed, and the one live box, a
// session's transcript, follows its own file.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } },
});

// Reread cached PM data on mount if an event invalidated it while the view was closed.
queryClient.setQueryDefaults(["pm"], {
  refetchOnMount: ({ state }) => state.isInvalidated,
  refetchOnReconnect: false,
});

queryClient.setQueryDefaults(["transcript"], { gcTime: 0 });

// A transcript's manifest is the fixed snapshot its walk back and its follow share as a boundary.
queryClient.setQueryDefaults(["transcript", "manifest"], { staleTime: Number.POSITIVE_INFINITY });

export const App = () => (
  <QueryClientProvider client={queryClient}>
    <RouterProvider router={router} />
  </QueryClientProvider>
);
