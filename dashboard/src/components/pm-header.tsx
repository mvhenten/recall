import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MenuIcon } from "lucide-react";
import type { ReactNode } from "react";
import { api, settled, useSignedOut } from "../api";
import { cn } from "../lib";
import { PM_TABS } from "../pages-list";
import { useWorkEvents } from "../use-work-events";
import { Button } from "./ui/button";

export const PmHeader = ({ brand, theme, onMenu }: { brand: ReactNode; theme: ReactNode; onMenu: () => void }) => {
  const signedOut = useSignedOut();
  const { disconnected, reconnect } = useWorkEvents(!signedOut);
  const seat = useQuery({
    queryKey: ["pm", "seat"],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/work/seat", { signal })),
  });
  const inbox = useQuery({
    queryKey: ["pm", "inbox", "to-me"],
    queryFn: ({ signal }) =>
      settled(api.GET("/dashboard/api/v2/inbox/threads", { params: { query: { box: "to-me", limit: 100 } }, signal })),
  });
  const decisions = useQuery({
    queryKey: ["pm", "decisions"],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/work/decisions", { signal })),
  });

  const counts = {
    "/": undefined,
    "/work": undefined,
    "/inbox": inbox.data?.nextCursor ? `${inbox.data.threads.length}+` : inbox.data?.threads.length,
    "/decisions": decisions.data?.entries.length,
  };
  const holder = seat.data?.holder;

  return (
    <header className="sticky top-0 z-30 border-b bg-background">
      <div className="flex min-h-14 items-center gap-1 px-2 lg:gap-3 lg:px-8">
        <Button variant="ghost" size="icon" aria-label="Open the navigation" onClick={onMenu}>
          <MenuIcon />
        </Button>
        {brand}
        <nav
          aria-label="Work and sessions"
          className="flex items-center gap-1 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:border-t max-sm:bg-card max-sm:pb-[env(safe-area-inset-bottom)]"
        >
          {PM_TABS.map(({ to, label }) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: to === "/", includeSearch: false }}
              className={cn(
                "flex min-h-11 items-center justify-center gap-1.5 px-2 text-sm text-muted-foreground hover:text-foreground data-[status=active]:font-pm-label data-[status=active]:text-foreground max-sm:min-h-14 max-sm:flex-1 sm:rounded-full sm:data-[status=active]:bg-card sm:data-[status=active]:shadow-soft lg:px-4",
                to === "/" && "max-sm:hidden",
              )}
            >
              {label}
              {counts[to] ? (
                <span className="tint rounded-full px-1.5 text-xs [--c:var(--pm-state-open)]">{counts[to]}</span>
              ) : null}
            </Link>
          ))}
        </nav>
        <span
          className="tint ml-auto min-w-0 truncate rounded-pm-sm px-2.5 py-1 text-sm [--c:var(--pm-state-open)]"
          title={holder?.kind === "ChatAgent" ? holder.clientName : undefined}
        >
          Driver{" "}
          {holder?.kind === "ChatAgent" ? holder.clientName : holder ? "You" : seat.isError ? "unavailable" : "…"}
        </span>
        {theme}
      </div>
      {disconnected && !signedOut && (
        <div className="flex flex-wrap items-center justify-end gap-2 px-4 pb-2 text-sm">
          <span role="status">Live updates disconnected</span>
          <Button size="sm" variant="outline" onClick={reconnect}>
            Reconnect
          </Button>
        </div>
      )}
    </header>
  );
};
