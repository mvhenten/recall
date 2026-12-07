import { queryOptions } from "@tanstack/react-query";
import { api, settled } from "./api";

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
