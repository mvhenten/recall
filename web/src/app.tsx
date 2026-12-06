import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { BarChart3, Bookmark, Clock, Disc, FileText, MessageSquare, Sparkles, Tag } from "lucide-react";
import { spent } from "../../src/usage";
import { api, EMAIL, settled } from "./api";
import { money, plural } from "./format";
import { ArtifactsPage } from "./pages/artifacts";
import { BoardPage } from "./pages/board";
import { HistoryPage } from "./pages/history";
import { InsightsPage } from "./pages/insights";
import { LabelsPage } from "./pages/labels";
import { MemoryBodyPage, MemoryPage } from "./pages/memory";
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

const TABS = [
  { to: "/", label: "Sessions", icon: Disc },
  { to: "/board", label: "Board", icon: MessageSquare },
  { to: "/history", label: "History", icon: Clock },
  { to: "/memory", label: "Memory", icon: Bookmark },
  { to: "/artifacts", label: "Artifacts", icon: FileText },
  { to: "/stats", label: "Stats", icon: BarChart3 },
  { to: "/insights", label: "Insights", icon: Sparkles },
  { to: "/labels", label: "Labels", icon: Tag },
] as const;

// The line on now every page carries. It is read again on every page opened, which is when the
// server-drawn pages read it too, and never on a timer.
const Now = () => {
  const { pathname } = useLocation();
  const now = useQuery({ queryKey: ["now", pathname], queryFn: () => settled(api.GET("/v2/stats/now")) });
  if (now.data === undefined) return null;
  const { busy, sessions, sessionsToday, today } = now.data;
  return (
    <div className="grid gap-0.5 rounded-md border bg-card p-3 text-sm">
      <b className="text-xs text-muted-foreground uppercase">Now</b>
      <p>
        {busy > 0 && <span className="mr-1.5 inline-block size-2 rounded-full bg-live" />}
        <strong>{busy} busy</strong> · {sessions} live
      </p>
      <p>
        <strong>{money(spent(today))}</strong> today · {plural(sessionsToday, "session", "sessions")}
      </p>
    </div>
  );
};

const Shell = () => (
  <div className="mx-auto grid min-h-screen max-w-[1400px] gap-6 p-4 md:grid-cols-[200px_1fr] md:p-6">
    <header className="grid content-start gap-4">
      <p className="flex items-center gap-2 font-semibold">
        <span className="inline-block size-3 rounded-full bg-primary" />
        recall
      </p>
      <nav aria-label="Dashboard" className="flex flex-wrap gap-1 md:grid">
        {TABS.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            activeOptions={{ exact: tab.to === "/", includeSearch: false }}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent data-[status=active]:bg-accent data-[status=active]:font-medium data-[status=active]:text-foreground"
          >
            <tab.icon className="size-4" aria-hidden="true" />
            {tab.label}
          </Link>
        ))}
      </nav>
      <Now />
      <p className="text-xs text-muted-foreground wrap-anywhere">{EMAIL}</p>
    </header>
    <main className="min-w-0">
      <Outlet />
    </main>
  </div>
);

const NotFound = () => (
  <div className="grid gap-2">
    <h1 className="text-xl font-semibold">No such page</h1>
    <p className="text-sm text-muted-foreground">The dashboard has no page at this address.</p>
    <Link to="/" className="text-sm text-primary underline-offset-4 hover:underline">
      Back to the dashboard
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
  component: MemoryBodyPage,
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
