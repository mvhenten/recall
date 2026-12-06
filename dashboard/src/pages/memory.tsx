import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon, TagIcon } from "lucide-react";
import { MEMORY_SORTS, sortKey } from "../../../src/listing";
import { api, type Schemas, settled } from "../api";
import type { Search } from "../app";
import { ListEnd, SearchBox, SortPicker } from "../components/listing";
import { EmptyState, Eyebrow, Loading, PageHeader, Problem, Toggles } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { EmojiText } from "../emoji";
import { age, plural } from "../format";
import { cn, type Tone } from "../lib";

type MemoryType = Schemas["MemoryType"];

const TYPES: MemoryType[] = ["User", "Feedback", "Project", "Reference"];

const TYPE_TONE: Record<MemoryType, Tone> = {
  User: "t-user",
  Feedback: "t-feedback",
  Project: "t-project",
  Reference: "t-reference",
};

// What a Memory address asks for, read off the address itself. The page has always taken repeated
// `tag` and `type` values, lowercase type names, `since` in epoch milliseconds and a `limit`, so a
// link made then still names the same list: each is translated here into what `/v2` takes.
const memoryAsk = (searchStr: string) => {
  const params = new URLSearchParams(searchStr);
  const given = (name: string): string[] => params.getAll(name).filter((value) => value !== "");
  const since = params.get("since") ?? "";
  const limit = Number(params.get("limit") ?? "");
  return {
    q: params.get("q") ?? "",
    tags: [...given("tag"), ...given("tags")],
    types: given("type")
      .map((value) => TYPES.find((one) => one.toLowerCase() === value.toLowerCase()))
      .filter((one): one is MemoryType => one !== undefined),
    since: /^\d+$/.test(since) ? new Date(Number(since)).toISOString() : since === "" ? undefined : since,
    limit: Number.isInteger(limit) && limit >= 1 && limit <= 100 ? limit : undefined,
    sort: params.get("sort") ?? "",
    cursor: params.get("cursor") ?? "",
  };
};

// What the search runs at: the CLI's own defaults, the most the contract takes at its floor score.
const SEARCH_LIMIT = 25;
const MIN_SCORE = 0.55;
const FRESH_DAYS = 30;

const Detail = ({ name }: { name: string }) => {
  const read = useQuery({
    queryKey: ["memory", name],
    queryFn: () =>
      settled(api.GET("/dashboard/api/v2/memories/{memoryName}", { params: { path: { memoryName: name } } })),
  });
  if (read.error) return <Problem error={read.error} />;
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
        <Badge tone={TYPE_TONE[memory.type]}>{memory.type.toLowerCase()}</Badge>
        {memory.tags.map((tag) => (
          <Link key={tag} to="/memory" search={{ tag }}>
            <Badge>{tag}</Badge>
          </Link>
        ))}
      </div>
      <h2 className="text-[1.6rem] leading-snug font-light wrap-anywhere">{memory.memoryName}</h2>
      <p className="text-lg font-light text-muted-foreground">
        <EmojiText text={memory.description} />
      </p>
      <div className="leading-relaxed whitespace-pre-wrap wrap-anywhere">
        <EmojiText text={memory.body} />
      </div>
      <p className="text-xs text-faint">
        Saved {age(memory.createdAt, now)} ago · updated {age(memory.updatedAt, now)} ago ·{" "}
        {memory.lastRecalledAt === null
          ? "never recalled"
          : `recalled ${plural(memory.recallCount, "time", "times")}, last ${age(memory.lastRecalledAt, now)} ago`}
        . Reading it here does not count as a recall.
      </p>
    </article>
  );
};

// The memories as a list beside the one open, narrowed by type and tag or searched by meaning.
// Browsing reads without recalling: nothing here moves a memory's recall count.
export const MemoryPage = () => {
  const search: Search = useSearch({ strict: false });
  const { memoryName } = useParams({ strict: false });
  const ask = memoryAsk(useLocation().searchStr);
  const { q, tags, types, since, limit, sort, cursor } = ask;
  const tag = tags[0] ?? "";
  const type = types.length === 1 ? (types[0] ?? "") : "";
  const counts = useQuery({
    queryKey: ["memory-counts"],
    queryFn: () => settled(api.GET("/dashboard/api/v2/stats/memories")),
  });
  const listed = useQuery({
    queryKey: ["memories", tags, types, since, limit, sort, cursor],
    enabled: q === "",
    queryFn: () =>
      settled(
        api.GET("/dashboard/api/v2/memories", {
          params: {
            query: { tags, type: types, since, limit, cursor, sort: sortKey(MEMORY_SORTS, sort) },
          },
        }),
      ),
  });
  const found = useQuery({
    queryKey: ["memory-search", q, tags, types],
    enabled: q !== "",
    queryFn: () =>
      settled(
        api.POST("/dashboard/api/v2/memories/search", {
          body: {
            query: q,
            scope: tags,
            preferScope: [],
            limit: SEARCH_LIMIT,
            minScore: MIN_SCORE,
            mode: "Hybrid",
            type: types,
          },
        }),
      ),
  });
  const error = counts.error ?? listed.error ?? found.error;
  if (error) return <Problem error={error} />;
  const rows: Array<{ memory: Schemas["Memory"]; score: number | null }> =
    q === ""
      ? (listed.data?.memories ?? []).map((memory) => ({ memory, score: null }))
      : (found.data?.results ?? []).map((hit) => ({ memory: hit.memory, score: hit.score }));
  const pending = q === "" ? listed.data === undefined : found.data === undefined;
  const total = counts.data?.total ?? 0;
  const now = Date.now();
  return (
    <>
      <PageHeader
        title="Memory"
        description={
          counts.data === undefined
            ? undefined
            : `${plural(total, "memory", "memories")} · ${counts.data.recalled} recalled · ${total - counts.data.recalled} never recalled · ${counts.data.fresh} new in ${FRESH_DAYS} days`
        }
      />
      <div className={cn("grid gap-8 lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)] lg:items-start")}>
        <div className={cn("grid gap-4", memoryName !== undefined && "max-lg:hidden")}>
          <div className="flex flex-wrap gap-2">
            <SearchBox
              key={`${q} ${tag}`}
              search={{ ...search, tag }}
              placeholder="Search memories…"
              className="flex-1"
              fields={[{ param: "tag", placeholder: "tag", icon: <TagIcon /> }]}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggles
              label="Filter by type"
              active={type}
              choices={[
                { value: "", label: `All ${total}` },
                ...TYPES.map((one) => ({
                  value: one,
                  label: `${one.toLowerCase()} ${counts.data?.byType.find((entry) => entry.type === one)?.count ?? 0}`,
                  tone: TYPE_TONE[one],
                })),
              ]}
              to={(value) => ({ ...search, type: value, cursor: "" })}
            />
            {q === "" && <SortPicker search={search} sorts={MEMORY_SORTS} />}
          </div>
          {pending ? (
            <Loading />
          ) : rows.length === 0 ? (
            <Card>
              {q === "" ? (
                <EmptyState headline="No memory matches." hint="Save one with recall save, or clear the filters." />
              ) : (
                <EmptyState headline="No memory matches this search." hint="Clear the search to read every memory." />
              )}
            </Card>
          ) : (
            <ol className="grid gap-1">
              {rows.map(({ memory, score }) => (
                <li key={memory.memoryId}>
                  <Link
                    to="/memory/$memoryName"
                    params={{ memoryName: memory.memoryName }}
                    search={search}
                    className={cn(
                      "grid gap-1 rounded-lg px-4 py-3.5 hover:bg-card/70",
                      memory.memoryName === memoryName && "bg-card shadow-soft",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="tint-dot size-2 rounded-full"
                        style={{ "--c": `var(--${TYPE_TONE[memory.type]})` } as React.CSSProperties}
                      />
                      <span className="truncate">{memory.memoryName}</span>
                      <span className="ml-auto shrink-0 text-xs text-faint">
                        {score !== null
                          ? `score ${score.toFixed(2)}`
                          : memory.lastRecalledAt === null
                            ? "never recalled"
                            : `recalled ${age(memory.lastRecalledAt, now)} ago`}
                      </span>
                    </span>
                    <span className="line-clamp-2 text-sm text-muted-foreground">
                      <EmojiText text={memory.description} />
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
          {q === "" && listed.data !== undefined && (
            <ListEnd search={search} nextCursor={listed.data.nextCursor} cut={false} noun="memories" />
          )}
        </div>
        <Card className={cn("p-7 sm:p-10 lg:sticky lg:top-9", memoryName === undefined && "max-lg:hidden")}>
          {memoryName === undefined ? (
            <div className="grid gap-2 py-10 text-center">
              <Eyebrow>Memory</Eyebrow>
              <p className="text-muted-foreground">Pick a memory to read it.</p>
            </div>
          ) : (
            <Detail key={memoryName} name={memoryName} />
          )}
        </Card>
      </div>
    </>
  );
};
