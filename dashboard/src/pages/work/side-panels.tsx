import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { ArrowLeftIcon, ArrowRightIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { Choice } from "@/components/app/choice";
import { Blank, Loading, Problem, Tag } from "@/components/app/parts";
import { SaveField } from "@/components/app/save-field";
import { TypedConfirm } from "@/components/app/typed-confirm";
import { KindTag, type WorkColumn } from "@/components/app/work-parts";
import { RightPanel } from "@/components/shell/right-panel";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { api, type Schemas, settled } from "@/lib/api.ts";

type Edit =
  | { kind: "add"; body: Schemas["ColumnCreate"] }
  | { kind: "move"; columnIds: string[] }
  | { kind: "visibility"; columnId: string; hidden: boolean };

const saveColumn = async (edit: Edit): Promise<void> => {
  switch (edit.kind) {
    case "add":
      await settled(api.POST("/api/v2/work/columns", { body: edit.body }));
      break;
    case "move":
      await settled(api.PUT("/api/v2/work/columns/order", { body: { columnIds: edit.columnIds } }));
      break;
    case "visibility":
      await settled(
        api.PUT("/api/v2/work/columns/{columnId}/hidden", {
          params: { path: { columnId: edit.columnId } },
          body: { hidden: edit.hidden },
        }),
      );
      break;
  }
};

const renameColumn = (columnId: string, name: string) =>
  settled(api.PUT("/api/v2/work/columns/{columnId}/name", { params: { path: { columnId } }, body: { name } }));

function AddColumnForm({
  columns,
  pending,
  save,
  cancel,
}: {
  columns: WorkColumn[];
  pending: boolean;
  save: (edit: Edit) => void;
  cancel: () => void;
}) {
  const [holds, setHolds] = useState<"Open" | "Done">("Open");
  const [after, setAfter] = useState(columns.at(-1)?.columnId ?? "");
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (pending) return;
    const name = String(new FormData(event.currentTarget).get("name")).trim();
    save({ kind: "add", body: { name, holds, after: after || undefined } });
  };
  return (
    <form className="grid gap-3 rounded-lg border p-3" onSubmit={submit}>
      <label className="grid gap-1 text-sm" htmlFor="column-name">
        Name
        <Input id="column-name" name="name" autoFocus required maxLength={40} readOnly={pending} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1 text-sm">
          Class
          <Choice
            label="Class"
            value={holds}
            onChange={(value) => setHolds(value === "Done" ? "Done" : "Open")}
            options={[
              { value: "Open", label: "Open" },
              { value: "Done", label: "Done" },
            ]}
          />
        </div>
        <div className="grid gap-1 text-sm">
          Position
          <Choice
            label="Position"
            value={after}
            onChange={setAfter}
            options={[
              { value: "", label: "First" },
              ...columns.map(({ columnId, name }) => ({ value: columnId, label: `After ${name}` })),
            ]}
          />
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={pending}>
          Add column
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// The columns every row shares: rename, reorder and hide. A rename saves when the name loses focus.
export function ColumnsPanel({ columns, onClose }: { columns: WorkColumn[]; onClose: () => void }) {
  const [adding, setAdding] = useState(false);
  const save = useMutation({
    mutationFn: saveColumn,
    onSuccess: (_data, _variables, _result, { client }) => {
      setAdding(false);
      return client.invalidateQueries({ queryKey: ["pm"] });
    },
  });
  const move = (columnId: string, to: number): void => {
    const ids = columns.map((column) => column.columnId);
    const from = ids.indexOf(columnId);
    if (save.isPending || from === -1 || from === to || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, columnId);
    save.mutate({ kind: "move", columnIds: ids });
  };
  return (
    <RightPanel title="Columns" description="The columns shared by every row." onClose={onClose}>
      {save.error && <Problem error={save.error} what="That change" />}
      <ol className="grid">
        {columns.map((column, index) => (
          <li key={column.columnId} className="flex items-start gap-2 border-b py-3">
            <div className="grid min-w-0 flex-1 gap-1">
              <SaveField
                key={`${column.columnId}:${column.name}`}
                label={
                  <span className="text-xs text-muted-foreground">
                    {column.holds}
                    {column.hidden && " · Hidden"}
                  </span>
                }
                value={column.name}
                required
                save={(name) => renameColumn(column.columnId, name.trim()).then(() => save.reset())}
              />
            </div>
            <div className="flex shrink-0 pt-5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${column.name} left`}
                disabled={save.isPending || index === 0}
                onClick={() => move(column.columnId, index - 1)}
              >
                <ArrowLeftIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${column.name} right`}
                disabled={save.isPending || index === columns.length - 1}
                onClick={() => move(column.columnId, index + 1)}
              >
                <ArrowRightIcon />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Actions for ${column.name}`}
                      disabled={save.isPending}
                    />
                  }
                >
                  <EllipsisIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() =>
                      save.mutate({ kind: "visibility", columnId: column.columnId, hidden: !column.hidden })
                    }
                  >
                    {column.hidden ? "Show" : "Hide"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </li>
        ))}
      </ol>
      {adding ? (
        <AddColumnForm columns={columns} pending={save.isPending} save={save.mutate} cancel={() => setAdding(false)} />
      ) : (
        <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setAdding(true)}>
          <PlusIcon /> Add column
        </Button>
      )}
    </RightPanel>
  );
}

// Bring items into a project from a search over every epic, story and task.
export function AddWorkPanel({ project, onClose }: { project: Schemas["Project"]; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const q = search.trim();
  const { projectId, name } = project;
  const items = useInfiniteQuery({
    queryKey: ["pm", "project-item-search", q],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      settled(api.GET("/api/v2/work/items", { params: { query: { q, cursor: pageParam || undefined } }, signal })),
    getNextPageParam: (page) => page.nextCursor || undefined,
  });
  const add = useMutation({
    mutationFn: (itemId: string) =>
      settled(
        api.POST("/api/v2/work/projects/{projectId}/items", {
          params: { path: { projectId } },
          body: { itemIds: [itemId] },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm"] }),
  });
  return (
    <RightPanel title={`Add work to ${name}`} onClose={onClose}>
      <Input
        aria-label="Search epics, stories and tasks"
        type="search"
        placeholder="Search epics, stories and tasks"
        maxLength={2000}
        value={search}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      {add.error && <Problem error={add.error} what="That change" />}
      {items.error && <Problem error={items.error} what="The items" retry={() => void items.refetch()} />}
      {items.isPending && <Loading />}
      {items.data && (
        <ul className="grid gap-3">
          {items.data.pages
            .flatMap(({ items: page }) => page)
            .map(({ item, memberships }) => {
              const inProject = memberships.some((member) => member.projectId === projectId);
              return (
                <li key={item.itemId} className="flex items-start justify-between gap-3 border-b pb-3">
                  <div className="grid min-w-0 gap-1 text-sm wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2">
                      <KindTag kind={item.kind} />
                      {item.title}
                    </div>
                    <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                      {memberships.length === 0 && "In no project"}
                      {memberships.map((membership) => (
                        <Tag key={membership.projectId} color="--fabric-faint">
                          {membership.name}
                        </Tag>
                      ))}
                    </div>
                  </div>
                  {inProject ? (
                    <span className="text-sm text-muted-foreground">In</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={add.isPending}
                      aria-label={`Add ${item.title}`}
                      onClick={() => add.mutate(item.itemId)}
                    >
                      Add
                    </Button>
                  )}
                </li>
              );
            })}
        </ul>
      )}
      {items.data?.pages[0]?.items.length === 0 && <Blank title="No matching items." />}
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
    </RightPanel>
  );
}

// Archiving is final, so the reader types the project's name first.
export function ArchivePanel({ project, onClose }: { project: Schemas["Project"]; onClose: () => void }) {
  const archive = useMutation({
    mutationFn: () =>
      settled(
        api.POST("/api/v2/work/projects/{projectId}/archive", { params: { path: { projectId: project.projectId } } }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => {
      onClose();
      return client.invalidateQueries({ queryKey: ["pm"] });
    },
  });
  return (
    <RightPanel title={`Archive ${project.name}?`} onClose={onClose}>
      <p className="text-sm text-muted-foreground">
        An archived project is final: it leaves Active and Not active, refuses new work and keeps its items. To park it
        for a while, mark it not active instead.
      </p>
      {archive.error && <Problem error={archive.error} what="The archive" />}
      <TypedConfirm
        word={project.name}
        action="Archive the project"
        disabled={archive.isPending}
        onConfirm={() => archive.mutate()}
        onCancel={onClose}
      />
    </RightPanel>
  );
}
