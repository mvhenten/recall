import { queryOptions } from "@tanstack/react-query";
import type { paths } from "../../typespec/generated/paths";
import { api, settled } from "./api";

export type InboxBox = paths["/dashboard/api/v2/inbox/threads"]["get"]["parameters"]["query"]["box"];

export const inboxLists = ["pm", "inbox"] as const;

export const inboxList = (box: InboxBox, cursor?: string) =>
  queryOptions({
    queryKey: [...inboxLists, box, cursor],
    queryFn: ({ signal }) =>
      settled(api.GET("/dashboard/api/v2/inbox/threads", { params: { query: { box, cursor, limit: 100 } }, signal })),
    staleTime: Infinity,
  });
