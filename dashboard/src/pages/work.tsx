import { queryOptions, useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { type CSSProperties, type DragEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { one, type Search } from "../app";
import { EmptyState, Loading, PageHeader, Problem, Toggles } from "../components/parts";
import { Button } from "../components/ui/button";
import { Sheet, SheetContent } from "../components/ui/sheet";
import { cn } from "../lib";
import { itemRoute, useBoardProject } from "../work-queries";
import { shownStall } from "./stuck-reasons";
import { canMoveTo, rollupText, WorkCard, type WorkCardData, type WorkColumn, WorkTag } from "./work-card";
import { ColumnsSheet } from "./work-columns";
import { WorkItemPanel } from "./work-item";
import { AddWorkSheet, type ProjectsRead } from "./work-membership";
import {
  ArchiveProjectSheet,
  NewProjectSheet,
  ProjectMenu,
  type ProjectSheet,
  projectsQuery,
  stateLabel,
} from "./work-project";
import { ProjectList } from "./work-project-list";
import "./work.css";

const boardKey = ["pm", "work-board"] as const;
const doneKey = "recall-work-done-open";
const itemLevels = { Epic: "Epics", Story: "Stories", Task: "Tasks" };
type Level = keyof typeof itemLevels;
type Filter = "stalled" | "questions";
const noEpic = "no-epic";
type Lane = {
  id: string;
  title: string;
  rollup?: Schemas["Rollup"];
  epicId?: string;
  scope: { project: string; parent?: string };
};
type SheetAction = "new" | ProjectSheet | { hidden: string };

export const cardsQuery = (kind: Level, scope: { project?: string; parent?: string }) =>
  queryOptions({
    queryKey: [...boardKey, "cards", kind, scope],
    queryFn: async ({ signal }) => {
      const cards: WorkCardData[] = [];
      let cursor: string | undefined;
      do {
        const page: Schemas["ItemPage"] = await settled(
          api.GET("/api/v2/work/items", {
            params: { query: { kind, ...scope, cursor } },
            signal,
          }),
        );
        cards.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      return cards;
    },
  });

const openColumnColors = ["todo", "planned", "progress", "review"];

const columnStyles = (columns: WorkColumn[]) => {
  let openIndex = 0;
  return new Map(
    columns.map(({ columnId, holds }) => {
      const color =
        holds === "Done"
          ? "done"
          : (openColumnColors[openIndex] ?? `extra-${((openIndex - openColumnColors.length) % 5) + 1}`);
      if (holds === "Open") openIndex += 1;
      return [columnId, { "--work-color": `var(--pm-col-${color})` } as CSSProperties];
    }),
  );
};

const matchesFilter = (card: WorkCardData, filter: string) => {
  if (filter === "stalled") return shownStall(card) !== undefined;
  if (filter === "questions") return card.openQuestions > 0;
  return true;
};

const stallTime = (card: WorkCardData) => {
  const stall = shownStall(card);
  return stall ? Date.parse(stall.since) : Infinity;
};

const FilterLink = ({ filter, search, children }: { filter: Filter; search: Search; children: string }) => {
  const active = one(search.filter) === filter;
  return (
    <Button asChild size="sm" variant="ghost" className={cn("max-sm:h-11", active && "work-pill")}>
      <Link
        to="."
        search={{ ...search, filter: active ? undefined : filter }}
        aria-current={active ? "true" : undefined}
        style={
          { "--work-color": filter === "stalled" ? "var(--pm-state-stalled)" : "var(--pm-state-open)" } as CSSProperties
        }
      >
        {children}
      </Link>
    </Button>
  );
};

export const WorkPage = () => {
  const search = useSearch({ from: "/_work" });
  const projectId = useBoardProject();
  const itemId = useParams({ strict: false, select: (params) => params.id });
  const navigate = useNavigate();
  const boardHeading = useRef<HTMLHeadingElement>(null);
  const boardScroll = useRef<HTMLDivElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLAnchorElement>(null);
  const panelWasOpen = useRef(false);
  const chosenLevel = one(search.level);
  const level: Level = chosenLevel === "Task" || chosenLevel === "Epic" ? chosenLevel : "Story";
  const filter = one(search.filter);
  const [sheet, setSheet] = useState<SheetAction>();
  const [expanded, setExpanded] = useState(() => new Set(localStorage.getItem(doneKey)?.split(",").filter(Boolean)));
  const collapsed = ({ holds, columnId }: WorkColumn) => holds === "Done" && !expanded.has(columnId);
  const columns = useQuery({
    queryKey: [...boardKey, "columns"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/work/columns", { signal })),
  });
  const lists = {
    Open: useQuery(projectsQuery("Open")),
    Inactive: useQuery(projectsQuery("Inactive")),
    Archived: useQuery(projectsQuery("Archived")),
  };
  const pickable: ProjectsRead = {
    data:
      lists.Open.data && lists.Inactive.data
        ? { projects: [...lists.Open.data.projects, ...lists.Inactive.data.projects] }
        : undefined,
    error: lists.Open.error ?? lists.Inactive.error,
    isPending: lists.Open.isPending || lists.Inactive.isPending,
  };
  const listsError = lists.Open.error ?? lists.Inactive.error ?? lists.Archived.error;
  const listsPending = lists.Open.isPending || lists.Inactive.isPending || lists.Archived.isPending;
  const current = Object.values(lists)
    .flatMap((list) => list.data?.projects ?? [])
    .find((lane) => lane.project.projectId === projectId);
  const epics = useQuery({
    ...cardsQuery("Epic", { project: projectId }),
    enabled: projectId !== undefined && level !== "Epic",
  });
  const lanes: Lane[] =
    projectId === undefined || current === undefined
      ? []
      : level === "Epic"
        ? [{ id: projectId, title: current.project.name, rollup: current.rollup, scope: { project: projectId } }]
        : [
            ...(epics.data ?? []).map(({ item, rollup }) => ({
              id: item.itemId,
              title: item.title,
              rollup,
              epicId: item.itemId,
              scope: { project: projectId, parent: item.itemId },
            })),
            { id: noEpic, title: "No epic", scope: { project: projectId } },
          ];
  const rows = useQueries({ queries: lanes.map(({ scope }) => cardsQuery(level, scope)) });
  const epicRows = rows.filter((_row, index) => lanes[index]?.epicId !== undefined);
  const claimed = new Set(epicRows.flatMap((row) => (row.data ?? []).map((card) => card.item.itemId)));
  const laneCards = lanes.map((lane, index) => {
    const data = rows[index]?.data;
    if (lane.id !== noEpic) return data;
    return epicRows.every((row) => row.data) ? data?.filter((card) => !claimed.has(card.item.itemId)) : undefined;
  });

  const cardsById = new Map<string, WorkCardData>(epics.data?.map((card) => [card.item.itemId, card]));
  const now = Date.now();
  let nextDeadline = Infinity;
  for (const row of rows) {
    for (const card of row.data ?? []) {
      cardsById.set(card.item.itemId, card);
      for (const { at } of card.upcoming) {
        const deadline = Date.parse(at);
        if (deadline > now) nextDeadline = Math.min(nextDeadline, deadline);
      }
    }
  }
  // A display timer only: it redraws the board when the next stall deadline passes and reads
  // nothing. A deadline can be beyond the browser's maximum timeout, so each redraw sets it again.
  const [redraws, redraw] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(nextDeadline)) return;
    const timer = window.setTimeout(
      () => redraw(redraws + 1),
      Math.min(2_147_483_647, Math.max(0, nextDeadline - Date.now())),
    );
    return () => window.clearTimeout(timer);
  }, [nextDeadline, redraws]);

  const move = useMutation({
    mutationFn: ({ item, column }: { item: Schemas["Item"]; column: WorkColumn }) =>
      settled(
        api.PUT("/api/v2/work/items/{itemId}/column", {
          params: { path: { itemId: item.itemId } },
          body: { columnId: column.columnId, itemVersion: item.itemVersion },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });

  const visible = columns.data?.columns.filter((column) => !column.hidden) ?? [];
  const hidden = columns.data?.columns.filter((column) => column.hidden) ?? [];
  const hiddenIds = new Set(hidden.map(({ columnId }) => columnId));
  const hiddenByLane = laneCards.map((cards) => (cards ?? []).filter(({ column }) => hiddenIds.has(column)));
  const styles = columnStyles(columns.data?.columns ?? []);
  const toggleDone = (columnId: string) => {
    const next = new Set(expanded);
    if (!next.delete(columnId)) next.add(columnId);
    localStorage.setItem(doneKey, [...next].join(","));
    setExpanded(next);
  };
  const closeSheet = () => setSheet((current) => (current === sheet ? undefined : current));
  const closeItem = useCallback(
    () =>
      void navigate({
        ...(projectId === undefined ? { to: "/" } : { to: "/projects/$projectId", params: { projectId } }),
        search: true,
        replace: true,
        resetScroll: false,
      }),
    [navigate, projectId],
  );
  const focusBoard = useCallback(() => {
    (opener.current?.isConnected ? opener.current : boardHeading.current)?.focus();
  }, []);
  useLayoutEffect(() => {
    if (itemId) panelHeading.current?.focus({ preventScroll: true });
    else if (panelWasOpen.current) {
      focusBoard();
      opener.current = null;
    }
    panelWasOpen.current = Boolean(itemId);
  }, [focusBoard, itemId]);

  useEffect(() => {
    if (!itemId || sheet) return;
    const onKey = (event: KeyboardEvent) => {
      const active = document.activeElement;
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        active?.closest('[role="dialog"], [role="menu"]')
      )
        return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeItem();
      } else if (event.key === "F6") {
        event.preventDefault();
        if (active?.closest("#work-item-panel")) focusBoard();
        else panelHeading.current?.focus({ preventScroll: true });
      } else if (
        (event.key === "j" || event.key === "k") &&
        active?.closest("#work-item-panel") &&
        !active.closest("input, textarea, select, [contenteditable=true]")
      ) {
        // Use the rendered card order, including its filters, collapsed columns and lane links.
        const cards = [...(boardScroll.current?.querySelectorAll<HTMLAnchorElement>("[data-work-item]") ?? [])];
        if (event.key === "k") cards.reverse();
        const current = cards.findIndex((card) => card.dataset.workItem === itemId);
        const next = cards.slice(current + 1).find((card) => card.dataset.workItem !== itemId);
        if (next) {
          event.preventDefault();
          next.click();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeItem, focusBoard, itemId, sheet]);

  const drop = (event: DragEvent, column: WorkColumn) => {
    event.preventDefault();
    const card = cardsById.get(event.dataTransfer.getData("application/x-recall-work"));
    if (card && canMoveTo(card, column) && !move.isPending) move.mutate({ item: card.item, column });
  };

  const titleOf = (itemId: string) => cardsById.get(itemId)?.item.title;
  const renderCard = (card: WorkCardData, onOpen?: () => void) => (
    <WorkCard
      key={card.item.itemId}
      card={card}
      onOpen={(link) => {
        if (!itemId) opener.current = link;
        onOpen?.();
      }}
      columns={visible}
      projectId={projectId}
      titleOf={titleOf}
      moving={move.isPending}
      error={move.variables?.item.itemId === card.item.itemId ? move.error?.message : undefined}
      move={({ item }, column) => move.mutate({ item, column })}
    />
  );
  const hiddenLaneIndex =
    typeof sheet === "object" && "hidden" in sheet ? lanes.findIndex(({ id }) => id === sheet.hidden) : -1;
  const hiddenLane = lanes[hiddenLaneIndex];
  const hiddenCards = hiddenByLane[hiddenLaneIndex] ?? [];
  const laneSource = level === "Epic" ? { error: null, isPending: false } : epics;
  const boardError = columns.error ?? laneSource.error;
  const levelName = itemLevels[level].toLowerCase();

  const board = current && (
    <>
      <div className={cn("mb-5 flex flex-wrap items-center gap-x-4 gap-y-2", itemId && "work-board-tools")}>
        <Toggles
          label="Card level"
          active={level}
          choices={Object.entries(itemLevels).map(([value, label]) => ({ value, label }))}
          to={(level) => ({ ...search, filter, level })}
        />
        <div className="flex flex-wrap gap-1">
          <FilterLink filter="stalled" search={search}>
            Stalled only
          </FilterLink>
          <FilterLink filter="questions" search={search}>
            Open questions
          </FilterLink>
        </div>
      </div>
      {boardError && <Problem error={boardError} />}
      {(columns.isPending || laneSource.isPending) && <Loading />}
      {columns.data &&
        !laneSource.isPending &&
        (laneCards.every((cards) => cards?.length === 0) ? (
          <EmptyState
            headline={`No ${levelName} in ${current.project.name} yet`}
            hint={
              current.project.state === "Archived"
                ? "An archived project takes no new work."
                : "Use Add work in the project menu to bring items in."
            }
          />
        ) : (
          <div className={cn("work-scroll", itemId && "work-scroll-with-item")} ref={boardScroll}>
            <div
              className="work-grid"
              style={
                {
                  "--work-tracks": visible
                    .map((column) => (collapsed(column) ? "max-content" : "minmax(12rem, 1fr)"))
                    .join(" "),
                } as CSSProperties
              }
            >
              <div className="work-column-headings">
                {visible.map((column) => {
                  const count = laneCards.reduce(
                    (total, cards) =>
                      total +
                      (cards ?? []).filter((card) => card.column === column.columnId && matchesFilter(card, filter))
                        .length,
                    0,
                  );
                  return (
                    <div key={column.columnId} style={styles.get(column.columnId)}>
                      {column.holds === "Done" ? (
                        <button
                          type="button"
                          className="work-pill cursor-pointer"
                          aria-expanded={!collapsed(column)}
                          onClick={() => toggleDone(column.columnId)}
                        >
                          {collapsed(column) ? <ChevronRightIcon size={15} /> : <ChevronDownIcon size={15} />}
                          {column.name} <span className="text-muted-foreground">{count}</span>
                        </button>
                      ) : (
                        <span className="work-pill">
                          {column.name} <span className="text-muted-foreground">{count}</span>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {lanes.map((lane, index) => {
                const row = rows[index];
                const cards = laneCards[index];
                const stalled = (cards ?? []).filter((card) => shownStall(card) !== undefined).length;
                const orderedCards =
                  filter === "stalled" ? (cards ?? []).toSorted((a, b) => stallTime(a) - stallTime(b)) : (cards ?? []);
                return (
                  <section key={lane.id} className="work-lane" aria-labelledby={`lane-${lane.id}`}>
                    <div
                      className="work-lane-label"
                      style={{ "--work-color": `var(--pm-lane-${(index % 8) + 1})` } as CSSProperties}
                    >
                      <h2
                        id={`lane-${lane.id}`}
                        className="font-pm-heading leading-pm-title tracking-pm-title wrap-anywhere"
                      >
                        {lane.epicId ? (
                          <Link
                            {...itemRoute(projectId, lane.epicId)}
                            search
                            resetScroll={false}
                            data-work-item={lane.epicId}
                            className="hover:underline"
                          >
                            {lane.title}
                          </Link>
                        ) : (
                          lane.title
                        )}
                      </h2>
                      {lane.rollup && (
                        <div className="work-progress">
                          <progress
                            aria-label={`${lane.title} progress`}
                            max={lane.rollup.allTasks || 1}
                            value={lane.rollup.metTasks}
                          />
                          <span className="text-xs text-muted-foreground">{rollupText(lane.rollup)}</span>
                        </div>
                      )}
                      <div className="work-counters">
                        <span className="px-1.5 py-1 text-xs text-muted-foreground">{stalled} stalled</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="max-sm:h-11"
                          onClick={() => setSheet({ hidden: lane.id })}
                        >
                          {hiddenByLane[index]?.length ?? 0} hidden
                        </Button>
                      </div>
                    </div>
                    {row?.error && (
                      <div className="work-row-message">
                        <Problem error={row.error} />
                      </div>
                    )}
                    {!row?.error && cards === undefined && (
                      <p className="work-row-message text-muted-foreground" role="status">
                        Loading cards…
                      </p>
                    )}
                    {visible.map((column) => {
                      const folded = collapsed(column);
                      const here = orderedCards.filter(
                        (card) => card.column === column.columnId && matchesFilter(card, filter),
                      );
                      return (
                        <fieldset
                          key={column.columnId}
                          className={cn("work-tray", (folded || here.length === 0) && "work-tray-quiet")}
                          style={styles.get(column.columnId)}
                          aria-label={column.name}
                          onDragOver={(event) => {
                            if (event.dataTransfer.types.includes("application/x-recall-work")) event.preventDefault();
                          }}
                          onDrop={(event) => drop(event, column)}
                        >
                          <p className="mb-2 sm:hidden">
                            <span className="work-pill">
                              {column.name} · {here.length}
                            </span>
                          </p>
                          {!folded && here.map((card) => renderCard(card))}
                        </fieldset>
                      );
                    })}
                  </section>
                );
              })}
            </div>
          </div>
        ))}
    </>
  );

  return (
    <>
      {projectId === undefined ? (
        <>
          <PageHeader
            title="Work"
            headingRef={boardHeading}
            className={cn(itemId && "work-board-tools")}
            actions={
              <Button size="sm" className="max-sm:h-11" onClick={() => setSheet("new")}>
                <PlusIcon /> New project
              </Button>
            }
          />
          <div className={cn(itemId && "work-board-tools")}>
            <ProjectList lists={lists} open={setSheet} />
          </div>
        </>
      ) : (
        <>
          <nav
            aria-label="Breadcrumb"
            className={cn("mb-1 text-sm text-muted-foreground", itemId && "work-board-tools")}
          >
            <Link to="/" className="hover:underline">
              Work
            </Link>
            {current && ` › ${stateLabel(current.project.state)}`}
          </nav>
          <PageHeader
            title={
              <>
                {current?.project.name ?? "Project"}{" "}
                {current && (
                  <WorkTag color={current.project.state === "Open" ? "--pm-state-met" : "--pm-state-dropped"}>
                    {stateLabel(current.project.state)}
                  </WorkTag>
                )}
              </>
            }
            headingRef={boardHeading}
            className={cn(itemId && "work-board-tools")}
            actions={
              current && (
                <>
                  <ColumnsSheet columns={columns.data?.columns} />
                  <ProjectMenu project={current.project} open={setSheet} />
                </>
              )
            }
          />
          {listsError && <Problem error={listsError} />}
          {listsPending && <Loading />}
          {!listsPending && !listsError && !current && (
            <EmptyState
              headline="No such project"
              hint="This account has no project at this address."
              action={
                <Link to="/" className="text-link hover:underline">
                  Back to Work
                </Link>
              }
            />
          )}
          {board}
        </>
      )}
      {sheet === "new" && <NewProjectSheet close={closeSheet} />}
      {typeof sheet === "object" && "add" in sheet && (
        <AddWorkSheet project={sheet.add} titleOf={titleOf} close={closeSheet} />
      )}
      {typeof sheet === "object" && "archive" in sheet && (
        <ArchiveProjectSheet project={sheet.archive} close={closeSheet} />
      )}
      {hiddenLane && (
        <Sheet open onOpenChange={closeSheet}>
          <SheetContent title={`Hidden cards · ${hiddenLane.title}`} description="Cards placed in hidden columns.">
            <div className="grid gap-3">
              {hiddenCards.length === 0 ? (
                <p className="text-muted-foreground">No hidden cards at this level.</p>
              ) : (
                hidden.map((column) => {
                  const cards = hiddenCards.filter((card) => card.column === column.columnId);
                  if (cards.length === 0) return null;
                  return (
                    <div key={column.columnId} className="work-tray" style={styles.get(column.columnId)}>
                      <p className="mb-2">
                        <span className="work-pill">{column.name}</span>
                      </p>
                      {cards.map((card) => renderCard(card, closeSheet))}
                    </div>
                  );
                })
              )}
            </div>
          </SheetContent>
        </Sheet>
      )}
      {itemId && (
        <WorkItemPanel
          key={itemId}
          itemId={itemId}
          projectId={projectId}
          columns={columns.data?.columns}
          projects={pickable}
          titleOf={titleOf}
          headingRef={panelHeading}
          close={closeItem}
        />
      )}
    </>
  );
};
