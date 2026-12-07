import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon, MessageCircleQuestionMarkIcon, UserRoundIcon } from "lucide-react";
import { type CSSProperties, type MouseEvent, useId, useRef, useState } from "react";
import type { Schemas } from "../api";
import type { Search } from "../app";
import { Note } from "../components/parts";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { age, plural } from "../format";
import { cn } from "../lib";
import { shownStall, stuckReasons } from "./stuck-reasons";
import { MembershipChip, removeProjectItem } from "./work-membership";

export type WorkCardData = Schemas["ItemCard"];
export type WorkColumn = Schemas["BoardColumn"];
export type MoveCard = (card: WorkCardData, column: WorkColumn) => void;

const kindColors = { Epic: "--pm-kind-epic", Story: "--pm-kind-story", Task: "--pm-kind-task" };
export const stallReasons = {
  WaitingOnQuestion: "Waiting on a question",
  NoMovement: "No movement",
};

export const states = {
  Open: { label: "Open", color: "--pm-state-open" },
  Blocked: { label: "Blocked", color: "--pm-state-blocked" },
  DoneMet: { label: "Met", color: "--pm-state-met" },
  DoneDropped: { label: "Dropped", color: "--pm-state-dropped" },
};

export const referenceKindLabel = (kind: Schemas["UrlPick"]["kind"]) =>
  kind === "PullRequest" ? "Pull request" : kind;

export const referenceBadge = ({ reference: { target }, state }: Schemas["ReferenceView"]): string | undefined => {
  if (target.target === "Issue" || target.target === "PullRequest") return referenceKindLabel(target.target);
  switch (state.kind) {
    case "Unknown":
      return "Unknown";
    case "Item":
      return states[state.state.state].label;
    case "Artifact":
      return `Version ${state.version} · ${plural(state.openComments, "open comment", "open comments")}`;
    case "File":
      return "File";
  }
};

export const rollupText = ({ metTasks, allTasks }: Schemas["Rollup"]) => `${metTasks} of ${allTasks} tasks met`;

export const WorkTag = ({ color, children }: { color: string; children: string }) => (
  <span className="work-pill" style={{ "--work-color": `var(${color})` } as CSSProperties}>
    {children}
  </span>
);

export const WorkKind = ({ kind }: { kind: Schemas["ItemLevel"] }) => (
  <WorkTag color={kindColors[kind]}>{kind}</WorkTag>
);

export const StuckTags = ({ card, now }: { card: WorkCardData; now?: number }) => (
  <>
    {card.item.state.state === "Blocked" && <WorkTag color="--pm-state-blocked">Blocked</WorkTag>}
    {card.item.state.state === "Open" && card.blockedBy.count > 0 && (
      <WorkTag color="--pm-state-blocked">Waiting</WorkTag>
    )}
    {shownStall(card, now) && <WorkTag color="--pm-state-stalled">Stalled</WorkTag>}
  </>
);

const CardDetail = ({
  card,
  projectId,
  titleOf,
  onOpen,
}: {
  card: WorkCardData;
  projectId?: string;
  titleOf: (itemId: string) => string | undefined;
  onOpen: (event: MouseEvent<HTMLAnchorElement>) => void;
}) => {
  const { item, references, memberships, lastMovementAt } = card;
  const parent =
    item.kind === "Task"
      ? item.parentItemId
      : item.kind === "Story" && item.parent.kind === "Epic"
        ? item.parent.epicItemId
        : undefined;
  const now = Date.now();

  return (
    <div className="grid gap-1 border-t pt-2 text-xs text-muted-foreground wrap-anywhere">
      {item.state.state === "DoneDropped" && <p>{item.state.reason}</p>}
      {parent && (
        <Link
          to="/items/$id"
          params={{ id: parent }}
          resetScroll={false}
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
      <p>Last movement {age(Date.parse(lastMovementAt), now)} ago</p>
    </div>
  );
};

export const canMoveTo = (card: WorkCardData, column: WorkColumn) => {
  const { state } = card.item.state;
  if (column.hidden || card.column === column.columnId) return false;
  return column.holds === "Open" ? state === "Open" || state === "Blocked" : state !== "Blocked";
};

export const WorkCard = ({
  card,
  projectId,
  titleOf,
  onOpen,
  columns,
  moving,
  error,
  move,
}: {
  card: WorkCardData;
  projectId?: string;
  titleOf: (itemId: string) => string | undefined;
  onOpen: (opener: HTMLAnchorElement) => void;
  columns: WorkColumn[];
  moving: boolean;
  error?: string;
  move: MoveCard;
}) => {
  const { item, rollup, question, openQuestions } = card;
  const now = Date.now();
  const { why, onYou } = stuckReasons(card, now);
  const [reason] = why;
  const otherReasons = why.length - 1;
  const questionCount = plural(openQuestions, "open question", "open questions");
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
  const targets = columns.filter((column) => canMoveTo(card, column));
  const [detail, setDetail] = useState(false);
  const detailId = useId();
  const membership = card.memberships.find((member) => member.projectId === projectId);
  const remove = useMutation({
    mutationFn: removeProjectItem,
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
  const face = useRef<HTMLAnchorElement>(null);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (face.current && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      onOpen(face.current);
    }
  };
  const itemLink = {
    to: "/items/$id" as const,
    params: { id: item.itemId },
    search: (current: Search) => ({ ...current, project: projectId ?? current.project }),
    resetScroll: false,
    onClick: open,
    draggable: false,
  };
  const questionLink = (questionId?: number) => ({
    ...itemLink,
    hash: questionId === undefined ? undefined : `question-${questionId}`,
    hashScrollIntoView: false,
  });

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
        {...itemLink}
        ref={face}
        data-work-item={item.itemId}
        data-work-project={projectId}
        aria-describedby={detailId}
        className="work-card-face"
      >
        <div className="flex flex-wrap gap-1.5 pr-8">
          <WorkKind kind={item.kind} />
          <StuckTags card={card} now={now} />
        </div>
        <h3 className="font-pm-heading leading-pm-title tracking-pm-title wrap-anywhere">{item.title}</h3>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="wrap-anywhere">{owner}</span>
          {item.kind !== "Task" && <span>{rollupText(rollup)}</span>}
        </div>
        {!question && openQuestions > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MessageCircleQuestionMarkIcon className="size-3.5 shrink-0" aria-hidden="true" />
            {questionCount}
          </p>
        )}
      </Link>
      {reason && (
        <Link
          {...questionLink(reason.questionId)}
          className="work-card-why mx-3 mb-2.5 gap-y-0.5 text-xs hover:[&>span:first-child]:underline"
          style={{ "--work-color": `var(${reason.color})` } as CSSProperties}
        >
          <span className="line-clamp-2 wrap-anywhere font-pm-label text-foreground underline-offset-2">
            {reason.why}
          </span>
          <span className="wrap-anywhere text-muted-foreground">
            {reason.clearsShort}
            {otherReasons > 0 && ` · ${plural(otherReasons, "more reason", "more reasons")}`}
          </span>
        </Link>
      )}
      {onYou.map((step) =>
        step.kind === "answer" ? (
          <Link
            key={step.kind}
            {...questionLink(step.question.questionId)}
            className="tint mx-2 mb-2 grid gap-1 rounded-md px-2.5 py-2 text-xs [--c:var(--pm-state-open)] hover:opacity-90"
          >
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-pm-label">
              <MessageCircleQuestionMarkIcon className="size-3.5 shrink-0" aria-hidden="true" />
              Question for you
              <time
                className="ml-auto font-pm-body opacity-80"
                dateTime={new Date(step.question.askedAt).toISOString()}
              >
                {age(step.question.askedAt, now)}
              </time>
            </span>
            <span className="line-clamp-2 wrap-anywhere text-foreground">{step.question.text}</span>
            {openQuestions > 1 && <span className="opacity-80">{openQuestions - 1} more open</span>}
          </Link>
        ) : (
          <Link
            key={step.kind}
            {...itemLink}
            className="tint mx-2 mb-2 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-1.5 rounded-md px-2.5 py-2 text-xs [--c:var(--pm-state-open)] hover:opacity-90"
          >
            <UserRoundIcon className="size-3.5 shrink-0 translate-y-0.5" aria-hidden="true" />
            <span className="wrap-anywhere">
              <span className="font-pm-label">On you</span>
              <span className="text-foreground"> · {step.text}</span>
            </span>
          </Link>
        ),
      )}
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
        <CardDetail card={card} projectId={projectId} titleOf={titleOf} onOpen={open} />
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
