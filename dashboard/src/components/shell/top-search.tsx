import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import { api, settled } from "@/lib/api.ts";
import { age } from "@/lib/format.ts";
import { groupHits, type SearchGroup, type SearchHit, type SearchSource } from "@/lib/search.ts";
import { useMe } from "@/queries.ts";

const PER_GROUP = 5;

const EVERY: Record<SearchSource, { to: string; label: string }> = {
  Items: { to: "/", label: "work" },
  Memories: { to: "/memory", label: "memories" },
  "Past sessions": { to: "/history", label: "past sessions" },
  Artifacts: { to: "/artifacts", label: "artifacts" },
};

const useSearchHits = (q: string, artifacts: boolean) => {
  const enabled = q.length >= 2;
  const items = useQuery({
    queryKey: ["search", "items", q],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => settled(api.GET("/api/v2/work/items", { params: { query: { q } }, signal })),
  });
  const memories = useQuery({
    queryKey: ["search", "memories", q],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      settled(
        api.POST("/api/v2/memories/search", {
          body: { query: q, scope: [], preferScope: [], limit: 25, minScore: 0.55, mode: "Hybrid" },
          signal,
        }),
      ),
  });
  const sessions = useQuery({
    queryKey: ["search", "sessions", q],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => settled(api.GET("/api/v2/history/sessions", { params: { query: { q } }, signal })),
  });
  const files = useQuery({
    queryKey: ["search", "artifacts", q],
    enabled: enabled && artifacts,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => settled(api.GET("/api/v2/artifacts", { params: { query: { q } }, signal })),
  });
  const hits: SearchHit[] = [
    ...(items.data?.items ?? []).map(
      ({ item }): SearchHit => ({
        source: "Items",
        id: item.itemId,
        title: item.title,
        detail: item.kind,
      }),
    ),
    ...(memories.data?.results ?? []).map(
      ({ memory }): SearchHit => ({
        source: "Memories",
        id: memory.memoryName,
        title: memory.memoryName,
        detail: memory.description,
      }),
    ),
    ...(sessions.data?.sessions ?? []).map(
      (session): SearchHit => ({
        source: "Past sessions",
        id: session.sessionId,
        title: session.label,
        detail: `${session.hostLabel} · ${age(Date.parse(session.lastActivityAt), Date.now())} ago`,
      }),
    ),
    ...(files.data?.artifacts ?? []).map(
      (artifact): SearchHit => ({
        source: "Artifacts",
        id: artifact.name,
        title: artifact.name,
        detail: artifact.title,
      }),
    ),
  ];
  const failures = [
    ["Items", items.error],
    ["Memories", memories.error],
    ["Past sessions", sessions.error],
    ["Artifacts", files.error],
  ].flatMap(([source, error]) => (error instanceof Error ? [`${String(source)}: ${error.message}`] : []));
  const pending = enabled && [items, memories, sessions].some((one) => one.isFetching);
  return { hits, failures, pending, enabled };
};

const HitLink = ({
  hit,
  ...props
}: {
  hit: SearchHit;
  className: string;
  onClick: () => void;
  children: ReactNode;
}) => {
  switch (hit.source) {
    case "Items":
      return <Link to="/items/$id" params={{ id: hit.id }} {...props} data-hit="" />;
    case "Memories":
      return <Link to="/memory/$memoryName" params={{ memoryName: hit.id }} {...props} data-hit="" />;
    case "Past sessions":
      return <Link to="/sessions/$sessionId" params={{ sessionId: hit.id }} {...props} data-hit="" />;
    case "Artifacts":
      return <Link to="/artifacts" search={{ artifact: hit.id }} {...props} data-hit="" />;
  }
};

// The one search, in the top bar. It asks the four lists that hold text at once, groups the hits by
// type and opens the one picked. Cmd+K and / put the cursor here.
export function TopSearch() {
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const q = useDeferredValue(typed.trim());
  const me = useMe();
  const { hits, failures, pending, enabled } = useSearchHits(q, me?.artifacts !== false);
  const groups: SearchGroup[] = groupHits(hits, PER_GROUP);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target;
      const typing = target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable=true]");
      const mod = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (!mod && (event.key !== "/" || typing || event.metaKey || event.ctrlKey || event.altKey)) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !frame.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, []);

  const close = () => setOpen(false);
  const shown = open && typed.trim().length >= 2;

  return (
    <div ref={frame} className="relative max-w-md flex-1">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={input}
        type="search"
        aria-label="Search"
        placeholder="Search work, memories, sessions"
        className="pl-9"
        value={typed}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setTyped(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            close();
            input.current?.blur();
          }
          if (event.key === "Enter") frame.current?.querySelector<HTMLAnchorElement>("a[data-hit]")?.click();
        }}
      />
      {shown && (
        <div className="absolute top-full right-0 left-0 z-30 mt-1 grid max-h-[70svh] gap-3 overflow-y-auto rounded-lg bg-popover p-3 text-sm shadow-float">
          {failures.map((failure) => (
            <p key={failure} role="alert" className="text-destructive">
              Search failed. {failure}
            </p>
          ))}
          {enabled && !pending && groups.length === 0 && failures.length === 0 && (
            <p className="text-muted-foreground">Nothing matches “{q}”.</p>
          )}
          {groups.map((group) => (
            <section key={group.source} aria-label={group.source} className="grid gap-0.5">
              <h3 className="px-2 text-xs tracking-label text-faint uppercase">{group.source}</h3>
              {group.hits.map((hit) => (
                <HitLink
                  key={`${hit.source}:${hit.id}`}
                  hit={hit}
                  onClick={() => {
                    close();
                    setTyped("");
                  }}
                  className="grid rounded-md px-2 py-1.5 hover:bg-muted focus-visible:bg-muted"
                >
                  <span className="truncate">{hit.title}</span>
                  {hit.detail && <span className="truncate text-xs text-muted-foreground">{hit.detail}</span>}
                </HitLink>
              ))}
              <Link
                to={EVERY[group.source].to}
                search={{ q }}
                onClick={close}
                className="px-2 py-1 text-xs text-link hover:underline"
              >
                Every match in {EVERY[group.source].label}
                {group.hidden > 0 ? ` (${group.hidden} more here)` : ""}
              </Link>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
