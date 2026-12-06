import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDownIcon, ArrowUpIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { one } from "../app";
import { EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { busyAt } from "../components/session-card";
import { useTriageCommands, useTriageRows } from "../components/triage";
import { Badge, Dot } from "../components/ui/badge";
import { Input, NativeSelect } from "../components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { EmojiText } from "../emoji";
import { age, focusLine, LIVE_WITHIN_MS, plural, repoAtBranch } from "../format";
import { cn } from "../lib";
import { sessionList } from "../session-queries";

const columns = [
  { key: "state", label: "State", className: "max-sm:w-[76px]" },
  { key: "name", label: "Name", className: undefined },
  { key: "host", label: "Host", className: "max-sm:hidden" },
  { key: "repo", label: "Repo", className: "max-sm:hidden" },
  { key: null, label: "Prompt", className: "max-sm:hidden" },
  { key: "age", label: "Age", className: "text-right max-sm:hidden" },
  { key: "idle", label: "Idle", className: "text-right max-sm:w-[56px]" },
] as const;

export const SessionsPage = () => {
  const listed = useQuery(sessionList);
  const search = useSearch({ from: "/sessions" });
  const navigate = useNavigate({ from: "/sessions" });
  const input = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [filtering, setFiltering] = useState(false);
  const q = one(search.q);
  const needle = q.trim().toLowerCase();
  const state = one(search.state);
  const sort = columns.find(({ key }) => key === one(search.sort))?.key ?? "idle";
  const dir = one(search.dir) === "desc" ? "desc" : "asc";
  const now = listed.dataUpdatedAt;
  const sessions = (listed.data?.sessions ?? [])
    .filter((session) => now - Date.parse(session.seenAt) < LIVE_WITHIN_MS)
    .map((session) => {
      const busy = busyAt(session.lastActivityAt, now);
      const repository = repoAtBranch(session.repo, session.branch);
      const started = Date.parse(session.startedAt);
      const active = Date.parse(session.lastActivityAt);
      const order = {
        state: Number(!busy),
        name: session.label.toLowerCase(),
        host: session.hostLabel.toLowerCase(),
        repo: repository.toLowerCase(),
        age: -started,
        idle: -active,
      };
      return { ...session, busy, repository, started, active, order, prompt: focusLine(session.focus).latest };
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
      const left = a.order[sort];
      const right = b.order[sort];
      return (left < right ? -1 : left > right ? 1 : 0) * (dir === "asc" ? 1 : -1) || a.label.localeCompare(b.label);
    });

  const open = (sessionId: string) => void navigate({ to: "/sessions/$sessionId", params: { sessionId } });
  const triage = useTriageRows(
    shown.map(({ sessionId }) => sessionId),
    undefined,
    () => {},
    [],
  );
  const focused = triage.focused;
  const blur = () => {
    input.current?.blur();
    table.current?.querySelector<HTMLElement>("[data-triage-row][data-focused]")?.focus();
  };
  useTriageCommands([
    ...(sessions.length > 0 ? [{ label: "Focus session filter", keys: ["/"], run: () => input.current?.focus() }] : []),
    ...(focused === undefined ? [] : [{ label: "Open session", keys: ["Enter", "o"], run: () => open(focused) }]),
    ...(filtering ? [{ label: "Leave the filter", keys: ["Escape"], run: blur }] : []),
  ]);

  if (listed.error) return <Problem error={listed.error} />;
  if (listed.data === undefined) return <Loading />;
  const busy = sessions.filter((session) => session.busy).length;
  return (
    <>
      <PageHeader
        title="Sessions"
        description={`${plural(sessions.length, "session", "sessions")} live, ${busy} busy${
          shown.length < sessions.length ? ` · showing ${shown.length}` : ""
        }`}
      />
      {sessions.length === 0 ? (
        <EmptyState
          className="px-0"
          headline="No session is running on any of your hosts."
          hint="A session appears here within a minute of its first prompt."
        />
      ) : (
        <>
          <div className="mb-5 flex gap-2 max-sm:flex-wrap">
            <div className="relative w-full min-w-0 sm:max-w-[420px]">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" />
              <Input
                ref={input}
                type="search"
                value={q}
                placeholder="Filter sessions…"
                aria-label="Filter sessions"
                data-triage-escape=""
                className="rounded-full pl-10 sm:pr-9"
                onChange={(event) =>
                  void navigate({ to: ".", search: { ...search, q: event.target.value }, replace: true })
                }
                onFocus={() => setFiltering(true)}
                onBlur={() => setFiltering(false)}
              />
              <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-sm bg-muted px-1.5 text-xs text-faint sm:block">
                /
              </kbd>
            </div>
            <NativeSelect
              aria-label="State"
              className="shrink-0 rounded-full"
              value={state === "busy" || state === "idle" ? state : ""}
              onChange={(event) =>
                void navigate({ to: ".", search: { ...search, state: event.target.value }, replace: true })
              }
            >
              <option value="">All states</option>
              <option value="busy">Busy</option>
              <option value="idle">Idle</option>
            </NativeSelect>
          </div>
          <Table ref={table} className="max-sm:table-fixed [&_td]:max-sm:px-2 [&_th]:max-sm:px-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {columns.map(({ key, label, className }) => {
                  const active = sort === key;
                  const Arrow = dir === "asc" ? ArrowUpIcon : ArrowDownIcon;
                  return (
                    <TableHead
                      key={label}
                      scope="col"
                      className={className}
                      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
                    >
                      {key === null ? (
                        label
                      ) : (
                        <button
                          type="button"
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-1 py-1 uppercase hover:text-foreground",
                            active && "text-foreground",
                          )}
                          onClick={() =>
                            void navigate({
                              to: ".",
                              search: { ...search, sort: key, dir: active && dir === "asc" ? "desc" : "asc" },
                              replace: true,
                            })
                          }
                        >
                          {label}
                          {active && <Arrow className="size-3 shrink-0" aria-hidden />}
                        </button>
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody className="[&_td]:max-sm:py-2.5">
              {shown.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={columns.length} className="text-muted-foreground">
                    No session matches the filter.{" "}
                    <Link
                      to="."
                      search={{ ...search, q: undefined, state: undefined }}
                      replace
                      className="text-link hover:underline"
                    >
                      Clear filter
                    </Link>
                  </TableCell>
                </TableRow>
              )}
              {shown.map(({ sessionId, busy, label, hostLabel, repository, prompt, started, active }) => (
                <TableRow
                  key={sessionId}
                  {...triage.row(sessionId)}
                  data-focused={focused === sessionId || undefined}
                  tabIndex={0}
                  onFocus={triage.onRowFocus(sessionId)}
                  onClick={(event) => {
                    if (event.target instanceof Element && !event.target.closest("a")) open(sessionId);
                  }}
                  className={cn(
                    "cursor-pointer focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-link",
                    focused === sessionId && "bg-muted/60",
                  )}
                >
                  <TableCell>
                    <Badge tone={busy ? "live" : "s1"}>
                      {busy && <Dot tone="live" />}
                      {busy ? "busy" : "idle"}
                    </Badge>
                  </TableCell>
                  <TableCell className="sm:max-w-64">
                    <Link
                      to="/sessions/$sessionId"
                      params={{ sessionId }}
                      tabIndex={-1}
                      className="block truncate hover:underline"
                    >
                      {label}
                    </Link>
                    <div className="truncate text-xs text-faint sm:hidden">
                      {hostLabel} · {repository} · <EmojiText text={prompt} />
                    </div>
                  </TableCell>
                  <TableCell className="max-w-40 truncate text-muted-foreground max-sm:hidden" title={hostLabel}>
                    {hostLabel}
                  </TableCell>
                  <TableCell className="max-w-64 truncate max-sm:hidden" title={repository}>
                    {repository}
                  </TableCell>
                  <TableCell className="w-full max-w-0 truncate text-muted-foreground max-sm:hidden" title={prompt}>
                    <EmojiText text={prompt} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums max-sm:hidden">
                    {age(started, now)}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">{age(active, now)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </>
  );
};
