import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeftIcon } from "lucide-react";
import { ListSearch, SortPicker } from "@/components/app/list-controls";
import { Blank, Dot, FirstPage, Loading, NextPage, Problem, Tag } from "@/components/app/parts";
import { PageHeader } from "@/components/shell/page-header";
import { api, type Schemas, settled } from "@/lib/api.ts";
import { emojify } from "@/lib/emoji.ts";
import { age, plural } from "@/lib/format.ts";
import { all, one, type Search } from "@/lib/search-params.ts";
import { MEMORY_SORTS, sortKey } from "../../../src/listing";

type MemoryType = Schemas["MemoryType"];

const TYPES: MemoryType[] = ["User", "Feedback", "Project", "Reference"];

const TYPE_COLOR: Record<MemoryType, string> = {
  User: "--memory-user",
  Feedback: "--memory-feedback",
  Project: "--memory-project",
  Reference: "--memory-reference",
};

// What a Memory address asks for, read off the router's search, which keeps every value of a repeated
// parameter, so a link the page writes carries the same list forward.
const memoryAsk = (search: Search) => {
  const since = one(search.since);
  const limit = Number(one(search.limit));
  return {
    q: one(search.q),
    tags: [...all(search.tag), ...all(search.tags)],
    types: all(search.type)
      .map((value) => TYPES.find((type) => type.toLowerCase() === value.toLowerCase()))
      .filter((type): type is MemoryType => type !== undefined),
    since: /^\d+$/.test(since) ? new Date(Number(since)).toISOString() : since === "" ? undefined : since,
    limit: Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : undefined,
    sort: one(search.sort),
    cursor: one(search.cursor),
  };
};

// What the search runs at: the CLI's own defaults, the most the contract takes at its floor score.
const SEARCH_LIMIT = 25;
const MIN_SCORE = 0.55;
const FRESH_DAYS = 30;

function Detail({ name }: { name: string }) {
  const read = useQuery({
    queryKey: ["memory", name],
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/memories/{memoryName}", { params: { path: { memoryName: name } }, signal })),
  });
  if (read.error) return <Problem error={read.error} what="The memory" retry={() => void read.refetch()} />;
  if (read.data === undefined) return <Loading />;
  const { memory } = read.data;
  const now = Date.now();
  return (
    <article className="grid gap-5">
      <Link
        to="/memory"
        className="inline-flex items-center gap-1.5 text-sm text-faint hover:text-foreground lg:hidden"
      >
        <ArrowLeftIcon className="size-4" />
        Memories
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <Tag color={TYPE_COLOR[memory.type]}>{memory.type.toLowerCase()}</Tag>
        {memory.tags.map((tag) => (
          <Link key={tag} to="/memory" search={{ tag }}>
            <Tag color="--fabric-faint">{tag}</Tag>
          </Link>
        ))}
      </div>
      <h2 className="text-2xl font-title wrap-anywhere">{memory.memoryName}</h2>
      <p className="text-lg text-muted-foreground">{emojify(memory.description)}</p>
      <div className="max-w-[75ch] leading-relaxed whitespace-pre-wrap wrap-anywhere">{emojify(memory.body)}</div>
      <p className="text-xs text-faint">
        Saved {age(memory.createdAt, now)} ago · updated {age(memory.updatedAt, now)} ago ·{" "}
        {memory.lastRecalledAt === null
          ? "never recalled"
          : `recalled ${plural(memory.recallCount, "time", "times")}, last ${age(memory.lastRecalledAt, now)} ago`}
        . Reading it here does not count as a recall.
      </p>
    </article>
  );
}

// The memories as a list beside the one open, narrowed by type and tag or searched by meaning.
// Browsing reads without recalling: nothing here moves a memory's recall count.
export function MemoryPage() {
  const search: Search = useSearch({ strict: false });
  const { memoryName } = useParams({ strict: false });
  const { q, tags, types, since, limit, sort, cursor } = memoryAsk(search);
  const type = types.length === 1 ? (types[0] ?? "") : "";
  const counts = useQuery({
    queryKey: ["memory-counts"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/stats/memories", { signal })),
  });
  const listed = useQuery({
    queryKey: ["memories", tags, types, since, limit, sort, cursor],
    enabled: q === "",
    queryFn: ({ signal }) =>
      settled(
        api.GET("/api/v2/memories", {
          params: { query: { tags, type: types, since, limit, cursor, sort: sortKey(MEMORY_SORTS, sort) } },
          signal,
        }),
      ),
  });
  const found = useQuery({
    queryKey: ["memory-search", q, tags, types],
    enabled: q !== "",
    queryFn: ({ signal }) =>
      settled(
        api.POST("/api/v2/memories/search", {
          body: {
            query: q,
            scope: tags,
            preferScope: [],
            limit: SEARCH_LIMIT,
            minScore: MIN_SCORE,
            mode: "Hybrid",
            type: types,
          },
          signal,
        }),
      ),
  });
  const error = counts.error ?? listed.error ?? found.error;
  if (error)
    return (
      <Problem
        error={error}
        what="The memories"
        retry={() => void [counts, listed, found].find((read) => read.error)?.refetch()}
      />
    );
  const rows: Array<{ memory: Schemas["Memory"]; score: number | null }> =
    q === ""
      ? (listed.data?.memories ?? []).map((memory) => ({ memory, score: null }))
      : (found.data?.results ?? []).map((hit) => ({ memory: hit.memory, score: hit.score }));
  const pending = q === "" ? listed.data === undefined : found.data === undefined;
  const total = counts.data?.total ?? 0;
  const now = Date.now();
  return (
    <div className="grid gap-5">
      <PageHeader title="Memory">
        {counts.data !== undefined && (
          <span className="text-sm text-muted-foreground">
            {plural(total, "memory", "memories")} · {counts.data.recalled} recalled · {total - counts.data.recalled}{" "}
            never recalled · {counts.data.fresh} new in {FRESH_DAYS} days
          </span>
        )}
      </PageHeader>
      <div className="grid gap-8 lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)] lg:items-start">
        <div className={cn("grid gap-4", memoryName !== undefined && "max-lg:hidden")}>
          <ListSearch key={q} search={search} placeholder="Search memories" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <nav aria-label="Filter by type" className="flex flex-wrap gap-1">
              {[
                { value: "", label: `All ${total}` },
                ...TYPES.map((one) => ({
                  value: one,
                  label: `${one.toLowerCase()} ${counts.data?.byType.find((entry) => entry.type === one)?.count ?? 0}`,
                })),
              ].map((choice) => (
                <Link
                  key={choice.value}
                  to="."
                  search={{ ...search, type: choice.value, cursor: "" }}
                  aria-current={choice.value === type ? "true" : undefined}
                  className="rounded-md px-2.5 py-1 text-sm text-muted-foreground hover:bg-card/70 aria-[current=true]:bg-card aria-[current=true]:text-foreground aria-[current=true]:shadow-xs"
                >
                  {choice.label}
                </Link>
              ))}
            </nav>
            {q === "" && <SortPicker search={search} sorts={MEMORY_SORTS} />}
          </div>
          {pending ? (
            <Loading />
          ) : rows.length === 0 ? (
            <Blank
              title={q === "" ? "No memory matches." : "No memory matches this search."}
              hint={
                q === "" ? "Save one with recall save, or clear the filters." : "Clear the search to read every memory."
              }
            />
          ) : (
            <ol className="grid gap-1">
              {rows.map(({ memory, score }) => (
                <li key={memory.memoryId}>
                  <Link
                    to="/memory/$memoryName"
                    params={{ memoryName: memory.memoryName }}
                    search={search}
                    className={cn(
                      "grid gap-1 rounded-lg px-4 py-3 hover:bg-card/70",
                      memory.memoryName === memoryName && "bg-card shadow-soft",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Dot color={TYPE_COLOR[memory.type]} />
                      <span className="truncate">{memory.memoryName}</span>
                      <span className="ml-auto shrink-0 text-xs text-faint">
                        {score !== null
                          ? `score ${score.toFixed(2)}`
                          : memory.lastRecalledAt === null
                            ? "never recalled"
                            : `recalled ${age(memory.lastRecalledAt, now)} ago`}
                      </span>
                    </span>
                    <span className="line-clamp-2 text-sm text-muted-foreground">{emojify(memory.description)}</span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
          {q === "" && listed.data !== undefined && (
            <div className="flex flex-wrap gap-2">
              <FirstPage cursor={cursor} />
              <NextPage cursor={listed.data.nextCursor} cut={false} noun="memories" />
            </div>
          )}
        </div>
        <section
          className={cn("rounded-2xl bg-card p-7 shadow-soft sm:p-10", memoryName === undefined && "max-lg:hidden")}
        >
          {memoryName === undefined ? (
            <p className="py-10 text-muted-foreground">Pick a memory to read it.</p>
          ) : (
            <Detail key={memoryName} name={memoryName} />
          )}
        </section>
      </div>
    </div>
  );
}
