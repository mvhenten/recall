import { useMutation } from "@tanstack/react-query";
import { api, type Schemas, settled } from "../api";
import { Note } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Sheet, SheetContent } from "../components/ui/sheet";

export const NewProjectSheet = ({ close }: { close: () => void }) => {
  const save = useMutation({
    mutationFn: (form: FormData) =>
      settled(
        api.POST("/dashboard/api/v2/work/projects", {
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
      <SheetContent title="New project" description="A working set that groups items.">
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
        api.POST("/dashboard/api/v2/work/projects/{projectId}/archive", {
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
        description="Archiving removes this lane from the board and keeps its items."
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
