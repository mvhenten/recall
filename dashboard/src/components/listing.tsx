import { Link, useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import type { Search } from "../app";
import { cn } from "../lib";
import { fieldClass, NativeSelect } from "./ui/input";

export interface SortChoice {
  key: string;
  label: string;
}

// The search box, the sort and the page link every list carries. Each writes the address and
// nothing else, so the list a reader sees is always the one the address names.
export const SearchBox = ({
  search,
  placeholder,
  className,
}: {
  search: Search;
  placeholder: string;
  className?: string;
}) => {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(search.q ?? "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void navigate({ to: ".", search: { ...search, q: typed, cursor: "" } });
  };
  return (
    <form onSubmit={submit} className={cn("relative", className)}>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" />
      <input
        type="search"
        value={typed}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setTyped(event.target.value)}
        className={cn(fieldClass, "h-10 rounded-full pl-10")}
      />
    </form>
  );
};

export const SortPicker = ({ search, sorts }: { search: Search; sorts: SortChoice[] }) => {
  const navigate = useNavigate();
  const sort = sorts.find((one) => one.key === search.sort)?.key ?? sorts[0]?.key ?? "";
  return (
    <NativeSelect
      aria-label="Sort"
      className="rounded-full"
      value={sort}
      onChange={(event) => void navigate({ to: ".", search: { ...search, sort: event.target.value, cursor: "" } })}
    >
      {sorts.map((one) => (
        <option key={one.key} value={one.key}>
          {one.label}
        </option>
      ))}
    </NativeSelect>
  );
};

export const ListEnd = ({
  search,
  nextCursor,
  cut,
  noun,
}: {
  search: Search;
  nextCursor: string;
  cut: boolean;
  noun: string;
}): ReactNode => {
  if (cut)
    return <p className="text-sm text-faint">These are the best matches; narrow the search to find more {noun}.</p>;
  if (nextCursor === "") return null;
  return (
    <Link
      to="."
      search={{ ...search, cursor: nextCursor }}
      className="justify-self-start text-sm text-link hover:underline"
    >
      Next page
    </Link>
  );
};

// The sort keys each list takes, as the contract names them.
export const HISTORY_SORTS: SortChoice[] = [
  { key: "newest", label: "Newest first" },
  { key: "agent", label: "By agent name" },
];

export const MEMORY_SORTS: SortChoice[] = [
  { key: "newest", label: "Newest first" },
  { key: "name", label: "Name A to Z" },
  { key: "recalled", label: "Most recalled" },
];

export const ARTIFACT_SORTS: SortChoice[] = [
  { key: "newest", label: "Newest first" },
  { key: "name", label: "Name A to Z" },
  { key: "largest", label: "Largest first" },
];

export const sortOf = <K extends string>(sorts: SortChoice[], asked: string | undefined): K | undefined =>
  sorts.some((one) => one.key === asked) ? (asked as K) : undefined;
