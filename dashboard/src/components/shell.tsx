import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation, useMatches, useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  KeyboardIcon,
  MenuIcon,
  MonitorIcon,
  MoonIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SunIcon,
} from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { money, plural } from "../format";
import { decisionQueue, inboxList } from "../inbox-queries";
import { cn } from "../lib";
import { PM_COUNT_LIMIT } from "../limits";
import { PAGES, PM_TABS } from "../pages-list";
import { type ThemeChoice, useTheme } from "../theme";
import { useWorkEvents } from "../use-work-events";
import { CommandMenu } from "./command-menu";
import { DriverSeatCandidates } from "./driver-seat";
import { Logo } from "./logo";
import { Problem } from "./parts";
import { Shortcuts } from "./shortcuts";
import { type TriageCommand, TriageCommands, triageKey } from "./triage";
import { Dot } from "./ui/badge";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Sheet, SheetContent } from "./ui/sheet";
import { Toaster } from "./ui/sonner";
import { Tooltip, TooltipProvider } from "./ui/tooltip";

const COLLAPSED_KEY = "recall-sidebar-collapsed";

const mod = (event: KeyboardEvent): boolean => event.metaKey || event.ctrlKey;

// Who is signed in, what this deployment publishes, and the line on now. The shell is the one
// observer: it reads /me on load and again on each page opened, and hands the answer down, so no
// page starts a read of its own.
const MeContext = createContext<Schemas["Me"] | undefined>(undefined);

export const useMe = (): Schemas["Me"] | undefined => useContext(MeContext);

const SignedOutBanner = () => (
  <div
    role="alert"
    className="tint sticky top-0 z-40 flex flex-wrap items-center justify-center gap-3 px-4 py-2.5 text-sm [--c:var(--warn)]"
  >
    Your sign-in expired. Nothing you have typed is lost; sending waits until you sign in again.
    <Button size="sm" onClick={() => window.location.reload()}>
      Sign in again
    </Button>
  </div>
);

const THEMES: Array<{ choice: ThemeChoice; label: string; icon: typeof SunIcon }> = [
  { choice: "system", label: "System", icon: MonitorIcon },
  { choice: "light", label: "Light", icon: SunIcon },
  { choice: "dark", label: "Dark", icon: MoonIcon },
];

const ThemeMenu = () => {
  const { choice, resolved, choose } = useTheme();
  const Current = resolved === "dark" ? MoonIcon : SunIcon;
  return (
    <DropdownMenu>
      <Tooltip label="Theme">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Theme">
            <Current />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end">
        {THEMES.map((theme) => (
          <DropdownMenuItem key={theme.choice} onSelect={() => choose(theme.choice)}>
            <theme.icon />
            {theme.label}
            {choice === theme.choice && <CheckIcon className="ml-auto !text-link" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

// The line on now: live and busy sessions, what today cost and how many sessions it held.
const Now = ({ live }: { live: Schemas["LiveTally"] }) => (
  <div className="grid gap-1 rounded-md bg-card/70 px-3.5 py-3 text-[13px] shadow-xs">
    <p className="flex items-center gap-2">
      <Dot tone={live.busy > 0 ? "live" : "faint"} />
      {live.busy} busy · {live.sessions} live
    </p>
    <p className="text-muted-foreground">
      {live.today.cost === null ? "unpriced" : money(live.today.cost)} today ·{" "}
      {plural(live.sessionsToday, "session", "sessions")}
    </p>
  </div>
);

type NavCounts = Partial<Record<(typeof PAGES)[number]["to"], string | number>>;

const Nav = ({
  collapsed = false,
  bottom = false,
  counts,
  onGo,
}: {
  collapsed?: boolean;
  bottom?: boolean;
  counts: NavCounts;
  onGo?: () => void;
}) => {
  const me = useMe();
  const pages = bottom ? PM_TABS : PAGES.filter((page) => page.to !== "/artifacts" || me?.artifacts !== false);
  return (
    <nav
      aria-label={bottom ? "Project management" : "Dashboard"}
      className={cn(
        "grid gap-1",
        bottom &&
          "fixed inset-x-0 bottom-0 z-30 grid-cols-3 border-t bg-card pb-[env(safe-area-inset-bottom)] sm:hidden",
      )}
    >
      {pages.map((page) => (
        <Tooltip key={page.to} label={page.label} disabled={!collapsed}>
          <Link
            to={page.to}
            onClick={onGo}
            activeOptions={{ exact: page.to === "/", includeSearch: false }}
            className={cn(
              "flex h-10 items-center gap-3 rounded-full px-3 text-sm text-muted-foreground hover:bg-card/70 hover:text-foreground data-[status=active]:bg-card data-[status=active]:text-foreground data-[status=active]:shadow-xs",
              collapsed && "justify-center px-0",
              bottom && "h-14 justify-center gap-1 rounded-none px-1 data-[status=active]:font-pm-label",
            )}
          >
            {!bottom && <page.icon className="size-[18px] shrink-0" aria-hidden="true" />}
            {!collapsed && page.label}
            {!collapsed && !!counts[page.to] && (
              <span className="tint rounded-full px-1.5 text-xs [--c:var(--pm-state-open)]">{counts[page.to]}</span>
            )}
          </Link>
        </Tooltip>
      ))}
    </nav>
  );
};

const Brand = ({ collapsed }: { collapsed: boolean }) => (
  <Link
    to="/"
    className={cn(
      "flex h-10 items-center gap-2.5 px-3 text-[1.05rem] tracking-[.03em]",
      collapsed && "justify-center px-0",
    )}
  >
    <Logo className="size-[22px] shrink-0" />
    {!collapsed && "recall"}
  </Link>
);

const SidebarFoot = ({
  collapsed,
  onSearch,
  onKeys,
  me,
}: {
  collapsed: boolean;
  onSearch: () => void;
  onKeys: () => void;
  me: Schemas["Me"] | undefined;
}): ReactNode => (
  <div className={cn("mt-auto grid gap-1", collapsed && "justify-items-center")}>
    {!collapsed && me !== undefined && <Now live={me.live} />}
    <Tooltip label="Jump to · ⌘K" disabled={!collapsed}>
      <Button
        variant="ghost"
        size={collapsed ? "icon" : "default"}
        className={cn(!collapsed && "justify-start px-3")}
        onClick={onSearch}
      >
        <SearchIcon />
        {!collapsed && (
          <>
            Jump to<kbd className="ml-auto text-xs text-faint">⌘K</kbd>
          </>
        )}
      </Button>
    </Tooltip>
    <Tooltip label="Shortcuts · ⌘/" disabled={!collapsed}>
      <Button
        variant="ghost"
        size={collapsed ? "icon" : "default"}
        className={cn(!collapsed && "justify-start px-3")}
        onClick={onKeys}
      >
        <KeyboardIcon />
        {!collapsed && (
          <>
            Shortcuts<kbd className="ml-auto text-xs text-faint">⌘/</kbd>
          </>
        )}
      </Button>
    </Tooltip>
    {!collapsed && me !== undefined && <p className="truncate px-3 pt-2 text-xs text-faint">{me.email}</p>}
  </div>
);

// The app's frame: a sidebar that collapses to icons and remembers it, a quick switcher on ⌘K,
// the shortcuts on ⌘/, and on a phone a top bar opening the same navigation as a sheet.
export const Shell = () => {
  const me = useQuery({
    queryKey: ["me"],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/me", { signal })),
  });
  const lapsed = useSignedOut();
  const { disconnected, reconnect } = useWorkEvents(!lapsed);
  const inbox = useQuery(inboxList({ box: "to-me" }));
  const decisions = useQuery(decisionQueue);
  const decisionsCount = decisions.data?.entries.length;
  const counts = {
    "/inbox": inbox.data?.nextCursor ? `${inbox.data.threads.length}+` : inbox.data?.threads.length,
    "/decisions": decisionsCount === PM_COUNT_LIMIT ? `${decisionsCount}+` : decisionsCount,
  };
  const holder = decisions.data?.seat.holder;
  const driverLabel = `Driver ${holder?.kind === "ChatAgent" ? holder.clientName : holder ? "You" : decisions.isError ? "unavailable" : "…"}`;
  const [seatOpen, setSeatOpen] = useState(false);
  const seatTrigger = useRef<HTMLButtonElement>(null);
  const driverChip = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={seatOpen}
      className="tint h-11 min-w-0 max-w-full cursor-pointer truncate rounded-pm-sm px-2.5 text-sm hover:opacity-90 sm:h-8 [--c:var(--pm-state-open)]"
      title={driverLabel}
      onClick={(event) => {
        seatTrigger.current = event.currentTarget;
        setSeatOpen(true);
      }}
    >
      {driverLabel}
    </button>
  );
  // The line on now is read again on every page opened, as every page used to draw it, and never on
  // a timer: one query, read again when the address changes.
  const { pathname } = useLocation();
  const pmPage = useMatches({
    select: (matches) => matches.some(({ routeId }) => PM_TABS.some(({ to }) => to === routeId)),
  });
  const { refetch } = me;
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    void refetch();
  }, [pathname, refetch]);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === "1");
  const [switching, setSwitching] = useState(false);
  const [keys, setKeys] = useState(false);
  const triage = useMatches({
    select: (matches) => matches.some(({ routeId }) => routeId === "/inbox" || routeId === "/decisions"),
  });
  const navigate = useNavigate();
  const [registry] = useState(() => new Map<string, TriageCommand[]>());
  const [commands, setCommands] = useState<TriageCommand[]>([]);
  const menuOpener = useRef<HTMLElement>(null);
  const getCommands = useCallback(
    () => [
      ...(triage ? [{ label: "Show triage shortcuts", keys: ["?"], run: () => setKeys(true) }] : []),
      ...[...registry.values()].flat(),
    ],
    [registry, triage],
  );
  const openMenu = useCallback(() => {
    menuOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Keep commands bound to the row or selection shown when the menu opened.
    setCommands(getCommands());
    setSwitching(true);
  }, [getCommands]);
  const [phoneNav, setPhoneNav] = useState(false);
  const collapse = (next: boolean) => {
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
  };
  useEffect(() => {
    const destinations = { i: "/inbox", d: "/decisions", w: "/work" } as const;
    let prefix = 0;
    const key = (event: KeyboardEvent) => {
      if (mod(event) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (switching) setSwitching(false);
        else openMenu();
        return;
      }
      if (mod(event) && event.key === "/") {
        event.preventDefault();
        setKeys((open) => !open);
      }
      if (mod(event) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setCollapsed((was) => {
          localStorage.setItem(COLLAPSED_KEY, was ? "0" : "1");
          return !was;
        });
      }
      if (!triage || keys || switching || phoneNav) return;
      const pressed = triageKey(event);
      const pending = performance.now() < prefix;
      prefix = 0;
      if (!pressed) return;
      if (pressed === "g") {
        prefix = performance.now() + 1000;
        event.preventDefault();
        return;
      }
      if (pending && (pressed === "i" || pressed === "d" || pressed === "w")) {
        event.preventDefault();
        void navigate({ to: destinations[pressed] });
        return;
      }
      const command = getCommands().find(({ keys }) => keys?.includes(pressed));
      if (!command) return;
      event.preventDefault();
      if (!event.repeat || ["j", "k", "ArrowDown", "ArrowUp", "Shift+j", "Shift+k"].includes(pressed)) command.run();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [getCommands, keys, navigate, openMenu, phoneNav, switching, triage]);
  return (
    <MeContext value={me.data}>
      <TooltipProvider delayDuration={300}>
        <div className="flex min-h-screen">
          <aside
            className={cn(
              "sticky top-0 hidden h-screen shrink-0 flex-col gap-6 overflow-y-auto px-3 py-5 transition-[width] duration-200 sm:flex",
              collapsed ? "w-[76px]" : "w-[248px]",
            )}
          >
            <header className={cn("flex flex-wrap items-center gap-y-2", collapsed && "flex-col")}>
              <Brand collapsed={collapsed} />
              <ThemeMenu />
              <Tooltip label={collapsed ? "Expand · ⌘B" : "Collapse · ⌘B"} side="right">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn(!collapsed && "ml-auto")}
                  onClick={() => collapse(!collapsed)}
                  aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
                >
                  {collapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
                </Button>
              </Tooltip>
              <div className="flex min-w-0 basis-full justify-center">{driverChip}</div>
            </header>
            <Nav collapsed={collapsed} counts={counts} />
            <SidebarFoot collapsed={collapsed} onSearch={openMenu} onKeys={() => setKeys(true)} me={me.data} />
          </aside>
          <div className="min-w-0 flex-1">
            <header className="sticky top-0 z-30 flex h-14 items-center gap-2 bg-background/70 px-4 backdrop-blur-md sm:hidden">
              <Button variant="ghost" size="icon" onClick={() => setPhoneNav(true)} aria-label="Open the navigation">
                <MenuIcon />
              </Button>
              <Brand collapsed={false} />
              <Button variant="ghost" size="icon" className="ml-auto" onClick={openMenu} aria-label="Jump to">
                <SearchIcon />
              </Button>
              {driverChip}
              <ThemeMenu />
            </header>
            {lapsed && <SignedOutBanner />}
            {disconnected && !lapsed && (
              <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-2 text-sm">
                <span role="status">Live updates disconnected</span>
                <Button size="sm" variant="outline" onClick={reconnect}>
                  Reconnect
                </Button>
              </div>
            )}
            <main className={cn("px-4 pt-5 pb-24 md:px-10 md:pt-9", !pmPage && "mx-auto max-w-[1440px]")}>
              <TriageCommands value={registry}>
                {me.error && !lapsed ? <Problem error={me.error} /> : <Outlet />}
              </TriageCommands>
            </main>
          </div>
        </div>
        {pmPage && <Nav bottom counts={counts} />}
        <Sheet open={seatOpen} onOpenChange={setSeatOpen}>
          <SheetContent
            title="Driver seat"
            description="Give a Driver grant from the connector’s consent page."
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              seatTrigger.current?.focus();
            }}
          >
            <DriverSeatCandidates />
          </SheetContent>
        </Sheet>
        <Sheet open={phoneNav} onOpenChange={setPhoneNav}>
          <SheetContent title={<Brand collapsed={false} />} side="left" className="gap-6">
            <Nav counts={counts} onGo={() => setPhoneNav(false)} />
            <SidebarFoot collapsed={false} onSearch={openMenu} onKeys={() => setKeys(true)} me={me.data} />
          </SheetContent>
        </Sheet>
        <CommandMenu
          open={switching}
          onOpenChange={setSwitching}
          artifacts={me.data?.artifacts ?? false}
          commands={commands}
          returnFocus={menuOpener}
        />
        <Shortcuts open={keys} onOpenChange={setKeys} triage={triage} />
        <Toaster />
      </TooltipProvider>
    </MeContext>
  );
};
