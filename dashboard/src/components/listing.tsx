import { Link, useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import type { ListingSort } from "../../../src/listing";
import { one, type Search } from "../app";
import { cn } from "../lib";
import { fieldClass, NativeSelect } from "./ui/input";

// The search box, the sort and the page link every list carries. Each writes the address and
// nothing else, so the list a reader sees is always the one the address names.
export const SearchBox = ({
  search,
  placeholder,
  className,
  fields = [],
}: {
  search: Search;
  placeholder: string;
  className?: string;
  fields?: Array<{ param: string; placeholder: string; icon: ReactNode }>;
}) => {
  const navigate = useNavigate();
  const shown = (): Search => ({
    q: one(search.q),
    ...Object.fromEntries(fields.map((field) => [field.param, one(search[field.param])])),
  });
  const [typed, setTyped] = useState<Search>(shown);
  // One submit writes every field the form holds, so Enter in any of them sends them all. A field
  // the reader left as it was keeps every value the address gave it, such as a repeated tag.
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const was = shown();
    const changed = Object.fromEntries(Object.entries(typed).filter(([param, value]) => value !== was[param]));
    void navigate({ to: ".", search: { ...search, ...changed, cursor: "" } });
  };
  return (
    <form onSubmit={submit} className={cn("flex flex-wrap gap-2", className)}>
      <span className="relative min-w-52 flex-1">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-faint" />
        <input
          type="search"
          value={one(typed.q)}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => setTyped({ ...typed, q: event.target.value })}
          className={cn(fieldClass, "h-10 rounded-full pl-10")}
        />
      </span>
      {fields.map((field) => (
        <span key={field.param} className="relative w-44">
          <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint [&_svg]:size-4">
            {field.icon}
          </span>
          <input
            value={one(typed[field.param])}
            placeholder={field.placeholder}
            aria-label={field.placeholder}
            onChange={(event) => setTyped({ ...typed, [field.param]: event.target.value })}
            className={cn(fieldClass, "h-10 rounded-full pl-10")}
          />
        </span>
      ))}
      <button type="submit" className="sr-only">
        Search
      </button>
    </form>
  );
};

export const SortPicker = ({ search, sorts }: { search: Search; sorts: readonly ListingSort[] }) => {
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
          {one.label.charAt(0).toUpperCase() + one.label.slice(1)}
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
