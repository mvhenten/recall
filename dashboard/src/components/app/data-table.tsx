import {
  type ColumnDef,
  FlexRender,
  type RowData,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { cn } from "cn";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const features = tableFeatures({ rowSortingFeature });

export type Column<T extends RowData> = ColumnDef<typeof features, T>;

// The read-only table on TanStack Table: a pinned header, a pinned row number column, and sorting
// the page owns. The page sorts and filters the rows (on the server, or in the browser where the
// whole list is one read) and the table only shows them and reports the header a reader picked.
export function DataTable<T extends RowData>({
  columns,
  data,
  rowKey,
  sorting,
  onSortingChange,
  onRowClick,
  selected,
  groupOf,
  empty,
  className,
}: {
  columns: Column<T>[];
  data: T[];
  rowKey: (row: T) => string;
  sorting?: SortingState;
  onSortingChange?: (sorting: SortingState) => void;
  onRowClick?: (row: T) => void;
  selected?: string;
  groupOf?: (row: T) => ReactNode;
  empty?: ReactNode;
  className?: string;
}) {
  const table = useTable({
    features,
    columns,
    data,
    manualSorting: true,
    state: { sorting: sorting ?? [] },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting ?? []) : updater;
      onSortingChange?.(next);
    },
  });
  const rows = table.getRowModel().rows;
  let group: ReactNode;
  return (
    <div className={cn("max-h-full overflow-auto rounded-lg bg-card/80 shadow-soft", className)}>
      <table className="w-full min-w-[640px] caption-bottom text-sm">
        <TableHeader className="sticky top-0 z-10 bg-card">
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              <TableHead className="sticky left-0 w-12 bg-card text-right">#</TableHead>
              {headerGroup.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
                  >
                    {header.column.getCanSort() ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <FlexRender header={header} />
                        {sorted === "asc" && <ArrowUpIcon className="size-3.5" />}
                        {sorted === "desc" && <ArrowDownIcon className="size-3.5" />}
                      </button>
                    ) : (
                      <FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns.length + 1}>{empty}</TableCell>
            </TableRow>
          )}
          {rows.map((row, index) => {
            const heading = groupOf?.(row.original);
            const starts = groupOf !== undefined && heading !== group;
            group = heading;
            const key = rowKey(row.original);
            return (
              <Fragment key={key}>
                {starts && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={columns.length + 1}
                      className="bg-muted/40 text-xs tracking-label text-faint uppercase"
                    >
                      {heading}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow
                  data-state={selected === key ? "selected" : undefined}
                  className={cn(onRowClick && "cursor-pointer", selected === key && "bg-muted/60")}
                  onClick={(event) => {
                    if (onRowClick && event.target instanceof Element && !event.target.closest("a, button"))
                      onRowClick(row.original);
                  }}
                >
                  <TableCell className="sticky left-0 bg-card text-right text-faint tabular-nums">
                    {index + 1}
                  </TableCell>
                  {row.getAllCells().map((cell) => (
                    <TableCell key={cell.id}>
                      <FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              </Fragment>
            );
          })}
        </TableBody>
      </table>
    </div>
  );
}
