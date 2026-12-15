import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Choice } from "@/components/app/choice";
import { type Column, DataTable } from "@/components/app/data-table";
import { singleKey } from "@/components/app/keys.ts";
import { Blank, Loading, Problem, Tag } from "@/components/app/parts";
import { busyAt } from "@/components/app/session-parts";
import { ShortcutsPanel } from "@/components/app/shortcuts";
import { PageHeader } from "@/components/shell/page-header";
import { Input } from "@/components/ui/input";
import { emojify } from "@/lib/emoji.ts";
import { age, focusLine, LIVE_WITHIN_MS, plural, repoAtBranch } from "@/lib/format.ts";
import { one } from "@/lib/search-params.ts";
import { sessionList } from "@/queries.ts";

type Key = "state" | "name" | "host" | "repo" | "age" | "idle";

const KEYS = [
  { keys: ["J", "Down"], does: "Next session" },
  { keys: ["K", "Up"], does: "Previous session" },
  { keys: ["Enter", "O"], does: "Open the session" },
  { keys: ["/"], does: "Filter the sessions" },
];

// The sessions live on any host. /sessions answers the whole live list in one read, so the filter and
// the order are the browser's, and both ride the address.
export function Sessions() {
  const listed = useQuery(sessionList);
  const search = useSearch({ from: "/sessions" });
  const navigate = useNavigate({ from: "/sessions" });
  const input = useRef<HTMLInputElement>(null);
  const [help, setHelp] = useState(false);
  const [row, setRow] = useState(0);
  const q = one(search.q);
  const state = one(search.state);
  const sortKey =
    (["state", "name", "host", "repo", "age", "idle"] as const).find((key) => key === one(search.sort)) ?? "idle";
  const desc = one(search.dir) === "desc";
  const now = listed.dataUpdatedAt;
  const needle = q.trim().toLowerCase();

  const sessions = (listed.data?.sessions ?? [])
    .filter((session) => now - Date.parse(session.seenAt) < LIVE_WITHIN_MS)
    .map((session) => {
      const busy = busyAt(session.lastActivityAt, now);
      const order: Record<Key, string | number> = {
        state: Number(!busy),
        name: session.label.toLowerCase(),
        host: session.hostLabel.toLowerCase(),
        repo: repoAtBranch(session.repo, session.branch).toLowerCase(),
        age: -Date.parse(session.startedAt),
        idle: -Date.parse(session.lastActivityAt),
      };
      return {
        ...session,
        busy,
        order,
        repository: repoAtBranch(session.repo, session.branch),
        prompt: focusLine(session.focus).latest,
      };
    });
  const shown = sessions
    .filter(
      ({ busy, label, hostLabel, repo, branch, focus }) =>
        (state === "busy" ? busy : state === "idle" ? !busy : true) &&
        [label, hostLabel, repo, branch, focus.first, focus.latest].some((value) =>
          value.toLowerCase().includes(needle),
        ),
    )
    .sort((a, b) => {
      const [left, right] = [a.order[sortKey], b.order[sortKey]];
      return (left < right ? -1 : left > right ? 1 : 0) * (desc ? -1 : 1) || a.label.localeCompare(b.label);
    });
  const focused = shown[Math.min(row, shown.length - 1)];

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const pressed = singleKey(event);
      if (pressed === undefined) return;
      if (pressed === "?") setHelp((open) => !open);
      else if (pressed === "/") {
        event.preventDefault();
        input.current?.focus();
      } else if (pressed === "j" || pressed === "ArrowDown") setRow((at) => Math.min(shown.length - 1, at + 1));
      else if (pressed === "k" || pressed === "ArrowUp") setRow((at) => Math.max(0, at - 1));
      else if ((pressed === "Enter" || pressed === "o") && focused)
        void navigate({ to: "/sessions/$sessionId", params: { sessionId: focused.sessionId } });
      else return;
      if (pressed !== "/" && pressed !== "?") event.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [shown.length, focused, navigate]);

  const columns: Column<(typeof shown)[number]>[] = [
    {
      id: "state",
      header: "State",
      accessorFn: (row) => row.order.state,
      cell: ({ row }) => (
        <Tag color={row.original.busy ? "--fabric-live" : "--fabric-chart-1"}>
          {row.original.busy ? "busy" : "idle"}
        </Tag>
      ),
    },
    {
      id: "name",
      header: "Name",
      accessorFn: (row) => row.order.name,
      cell: ({ row }) => (
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: row.original.sessionId }}
          className="block max-w-64 truncate hover:underline"
        >
          {row.original.label}
        </Link>
      ),
    },
    { id: "host", header: "Host", accessorFn: (row) => row.order.host, cell: ({ row }) => row.original.hostLabel },
    { id: "repo", header: "Repo", accessorFn: (row) => row.order.repo, cell: ({ row }) => row.original.repository },
    {
      id: "prompt",
      header: "Prompt",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="block max-w-96 truncate text-muted-foreground">{emojify(row.original.prompt)}</span>
      ),
    },
    {
      id: "age",
      header: "Age",
      accessorFn: (row) => row.order.age,
      cell: ({ row }) => age(Date.parse(row.original.startedAt), now),
    },
    {
      id: "idle",
      header: "Idle",
      accessorFn: (row) => row.order.idle,
      cell: ({ row }) => age(Date.parse(row.original.lastActivityAt), now),
    },
  ];

  if (listed.error) return <Problem error={listed.error} what="The sessions" retry={() => void listed.refetch()} />;
  if (listed.data === undefined) return <Loading />;
  const busyCount = sessions.filter((session) => session.busy).length;
  return (
    <div className="grid gap-5">
      <PageHeader title="Sessions" />
      {sessions.length === 0 ? (
        <Blank
          title="No session is running on any of your hosts."
          hint="A session appears here within a minute of its first prompt."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={input}
                type="search"
                value={q}
                placeholder="Search sessions"
                aria-label="Search sessions"
                className="pl-9"
                onKeyDown={(event) => event.key === "Escape" && event.currentTarget.blur()}
                onChange={(event) =>
                  void navigate({ search: (old) => ({ ...old, q: event.target.value }), replace: true })
                }
              />
            </div>
            <Choice
              label="State"
              className="w-36"
              value={state === "busy" || state === "idle" ? state : "all"}
              options={[
                { value: "all", label: "All states" },
                { value: "busy", label: "Busy" },
                { value: "idle", label: "Idle" },
              ]}
              onChange={(value) =>
                void navigate({
                  search: (old) => ({ ...old, state: value === "all" ? undefined : value }),
                  replace: true,
                })
              }
            />
            <span className="ml-auto text-sm text-muted-foreground">
              {plural(sessions.length, "session", "sessions")} live, {busyCount} busy
              {shown.length < sessions.length ? ` · showing ${shown.length}` : ""} ·{" "}
              <kbd className="rounded-sm bg-muted px-1 text-xs">?</kbd> shortcuts
            </span>
          </div>
          <DataTable
            columns={columns}
            data={shown}
            rowKey={(row) => row.sessionId}
            selected={focused?.sessionId}
            sorting={[{ id: sortKey, desc }]}
            onSortingChange={(next) => {
              const [pick] = next;
              void navigate({
                search: (old) => ({ ...old, sort: pick?.id, dir: pick?.desc ? "desc" : "asc" }),
                replace: true,
              });
            }}
            onRowClick={(row) => void navigate({ to: "/sessions/$sessionId", params: { sessionId: row.sessionId } })}
            empty={
              <span className="text-muted-foreground">
                No session matches the filter.{" "}
                <Link to="." search={{}} replace className="text-link hover:underline">
                  Clear filter
                </Link>
              </span>
            }
          />
        </>
      )}
      {help && <ShortcutsPanel shortcuts={KEYS} onClose={() => setHelp(false)} />}
    </div>
  );
}
