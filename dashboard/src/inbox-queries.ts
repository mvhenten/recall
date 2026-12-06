import { queryOptions } from "@tanstack/react-query";
import type { paths } from "../../typespec/generated/paths";
import { api, settled } from "./api";
import { PM_COUNT_LIMIT } from "./limits";

type InboxQuery = paths["/dashboard/api/v2/inbox/threads"]["get"]["parameters"]["query"];
export type InboxFilters = Pick<InboxQuery, "box" | "cursor" | "unread" | "about" | "q" | "targetKind">;

export const inboxList = (filters: InboxFilters) =>
  queryOptions({
    queryKey: ["pm", "inbox", filters],
    queryFn: ({ signal }) =>
      settled(
        api.GET("/dashboard/api/v2/inbox/threads", {
          params: { query: { ...filters, limit: PM_COUNT_LIMIT } },
          signal,
        }),
      ),
  });

export const inboxThread = (id: number) =>
  queryOptions({
    queryKey: ["pm", "thread", id],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/inbox/{id}", { params: { path: { id } }, signal })),
  });

export const decisionQueue = queryOptions({
  queryKey: ["pm", "decisions"],
  queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/work/decisions", { signal })),
});

export const sessionList = queryOptions({
  queryKey: ["sessions"],
  queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/sessions", { signal })),
});
