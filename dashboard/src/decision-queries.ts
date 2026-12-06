import { queryOptions } from "@tanstack/react-query";
import { api, settled } from "./api";

export const decisionQueue = queryOptions({
  queryKey: ["pm", "decisions"],
  queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/work/decisions", { signal })),
});
