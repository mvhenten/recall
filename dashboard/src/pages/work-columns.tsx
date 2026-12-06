import { useMutation } from "@tanstack/react-query";
import { ArrowLeftIcon, ArrowRightIcon, EllipsisIcon, GripVerticalIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { Note } from "../components/parts";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input, NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";

type Column = Schemas["BoardColumn"];
type Edit =
  | { kind: "add"; body: Schemas["ColumnCreate"] }
  | { kind: "rename"; columnId: string; name: string }
  | { kind: "move"; columnId: string; columnIds: string[] }
  | { kind: "visibility"; columnId: string; hidden: boolean };

const saveColumn = async (edit: Edit) => {
  switch (edit.kind) {
    case "add":
      await settled(api.POST("/dashboard/api/v2/work/columns", { body: edit.body }));
      break;
    case "rename":
      await settled(
        api.PUT("/dashboard/api/v2/work/columns/{columnId}/name", {
          params: { path: { columnId: edit.columnId } },
          body: { name: edit.name },
        }),
      );
      break;
    case "move":
      await settled(api.PUT("/dashboard/api/v2/work/columns/order", { body: { columnIds: edit.columnIds } }));
      break;
    case "visibility":
      await settled(
        api.PUT("/dashboard/api/v2/work/columns/{columnId}/hidden", {
          params: { path: { columnId: edit.columnId } },
          body: { hidden: edit.hidden },
        }),
      );
      break;
  }
};

const focusName = (input: HTMLInputElement | null) => input?.focus();

const ColumnForm = ({
  column,
  columns,
  pending,
  save,
  cancel,
}: {
  column?: Column;
  columns: Column[];
  pending: boolean;
  save: (edit: Edit) => void;
  cancel: () => void;
}) => {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    if (column) {
      if (name === column.name) cancel();
      else save({ kind: "rename", columnId: column.columnId, name });
    } else {
      save({
        kind: "add",
        body: {
          name,
          holds: form.get("holds") === "Done" ? "Done" : "Open",
          after: String(form.get("after")) || undefined,
        },
      });
    }
  };

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-1 text-sm" htmlFor="work-column-name">
        Name
        <Input
          id="work-column-name"
          name="name"
          ref={focusName}
          defaultValue={column?.name}
          required
          maxLength={40}
          readOnly={pending}
        />
      </label>
      {!column && (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-3">
          <label className="grid gap-1 text-sm" htmlFor="work-column-class">
            Class
            <NativeSelect id="work-column-class" name="holds" disabled={pending}>
              <option>Open</option>
              <option>Done</option>
            </NativeSelect>
          </label>
          <label className="grid min-w-0 gap-1 text-sm" htmlFor="work-column-position">
            Position
            <NativeSelect
              id="work-column-position"
              name="after"
              className="w-full"
              defaultValue={columns.at(-1)?.columnId ?? ""}
              disabled={pending}
            >
              <option value="">First</option>
              {columns.map(({ columnId, name }) => (
                <option key={columnId} value={columnId}>
                  After {name}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
      )}
      <div className="flex gap-2">
        <Button size="sm" className="max-sm:h-11" disabled={pending}>
          {column ? "Save name" : "Add column"}
        </Button>
        <Button size="sm" className="max-sm:h-11" type="button" variant="ghost" disabled={pending} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

const ColumnEditor = ({ columns, driver }: { columns: Column[]; driver: boolean }) => {
  const [editing, setEditing] = useState<{ columnId: string } | "add">();
  const save = useMutation({
    mutationFn: saveColumn,
    onSuccess: (_data, _variables, _result, { client }) => {
      setEditing(undefined);
      return client.invalidateQueries({ queryKey: ["pm", "work-board"] });
    },
  });
  const startEditing = (next: typeof editing) => {
    save.reset();
    setEditing(next);
  };
  const working = save.isPending || editing !== undefined;
  const dragType = "application/x-recall-column";

  const move = (columnId: string, to: number) => {
    const ids = columns.map((column) => column.columnId);
    const from = ids.indexOf(columnId);
    if (working || from === -1 || from === to || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, columnId);
    save.mutate({ kind: "move", columnId, columnIds: ids });
  };
  const errorAt = (columnId?: string) =>
    save.error &&
    (save.variables && "columnId" in save.variables ? save.variables.columnId : undefined) === columnId && (
      <div role="alert">
        <Note tone="bad">{save.error.message}</Note>
      </div>
    );

  return (
    <>
      <ol className="grid">
        {columns.map((column, index) => {
          const { columnId, hidden, holds, name } = column;
          const renaming = driver && typeof editing === "object" && editing.columnId === columnId;
          return (
            <li
              key={columnId}
              className="grid gap-2 border-b py-2"
              onDragOver={
                driver && !working
                  ? (event) => {
                      if (event.dataTransfer.types.includes(dragType)) event.preventDefault();
                    }
                  : undefined
              }
              onDrop={
                driver && !working
                  ? (event) => {
                      if (!event.dataTransfer.types.includes(dragType)) return;
                      event.preventDefault();
                      move(event.dataTransfer.getData(dragType), index);
                    }
                  : undefined
              }
            >
              <div className="flex items-center gap-2">
                {driver && (
                  <span
                    draggable={!working}
                    aria-hidden="true"
                    className="shrink-0 cursor-grab text-muted-foreground"
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData(dragType, columnId);
                    }}
                  >
                    <GripVerticalIcon size={16} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="wrap-anywhere">{name}</div>
                  <div className="text-sm text-muted-foreground">
                    {holds}
                    {hidden && " · Hidden"}
                  </div>
                </div>
                {driver && (
                  <div className="flex shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="aria-disabled:opacity-50 max-sm:size-11"
                      aria-label={`Move ${name} left`}
                      title="Move left"
                      aria-disabled={working || index === 0}
                      onClick={() => move(columnId, index - 1)}
                    >
                      <ArrowLeftIcon />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="aria-disabled:opacity-50 max-sm:size-11"
                      aria-label={`Move ${name} right`}
                      title="Move right"
                      aria-disabled={working || index === columns.length - 1}
                      onClick={() => move(columnId, index + 1)}
                    >
                      <ArrowRightIcon />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="max-sm:size-11"
                          aria-label={`Actions for ${name}`}
                          disabled={working}
                        >
                          <EllipsisIcon />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        onCloseAutoFocus={(event) => {
                          if (!renaming) return;
                          event.preventDefault();
                          document.getElementById("work-column-name")?.focus();
                        }}
                      >
                        <DropdownMenuItem onSelect={() => startEditing({ columnId })}>Rename</DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => save.mutate({ kind: "visibility", columnId, hidden: !hidden })}
                        >
                          {hidden ? "Show" : "Hide"}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </div>
              {renaming && (
                <ColumnForm
                  column={column}
                  columns={columns}
                  pending={save.isPending}
                  save={save.mutate}
                  cancel={() => startEditing(undefined)}
                />
              )}
              {errorAt(columnId)}
            </li>
          );
        })}
      </ol>
      {driver &&
        (editing === "add" ? (
          <ColumnForm
            columns={columns}
            pending={save.isPending}
            save={save.mutate}
            cancel={() => startEditing(undefined)}
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start max-sm:h-11"
            disabled={working}
            onClick={() => startEditing("add")}
          >
            <PlusIcon /> Add column
          </Button>
        ))}
      {errorAt()}
    </>
  );
};

export const ColumnsSheet = ({ columns, driver }: { columns?: Column[]; driver: boolean }) => {
  const hiddenCount = columns?.filter(({ hidden }) => hidden).length ?? 0;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button size="sm" variant="outline" className="max-sm:h-11" disabled={!columns}>
          Columns{hiddenCount > 0 && ` · ${hiddenCount} hidden`}
        </Button>
      </SheetTrigger>
      <SheetContent title="Columns" description="The columns shared by every row.">
        {columns && <ColumnEditor columns={columns} driver={driver} />}
      </SheetContent>
    </Sheet>
  );
};
