import { type UseQueryResult, useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { Note, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Sheet, SheetContent } from "../components/ui/sheet";
import { WorkKind } from "./work-card";

export type ProjectsRead = Pick<UseQueryResult<Schemas["ProjectList"]>, "data" | "error" | "isPending">;

type TitleOf = (itemId: string) => string | undefined;
type MembershipKey = { itemId: string; projectId: string };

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

const AncestorLink = ({
  membership,
  titleOf,
  onOpen,
}: {
  membership: Schemas["InheritedMembership"];
  titleOf: TitleOf;
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) => (
  <Link
    to="/work/items/$id"
    params={{ id: membership.ancestorItemId }}
    search={(current) => ({ ...current, project: membership.projectId })}
    resetScroll={false}
    onClick={onOpen}
    className="underline underline-offset-2"
  >
    {titleOf(membership.ancestorItemId) ?? "ancestor"}
  </Link>
);

export const MembershipChip = ({
  membership,
  titleOf,
  onOpen,
}: {
  membership: Schemas["ProjectMembership"];
  titleOf: TitleOf;
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) => (
  <span className="rounded-full bg-muted px-2 py-1 wrap-anywhere">
    {membership.name}
    {membership.kind === "Inherited" && (
      <>
        {" "}
        via <AncestorLink membership={membership} titleOf={titleOf} onOpen={onOpen} />
      </>
    )}
    {membership.state === "Archived" && " · Archived"}
  </span>
);

export const AddWorkSheet = ({
  project,
  titleOf,
  close,
}: {
  project: Schemas["Project"];
  titleOf: TitleOf;
  close: () => void;
}) => {
  const [search, setSearch] = useState("");
  const q = search.trim();
  const { projectId, name } = project;
  const items = useInfiniteQuery({
    queryKey: ["pm", "project-item-search", q],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      settled(
        api.GET("/dashboard/api/v2/work/items", {
          params: { query: { q, cursor: pageParam || undefined } },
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
        {add.error && (
          <div role="alert">
            <Note tone="bad">{add.error.message}</Note>
          </div>
        )}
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
                    <div className="grid min-w-0 gap-1 wrap-anywhere">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <WorkKind kind={item.kind} />
                        {item.title}
                      </div>
                      <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                        {memberships.length === 0 && "In no project"}
                        {memberships.map((membership) => (
                          <MembershipChip
                            key={membership.projectId}
                            membership={membership}
                            titleOf={titleOf}
                            onOpen={close}
                          />
                        ))}
                      </div>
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

const AddToProjectSheet = ({
  card,
  projects,
  titleOf,
  onOpen,
  close,
}: {
  card: Schemas["ItemCard"];
  projects: ProjectsRead;
  titleOf: TitleOf;
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void;
  close: () => void;
}) => {
  const [search, setSearch] = useState("");
  const add = useMutation({ mutationFn: addProjectItem, onSuccess: close });
  const { item, memberships } = card;
  const matches =
    projects.data?.projects.filter(({ project }) => project.name.toLowerCase().includes(search.trim().toLowerCase())) ??
    [];

  return (
    <Sheet open onOpenChange={close}>
      <SheetContent title="Add to project" description={item.title}>
        <Input
          aria-label="Search open projects"
          placeholder="Search open projects"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        {add.error && (
          <div role="alert">
            <Note tone="bad">{add.error.message}</Note>
          </div>
        )}
        {projects.error && <Problem error={projects.error} />}
        {projects.isPending && <p role="status">Loading projects…</p>}
        {projects.data && matches.length === 0 && (
          <p className="text-sm text-muted-foreground">No matching open projects.</p>
        )}
        <ul className="grid gap-2">
          {matches.map(({ project }) => {
            const { projectId, name } = project;
            const membership = memberships.find((member) => member.projectId === projectId);
            return (
              <li key={projectId} className="flex items-center justify-between gap-3 border-b pb-2">
                <div className="grid min-w-0 flex-1 text-sm wrap-anywhere">
                  {name}
                  <span className="text-xs text-muted-foreground">
                    {membership?.kind === "Inherited" ? (
                      <>
                        Holds it through{" "}
                        <AncestorLink
                          membership={membership}
                          titleOf={titleOf}
                          onOpen={(event) => {
                            close();
                            onOpen?.(event);
                          }}
                        />
                      </>
                    ) : (
                      projectDateRange(project)
                    )}
                  </span>
                </div>
                {membership ? (
                  <span className="text-sm text-muted-foreground">In</span>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-sm:h-11"
                    aria-label={`Add to ${name}`}
                    disabled={add.isPending}
                    onClick={() => add.mutate({ itemId: item.itemId, projectId })}
                  >
                    Add
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
};

export const AddToProjectButton = ({
  card,
  projects,
  titleOf,
  onOpen,
}: {
  card: Schemas["ItemCard"];
  projects: ProjectsRead;
  titleOf: TitleOf;
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) => {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" className="justify-self-start max-sm:h-11" onClick={() => setAdding(true)}>
        <PlusIcon /> Add to project
      </Button>
      {adding && (
        <AddToProjectSheet
          card={card}
          projects={projects}
          titleOf={titleOf}
          onOpen={onOpen}
          close={() => setAdding(false)}
        />
      )}
    </>
  );
};
