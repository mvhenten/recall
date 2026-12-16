import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { Loading, Problem } from "@/components/app/parts";
import { KindTag } from "@/components/app/work-parts";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, settled, useSignedOut } from "@/lib/api.ts";
import { plural } from "@/lib/format.ts";

const STEPS = [
  { title: "Name", description: "Name the project. It starts active." },
  { title: "Add work", description: "Bring in epics, stories and tasks that already exist. You can skip this." },
] as const;

// The full-screen wizard that creates a project: its name, then work to bring in. Create calls
// createProject, then addProjectItems when items were picked.
export function NewProject() {
  const navigate = useNavigate();
  const signedOut = useSignedOut();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const q = search.trim();
  const items = useInfiniteQuery({
    queryKey: ["pm", "new-project-items", q],
    enabled: step === 1,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      settled(api.GET("/api/v2/work/items", { params: { query: { q, cursor: pageParam || undefined } }, signal })),
    getNextPageParam: (page) => page.nextCursor || undefined,
  });
  const create = useMutation({
    mutationFn: async () => {
      const project = await settled(api.POST("/api/v2/work/projects", { body: { name: name.trim() } }));
      if (picked.size > 0)
        await settled(
          api.POST("/api/v2/work/projects/{projectId}/items", {
            params: { path: { projectId: project.projectId } },
            body: { itemIds: [...picked.keys()] },
          }),
        );
      return project;
    },
    onSuccess: (project, _variables, _result, { client }) => {
      void client.invalidateQueries({ queryKey: ["pm"] });
      void navigate({ to: "/projects/$projectId", params: { projectId: project.projectId } });
    },
  });
  const nameError = name.trim() === "" ? "Enter a name, for example Website relaunch." : undefined;
  const toggle = (itemId: string, title: string): void =>
    setPicked((now) => {
      const next = new Map(now);
      if (!next.delete(itemId)) next.set(itemId, title);
      return next;
    });
  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-y-auto wash">
      <header className="flex items-center gap-3 px-6 py-3">
        <span className="text-sm text-muted-foreground">New project</span>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void navigate({ to: "/" })}>
          <XIcon /> Exit
        </Button>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <ol className="flex gap-1 p-4 md:w-72 md:flex-col">
          {STEPS.map((candidate, index) => (
            <li key={candidate.title} className="flex-1 md:flex-none">
              <button
                type="button"
                aria-current={index === step ? "step" : undefined}
                onClick={() => {
                  if (index === 1 && nameError) setTouched(true);
                  else setStep(index);
                }}
                className={cn(
                  "flex w-full gap-3 rounded-md p-2 text-left hover:bg-muted",
                  index === step && "bg-card shadow-soft",
                )}
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs">
                  {index + 1}
                </span>
                <span className="grid">
                  <span className="text-sm font-label">{candidate.title}</span>
                  <span className="hidden text-xs text-faint md:block">{candidate.description}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <div className="grid max-w-2xl flex-1 content-start gap-5 p-6">
          {step === 0 && (
            <Field data-invalid={touched && nameError !== undefined}>
              <FieldLabel htmlFor="project-name">Project name</FieldLabel>
              <Input
                id="project-name"
                autoFocus
                value={name}
                aria-invalid={touched && nameError !== undefined}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => setTouched(true)}
              />
              <FieldDescription>The name shows on the Work page and in the sidebar of every item.</FieldDescription>
              {touched && nameError && <FieldError>{nameError}</FieldError>}
            </Field>
          )}
          {step === 1 && (
            <div className="grid gap-3">
              <Input
                type="search"
                aria-label="Search epics, stories and tasks"
                placeholder="Search epics, stories and tasks"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {items.error && <Problem error={items.error} what="The items" retry={() => void items.refetch()} />}
              {items.isPending && <Loading />}
              <ul className="grid gap-1">
                {(items.data?.pages.flatMap((page) => page.items) ?? []).map(({ item }) => (
                  <li key={item.itemId}>
                    <label className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                      <input
                        type="checkbox"
                        checked={picked.has(item.itemId)}
                        onChange={() => toggle(item.itemId, item.title)}
                      />
                      <KindTag kind={item.kind} />
                      <span className="wrap-anywhere">{item.title}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {items.hasNextPage && (
                <Button
                  variant="outline"
                  className="w-fit"
                  disabled={items.isFetchingNextPage}
                  onClick={() => void items.fetchNextPage()}
                >
                  More
                </Button>
              )}
              <p className="text-sm text-muted-foreground">{plural(picked.size, "item", "items")} picked.</p>
            </div>
          )}
          {create.error && <Problem error={create.error} what="The project" />}
          <div className="flex gap-2">
            {step === 0 ? (
              <Button
                onClick={() => {
                  setTouched(true);
                  if (!nameError) setStep(1);
                }}
              >
                Next
              </Button>
            ) : (
              <>
                <Button variant="secondary" onClick={() => setStep(0)}>
                  Back
                </Button>
                <Button
                  disabled={signedOut || create.isPending || nameError !== undefined}
                  onClick={() => create.mutate()}
                >
                  Create project
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
