import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { PanelLeftCloseIcon, PanelLeftOpenIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { type Column, DataTable } from "@/components/app/data-table";
import { ListSearch, SortPicker } from "@/components/app/list-controls";
import { Blank, FirstPage, Loading, NextPage, Problem, Tag } from "@/components/app/parts";
import { Focus } from "@/components/app/session-parts";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { api, type Schemas, settled } from "@/lib/api.ts";
import { labelled, plural, repoAtBranch, sessionDuration } from "@/lib/format.ts";
import { all, one, type Search } from "@/lib/search-params.ts";
import { HISTORY_SORTS, sortKey } from "../../../src/listing";

type Past = Schemas["PastSession"];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const clock = (at: string): string => new Date(at).toISOString().slice(11, 16);
const dayOf = (session: Past): string => {
  const day = session.lastActivityAt.slice(0, 10);
  return `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} · ${day}`;
};

// Only the values the account holds are offered, plus those in force, so a filter never offers a row
// that cannot exist.
const offered = (values: string[], active: string[]): string[] => {
  const present = new Set(values.filter((value) => value !== ""));
  for (const value of active) present.add(value);
  return [...present].sort();
};

const emptyOf = (search: Search): { title: string; hint: string } => {
  if ((search.q ?? "") !== "")
    return { title: "No session matches this search.", hint: "Clear the search to read every session." };
  if (all(search.host).length > 0 || all(search.repo).length > 0)
    return { title: "No session matches this filter.", hint: "Clear the filter to read every host and every repo." };
  return { title: "No session is in your history yet.", hint: "A session lands here as soon as it syncs, and stays." };
};

// Every session ever synced, by UTC day, narrowed by host and repo or searched by what it was about.
// The server filters, sorts and pages; the facets show no counts because the contract carries none.
export function HistoryPage() {
  const search = useSearch({ from: "/history" });
  const navigate = useNavigate({ from: "/history" });
  const [open, setOpen] = useState(true);
  const [q, sort, cursor] = [one(search.q), one(search.sort), one(search.cursor)];
  const [hosts, repos] = [all(search.host), all(search.repo)];
  const page = useQuery({
    queryKey: ["history", q, hosts, repos, sort, cursor],
    queryFn: ({ signal }) =>
      settled(
        api.GET("/api/v2/history/sessions", {
          params: { query: { q, host: hosts, repo: repos, cursor, sort: sortKey(HISTORY_SORTS, sort) } },
          signal,
        }),
      ),
  });
  const filters = useQuery({
    queryKey: ["history-filters"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/history/filters", { signal })),
  });
  const labels = useQuery({
    queryKey: ["labels"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/labels", { signal })),
  });
  const error = page.error ?? filters.error;
  if (error)
    return <Problem error={error} what="The history" retry={() => void (page.error ? page : filters).refetch()} />;

  const toggle = (param: "host" | "repo", value: string, active: string[]): void =>
    void navigate({
      search: (old) => ({
        ...old,
        [param]: active.includes(value) ? active.filter((one) => one !== value) : [...active, value],
        cursor: undefined,
      }),
    });
  const chosen = [
    ...hosts.map((value) => ({ param: "host" as const, value, active: hosts })),
    ...repos.map((value) => ({ param: "repo" as const, value, active: repos })),
  ];
  const columns: Column<Past>[] = [
    {
      id: "time",
      header: "Time",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="text-faint tabular-nums">
          {clock(row.original.startedAt)}–{clock(row.original.lastActivityAt)}
        </span>
      ),
    },
    {
      id: "session",
      header: "Session",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="grid min-w-0 max-w-xl gap-0.5">
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: row.original.sessionId }}
            className="flex flex-wrap items-center gap-2 hover:underline"
          >
            {row.original.label}
            {row.original.running && <Tag color="--fabric-live">running</Tag>}
          </Link>
          <Focus focus={row.original.focus} className="line-clamp-2 text-xs text-muted-foreground" />
        </div>
      ),
    },
    { id: "host", header: "Host", enableSorting: false, cell: ({ row }) => row.original.hostLabel },
    {
      id: "repo",
      header: "Repo",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="block max-w-48 truncate">{repoAtBranch(row.original.repo, row.original.branch)}</span>
      ),
    },
    {
      id: "open",
      header: "Time open",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.openMs === null
          ? `~${sessionDuration(row.original.estimatedTurnMs ?? 0)}`
          : `${sessionDuration(row.original.openMs)} open`,
    },
    {
      id: "prompts",
      header: "Prompts",
      enableSorting: false,
      cell: ({ row }) => plural(row.original.prompts, "prompt", "prompts"),
    },
  ];
  const empty = emptyOf(search);
  return (
    <div className="grid gap-5">
      <PageHeader title="History" />
      <div className="flex flex-col gap-6 sm:flex-row">
        {open && (
          <aside aria-label="Filters" className="grid shrink-0 content-start gap-5 sm:w-52">
            <div className="flex items-center">
              <h2 className="text-sm font-label">Filters</h2>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto"
                aria-label="Hide filters"
                onClick={() => setOpen(false)}
              >
                <PanelLeftCloseIcon />
              </Button>
            </div>
            {(
              [
                ["host", "hosts", filters.data?.hosts ?? [], hosts],
                ["repo", "repos", filters.data?.repos ?? [], repos],
              ] as const
            ).map(([param, legend, values, active]) => (
              <fieldset key={param} className="grid gap-2">
                <legend className="mb-1 text-xs tracking-label text-faint uppercase">{legend}</legend>
                {offered(values, [...active]).map((value) => (
                  <Label key={value} className="flex items-center gap-2 font-body">
                    <Checkbox
                      checked={active.includes(value)}
                      onCheckedChange={() => toggle(param, value, [...active])}
                    />
                    <span className="truncate">{param === "host" ? labelled(labels.data?.hosts, value) : value}</span>
                  </Label>
                ))}
              </fieldset>
            ))}
          </aside>
        )}
        <section className="grid min-w-0 flex-1 content-start gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {!open && (
              <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
                <PanelLeftOpenIcon /> Filters
              </Button>
            )}
            <ListSearch search={search} placeholder="Search what sessions were about" className="w-full max-w-sm" />
            <SortPicker search={search} sorts={HISTORY_SORTS} />
            {chosen.map(({ param, value, active }) => (
              <Badge
                key={param + value}
                variant="secondary"
                render={<button type="button" onClick={() => toggle(param, value, active)} />}
              >
                {value} <XIcon />
              </Badge>
            ))}
            {chosen.length > 0 && (
              <Button
                variant="link"
                size="sm"
                render={<Link to="/history" search={{ q: q || undefined, sort: sort || undefined }} />}
                nativeButton={false}
              >
                Clear filters
              </Button>
            )}
          </div>
          {page.data === undefined ? (
            <Loading />
          ) : (
            <DataTable
              columns={columns}
              data={page.data.sessions}
              rowKey={(row) => row.sessionId}
              groupOf={dayOf}
              empty={<Blank title={empty.title} hint={empty.hint} />}
            />
          )}
          {page.data !== undefined && (
            <div className="flex flex-wrap gap-2">
              <FirstPage cursor={cursor} />
              <NextPage cursor={page.data.nextCursor} cut={page.data.cut} noun="sessions" />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
