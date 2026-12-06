import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import type { ListingSort } from "../../../src/listing";
import type { Search } from "../app";
import { Input } from "./ui/input";
import { NativeSelect } from "./ui/native-select";

// The search box, the sort and the page link every list carries. Each writes the address and
// nothing else, so the list a reader sees is always the one the address names.
export const SearchBox = ({
  search,
  placeholder,
  fields = [],
}: {
  search: Search;
  placeholder: string;
  fields?: Array<{ param: string; placeholder: string }>;
}) => {
  const navigate = useNavigate();
  const [typed, setTyped] = useState<Search>(() => ({
    q: search.q ?? "",
    ...Object.fromEntries(fields.map((field) => [field.param, search[field.param] ?? ""])),
  }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void navigate({ to: ".", search: { ...search, ...typed, cursor: "" } });
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2">
      <Input
        className="min-w-56 flex-1"
        type="search"
        value={typed.q ?? ""}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setTyped({ ...typed, q: event.target.value })}
      />
      {fields.map((field) => (
        <Input
          key={field.param}
          className="w-40"
          value={typed[field.param] ?? ""}
          placeholder={field.placeholder}
          aria-label={field.placeholder}
          onChange={(event) => setTyped({ ...typed, [field.param]: event.target.value })}
        />
      ))}
    </form>
  );
};

export const SortPicker = ({ search, sorts }: { search: Search; sorts: ListingSort[] }) => {
  const navigate = useNavigate();
  const sort = sorts.find((one) => one.key === search.sort)?.key ?? sorts[0]?.key ?? "";
  return (
    <NativeSelect
      className="w-auto"
      aria-label="Sort"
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
  if (cut) {
    return (
      <p className="text-sm text-muted-foreground">
        These are the best matches; narrow the search to find more {noun}.
      </p>
    );
  }
  if (nextCursor === "") return null;
  return (
    <Link to="." search={{ ...search, cursor: nextCursor }} className="text-sm text-primary hover:underline">
      Next page
    </Link>
  );
};
