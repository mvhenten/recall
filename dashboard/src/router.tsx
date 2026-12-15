import { createRootRoute, createRoute, createRouter, Link, redirect } from "@tanstack/react-router";

import { Shell } from "@/components/shell/shell";
import { parseSearch, searchOf, stringifySearch } from "@/lib/search-params.ts";
import { ArtifactsPage } from "@/pages/artifacts";
import { DecisionsPage } from "@/pages/decisions";
import { HistoryPage } from "@/pages/history";
import { InsightsPage } from "@/pages/insights";
import { MemoryPage } from "@/pages/memory";
import { SessionPage } from "@/pages/session";
import { Sessions } from "@/pages/sessions";
import { Settings } from "@/pages/settings";
import { StatsPage } from "@/pages/stats";
import { WorkPage } from "@/pages/work";
import { NewProject } from "@/pages/work/new-project";

const NotFound = () => (
  <div className="grid gap-2">
    <h1 className="text-xl font-title">No such page</h1>
    <p className="text-muted-foreground">The dashboard has no page at this address.</p>
    <Link to="/" className="text-link hover:underline">
      Back to the work board
    </Link>
  </div>
);

const root = createRootRoute({ component: Shell, notFoundComponent: NotFound });

const page = <const P extends string>(path: P, component: () => React.ReactNode) =>
  createRoute({ getParentRoute: () => root, path, component, validateSearch: searchOf });

const sessionsRoute = page("/sessions", Sessions);
const sessionRoute = page("/sessions/$sessionId", SessionPage);
const workRoute = createRoute({
  getParentRoute: () => root,
  id: "/_work",
  component: WorkPage,
  validateSearch: searchOf,
});
const workIndexRoute = createRoute({ getParentRoute: () => workRoute, path: "/" });
const workItemRoute = createRoute({ getParentRoute: () => workRoute, path: "items/$id" });
const projectBoardRoute = createRoute({ getParentRoute: () => workRoute, path: "projects/$projectId" });
const projectItemRoute = createRoute({ getParentRoute: () => workRoute, path: "projects/$projectId/items/$id" });
const newProjectRoute = page("/projects/new", NewProject);
const decisionsRoute = page("/decisions", DecisionsPage);
const historyRoute = page("/history", HistoryPage);
const memoryRoute = page("/memory", MemoryPage);
const memoryBodyRoute = page("/memory/$memoryName", MemoryPage);
const artifactsRoute = page("/artifacts", ArtifactsPage);
const statsRoute = page("/stats", StatsPage);
const insightsRoute = page("/insights", InsightsPage);
const settingsRoute = createRoute({
  getParentRoute: () => root,
  path: "/settings",
  beforeLoad: () => {
    throw redirect({ to: "/settings/hosts" });
  },
});
const settingsHostsRoute = page("/settings/hosts", Settings);
const settingsAccountsRoute = page("/settings/accounts", Settings);

export const router = createRouter({
  routeTree: root.addChildren([
    sessionsRoute,
    sessionRoute,
    workRoute.addChildren([workIndexRoute, workItemRoute, projectBoardRoute, projectItemRoute]),
    newProjectRoute,
    decisionsRoute,
    historyRoute,
    memoryRoute,
    memoryBodyRoute,
    artifactsRoute,
    statsRoute,
    insightsRoute,
    settingsRoute,
    settingsHostsRoute,
    settingsAccountsRoute,
  ]),
  parseSearch,
  stringifySearch,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
