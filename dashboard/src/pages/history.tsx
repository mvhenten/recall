import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { HISTORY_SORTS, sortKey } from "../../../src/listing";
import { api, type Schemas, settled } from "../api";
import { all, one, type Search } from "../app";
import { ListEnd, SearchBox, SortPicker } from "../components/listing";
import { EmptyState, Eyebrow, Loading, PageHeader, Problem } from "../components/parts";
import { PillFilter } from "../components/pill-filter";
import { Focus } from "../components/session-card";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { labelled, plural, repoAtBranch, sessionDuration } from "../format";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const clock = (at: string): string => new Date(at).toISOString().slice(11, 16);

const byDay = (sessions: Schemas["PastSession"][]) => {
  const groups: Array<{ day: string; sessions: Schemas["PastSession"][] }> = [];
  for (const session of sessions) {
    const day = session.lastActivityAt.slice(0, 10);
    const open = groups.at(-1);
    if (open?.day === day) open.sessions.push(session);
    else groups.push({ day, sessions: [session] });
  }
  return groups;
};

// Only the values the account holds are offered, plus those in force, so a filter never offers
// a row that cannot exist.
const offered = (values: string[], active: string[]): string[] => {
  const present = new Set(values.filter((value) => value !== ""));
  for (const value of active) present.add(value);
  return [...present].sort();
};

const emptyOf = (search: Search) => {
  if ((search.q ?? "") !== "")
    return { headline: "No session matches this search.", hint: "Clear the search to read every session." };
  if (all(search.host).length > 0 || all(search.repo).length > 0) {
    return { headline: "No session matches this filter.", hint: "Clear the filter to read every host and every repo." };
  }
  return {
    headline: "No session is in your history yet.",
    hint: "A session lands here as soon as it syncs, and stays.",
  };
};

// Every session ever synced, by UTC day, narrowed by host and repo or searched by what it was about.
// The API takes one host and one repo, so two or more of either are applied to each page here.
export const HistoryPage = () => {
  const search: Search = useSearch({ strict: false });
  const [q, sort, cursor] = [one(search.q), one(search.sort), one(search.cursor)];
  const [hosts, repos] = [all(search.host), all(search.repo)];
  const [host, repo] = [hosts.length === 1 ? (hosts[0] ?? "") : "", repos.length === 1 ? (repos[0] ?? "") : ""];
  const page = useQuery({
    queryKey: ["history", q, host, repo, sort, cursor],
    queryFn: () =>
      settled(
        api.GET("/api/v2/history/sessions", {
          params: { query: { q, host, repo, cursor, sort: sortKey(HISTORY_SORTS, sort) } },
        }),
      ),
  });
  const sessions = (page.data?.sessions ?? []).filter(
    (session) =>
      (hosts.length < 2 || hosts.includes(session.host)) && (repos.length < 2 || repos.includes(session.repo)),
  );
  const filters = useQuery({
    queryKey: ["history-filters"],
    queryFn: () => settled(api.GET("/api/v2/history/filters")),
  });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/api/v2/labels")) });
  const error = page.error ?? filters.error;
  if (error) return <Problem error={error} />;
  return (
    <>
      <PageHeader title="History" description="Every session that ever synced, kept for good" />
      <div className="grid gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox
            key={q}
            search={search}
            placeholder="Search what sessions were about…"
            className="min-w-64 flex-1"
          />
          <SortPicker search={search} sorts={HISTORY_SORTS} />
        </div>
        {filters.data !== undefined && (
          <div className="grid gap-2">
            <PillFilter
              param="host"
              noun="host"
              tone="s1"
              search={search}
              choices={offered(filters.data.hosts, hosts).map((value) => ({
                value,
                label: labelled(labels.data?.hosts, value),
              }))}
            />
            <PillFilter
              param="repo"
              noun="repo"
              tone="s3"
              search={search}
              choices={offered(filters.data.repos, repos).map((value) => ({ value, label: value }))}
            />
          </div>
        )}
        {page.data === undefined ? (
          <Loading />
        ) : sessions.length === 0 ? (
          <Card>
            <EmptyState {...emptyOf(search)} />
          </Card>
        ) : (
          byDay(sessions).map((group) => (
            <section key={group.day} className="grid gap-3">
              <Eyebrow>
                {WEEKDAYS[new Date(`${group.day}T00:00:00Z`).getUTCDay()]} · {group.day} ·{" "}
                {plural(group.sessions.length, "session", "sessions")}
              </Eyebrow>
              <Card className="p-2">
                <ol>
                  {group.sessions.map((session) => (
                    <li key={session.sessionId}>
                      <Link
                        to="/sessions/$sessionId"
                        params={{ sessionId: session.sessionId }}
                        className="grid gap-1 rounded-md px-4 py-3.5 hover:bg-muted/60 md:grid-cols-[110px_minmax(0,1fr)_auto] md:gap-5"
                      >
                        <span className="text-sm text-faint tabular-nums">
                          {clock(session.startedAt)}–{clock(session.lastActivityAt)}
                        </span>
                        <span className="grid min-w-0 gap-0.5">
                          <span className="flex flex-wrap items-center gap-2">
                            {session.label}
                            <span className="text-xs text-faint">{session.hostLabel}</span>
                            {session.running && <Badge tone="live">running</Badge>}
                          </span>
                          <Focus focus={session.focus} className="line-clamp-2 text-sm text-muted-foreground" />
                        </span>
                        <span className="flex gap-3 text-xs text-faint md:justify-end">
                          <span className="truncate">{repoAtBranch(session.repo, session.branch)}</span>
                          <span
                            title={
                              session.openMs === null ? "Estimated time in turns" : "Open time: no archived transcript"
                            }
                          >
                            {session.openMs === null
                              ? `~${sessionDuration(session.estimatedTurnMs ?? 0)}`
                              : `${sessionDuration(session.openMs)} open`}
                          </span>
                          <span>{plural(session.prompts, "prompt", "prompts")}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              </Card>
            </section>
          ))
        )}
        {page.data !== undefined && (
          <ListEnd search={search} nextCursor={page.data.nextCursor} cut={page.data.cut} noun="sessions" />
        )}
      </div>
    </>
  );
};
