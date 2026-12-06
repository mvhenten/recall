import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ApiFailure, api, type Schemas, settled } from "../api";
import { Note, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Sheet, SheetContent } from "../components/ui/sheet";

type Membership = Schemas["ProjectMembership"];
type ItemLevel = Schemas["ItemLevel"];
type MembershipKey = { itemId: string; projectId: string };

export const itemLevels = { Epic: "Epics", Story: "Stories", Task: "Tasks" };
const levelChoices = Object.entries(itemLevels) as [ItemLevel, string][];

const addProjectItem = ({ itemId, projectId }: MembershipKey) =>
  settled(
    api.POST("/dashboard/api/v2/work/projects/{projectId}/items", {
      params: { path: { projectId } },
      body: { itemIds: [itemId] },
    }),
  );

export const removeProjectItem = ({ itemId, projectId }: MembershipKey) =>
  settled(
    api.DELETE("/dashboard/api/v2/work/projects/{projectId}/items/{itemId}", {
      params: { path: { projectId, itemId } },
    }),
  );

export const AncestorLink = ({
  membership,
  children,
  onOpen,
}: {
  membership: Schemas["InheritedMembership"];
  children: string;
  onOpen?: () => void;
}) => (
  <Link
    to="/work/items/$id"
    params={{ id: membership.ancestorItemId }}
    search={(current) => ({ ...current, project: membership.projectId })}
    onClick={onOpen}
    className="underline underline-offset-2"
  >
    {children}
  </Link>
);

export const MembershipRefusal = ({
  error,
  membership,
  onOpen,
}: {
  error: Error;
  membership?: Membership;
  onOpen?: () => void;
}) => (
  <div role="alert">
    <Note tone="bad">
      {error.message}
      {error instanceof ApiFailure &&
        error.status === 409 &&
        membership?.kind === "Inherited" &&
        membership.state === "Open" && (
          <>
            {" "}
            ·{" "}
            <AncestorLink membership={membership} onOpen={onOpen}>
              Open ancestor
            </AncestorLink>
          </>
        )}
    </Note>
  </div>
);

export const AddWorkSheet = ({
  project,
  level,
  close,
}: {
  project: Schemas["Project"];
  level: ItemLevel;
  close: () => void;
}) => {
  const [kind, setKind] = useState(level);
  const [search, setSearch] = useState("");
  const q = search.trim();
  const { projectId, name } = project;
  const items = useInfiniteQuery({
    queryKey: ["pm", "project-item-search", kind, q],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      settled(
        api.GET("/dashboard/api/v2/work/items", {
          params: { query: { kind, q, cursor: pageParam || undefined } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor || undefined,
  });
  const add = useMutation({ mutationFn: addProjectItem });

  return (
    <Sheet open onOpenChange={close}>
      <SheetContent title={`Add work to ${name}`} aria-describedby={undefined}>
        <Input
          aria-label="Search epics, stories and tasks"
          placeholder="Search epics, stories and tasks"
          maxLength={2000}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <fieldset className="flex flex-wrap gap-1">
          <legend className="sr-only">Item kind</legend>
          {levelChoices.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={value === kind ? "outline" : "ghost"}
              aria-pressed={value === kind}
              className="max-sm:h-11"
              onClick={() => setKind(value)}
            >
              {label}
            </Button>
          ))}
        </fieldset>
        {add.error && <MembershipRefusal error={add.error} />}
        {items.error && <Problem error={items.error} />}
        {items.isPending && <p role="status">Loading items…</p>}
        {items.data && (
          <ul className="grid gap-3">
            {items.data.pages
              .flatMap(({ items }) => items)
              .map(({ item, memberships }) => {
                const inProject = memberships.some((member) => member.projectId === projectId);
                return (
                  <li key={item.itemId} className="flex items-start justify-between gap-3 border-b pb-3">
                    <div className="min-w-0 wrap-anywhere">
                      <p className="text-sm">{item.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {memberships.length ? `In ${memberships.map(({ name }) => name).join(", ")}` : "In no project"}
                      </p>
                    </div>
                    {inProject ? (
                      <span className="text-sm text-muted-foreground">In</span>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="max-sm:h-11"
                        disabled={add.isPending}
                        aria-label={`Add ${item.title}`}
                        onClick={() => add.mutate({ projectId, itemId: item.itemId })}
                      >
                        Add
                      </Button>
                    )}
                  </li>
                );
              })}
          </ul>
        )}
        {items.data?.pages[0]?.items.length === 0 && (
          <p className="text-sm text-muted-foreground">No matching items.</p>
        )}
        {items.hasNextPage && (
          <Button
            variant="outline"
            className="self-start"
            disabled={items.isFetchingNextPage}
            onClick={() => void items.fetchNextPage()}
          >
            More
          </Button>
        )}
        <Button variant="outline" className="self-start" onClick={close}>
          Done
        </Button>
      </SheetContent>
    </Sheet>
  );
};

const projectDates = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
export const projectDateRange = (project: Schemas["Project"]) =>
  projectDates.formatRange(new Date(project.startsAt), new Date(project.endsAt));

export const AddToProjectSheet = ({ detail, close }: { detail: Schemas["ItemDetail"]; close: () => void }) => {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const projects = useQuery({
    queryKey: ["pm", "open-projects"],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/work/projects", { signal })),
  });
  const add = useMutation({ mutationFn: addProjectItem, onSuccess: close });
  const { item, memberships, ancestors } = detail;
  const matches =
    projects.data?.projects.filter(({ project }) => project.name.toLowerCase().includes(search.trim().toLowerCase())) ??
    [];
  const submit = (projectId: string) => add.mutate({ itemId: item.itemId, projectId });

  return (
    <Sheet open onOpenChange={close}>
      <SheetContent title="Add to project" description={item.title}>
        <Input
          aria-label="Search open projects"
          placeholder="Search open projects"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        {add.error && <MembershipRefusal error={add.error} />}
        {projects.error && <Problem error={projects.error} />}
        {projects.isPending && <p role="status">Loading projects…</p>}
        {projects.data && matches.length === 0 && (
          <p className="text-sm text-muted-foreground">No matching open projects.</p>
        )}
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit(selected);
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="sr-only">Destination project</legend>
            {matches.map(({ project }) => {
              const { projectId, name } = project;
              const membership = memberships.find((member) => member.projectId === projectId);
              const ancestor =
                membership?.kind === "Inherited"
                  ? ancestors.find(({ itemId }) => itemId === membership.ancestorItemId)
                  : undefined;
              return (
                <div key={projectId} className="flex items-center justify-between gap-3 border-b pb-2">
                  {!membership && (
                    <input
                      type="radio"
                      name="project"
                      id={projectId}
                      value={projectId}
                      checked={selected === projectId}
                      className="max-sm:hidden"
                      onChange={() => setSelected(projectId)}
                    />
                  )}
                  <div className="grid min-w-0 flex-1 text-sm wrap-anywhere">
                    {membership ? name : <label htmlFor={projectId}>{name}</label>}
                    <span className="text-xs text-muted-foreground">
                      {ancestor ? `Holds it through ${ancestor.title}` : projectDateRange(project)}
                    </span>
                  </div>
                  {membership ? (
                    <span className="text-sm text-muted-foreground">In</span>
                  ) : (
                    <Button
                      type="button"
                      className="h-11 sm:hidden"
                      size="sm"
                      variant="outline"
                      aria-label={`Add to ${name}`}
                      disabled={add.isPending}
                      onClick={() => submit(projectId)}
                    >
                      Add
                    </Button>
                  )}
                </div>
              );
            })}
          </fieldset>
          <div className="flex gap-2 max-sm:hidden">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={
                add.isPending ||
                !matches.some(({ project }) => project.projectId === selected) ||
                memberships.some(({ projectId }) => projectId === selected)
              }
            >
              Add
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
};
