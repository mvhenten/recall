import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon } from "lucide-react";
import { useId, useState } from "react";
import type { Schemas } from "../api";
import { Note } from "../components/parts";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { age } from "../format";
import { cn } from "../lib";
import { AddToProjectButton, MembershipChip, removeProjectItem, WorkTag } from "./work-membership";

export type WorkCardData = Schemas["ItemCard"];
export type WorkColumn = Schemas["BoardColumn"];
export type MoveCard = (card: WorkCardData, column: WorkColumn) => void;

const stallReasons = {
  WaitingOnQuestion: "Waiting on a question",
  PastReviewDate: "Past review date",
  NoMovement: "No movement",
};

export const rollupText = ({ metTasks, allTasks }: Schemas["Rollup"]) => `${metTasks} of ${allTasks} tasks met`;

const CardDetail = ({
  card,
  projectId,
  titleOf,
  onOpen,
}: {
  card: WorkCardData;
  projectId?: string;
  titleOf: (itemId: string) => string | undefined;
  onOpen?: () => void;
}) => {
  const { item, stall, references, openQuestions, memberships, lastMovementAt } = card;
  const parent =
    item.kind === "Task"
      ? item.parentItemId
      : item.kind === "Story" && item.parent.kind === "Epic"
        ? item.parent.epicItemId
        : undefined;
  const now = Date.now();

  return (
    <div className="grid gap-1 border-t pt-2 text-xs text-muted-foreground wrap-anywhere">
      {stall.reason !== "None" && (
        <p>
          {stallReasons[stall.reason]} · {age(Date.parse(stall.since), now)}
        </p>
      )}
      {"reason" in item.state && <p>{item.state.reason}</p>}
      {parent && (
        <Link
          to="/work/items/$id"
          params={{ id: parent }}
          onClick={onOpen}
          search={(current) => ({ ...current, project: projectId ?? current.project })}
          className="w-fit underline underline-offset-2"
        >
          {titleOf(parent) ?? "Parent item"}
        </Link>
      )}
      {memberships.length > 0 && (
        <ul aria-label="Projects" className="flex flex-wrap gap-1">
          {memberships.map((membership) => (
            <li key={membership.projectId}>
              <MembershipChip membership={membership} titleOf={titleOf} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
      {references.implements && (
        <p>
          {references.implements.implemented} of {references.implements.total} references implemented
        </p>
      )}
      {references.blocks > 0 && (
        <p>
          {references.blocks} blocking {references.blocks === 1 ? "reference" : "references"}
        </p>
      )}
      {references.review && <p>Review · {references.review}</p>}
      {openQuestions > 0 && (
        <p>
          {openQuestions} open {openQuestions === 1 ? "question" : "questions"}
        </p>
      )}
      <p>Last movement {age(Date.parse(lastMovementAt), now)} ago</p>
    </div>
  );
};

export const canMoveTo = (card: WorkCardData, column: WorkColumn) =>
  card.column !== column.columnId &&
  (column.holds === "Done" || card.item.state.state === "Open" || card.item.state.state === "Blocked");

export const WorkCard = ({
  card,
  projectId,
  level,
  titleOf,
  onOpen,
  columns,
  driver,
  moving,
  error,
  move,
}: {
  card: WorkCardData;
  projectId?: string;
  level: Schemas["ItemLevel"];
  titleOf: (itemId: string) => string | undefined;
  onOpen?: () => void;
  columns: WorkColumn[];
  driver: boolean;
  moving: boolean;
  error?: string;
  move: MoveCard;
}) => {
  const { item, stall, rollup } = card;
  const owner =
    item.kind === "Story"
      ? item.direction.kind === "None"
        ? "Unassigned"
        : item.direction.sessionId
      : item.owner.kind === "Unowned"
        ? "Unassigned"
        : item.owner.owner.kind === "You"
          ? "You"
          : item.owner.owner.sessionId;
  const allowed = driver || (item.kind !== "Story" && item.owner.kind === "Owned" && item.owner.owner.kind === "You");
  const targets = allowed ? columns.filter((column) => canMoveTo(card, column)) : [];
  const [detail, setDetail] = useState(false);
  const detailId = useId();
  const membership = card.memberships.find((member) => member.projectId === projectId);
  const remove = useMutation({ mutationFn: removeProjectItem });

  return (
    <article
      className="work-card group/card"
      draggable={targets.length > 0 && !moving}
      onDragStart={(event) => {
        event.dataTransfer.setData("application/x-recall-work", item.itemId);
        event.dataTransfer.effectAllowed = "move";
      }}
    >
      <Link
        to="/work/items/$id"
        params={{ id: item.itemId }}
        onClick={onOpen}
        search={(current) => ({ ...current, project: projectId ?? current.project })}
        draggable={false}
        aria-describedby={detailId}
        className="work-card-face"
      >
        <div className="flex flex-wrap gap-1.5 pr-8">
          <WorkTag>{item.kind}</WorkTag>
          {stall.reason !== "None" && <WorkTag color="--pm-state-stalled">Stalled</WorkTag>}
          {item.state.state === "Blocked" && <WorkTag color="--pm-state-blocked">Blocked</WorkTag>}
        </div>
        <h3 className="font-pm-heading leading-pm-title tracking-pm-title wrap-anywhere">{item.title}</h3>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="wrap-anywhere">{owner}</span>
          {item.kind !== "Task" && <span>{rollupText(rollup)}</span>}
        </div>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Actions for ${item.title}`}
            className="absolute top-1 right-1 max-sm:size-11 sm:opacity-0 sm:group-hover/card:opacity-100 sm:group-focus-within/card:opacity-100"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDetail(!detail)}>
            {detail ? "Hide details" : "Show details"}
          </DropdownMenuItem>
          {membership?.kind === "Direct" && membership.state === "Open" && (
            <DropdownMenuItem
              disabled={remove.isPending}
              onSelect={() => remove.mutate({ projectId: membership.projectId, itemId: item.itemId })}
            >
              Remove from this project
            </DropdownMenuItem>
          )}
          {targets.length > 0 && (
            <>
              <div className="px-3 pt-1.5 text-xs text-muted-foreground">Move to</div>
              {targets.map((column) => (
                <DropdownMenuItem
                  key={column.columnId}
                  aria-label={`Move to ${column.name}`}
                  disabled={moving}
                  onSelect={() => move(card, column)}
                >
                  {column.name}
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <div id={detailId} className={cn("work-card-detail", detail && "work-card-detail-open")}>
        <CardDetail card={card} projectId={projectId} titleOf={titleOf} onOpen={onOpen} />
        <div className="mt-2">
          <AddToProjectButton card={card} level={level} titleOf={titleOf} onOpen={onOpen} />
        </div>
      </div>
      {remove.error && (
        <div role="alert" className="px-3 pb-3 wrap-anywhere">
          <Note tone="bad">{remove.error.message}</Note>
        </div>
      )}
      {error && (
        <p role="alert" className="px-3 pb-3 text-xs wrap-anywhere">
          {error}
        </p>
      )}
    </article>
  );
};
