import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { Blank, Loading, Problem } from "@/components/app/parts";
import { PROJECT_STATES, rollupText } from "@/components/app/work-parts";
import { Progress } from "@/components/ui/progress";
import type { Schemas } from "@/lib/api.ts";
import { plural } from "@/lib/format.ts";
import { ProjectMenu, type ProjectSide } from "./project-menu";

const EMPTY: Record<Schemas["ProjectState"], string> = {
  Open: "No active projects. Create one, or mark a project active from its menu.",
  Inactive: "No projects are parked. Mark one not active from its menu.",
  Archived: "No archived projects.",
};

function ProjectRow({ lane, open }: { lane: Schemas["ProjectLane"]; open: (side: ProjectSide) => void }) {
  const { project, rollup, stalledCards, openQuestions } = lane;
  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 rounded-2xl bg-card px-5 py-4 shadow-soft sm:grid-cols-[minmax(12rem,2fr)_minmax(10rem,3fr)_auto_auto_auto]",
        project.state !== "Open" && "opacity-80",
      )}
    >
      <Link
        to="/projects/$projectId"
        params={{ projectId: project.projectId }}
        className="text-lg font-title wrap-anywhere hover:underline"
      >
        {project.name}
      </Link>
      <div className="col-start-1 grid gap-1 sm:col-start-auto">
        <Progress
          value={rollup.allTasks === 0 ? 0 : (rollup.metTasks / rollup.allTasks) * 100}
          aria-label={`${project.name} progress`}
        />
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
}

export function ProjectList({
  lists,
  open,
}: {
  lists: Record<Schemas["ProjectState"], UseQueryResult<Schemas["ProjectList"]>>;
  open: (side: ProjectSide) => void;
}) {
  const [archivedOpen, setArchivedOpen] = useState(false);
  return (
    <div className="grid gap-7">
      {PROJECT_STATES.map(({ state, label }) => {
        const list = lists[state];
        const lanes = list.data?.projects ?? [];
        const folded = state === "Archived" && !archivedOpen;
        const count = list.data ? <span className="text-sm text-muted-foreground">{lanes.length}</span> : null;
        return (
          <section key={state} aria-label={label} className="grid gap-3">
            {state === "Archived" ? (
              <button
                type="button"
                className="flex items-baseline gap-2 justify-self-start"
                aria-expanded={!folded}
                onClick={() => setArchivedOpen(!archivedOpen)}
              >
                {folded ? <ChevronRightIcon size={16} /> : <ChevronDownIcon size={16} />}
                <h2 className="text-lg font-title">{label}</h2>
                {count}
              </button>
            ) : (
              <div className="flex items-baseline gap-2">
                <h2 className="text-lg font-title">{label}</h2>
                {count}
              </div>
            )}
            {!folded && list.error && (
              <Problem
                error={list.error}
                what={`The ${label.toLowerCase()} projects`}
                retry={() => void list.refetch()}
              />
            )}
            {!folded && list.isPending && <Loading rows={2} />}
            {!folded && list.data && lanes.length === 0 && <Blank title={EMPTY[state]} />}
            {!folded && lanes.length > 0 && (
              <ul className="grid gap-2.5">
                {lanes.map((lane) => (
                  <ProjectRow key={lane.project.projectId} lane={lane} open={open} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
