import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  BarChart3Icon,
  BookmarkIcon,
  ClockIcon,
  DiscIcon,
  FileTextIcon,
  KanbanIcon,
  ListChecksIcon,
  MoreHorizontalIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon,
  UserIcon,
} from "lucide-react";
import { useState } from "react";
import { Logo } from "@/components/logo";
import { TopSearch } from "@/components/shell/top-search";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { LAPSED, useSignedOut } from "@/lib/api.ts";
import { money, plural } from "@/lib/format.ts";
import { PM_COUNT_LIMIT } from "@/lib/limits.ts";
import { decisionQueue, meQuery, useMe } from "@/queries.ts";
import { COLOR_THEMES, type ColorTheme, type ThemeChoice, useTheme } from "@/theme.tsx";
import { useWorkEvents } from "@/use-work-events.ts";

const SECTIONS = [
  { to: "/", label: "Work", icon: KanbanIcon },
  { to: "/decisions", label: "Decisions", icon: ListChecksIcon },
  { to: "/sessions", label: "Sessions", icon: DiscIcon },
  { to: "/history", label: "History", icon: ClockIcon },
  { to: "/memory", label: "Memory", icon: BookmarkIcon },
  { to: "/artifacts", label: "Artifacts", icon: FileTextIcon },
  { to: "/stats", label: "Stats", icon: BarChart3Icon },
  { to: "/insights", label: "Insights", icon: SparklesIcon },
] as const;

const PHONE_TABS = SECTIONS.slice(0, 3);
const PHONE_MORE = [...SECTIONS.slice(3), { to: "/settings/hosts", label: "Settings", icon: SettingsIcon }] as const;

const COLLAPSED_KEY = "sidebar-collapsed";

const MODES: Array<{ choice: ThemeChoice; label: string }> = [
  { choice: "system", label: "System" },
  { choice: "light", label: "Light" },
  { choice: "dark", label: "Dark" },
];

function AccountMenu() {
  const { choice, choose, colorTheme, chooseColorTheme } = useTheme();
  const navigate = useNavigate();
  const me = useMe().data;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Account" />}>
        <UserIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {me && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="grid gap-0.5 font-normal">
              <span className="truncate text-foreground">{me.email}</span>
              <span>
                {me.live.busy} busy · {me.live.sessions} running
              </span>
              <span>
                {me.live.today.cost === null ? "unpriced" : money(me.live.today.cost)} today ·{" "}
                {plural(me.live.sessionsToday, "session", "sessions")}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </DropdownMenuGroup>
        )}
        <DropdownMenuItem onClick={() => navigate({ to: "/settings/hosts" })}>Settings</DropdownMenuItem>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={colorTheme} onValueChange={(value) => chooseColorTheme(value as ColorTheme)}>
            {COLOR_THEMES.map((theme) => (
              <DropdownMenuRadioItem key={theme.value} value={theme.value}>
                {theme.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Mode</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={choice} onValueChange={(value) => choose(value as ThemeChoice)}>
            {MODES.map((mode) => (
              <DropdownMenuRadioItem key={mode.choice} value={mode.choice}>
                {mode.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SideLink({
  to,
  label,
  icon: Icon,
  collapsed,
  count,
}: {
  to: string;
  label: string;
  icon: typeof KanbanIcon;
  collapsed: boolean;
  count?: string;
}) {
  return (
    <Tooltip disabled={!collapsed}>
      <TooltipTrigger
        render={
          <Link
            to={to}
            activeOptions={{ exact: to === "/", includeSearch: false }}
            className={cn(
              "flex h-10 items-center gap-3 rounded-md px-3 text-sm text-muted-foreground hover:bg-card/70 hover:text-foreground data-[status=active]:bg-card data-[status=active]:text-foreground data-[status=active]:shadow-xs",
              collapsed && "justify-center px-0",
            )}
          />
        }
      >
        <Icon className="size-[18px] shrink-0" aria-hidden="true" />
        {collapsed ? <span className="sr-only">{label}</span> : label}
        {!collapsed && count && (
          <span className="tint ml-auto rounded-full px-1.5 text-xs [--c:var(--state-open)]">{count}</span>
        )}
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function SignedOutBanner() {
  return (
    <div
      role="alert"
      className="tint mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md px-4 py-2.5 text-sm [--c:var(--fabric-warn)] md:mx-10"
    >
      {LAPSED}.
      <Button size="sm" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}

// The frame every page sits in: a sidebar that collapses to icons and remembers it, a top bar with the
// one app-wide search, the primary action and the account menu, and on a phone a floating tab bar
// instead of the sidebar. The sidebar and the top bar paint nothing, so the page's gradient runs
// behind them, and only main scrolls. The right-hand panel anchors to this frame.
export function Shell() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === "1");
  const lapsed = useSignedOut();
  useWorkEvents(!lapsed);
  const me = useQuery(meQuery);
  const decisions = useQuery(decisionQueue);
  const waiting = decisions.data?.entries.length;
  const count =
    waiting === undefined || waiting === 0 ? undefined : waiting === PM_COUNT_LIMIT ? `${waiting}+` : String(waiting);
  const sections = SECTIONS.filter((section) => section.to !== "/artifacts" || me.data?.artifacts !== false);
  const collapse = (next: boolean) => {
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
  };
  const tabClass =
    "flex flex-1 flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] text-muted-foreground data-[status=active]:text-foreground";
  return (
    <TooltipProvider delay={300}>
      <div className="flex h-svh flex-col">
        {lapsed && <SignedOutBanner />}
        <div className="@container relative flex min-h-0 flex-1">
          <aside
            className={cn(
              "hidden shrink-0 flex-col gap-6 px-3 py-5 transition-[width] duration-200 md:flex",
              collapsed ? "w-[76px]" : "w-[248px]",
            )}
          >
            <header className={cn("flex items-center gap-2", collapsed && "flex-col")}>
              <Link
                to="/"
                className={cn(
                  "flex h-10 items-center gap-2.5 px-3 text-[1.05rem] tracking-[.03em]",
                  collapsed && "px-0",
                )}
              >
                <Logo className="size-[22px] shrink-0" />
                {!collapsed && "recall"}
              </Link>
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(!collapsed && "ml-auto")}
                aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
                onClick={() => collapse(!collapsed)}
              >
                {collapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
              </Button>
            </header>
            <nav aria-label="Sections" className="sidebar-nav grid gap-1">
              {sections.map((section) => (
                <SideLink
                  key={section.to}
                  {...section}
                  collapsed={collapsed}
                  count={section.to === "/decisions" ? count : undefined}
                />
              ))}
            </nav>
            <SideLink to="/settings/hosts" label="Settings" icon={SettingsIcon} collapsed={collapsed} />
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-14 shrink-0 items-center gap-2 px-4 md:px-10">
              <TopSearch />
              <Button
                nativeButton={false}
                render={<Link to="/projects/new" />}
                className="ml-auto hidden md:inline-flex"
              >
                <PlusIcon /> New project
              </Button>
              <AccountMenu />
            </header>
            <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-28 md:px-10 md:pt-6">
              <Outlet />
            </main>
          </div>
          <nav
            aria-label="Sections"
            className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-10 flex justify-around gap-1 rounded-lg bg-card p-1 shadow-float md:hidden"
          >
            {PHONE_TABS.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                activeOptions={{ exact: tab.to === "/", includeSearch: false }}
                className={tabClass}
              >
                <tab.icon className="size-5" aria-hidden="true" />
                {tab.label}
              </Link>
            ))}
            <Link
              to="/projects/new"
              className="flex flex-1 flex-col items-center gap-0.5 rounded-md bg-primary py-1.5 text-[11px] text-primary-foreground [&_svg]:size-5"
            >
              <PlusIcon />
              New
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger render={<button type="button" className={tabClass} />}>
                <MoreHorizontalIcon className="size-5" aria-hidden="true" />
                More
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top">
                {PHONE_MORE.filter((tab) => tab.to !== "/artifacts" || me.data?.artifacts !== false).map((tab) => (
                  <DropdownMenuItem key={tab.to} render={<Link to={tab.to} />}>
                    <tab.icon /> {tab.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </nav>
        </div>
      </div>
    </TooltipProvider>
  );
}
