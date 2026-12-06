import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRoute, createRouter, Link, RouterProvider } from "@tanstack/react-router";
import { Shell } from "./components/shell";
import { ArtifactsPage } from "./pages/artifacts";
import { BoardPage } from "./pages/board";
import { HistoryPage } from "./pages/history";
import { InsightsPage } from "./pages/insights";
import { LabelsPage } from "./pages/labels";
import { MemoryPage } from "./pages/memory";
import { SessionPage } from "./pages/session";
import { SessionsPage } from "./pages/sessions";
import { SharesPage } from "./pages/shares";
import { StatsPage } from "./pages/stats";

// Every page's state lives in its address, as plain query parameters, so a filtered list or a
// search is a link. A parameter left blank is a parameter not given.
export type Search = Record<string, string | undefined>;

const parseSearch = (search: string): Search => Object.fromEntries(new URLSearchParams(search));

const stringifySearch = (search: Record<string, unknown>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (typeof value === "string" && value !== "") params.set(key, value);
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
};

const searchOf = (raw: Record<string, unknown>): Search =>
  Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"));

const NotFound = () => (
  <div className="grid gap-2">
    <h1 className="text-[1.75rem] font-light">No such page</h1>
    <p className="text-muted-foreground">The dashboard has no page at this address.</p>
    <Link to="/" className="text-link hover:underline">
      Back to the sessions
    </Link>
  </div>
);

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

const sessionsRoute = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: SessionsPage,
  validateSearch: searchOf,
});
const sessionRoute = createRoute({
  getParentRoute: () => root,
  path: "/sessions/$sessionId",
  component: SessionPage,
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
  basepath: "/dashboard",
  routeTree: root.addChildren([
    sessionsRoute,
    sessionRoute,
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

// Nothing is read again on a timer or on focus: a page reads what it shows when it opens, and the
// one live box, a session's transcript, follows its own file.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 0 } },
});

export const App = () => (
  <QueryClientProvider client={queryClient}>
    <RouterProvider router={router} />
  </QueryClientProvider>
);
