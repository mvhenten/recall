import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { ListSearch } from "@/components/app/list-controls";
import { Blank, Loading, Problem, Tag } from "@/components/app/parts";
import { ItemLink, KindTag, stateLabel, useBoardProject, type WorkCardData } from "@/components/app/work-parts";
import { PageHeader } from "@/components/shell/page-header";
import { RightPanel } from "@/components/shell/right-panel";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Schemas } from "@/lib/api.ts";
import { one, type Search } from "@/lib/search-params.ts";
import { columnsQuery, projectsQuery } from "@/queries.ts";
import { type BoardRowData, BoardRows, type Level, useBoard } from "./board";
import { ItemPanel } from "./item-panel";
import { ProjectList } from "./overview";
import { ProjectMenu, type ProjectSide } from "./project-menu";
import { AddWorkPanel, ArchivePanel, ColumnsPanel } from "./side-panels";

const LEVELS: Array<{ level: Level; label: string }> = [
  { level: "Epic", label: "Epics" },
  { level: "Story", label: "Stories" },
  { level: "Task", label: "Tasks" },
];

type Panel =
  | { kind: "columns" }
  | { kind: "add"; project: Schemas["Project"] }
  | { kind: "archive"; project: Schemas["Project"] }
  | { kind: "hidden"; row: BoardRowData };
type Side = { panel: Panel; at: string | undefined };

export function WorkPage() {
  const search = useSearch({ from: "/_work" });
  const projectId = useBoardProject();
  const itemId = useParams({ strict: false, select: (params) => params.id });
  const navigate = useNavigate();
  const [side, setSide] = useState<Side>();
  const level: Level = LEVELS.find(({ level: candidate }) => candidate === one(search.level))?.level ?? "Story";
  const filters = {
    q: one(search.q) || undefined,
    stalled: one(search.stalled) === "1" || undefined,
    questions: one(search.questions) === "1" || undefined,
  };
  const columns = useQuery(columnsQuery);
  const lists = {
    Open: useQuery(projectsQuery("Open")),
    Inactive: useQuery(projectsQuery("Inactive")),
    Archived: useQuery(projectsQuery("Archived")),
  };
  const current = Object.values(lists)
    .flatMap((list) => list.data?.projects ?? [])
    .find((lane) => lane.project.projectId === projectId);
  const listsError = lists.Open.error ?? lists.Inactive.error ?? lists.Archived.error;
  const listsPending = lists.Open.isPending || lists.Inactive.isPending || lists.Archived.isPending;
  const board = useBoard({
    level,
    filters,
    project: projectId ?? "",
    projectRollup: current?.rollup,
    projectName: current?.project.name ?? "",
  });
  const showing = projectId !== undefined && current !== undefined;
  const cards: WorkCardData[] = showing
    ? [...(board.cards.data ?? []), ...(board.epics.data ?? []), ...(board.stories.data ?? [])]
    : [];
  const titles = new Map(cards.map((card) => [card.item.itemId, card.item.title]));
  const titleOf = (id: string) => titles.get(id);
  const openSide = side?.at === itemId ? side : undefined;
  const sideWith = (panel: Panel) => setSide({ panel, at: itemId });
  const closeSide = () => setSide(undefined);
  const closeItem = () =>
    void navigate({
      ...(projectId === undefined ? { to: "/" } : { to: "/projects/$projectId", params: { projectId } }),
      search: true,
      replace: true,
      resetScroll: false,
    });
  const open = (project: ProjectSide) =>
    sideWith("add" in project ? { kind: "add", project: project.add } : { kind: "archive", project: project.archive });
  const toggleFilter = (key: "stalled" | "questions") =>
    void navigate({
      to: ".",
      search: (old: Search) => ({ ...old, [key]: one(old[key]) === "1" ? undefined : "1" }),
      replace: true,
    });
  const cardCount = board.rows.reduce((total, row) => total + (row.cards?.length ?? 0), 0);

  const sides = (
    <>
      {openSide?.panel.kind === "columns" && columns.data && (
        <ColumnsPanel columns={columns.data.columns} onClose={closeSide} />
      )}
      {openSide?.panel.kind === "add" && <AddWorkPanel project={openSide.panel.project} onClose={closeSide} />}
      {openSide?.panel.kind === "archive" && <ArchivePanel project={openSide.panel.project} onClose={closeSide} />}
      {openSide?.panel.kind === "hidden" && (
        <RightPanel
          title={`Hidden cards · ${openSide.panel.row.title}`}
          description="Cards placed in hidden columns."
          onClose={closeSide}
        >
          {(openSide.panel.row.cards ?? []).filter(
            (card) => columns.data?.columns.find((column) => column.columnId === card.column)?.hidden,
          ).length === 0 ? (
            <p className="text-sm text-muted-foreground">No hidden cards at this level.</p>
          ) : (
            <ul className="grid gap-2">
              {(openSide.panel.row.cards ?? [])
                .filter((card) => columns.data?.columns.find((column) => column.columnId === card.column)?.hidden)
                .map((card) => (
                  <li key={card.item.itemId} className="flex flex-wrap items-center gap-2 text-sm">
                    <KindTag kind={card.item.kind} />
                    <ItemLink projectId={projectId} id={card.item.itemId} className="hover:underline">
                      {card.item.title}
                    </ItemLink>
                    <Tag color="--fabric-faint">
                      {columns.data?.columns.find((column) => column.columnId === card.column)?.name}
                    </Tag>
                  </li>
                ))}
            </ul>
          )}
        </RightPanel>
      )}
      {!openSide && itemId && (
        <ItemPanel
          key={itemId}
          itemId={itemId}
          projectId={projectId}
          columns={columns.data?.columns}
          titleOf={titleOf}
          close={closeItem}
        />
      )}
    </>
  );

  if (projectId === undefined) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Work">
          <Button size="sm" variant="secondary" nativeButton={false} render={<Link to="/projects/new" />}>
            <PlusIcon /> New project
          </Button>
        </PageHeader>
        <ProjectList lists={lists} open={open} />
        {sides}
      </div>
    );
  }
  return (
    <div className="grid gap-5">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {current?.project.name ?? "Project"}
            {current && (
              <Tag color={current.project.state === "Open" ? "--state-met" : "--state-dropped"}>
                {stateLabel(current.project.state)}
              </Tag>
            )}
          </span>
        }
        trail={[{ label: "Work", to: "/" }]}
        views={
          <Tabs
            value={level}
            onValueChange={(value) =>
              void navigate({ to: ".", search: (old: Search) => ({ ...old, level: value }), replace: true })
            }
          >
            <TabsList aria-label="Card level">
              {LEVELS.map(({ level: candidate, label }) => (
                <TabsTrigger key={candidate} value={candidate}>
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        }
      >
        {current && (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={!columns.data}
              onClick={() => sideWith({ kind: "columns" })}
            >
              Columns
              {(columns.data?.columns.filter(({ hidden }) => hidden).length ?? 0) > 0 &&
                ` · ${columns.data?.columns.filter(({ hidden }) => hidden).length} hidden`}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={current.project.state === "Archived"}
              onClick={() => open({ add: current.project })}
            >
              Add work
            </Button>
            <ProjectMenu project={current.project} open={open} />
          </>
        )}
      </PageHeader>
      {listsError && (
        <Problem
          error={listsError}
          what="The projects"
          retry={() =>
            void Object.values(lists)
              .find((list) => list.error)
              ?.refetch()
          }
        />
      )}
      {listsPending && <Loading />}
      {!listsPending && !listsError && !current && (
        <Blank
          title="No such project"
          hint="This account has no project at this address."
          action={
            <Link to="/" className="text-link hover:underline">
              Back to Work
            </Link>
          }
        />
      )}
      {current && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {cardCount} {cardCount === 1 ? "card" : "cards"}
            </span>
            <ListSearch key={filters.q ?? ""} search={search} placeholder="Search cards" className="w-full max-w-xs" />
            <Button
              size="sm"
              variant={filters.stalled ? "default" : "secondary"}
              aria-pressed={filters.stalled === true}
              onClick={() => toggleFilter("stalled")}
            >
              Stalled only
            </Button>
            <Button
              size="sm"
              variant={filters.questions ? "default" : "secondary"}
              aria-pressed={filters.questions === true}
              onClick={() => toggleFilter("questions")}
            >
              Open questions
            </Button>
          </div>
          {(columns.error || board.error) && (
            <Problem
              error={columns.error ?? board.error}
              what="The board"
              retry={() => void (columns.error ? columns.refetch() : board.retry())}
            />
          )}
          {(columns.isPending || board.pending) && !board.error && <Loading />}
          {columns.data &&
          !board.pending &&
          board.cards.data?.length === 0 &&
          !filters.q &&
          !filters.stalled &&
          !filters.questions ? (
            <Blank
              title={`No ${level === "Epic" ? "epics" : level === "Story" ? "stories" : "tasks"} in ${current.project.name} yet`}
              hint={
                current.project.state === "Archived"
                  ? "An archived project takes no new work."
                  : "Use Add work to bring items in."
              }
            />
          ) : (
            columns.data &&
            !board.pending && (
              <BoardRows
                rows={board.rows}
                projectId={projectId}
                columns={columns.data.columns}
                openHidden={(row) => sideWith({ kind: "hidden", row })}
              />
            )
          )}
        </>
      )}
      {sides}
    </div>
  );
}
