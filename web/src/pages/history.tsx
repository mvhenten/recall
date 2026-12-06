import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { HISTORY_SORTS } from "../../../src/listing";
import { usageDay } from "../../../src/model";
import { api, type Schemas, settled } from "../api";
import type { Search } from "../app";
import { ListEnd, SearchBox, SortPicker } from "../components/listing";
import { Chips, EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { SessionRow } from "../components/session-row";
import { labelled } from "../format";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const clock = (at: string): string => new Date(at).toISOString().slice(11, 16);

const span = (ms: number): string => {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
};

const byDay = (sessions: Schemas["PastSession"][]) => {
  const groups: Array<{ day: string; sessions: Schemas["PastSession"][] }> = [];
  for (const session of sessions) {
    const day = usageDay(Date.parse(session.lastActivityAt));
    const open = groups.at(-1);
    if (open?.day === day) open.sessions.push(session);
    else groups.push({ day, sessions: [session] });
  }
  return groups;
};

// Only the values the account holds get a chip, plus the one that is active, so a filter never
// offers a row that cannot exist.
const offered = (values: string[], active: string): string[] => {
  const present = new Set(values.filter((value) => value !== ""));
  if (active !== "") present.add(active);
  return [...present].sort();
};

const emptyOf = (search: Search) => {
  if ((search.q ?? "") !== "") {
    return { headline: "No session matches this search.", hint: "Clear the search to read every session." };
  }
  if ((search.host ?? "") !== "" || (search.repo ?? "") !== "") {
    return { headline: "No session matches this filter.", hint: "Clear the filter to read every host and every repo." };
  }
  return {
    headline: "No session is in your history yet.",
    hint: "A session lands here as soon as it syncs, and stays forever.",
  };
};

export const HistoryPage = () => {
  const search: Search = useSearch({ strict: false });
  const { q = "", host = "", repo = "", sort = "", cursor = "" } = search;
  const page = useQuery({
    queryKey: ["history", q, host, repo, sort, cursor],
    queryFn: () =>
      settled(
        api.GET("/v2/history/sessions", {
          params: {
            query: {
              q,
              host,
              repo,
              cursor,
              sort: HISTORY_SORTS.some((one) => one.key === sort) ? (sort as "newest" | "agent") : undefined,
            },
          },
        }),
      ),
  });
  const filters = useQuery({ queryKey: ["history-filters"], queryFn: () => settled(api.GET("/v2/history/filters")) });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/v2/labels")) });
  const error = page.error ?? filters.error ?? labels.error;
  if (error) return <Problem error={error} />;
  return (
    <>
      <PageHeader title="History" meta="kept forever" />
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1">
            <SearchBox key={q} search={search} placeholder="Search sessions…" />
          </div>
          <SortPicker search={search} sorts={HISTORY_SORTS} />
        </div>
        {filters.data !== undefined && (
          <>
            <Chips
              label="Filter by host"
              all="All hosts"
              active={host}
              chips={offered(filters.data.hosts, host).map((value) => ({
                value,
                label: labelled(labels.data?.hosts, value),
              }))}
              to={(value) => ({ ...search, host: value, cursor: "" })}
            />
            <Chips
              label="Filter by repo"
              all="All repos"
              active={repo}
              chips={offered(filters.data.repos, repo).map((value) => ({ value, label: value }))}
              to={(value) => ({ ...search, repo: value, cursor: "" })}
            />
          </>
        )}
        {page.data === undefined ? (
          <Loading />
        ) : page.data.sessions.length === 0 ? (
          <EmptyState {...emptyOf(search)} />
        ) : (
          byDay(page.data.sessions).map((group) => (
            <section key={group.day} className="grid gap-1">
              <h2 className="text-sm font-semibold">
                {group.day} · {WEEKDAYS[new Date(`${group.day}T00:00:00Z`).getUTCDay()]}
              </h2>
              <ol className="rounded-lg border bg-card">
                {group.sessions.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    busy={false}
                    state={
                      <>
                        {clock(session.startedAt)}–{clock(session.lastActivityAt)}
                        {session.running && <span className="ml-2 text-live">running</span>}
                      </>
                    }
                    span={span(Date.parse(session.lastActivityAt) - Date.parse(session.startedAt))}
                  />
                ))}
              </ol>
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
