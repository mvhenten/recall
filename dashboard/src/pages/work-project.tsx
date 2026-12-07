import { queryOptions, useMutation } from "@tanstack/react-query";
import { EllipsisIcon } from "lucide-react";
import { toast } from "sonner";
import { api, type Schemas, settled } from "../api";
import { Note } from "../components/parts";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { Sheet, SheetContent } from "../components/ui/sheet";

type ProjectState = Schemas["ProjectState"];

export const projectStates: { state: ProjectState; label: string }[] = [
  { state: "Open", label: "Active" },
  { state: "Inactive", label: "Not active" },
  { state: "Archived", label: "Archived" },
];

export const stateLabel = (state: ProjectState): string =>
  projectStates.find((entry) => entry.state === state)?.label ?? state;

export const projectsQuery = (state: ProjectState) =>
  queryOptions({
    queryKey: ["pm", "work-board", "projects", state],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/work/projects", { params: { query: { state } }, signal })),
  });

export type ProjectSheet = { archive: Schemas["Project"] } | { add: Schemas["Project"] };

export const ProjectMenu = ({
  project,
  open,
  className,
}: {
  project: Schemas["Project"];
  open: (sheet: ProjectSheet) => void;
  className?: string;
}) => {
  const target = project.state === "Open" ? "Inactive" : "Open";
  const switchState = useMutation({
    mutationFn: () =>
      settled(
        api.PUT("/api/v2/work/projects/{projectId}/state", {
          params: { path: { projectId: project.projectId } },
          body: { state: target },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => {
      toast(`${project.name} is now ${stateLabel(target).toLowerCase()}.`);
      return client.invalidateQueries({ queryKey: ["pm", "work-board"] });
    },
    onError: (error) => toast.error(`${project.name} kept its state: ${error.message}. Reload the page and try again.`),
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className={className ?? "shrink-0 max-sm:size-11"}
          aria-label={`Actions for ${project.name}`}
        >
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {project.state === "Archived" ? (
          <DropdownMenuItem disabled>Archived projects are final</DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem onSelect={() => open({ add: project })}>Add work</DropdownMenuItem>
            <DropdownMenuItem disabled={switchState.isPending} onSelect={() => switchState.mutate()}>
              {target === "Open" ? "Mark active" : "Mark not active"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => open({ archive: project })}>Archive project</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const NewProjectSheet = ({ close }: { close: () => void }) => {
  const save = useMutation({
    mutationFn: (form: FormData) =>
      settled(
        api.POST("/api/v2/work/projects", {
          body: {
            name: String(form.get("name")).trim(),
          },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => {
      close();
      return client.invalidateQueries({ queryKey: ["pm", "work-board"] });
    },
  });

  return (
    <Sheet open onOpenChange={close}>
      <SheetContent title="New project" description="A working set that groups items. It starts active.">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(new FormData(event.currentTarget));
          }}
        >
          {save.error && (
            <div role="alert">
              <Note tone="bad">{save.error.message}</Note>
            </div>
          )}
          <label className="grid gap-1 text-sm" htmlFor="work-project-name">
            Name
            <Input id="work-project-name" name="name" required />
          </label>
          <Button className="justify-self-start" disabled={save.isPending}>
            Create project
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
};

export const ArchiveProjectSheet = ({ project, close }: { project: Schemas["Project"]; close: () => void }) => {
  const archive = useMutation({
    mutationFn: () =>
      settled(
        api.POST("/api/v2/work/projects/{projectId}/archive", {
          params: { path: { projectId: project.projectId } },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => {
      close();
      return client.invalidateQueries({ queryKey: ["pm", "work-board"] });
    },
  });

  return (
    <Sheet open onOpenChange={close}>
      <SheetContent
        title={`Archive ${project.name}?`}
        description="An archived project is final: it leaves Active and Not active, refuses new work and keeps its items. To park it for a while, mark it not active instead."
      >
        {archive.error && (
          <div role="alert">
            <Note tone="bad">{archive.error.message}</Note>
          </div>
        )}
        <Button
          className="self-start"
          variant="destructive"
          disabled={archive.isPending}
          onClick={() => archive.mutate()}
        >
          Archive project
        </Button>
      </SheetContent>
    </Sheet>
  );
};
