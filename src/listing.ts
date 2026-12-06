// The parameter every list reads its order from, so ordering rides the same name on every list.
export const SORT_PARAM = "sort";
// A relevance order is a float with ties, so a keyset cursor cannot walk it: a search answers one
// bounded page and says so when the match set was cut to this.
export const MAX_SEARCH_MATCHES = 50;

export interface ListingSort {
  key: string;
  label: string;
}

// The sorts each list offers, in default-first order. The keys are literal types, so the dashboard
// passes the one in force to `/v2` as the contract names it and never casts a string to one.
export const ARTIFACT_SORTS = [
  { key: "newest", label: "newest first" },
  { key: "name", label: "name A to Z" },
  { key: "largest", label: "largest first" },
] as const satisfies readonly ListingSort[];

export const HISTORY_SORTS = [
  { key: "newest", label: "newest first" },
  { key: "agent", label: "agent name" },
] as const satisfies readonly ListingSort[];

export const MEMORY_SORTS = [
  { key: "newest", label: "newest first" },
  { key: "name", label: "name A to Z" },
  { key: "recalled", label: "most recalled" },
] as const satisfies readonly ListingSort[];

// A sort the list does not hold reads in the default order and says so, rather than answering an
// error page: a bookmark built when the list had another sort still loads the list.
export const sortInForce = (url: URL, sorts: readonly ListingSort[]): { sort: string; unknownSort: string } => {
  const first = sorts[0];
  if (!first) return { sort: "", unknownSort: "" };
  const asked = url.searchParams.get(SORT_PARAM) ?? "";
  if (asked === "") return { sort: first.key, unknownSort: "" };
  if (sorts.some((sort) => sort.key === asked)) return { sort: asked, unknownSort: "" };
  return { sort: first.key, unknownSort: asked };
};

// The key in force: the one asked for where the list holds it, and the list's first otherwise.
export const sortKey = <S extends readonly [ListingSort, ...ListingSort[]]>(
  sorts: S,
  asked: string | null | undefined,
): S[number]["key"] => sorts.find((sort) => sort.key === asked)?.key ?? sorts[0].key;
