import { useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Choice } from "@/components/app/choice";
import { Input } from "@/components/ui/input";
import { one, type Search } from "@/lib/search-params.ts";
import type { ListingSort } from "../../../../src/listing";

// The search box a list carries: it writes the address and nothing else, so the list a reader sees is
// always the one the address names. The server searches.
export function ListSearch({
  search,
  placeholder,
  className,
}: {
  search: Search;
  placeholder: string;
  className?: string;
}) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(one(search.q));
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void navigate({ to: ".", search: { ...search, q: typed, cursor: "" } });
  };
  return (
    <form onSubmit={submit} className={className}>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={typed}
          placeholder={placeholder}
          aria-label={placeholder}
          className="pl-9"
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>
    </form>
  );
}

export function SortPicker({ search, sorts }: { search: Search; sorts: readonly ListingSort[] }) {
  const navigate = useNavigate();
  const sort = sorts.find((candidate) => candidate.key === search.sort)?.key ?? sorts[0]?.key ?? "";
  return (
    <Choice
      label="Sort"
      className="w-44"
      value={sort}
      options={sorts.map((candidate) => ({
        value: candidate.key,
        label: candidate.label.charAt(0).toUpperCase() + candidate.label.slice(1),
      }))}
      onChange={(value) => void navigate({ to: ".", search: { ...search, sort: value, cursor: "" } })}
    />
  );
}
