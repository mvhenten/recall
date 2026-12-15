import { Link, useParams } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";

import { Tag } from "@/components/app/parts";
import type { Schemas } from "@/lib/api.ts";
import { plural } from "@/lib/format.ts";
import { shownStall } from "@/lib/stuck-reasons.ts";

export type WorkCardData = Schemas["ItemCard"];
export type WorkColumn = Schemas["BoardColumn"];

const KIND_COLORS = { Epic: "--kind-epic", Story: "--kind-story", Task: "--kind-task" } as const;

export const STATES = {
  Open: { label: "Open", color: "--state-open" },
  Blocked: { label: "Blocked", color: "--state-blocked" },
  DoneMet: { label: "Met", color: "--state-met" },
  DoneDropped: { label: "Dropped", color: "--state-dropped" },
} as const;

export const PROJECT_STATES: { state: Schemas["ProjectState"]; label: string }[] = [
  { state: "Open", label: "Active" },
  { state: "Inactive", label: "Not active" },
  { state: "Archived", label: "Archived" },
];

export const stateLabel = (state: Schemas["ProjectState"]): string =>
  PROJECT_STATES.find((entry) => entry.state === state)?.label ?? state;

export const referenceKindLabel = (kind: Schemas["UrlPick"]["kind"]) =>
  kind === "PullRequest" ? "Pull request" : kind;

export const referenceBadge = ({ reference: { target }, state }: Schemas["ReferenceView"]): string | undefined => {
  if (target.target === "Issue" || target.target === "PullRequest") return referenceKindLabel(target.target);
  switch (state.kind) {
    case "Unknown":
      return "Unknown";
    case "Item":
      return STATES[state.state.state].label;
    case "Artifact":
      return `Version ${state.version} · ${plural(state.openComments, "open comment", "open comments")}`;
    case "File":
      return "File";
  }
};

export const rollupText = ({ metTasks, allTasks }: Schemas["Rollup"]) => `${metTasks} of ${allTasks} tasks met`;

export const KindTag = ({ kind }: { kind: Schemas["ItemLevel"] }) => <Tag color={KIND_COLORS[kind]}>{kind}</Tag>;

export const StuckTags = ({ card, now }: { card: WorkCardData; now?: number }) => (
  <>
    {card.item.state.state === "Blocked" && <Tag color="--state-blocked">Blocked</Tag>}
    {card.item.state.state === "Open" && card.blockedBy.count > 0 && <Tag color="--state-blocked">Waiting</Tag>}
    {shownStall(card, now) && <Tag color="--state-stalled">Stalled</Tag>}
  </>
);

export const canMoveTo = (card: WorkCardData, column: WorkColumn): boolean => {
  const { state } = card.item.state;
  if (column.hidden || card.column === column.columnId) return false;
  return column.holds === "Open" ? state === "Open" || state === "Blocked" : state !== "Blocked";
};

export const useBoardProject = (): string | undefined =>
  useParams({ strict: false, select: (params) => params.projectId });

// An item opens over the board it was opened from: a project's board, or the project list.
export function ItemLink({
  projectId,
  id,
  hash,
  className,
  draggable,
  onClick,
  children,
}: {
  projectId: string | undefined;
  id: string;
  hash?: string;
  className?: string;
  draggable?: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}) {
  return projectId === undefined ? (
    <Link
      to="/items/$id"
      params={{ id }}
      hash={hash}
      search
      resetScroll={false}
      className={className}
      draggable={draggable}
      onClick={onClick}
    >
      {children}
    </Link>
  ) : (
    <Link
      to="/projects/$projectId/items/$id"
      params={{ projectId, id }}
      hash={hash}
      search
      resetScroll={false}
      className={className}
      draggable={draggable}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}
