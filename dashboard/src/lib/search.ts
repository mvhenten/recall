export type SearchSource = "Items" | "Memories" | "Past sessions" | "Artifacts";

export const SEARCH_SOURCES: readonly SearchSource[] = ["Items", "Memories", "Past sessions", "Artifacts"];

export interface SearchHit {
  source: SearchSource;
  id: string;
  title: string;
  detail: string;
}

export interface SearchGroup {
  source: SearchSource;
  hits: SearchHit[];
  hidden: number;
}

// Hits grouped by type in a fixed order, each group cut to what the list shows. A type with no hit
// has no group, and a cut group says how many it left out.
export const groupHits = (hits: readonly SearchHit[], perGroup: number): SearchGroup[] =>
  SEARCH_SOURCES.flatMap((source) => {
    const found = hits.filter((hit) => hit.source === source);
    return found.length === 0
      ? []
      : [{ source, hits: found.slice(0, perGroup), hidden: Math.max(0, found.length - perGroup) }];
  });
