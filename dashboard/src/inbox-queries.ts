import { queryOptions } from "@tanstack/react-query";
import type { paths } from "../../typespec/generated/paths";
import { api, settled } from "./api";
import { PM_COUNT_LIMIT } from "./limits";

export type InboxBox = paths["/dashboard/api/v2/inbox/threads"]["get"]["parameters"]["query"]["box"];

export const inboxList = (box: InboxBox, cursor?: string) =>
  queryOptions({
    queryKey: ["pm", "inbox", box, cursor],
    queryFn: ({ signal }) =>
      settled(
        api.GET("/dashboard/api/v2/inbox/threads", {
          params: { query: { box, cursor, limit: PM_COUNT_LIMIT } },
          signal,
        }),
      ),
  });

export const inboxThread = (id: number) =>
  queryOptions({
    queryKey: ["pm", "thread", id],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/inbox/{id}", { params: { path: { id } }, signal })),
  });
