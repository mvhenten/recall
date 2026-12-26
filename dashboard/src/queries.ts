import { queryOptions, useQuery } from "@tanstack/react-query";
import { api, type Schemas, settled } from "./lib/api.ts";

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: ({ signal }) => settled(api.GET("/api/v2/me", { signal })),
});

// What the shell last read about the account. Only the shell reads it, so a page that opens reads nothing.
export const useMe = () => useQuery({ ...meQuery, enabled: false });

export const decisionQueue = queryOptions({
  queryKey: ["pm", "decisions"],
  queryFn: ({ signal }) => settled(api.GET("/api/v2/work/decisions", { signal })),
});

export const sessionList = queryOptions({
  queryKey: ["sessions"],
  queryFn: ({ signal }) => settled(api.GET("/api/v2/sessions", { signal })),
});

export const itemQuery = (itemId: string, question?: number) =>
  queryOptions({
    queryKey: question === undefined ? ["pm", "item", itemId] : ["pm", "item", itemId, question],
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/work/items/{itemId}", { params: { path: { itemId }, query: { question } }, signal })),
  });

export const columnsQuery = queryOptions({
  queryKey: ["pm", "columns"],
  queryFn: ({ signal }) => settled(api.GET("/api/v2/work/columns", { signal })),
});

export const projectsQuery = (state: "Open" | "Inactive" | "Archived") =>
  queryOptions({
    queryKey: ["pm", "projects", state],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/work/projects", { params: { query: { state } }, signal })),
  });

export const projectQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["pm", "projects", "one", projectId],
    queryFn: async ({ signal }): Promise<Schemas["ProjectLane"] | null> => {
      const sent = await api.GET("/api/v2/work/projects", { params: { query: { project: projectId } }, signal });
      if (sent.response.status === 404) return null;
      const { projects } = await settled(Promise.resolve(sent));
      return projects[0] ?? null;
    },
  });

type Level = Schemas["ItemLevel"];

export const cardsQuery = (
  kind: Level,
  scope: { project?: string; parent?: string; q?: string; stalled?: boolean; questions?: boolean },
) =>
  queryOptions({
    queryKey: ["pm", "cards", kind, scope],
    queryFn: async ({ signal }) => {
      const cards: Schemas["ItemCard"][] = [];
      let cursor: string | undefined;
      do {
        const page: Schemas["ItemPage"] = await settled(
          api.GET("/api/v2/work/items", { params: { query: { kind, ...scope, cursor } }, signal }),
        );
        cards.push(...page.items);
        cursor = page.nextCursor || undefined;
      } while (cursor);
      return cards;
    },
  });
