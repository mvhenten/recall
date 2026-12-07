import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";
import type { Schemas } from "../api";
import { Loading, Problem } from "../components/parts";
import { plural } from "../format";
import { cn } from "../lib";
import { rollupText } from "./work-card";
import { ProjectMenu, type ProjectSheet, projectStates } from "./work-project";

type ProjectState = Schemas["ProjectState"];

const emptyText: Record<ProjectState, string> = {
  Open: "No active projects. Create one, or mark a project active from its menu.",
  Inactive: "No projects are parked. Mark one not active from its menu.",
  Archived: "No archived projects.",
};

const ProjectRow = ({
  lane,
  index,
  open,
}: {
  lane: Schemas["ProjectLane"];
  index: number;
  open: (sheet: ProjectSheet) => void;
}) => {
  const { project, rollup, stalledCards, openQuestions } = lane;
  return (
    <li
      className={cn(
        "work-project-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 sm:grid-cols-[minmax(12rem,2fr)_minmax(10rem,3fr)_auto_auto_auto]",
        project.state !== "Open" && "opacity-80",
      )}
      style={{ "--work-color": `var(--pm-lane-${(index % 8) + 1})` } as CSSProperties}
    >
      <Link
        to="/projects/$projectId"
        params={{ projectId: project.projectId }}
        className="font-pm-heading text-lg leading-pm-title tracking-pm-title wrap-anywhere hover:underline"
      >
        {project.name}
      </Link>
      <div className="work-progress col-start-1 mt-0! sm:col-start-auto">
        <progress aria-label={`${project.name} progress`} max={rollup.allTasks || 1} value={rollup.metTasks} />
        <span className="text-xs text-muted-foreground">{rollupText(rollup)}</span>
      </div>
      <span
        className={cn(
          "col-start-1 text-sm sm:col-start-auto",
          stalledCards > 0 ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {stalledCards} stalled
      </span>
      <span className="col-start-1 text-sm text-muted-foreground sm:col-start-auto">
        {plural(openQuestions, "question", "questions")}
      </span>
      <div className="col-start-2 row-start-1 sm:col-start-auto sm:row-start-auto">
        <ProjectMenu project={project} open={open} />
      </div>
    </li>
  );
};

export const ProjectList = ({
  lists,
  open,
}: {
  lists: Record<ProjectState, UseQueryResult<Schemas["ProjectList"]>>;
  open: (sheet: ProjectSheet) => void;
}) => {
  const [archivedOpen, setArchivedOpen] = useState(false);
  return (
    <div className="grid gap-7">
      {projectStates.map(({ state, label }) => {
        const list = lists[state];
        const lanes = list.data?.projects ?? [];
        const folded = state === "Archived" && !archivedOpen;
        const count = list.data ? <span className="text-sm text-muted-foreground">{lanes.length}</span> : null;
        const rows = lanes.map((lane, index) => (
          <ProjectRow key={lane.project.projectId} lane={lane} index={index} open={open} />
        ));
        return (
          <section key={state} aria-labelledby={`projects-${state}`} className="grid gap-3">
            {state === "Archived" ? (
              <button
                type="button"
                className="flex cursor-pointer items-baseline gap-2 justify-self-start max-sm:min-h-11"
                aria-expanded={!folded}
                onClick={() => setArchivedOpen(!archivedOpen)}
              >
                {folded ? <ChevronRightIcon size={16} /> : <ChevronDownIcon size={16} />}
                <h2 id={`projects-${state}`} className="font-pm-heading text-lg leading-pm-title">
                  {label}
                </h2>
                {count}
              </button>
            ) : (
              <div className="flex items-baseline gap-2">
                <h2 id={`projects-${state}`} className="font-pm-heading text-lg leading-pm-title">
                  {label}
                </h2>
                {count}
              </div>
            )}
            {!folded && list.error && <Problem error={list.error} />}
            {!folded && list.isPending && <Loading />}
            {!folded && list.data && lanes.length === 0 && (
              <p className="text-sm text-muted-foreground">{emptyText[state]}</p>
            )}
            {!folded && rows.length > 0 && <ul className="grid gap-2.5">{rows}</ul>}
          </section>
        );
      })}
    </div>
  );
};
