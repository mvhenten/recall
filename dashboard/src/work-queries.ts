import { queryOptions } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { api, settled } from "./api";

// An item opens over the board it was opened from: a project's board, or the project list.
export const itemRoute = (projectId: string | undefined, id: string) =>
  projectId === undefined
    ? { to: "/items/$id" as const, params: { id } }
    : { to: "/projects/$projectId/items/$id" as const, params: { projectId, id } };

export const useBoardProject = (): string | undefined =>
  useParams({ strict: false, select: (params) => params.projectId });

export const itemQuery = (itemId: string, question?: number) =>
  queryOptions({
    queryKey: question === undefined ? ["pm", "item", itemId] : ["pm", "item", itemId, question],
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/work/items/{itemId}", { params: { path: { itemId }, query: { question } }, signal })),
  });

export const decisionQueue = queryOptions({
  queryKey: ["pm", "decisions"],
  queryFn: ({ signal }) => settled(api.GET("/api/v2/work/decisions", { signal })),
});
