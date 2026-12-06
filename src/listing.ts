// The parameter every list reads its order from, so ordering rides the same name on every list.
export const SORT_PARAM = "sort";
// A relevance order is a float with ties, so a keyset cursor cannot walk it: a search answers one
// bounded page and says so when the match set was cut to this.
export const MAX_SEARCH_MATCHES = 50;

export interface ListingSort {
  key: string;
  label: string;
}

// The sorts each list offers, in default-first order.
export const ARTIFACT_SORTS: ListingSort[] = [
  { key: "newest", label: "newest first" },
  { key: "name", label: "name A to Z" },
  { key: "largest", label: "largest first" },
];

export const HISTORY_SORTS: ListingSort[] = [
  { key: "newest", label: "newest first" },
  { key: "agent", label: "agent name" },
];

export const MEMORY_SORTS: ListingSort[] = [
  { key: "newest", label: "newest first" },
  { key: "name", label: "name A to Z" },
  { key: "recalled", label: "most recalled" },
];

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
