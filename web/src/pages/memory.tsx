import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { MEMORY_SORTS } from "../../../src/listing";
import { DEFAULT_MIN_SCORE, FRESH_WINDOW_DAYS, SEARCH_RESULTS } from "../../../src/model";
import { api, type Schemas, settled } from "../api";
import type { Search } from "../app";
import { ListEnd, SearchBox, SortPicker } from "../components/listing";
import { Chips, EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { age, plural } from "../format";

const TYPES: Schemas["MemoryType"][] = ["User", "Feedback", "Project", "Reference"];

const TYPE_COLOUR: Record<Schemas["MemoryType"], string> = {
  User: "var(--t-user)",
  Feedback: "var(--t-feedback)",
  Project: "var(--t-project)",
  Reference: "var(--t-reference)",
};

const TypeBadge = ({ type }: { type: Schemas["MemoryType"] }) => (
  <Badge>
    <i className="inline-block size-2 rounded-full" style={{ background: TYPE_COLOUR[type] }} />
    {type.toLowerCase()}
  </Badge>
);

const MemoryCard = ({ memory, score }: { memory: Schemas["Memory"]; score: number | null }) => (
  <li className="grid content-start gap-1.5 rounded-lg border bg-card p-3">
    <p className="flex items-center justify-between gap-2">
      <Link
        to="/memory/$memoryName"
        params={{ memoryName: memory.memoryName }}
        className="font-medium text-primary hover:underline wrap-anywhere"
      >
        {memory.memoryName}
      </Link>
      <TypeBadge type={memory.type} />
    </p>
    <p className="text-sm">{memory.description}</p>
    {memory.tags.length > 0 && (
      <p className="flex flex-wrap gap-1">
        {memory.tags.map((tag) => (
          <span key={tag} className="rounded bg-muted px-1.5 text-xs text-muted-foreground">
            {tag}
          </span>
        ))}
      </p>
    )}
    <p className="flex gap-3 text-xs text-muted-foreground">
      <span>{memory.recallCount === 0 ? "never recalled" : plural(memory.recallCount, "recall", "recalls")}</span>
      {score !== null && <span>score {score.toFixed(3)}</span>}
    </p>
  </li>
);

// Memories newest created first, narrowed by tag and type, and a search that runs the hybrid
// ranking the CLI runs at its default floor. Browsing reads without recalling: nothing here moves a
// memory's recall count.
export const MemoryPage = () => {
  const search: Search = useSearch({ strict: false });
  const { q = "", tag = "", type = "", sort = "", cursor = "" } = search;
  const types = TYPES.filter((one) => one === type);
  const counts = useQuery({ queryKey: ["memory-counts"], queryFn: () => settled(api.GET("/v2/stats/memories")) });
  const listed = useQuery({
    queryKey: ["memories", tag, type, sort, cursor],
    enabled: q === "",
    queryFn: () =>
      settled(
        api.GET("/v2/memories", {
          params: {
            query: {
              tags: tag === "" ? [] : [tag],
              type: types,
              cursor,
              sort: MEMORY_SORTS.some((one) => one.key === sort) ? (sort as "newest" | "name" | "recalled") : undefined,
            },
          },
        }),
      ),
  });
  // The dashboard sits at no repo, so it names no scope to rank by: the tag narrows the search
  // and score settles the rest. A type narrows the hits the search answers.
  const found = useQuery({
    queryKey: ["memory-search", q, tag],
    enabled: q !== "",
    queryFn: () =>
      settled(
        api.POST("/v2/memories/search", {
          body: {
            query: q,
            scope: tag === "" ? [] : [tag],
            preferScope: [],
            limit: SEARCH_RESULTS,
            minScore: DEFAULT_MIN_SCORE,
            mode: "Hybrid",
          },
        }),
      ),
  });
  const error = counts.error ?? listed.error ?? found.error;
  if (error) return <Problem error={error} />;
  if (counts.data === undefined) return <Loading />;
  const total = counts.data.total;
  const cards: Array<{ memory: Schemas["Memory"]; score: number | null }> =
    q === ""
      ? (listed.data?.memories ?? []).map((memory) => ({ memory, score: null }))
      : (found.data?.results ?? [])
          .filter((hit) => types.length === 0 || types.includes(hit.memory.type))
          .map((hit) => ({ memory: hit.memory, score: hit.score }));
  const pending = q === "" ? listed.data === undefined : found.data === undefined;
  return (
    <>
      <PageHeader title="Memory" meta={plural(total, "memory", "memories")} />
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1">
            <SearchBox
              key={`${q} ${tag}`}
              search={search}
              placeholder="Search memories…"
              fields={[{ param: "tag", placeholder: "tag" }]}
            />
          </div>
          {q === "" && <SortPicker search={search} sorts={MEMORY_SORTS} />}
        </div>
        <Chips
          label="Filter by type"
          all={`All ${total}`}
          active={type}
          chips={TYPES.filter((one) => counts.data.byType.some((entry) => entry.type === one) || one === type).map(
            (one) => ({
              value: one,
              label: `${one.toLowerCase()} ${counts.data.byType.find((entry) => entry.type === one)?.count ?? 0}`,
            }),
          )}
          to={(value) => ({ ...search, type: value, cursor: "" })}
        />
        <ul className="flex flex-wrap gap-4 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">{counts.data.recalled}</strong> recalled
          </li>
          <li>
            <strong className="text-foreground">{total - counts.data.recalled}</strong> never recalled
          </li>
          <li>
            <strong className="text-foreground">{counts.data.fresh}</strong> new in {FRESH_WINDOW_DAYS} days
          </li>
        </ul>
        {pending ? (
          <Loading />
        ) : cards.length === 0 ? (
          q === "" ? (
            <EmptyState headline="No memory is saved yet." hint="Save one with recall save." />
          ) : (
            <EmptyState headline="No memory matches this search." hint="Clear the search to read every memory." />
          )
        ) : (
          <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => (
              <MemoryCard key={card.memory.memoryId} memory={card.memory} score={card.score} />
            ))}
          </ol>
        )}
        {q === "" && listed.data !== undefined && (
          <ListEnd search={search} nextCursor={listed.data.nextCursor} cut={false} noun="memories" />
        )}
      </div>
    </>
  );
};

export const MemoryBodyPage = () => {
  const { memoryName = "" } = useParams({ strict: false });
  const read = useQuery({
    queryKey: ["memory", memoryName],
    queryFn: () => settled(api.GET("/v2/memories/{memoryName}", { params: { path: { memoryName } } })),
  });
  if (read.error) return <Problem error={read.error} />;
  if (read.data === undefined) return <Loading />;
  const { memory } = read.data;
  const now = Date.now();
  const saved = `saved ${age(memory.createdAt, now)} ago`;
  const recalls = memory.recallCount === 0 ? "never recalled" : `recalled ${memory.recallCount}×`;
  return (
    <>
      <PageHeader title={memory.memoryName} meta={`${memory.type.toLowerCase()} · ${saved}`} />
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">
          {[memory.type.toLowerCase(), ...memory.tags, recalls, saved].join(" · ")}
        </p>
        <p>{memory.description}</p>
        <pre className="rounded-lg border bg-card p-4 font-mono text-sm whitespace-pre-wrap wrap-anywhere">
          {memory.body}
        </pre>
        <Link to="/memory" className="text-sm text-primary hover:underline">
          Back to memories
        </Link>
      </div>
    </>
  );
};
