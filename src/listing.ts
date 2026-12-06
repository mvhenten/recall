// The parameter that orders a list. A list names its own search and filter parameters; this one
// is shared, so ordering rides the same name on every list.
export const SORT_PARAM = "sort";

// A relevance order is a float with ties, so a keyset cursor cannot walk it: a search answers one
// bounded page and says so when the match set was cut to this.
export const MAX_SEARCH_MATCHES = 50;

export interface ListingSort {
  key: string;
  label: string;
}

// The sorts each list offers, in default-first order. They live here because the dashboard prints
// the labels and the page reader picks its index off the key, and the two cannot be allowed to
// disagree about what a key is called.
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

// A sort the list does not hold reads in the default order, rather than answering an error: a
// bookmark built when the list had another sort still loads the list.
export const sortInForce = (url: URL, sorts: readonly ListingSort[]): string => {
  const asked = url.searchParams.get(SORT_PARAM) ?? "";
  return sorts.find((sort) => sort.key === asked)?.key ?? sorts[0]?.key ?? "";
};
