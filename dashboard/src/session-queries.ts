import { queryOptions } from "@tanstack/react-query";
import { api, settled } from "./api";

export const sessionList = queryOptions({
  queryKey: ["sessions"],
  queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/sessions", { signal })),
});
