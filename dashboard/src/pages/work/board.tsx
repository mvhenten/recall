import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronDownIcon, ChevronRightIcon, EllipsisIcon, MessageCircleQuestionMarkIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Loading, Problem } from "@/components/app/parts";
import {
  canMoveTo,
  ItemLink,
  KindTag,
  rollupText,
  StuckTags,
  type WorkCardData,
  type WorkColumn,
} from "@/components/app/work-parts";
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnContent,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay,
} from "@/components/reui/kanban";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { api, type Schemas, settled } from "@/lib/api.ts";
import { placeInRows } from "@/lib/board-rows.ts";
import { age, plural } from "@/lib/format.ts";
import { shownStall, stuckReasons } from "@/lib/stuck-reasons.ts";
import { cardsQuery } from "@/queries.ts";
import { plain } from "../../../../src/markdown";

export type Level = Schemas["ItemLevel"];
export type Filters = { q?: string; stalled?: boolean; questions?: boolean };

const DONE_KEY = "recall-work-done-open";

export type BoardRowData = {
  id: string;
  title: string;
  prefix?: string;
  rollup?: Schemas["Rollup"];
  parentId?: string;
  cards: WorkCardData[] | undefined;
};

const OPEN_COLORS = ["--column-1", "--column-2", "--column-3", "--column-4"];
const EXTRA_COLORS = ["--column-6", "--column-7", "--column-8", "--column-2", "--column-3"];

export const columnColors = (columns: WorkColumn[]): Map<string, string> => {
  let openIndex = 0;
  return new Map(
    columns.map(({ columnId, holds }) => {
      const color =
        holds === "Done"
          ? "--column-5"
          : (OPEN_COLORS[openIndex] ??
            EXTRA_COLORS[(openIndex - OPEN_COLORS.length) % EXTRA_COLORS.length] ??
            "--column-1");
      if (holds === "Open") openIndex += 1;
      return [columnId, color];
    }),
  );
};

function CardFace({
  card,
  projectId,
  columns,
  moving,
  move,
  remove,
}: {
  card: WorkCardData;
  projectId: string;
  columns: WorkColumn[];
  moving: boolean;
  move: (card: WorkCardData, column: WorkColumn) => void;
  remove: (card: WorkCardData) => void;
}) {
  const { item, rollup, question, openQuestions } = card;
  const navigate = useNavigate();
  const now = Date.now();
  const { why, onYou } = stuckReasons(card, now);
  const [reason] = why;
  const assignee =
    item.assignee.kind === "Session" ? item.assignee.sessionId : item.assignee.kind === "You" ? "You" : "Unassigned";
  const targets = columns.filter((column) => canMoveTo(card, column));
  const membership = card.memberships.find((member) => member.projectId === projectId);
  const open = (): void =>
    void navigate({
      to: "/projects/$projectId/items/$id",
      params: { projectId, id: item.itemId },
      search: true,
      resetScroll: false,
    });
  return (
    <KanbanItem
      value={item.itemId}
      className="group/card relative rounded-lg bg-card shadow-soft"
      data-work-item={item.itemId}
    >
      <KanbanItemHandle className="grid gap-2 rounded-lg p-3 pr-9 text-sm" onClick={open}>
        <div className="flex flex-wrap gap-1.5">
          <KindTag kind={item.kind} />
          <StuckTags card={card} now={now} />
        </div>
        <ItemLink
          projectId={projectId}
          id={item.itemId}
          draggable={false}
          onClick={(event) => event.stopPropagation()}
          className="font-label wrap-anywhere hover:underline"
        >
          {item.title}
        </ItemLink>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="wrap-anywhere">{assignee}</span>
          {item.kind !== "Task" && <span>{rollupText(rollup)}</span>}
        </div>
        {!question && openQuestions > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MessageCircleQuestionMarkIcon className="size-3.5 shrink-0" aria-hidden="true" />
            {plural(openQuestions, "open question", "open questions")}
          </p>
        )}
        {question && (
          <p className="tint grid gap-0.5 rounded-md px-2 py-1.5 text-xs [--c:var(--state-open)]">
            <span className="font-label">Question for you · {age(question.askedAt, now)}</span>
            <span className="line-clamp-2 text-foreground wrap-anywhere">{plain(question.text)}</span>
          </p>
        )}
        {onYou.some((step) => step.kind !== "answer") && (
          <p className="text-xs text-muted-foreground">
            On you:{" "}
            {onYou
              .filter((step) => step.kind !== "answer")
              .map((step) => step.text)
              .join(", ")}
          </p>
        )}
        <div className="hidden gap-1 border-t pt-2 text-xs text-muted-foreground wrap-anywhere group-focus-within/card:grid group-hover/card:grid">
          {reason && (
            <p>
              <span className="font-label text-foreground">{reason.why}</span> · {reason.clearsShort}
              {why.length > 1 && ` · ${plural(why.length - 1, "more reason", "more reasons")}`}
            </p>
          )}
          {item.state.state === "DoneDropped" && <p>{item.state.reason}</p>}
          {card.references.implements && (
            <p>
              {card.references.implements.implemented} of {card.references.implements.total} references implemented
            </p>
          )}
          {card.references.blocks > 0 && (
            <p>{plural(card.references.blocks, "blocking reference", "blocking references")}</p>
          )}
          <p>Last moved {age(Date.parse(card.lastMovementAt), now)} ago</p>
        </div>
      </KanbanItemHandle>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for ${item.title}`}
              className="absolute top-1 right-1 opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 data-popup-open:opacity-100 max-sm:opacity-100"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {membership?.kind === "Direct" && membership.state !== "Archived" && (
            <DropdownMenuItem onClick={() => remove(card)}>Remove from this project</DropdownMenuItem>
          )}
          {targets.length > 0 && (
            <DropdownMenuGroup>
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {targets.map((column) => (
                <DropdownMenuItem
                  key={column.columnId}
                  aria-label={`Move to ${column.name}`}
                  disabled={moving}
                  onClick={() => move(card, column)}
                >
                  {column.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          )}
          {targets.length === 0 && membership?.kind !== "Direct" && (
            <DropdownMenuItem disabled>No actions</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </KanbanItem>
  );
}

const grouped = (cards: WorkCardData[], columns: WorkColumn[]): Record<string, WorkCardData[]> =>
  Object.fromEntries(
    columns.map((column) => [column.columnId, cards.filter((card) => card.column === column.columnId)]),
  );

// One row of the board: one ReUI Kanban over the account's columns, holding the cards of one parent.
// A card dropped in another column saves at once; a refused move reads again and puts the card back.
function BoardRow({
  row,
  projectId,
  visible,
  colors,
  folded,
  toggleFold,
  move,
  moving,
  remove,
  openHidden,
  hiddenCount,
  rollback,
}: {
  row: BoardRowData;
  projectId: string;
  visible: WorkColumn[];
  colors: Map<string, string>;
  folded: (column: WorkColumn) => boolean;
  toggleFold: (columnId: string) => void;
  move: (card: WorkCardData, column: WorkColumn) => void;
  moving: boolean;
  remove: (card: WorkCardData) => void;
  openHidden: () => void;
  hiddenCount: number;
  rollback: number;
}) {
  const source = row.cards;
  const [seen, setSeen] = useState({ source, rollback });
  const [value, setValue] = useState(() => grouped(source ?? [], visible));
  if (seen.source !== source || seen.rollback !== rollback) {
    setSeen({ source, rollback });
    setValue(grouped(source ?? [], visible));
  }
  const byId = new Map((source ?? []).map((card) => [card.item.itemId, card]));
  const stalled = (source ?? []).filter((card) => shownStall(card) !== undefined).length;
  const template = visible.map((column) => (folded(column) ? "3.5rem" : "minmax(15rem, 1fr)")).join(" ");
  const minWidth = `${visible.filter((column) => !folded(column)).length * 15 + visible.filter(folded).length * 3.5 + Math.max(0, visible.length - 1) * 0.75}rem`;
  return (
    <section aria-label={row.title} className="grid gap-2">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="min-w-0 text-base font-title wrap-anywhere">
          {row.prefix && <span className="mr-1.5 text-xs font-body text-muted-foreground">{row.prefix}</span>}
          {row.parentId ? (
            <ItemLink projectId={projectId} id={row.parentId} className="hover:underline">
              {row.title}
            </ItemLink>
          ) : (
            row.title
          )}
        </h2>
        {row.rollup && (
          <div className="flex w-48 items-center gap-2">
            <Progress
              className="flex-1"
              value={row.rollup.allTasks === 0 ? 0 : (row.rollup.metTasks / row.rollup.allTasks) * 100}
              aria-label={`${row.title} progress`}
            />
            <span className="text-xs whitespace-nowrap text-muted-foreground">{rollupText(row.rollup)}</span>
          </div>
        )}
        <span className="text-xs text-muted-foreground">{stalled} stalled</span>
        <Button size="xs" variant="ghost" onClick={openHidden}>
          {hiddenCount} hidden
        </Button>
      </header>
      {source === undefined ? (
        <Loading rows={1} />
      ) : (
        <div className="overflow-x-auto pb-2">
          <Kanban
            value={value}
            onValueChange={setValue}
            getItemValue={(card) => card.item.itemId}
            onValueCommit={(_next, meta) => {
              if (meta.kind !== "item" || meta.activeContainer === meta.overContainer) return;
              const card = byId.get(String(meta.event.active.id));
              const column = visible.find(({ columnId }) => columnId === meta.overContainer);
              if (card && column) move(card, column);
            }}
          >
            <KanbanBoard className="grid gap-3 sm:grid-cols-none" style={{ gridTemplateColumns: template, minWidth }}>
              {visible.map((column) => {
                const closed = folded(column);
                const cards = value[column.columnId] ?? [];
                return (
                  <KanbanColumn
                    key={column.columnId}
                    value={column.columnId}
                    className="min-h-24 rounded-xl bg-muted/50 p-2"
                  >
                    <div
                      className="mb-2 flex items-center gap-1.5 text-sm"
                      style={{ color: `var(${colors.get(column.columnId)})` }}
                    >
                      {column.holds === "Done" ? (
                        <button
                          type="button"
                          aria-expanded={!closed}
                          className="flex items-center gap-1 font-label"
                          onClick={() => toggleFold(column.columnId)}
                        >
                          {closed ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
                          {!closed && column.name}
                          <span className="text-muted-foreground">{cards.length}</span>
                        </button>
                      ) : (
                        <>
                          <span className="font-label">{column.name}</span>
                          <span className="text-muted-foreground">{cards.length}</span>
                        </>
                      )}
                    </div>
                    <KanbanColumnContent
                      value={column.columnId}
                      className={cn("flex min-h-12 flex-col gap-2", closed && "hidden")}
                    >
                      {cards.map((card) => (
                        <CardFace
                          key={card.item.itemId}
                          card={card}
                          projectId={projectId}
                          columns={visible}
                          moving={moving}
                          move={move}
                          remove={remove}
                        />
                      ))}
                    </KanbanColumnContent>
                  </KanbanColumn>
                );
              })}
            </KanbanBoard>
            <KanbanOverlay className="rounded-lg border-2 border-dashed bg-muted/10" />
          </Kanban>
        </div>
      )}
    </section>
  );
}

export function useBoard({
  level,
  filters,
  project,
  projectRollup,
  projectName,
}: {
  level: Level;
  filters: Filters;
  project: string;
  projectRollup: Schemas["Rollup"] | undefined;
  projectName: string;
}) {
  const scope = { project, ...filters };
  const cards = useQuery({ ...cardsQuery(level, scope), enabled: project !== "" });
  const epics = useQuery({ ...cardsQuery("Epic", { project }), enabled: project !== "" && level !== "Epic" });
  const stories = useQuery({ ...cardsQuery("Story", { project }), enabled: project !== "" && level === "Task" });
  const parents = level === "Story" ? epics.data : level === "Task" ? stories.data : undefined;
  const epicName = new Map((epics.data ?? []).map((card) => [card.item.itemId, card.item.title]));
  const placed =
    cards.data === undefined || (level !== "Epic" && parents === undefined)
      ? undefined
      : placeInRows(
          cards.data,
          (parents ?? []).map((card) => card.item.itemId),
        );
  const rows: BoardRowData[] =
    level === "Epic"
      ? [{ id: project, title: projectName, rollup: projectRollup, cards: cards.data }]
      : [
          ...(parents ?? []).map(
            (parent, index): BoardRowData => ({
              id: parent.item.itemId,
              title: parent.item.title,
              prefix:
                parent.item.kind === "Story" && parent.item.parent.kind === "Epic"
                  ? epicName.get(parent.item.parent.epicItemId)
                  : undefined,
              rollup: parent.rollup,
              parentId: parent.item.itemId,
              cards: placed?.rows[index],
            }),
          ),
          {
            id: level === "Story" ? "no-epic" : "no-story",
            title: level === "Story" ? "No epic" : "No story",
            cards: placed?.rest,
          },
        ];
  const lookups = [cards, ...(level === "Epic" ? [] : [epics]), ...(level === "Task" ? [stories] : [])];
  const error = lookups.find((lookup) => lookup.error);
  return {
    rows,
    error: error?.error,
    retry: () => void error?.refetch(),
    pending: cards.isPending || (level !== "Epic" && epics.isPending) || (level === "Task" && stories.isPending),
    cards,
    epics,
    stories,
  };
}

export function BoardRows({
  rows,
  projectId,
  columns,
  openHidden,
}: {
  rows: BoardRowData[];
  projectId: string;
  columns: WorkColumn[];
  openHidden: (row: BoardRowData) => void;
}) {
  const [expanded, setExpanded] = useState(() => new Set(localStorage.getItem(DONE_KEY)?.split(",").filter(Boolean)));
  const visible = columns.filter((column) => !column.hidden);
  const hiddenIds = new Set(columns.filter((column) => column.hidden).map(({ columnId }) => columnId));
  const colors = columnColors(columns);
  const folded = ({ holds, columnId }: WorkColumn): boolean => holds === "Done" && !expanded.has(columnId);
  const toggleFold = (columnId: string): void => {
    const next = new Set(expanded);
    if (!next.delete(columnId)) next.add(columnId);
    localStorage.setItem(DONE_KEY, [...next].join(","));
    setExpanded(next);
  };
  const [redraws, redraw] = useState(0);
  const deadlines = rows.flatMap((row) =>
    (row.cards ?? []).flatMap((card) => card.upcoming.map(({ at }) => Date.parse(at))),
  );
  const next = Math.min(...deadlines.filter((deadline) => deadline > Date.now()), Number.POSITIVE_INFINITY);
  // A display timer only: it redraws the board when the next stall deadline passes and reads nothing.
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => redraw(redraws + 1), Math.min(2_147_483_647, Math.max(0, next - Date.now())));
    return () => window.clearTimeout(timer);
  }, [next, redraws]);
  const [rollback, setRollback] = useState(0);
  const moveMutation = useMutation({
    mutationFn: ({ card, column }: { card: WorkCardData; column: WorkColumn }) =>
      settled(
        api.PUT("/api/v2/work/items/{itemId}/column", {
          params: { path: { itemId: card.item.itemId } },
          body: { columnId: column.columnId, itemVersion: card.item.itemVersion },
        }),
      ),
    onError: () => setRollback((count) => count + 1),
    onSettled: (_data, _error, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm"] }),
  });
  const removeMutation = useMutation({
    mutationFn: (card: WorkCardData) =>
      settled(
        api.DELETE("/api/v2/work/projects/{projectId}/items/{itemId}", {
          params: { path: { projectId, itemId: card.item.itemId } },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm"] }),
  });
  const failure = moveMutation.error ?? removeMutation.error;
  return (
    <div className="grid gap-6">
      {failure && <Problem error={failure} what={moveMutation.error ? "The move" : "The removal"} />}
      {rows.map((row) => (
        <BoardRow
          key={row.id}
          row={row}
          projectId={projectId}
          visible={visible}
          colors={colors}
          folded={folded}
          toggleFold={toggleFold}
          move={(card, column) => moveMutation.mutate({ card, column })}
          moving={moveMutation.isPending}
          remove={(card) => removeMutation.mutate(card)}
          rollback={rollback}
          openHidden={() => openHidden(row)}
          hiddenCount={(row.cards ?? []).filter((card) => hiddenIds.has(card.column)).length}
        />
      ))}
    </div>
  );
}
