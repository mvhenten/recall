export interface Placeable {
  item: { itemId: string; kind: string; parentItemId?: string; parent?: { kind: string; epicItemId?: string } };
}

// The id of the parent a card sits under: a story's epic, a task's story or epic, and nothing for an
// epic or a story with no epic.
export const parentIdOf = ({ item }: Placeable): string | undefined =>
  item.kind === "Task" ? item.parentItemId : item.kind === "Story" ? item.parent?.epicItemId : undefined;

export interface Placed<C> {
  rows: C[][];
  rest: C[];
}

// One row per parent, in the order the parents are given, each holding the cards under it in the
// order the API sent them. A card whose parent has no row here goes to the last row.
export const placeInRows = <C extends Placeable>(cards: readonly C[], parentIds: readonly string[]): Placed<C> => {
  const rows = parentIds.map((): C[] => []);
  const rest: C[] = [];
  for (const card of cards) {
    const parentId = parentIdOf(card);
    const index = parentId === undefined ? -1 : parentIds.indexOf(parentId);
    (rows[index] ?? rest).push(card);
  }
  return { rows, rest };
};
