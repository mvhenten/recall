import { useMutation } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { api, type Schemas, settled } from "../api";
import { Note } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Sheet, SheetContent } from "../components/ui/sheet";

const projectDate = (value: FormDataEntryValue | null) => `${value}T00:00:00.000Z`;

export const ProjectSheet = ({ project, close }: { project?: Schemas["Project"]; close: () => void }) => {
  const save = useMutation({
    mutationFn: (form: FormData) =>
      project
        ? settled(
            api.POST("/dashboard/api/v2/work/projects/{projectId}/archive", {
              params: { path: { projectId: project.projectId } },
            }),
          )
        : settled(
            api.POST("/dashboard/api/v2/work/projects", {
              body: {
                name: String(form.get("name")).trim(),
                startsAt: projectDate(form.get("start")),
                endsAt: projectDate(form.get("end")),
              },
            }),
          ),
    onSuccess: close,
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(new FormData(event.currentTarget));
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        title={project ? `Archive ${project.name}?` : "New project"}
        description={
          project
            ? "Archiving removes this lane from the board and keeps its items."
            : "A time-scoped working set that groups items."
        }
      >
        <form className="grid gap-4" onSubmit={submit}>
          {save.error && (
            <div role="alert">
              <Note tone="bad">{save.error.message}</Note>
            </div>
          )}
          {!project && (
            <>
              <label className="grid gap-1 text-sm" htmlFor="work-project-name">
                Name
                <Input id="work-project-name" name="name" required />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid min-w-0 gap-1 text-sm" htmlFor="work-project-start">
                  From
                  <Input id="work-project-start" name="start" type="date" required />
                </label>
                <label className="grid min-w-0 gap-1 text-sm" htmlFor="work-project-end">
                  To
                  <Input id="work-project-end" name="end" type="date" required />
                </label>
              </div>
            </>
          )}
          <Button
            className="justify-self-start"
            variant={project ? "destructive" : "default"}
            disabled={save.isPending}
          >
            {project ? "Archive project" : "Create project"}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
};
