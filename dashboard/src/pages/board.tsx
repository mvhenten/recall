import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { api, type Schemas, settled } from "../api";
import { one } from "../app";
import { Composer } from "../components/composer";
import { EmptyState, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { NativeSelect } from "../components/ui/input";
import { EmojiText } from "../emoji";
import { age } from "../format";
import { MAX_MESSAGE_BYTES } from "../limits";

const FLEET = "fleet";

const addressOf = (to: string): Schemas["BoardAddress"] => {
  if (to === FLEET) return { scope: "fleet" } as Schemas["BoardAddress"];
  const colon = to.indexOf(":");
  return {
    scope: to.slice(0, colon) === "host" ? "host" : "session",
    target: to.slice(colon + 1),
  } as Schemas["BoardAddress"];
};

const SCOPE_TONE = { fleet: "t-reference", host: "s1", session: "s3" } as const;

// The board: what waits for the next session at an address, and who took what. The form offers
// the addresses the account holds — the fleet, each host signed in and each live session — so it
// hands over an address and never a string to resolve.
export const BoardPage = () => {
  const cursor = one(useSearch({ strict: false }).cursor);
  const client = useQueryClient();
  const [to, setTo] = useState(FLEET);
  const board = useQuery({
    queryKey: ["board", cursor],
    queryFn: () => settled(api.GET("/dashboard/api/v2/board", { params: { query: { cursor } } })),
  });
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => settled(api.GET("/dashboard/api/v2/devices")) });
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => settled(api.GET("/dashboard/api/v2/sessions")) });
  const post = useMutation({
    mutationFn: (body: string) =>
      settled(api.POST("/dashboard/api/v2/board", { body: { address: addressOf(to), fromSessionId: "", body } })),
    onSuccess: () => {
      toast("Posted. The first session at that address to start reads it.");
      return client.invalidateQueries({ queryKey: ["board"] });
    },
    onError: (error) => toast.error(`${error.message}. Nothing was posted.`),
  });
  const error = board.error ?? devices.error ?? sessions.error;
  if (error) return <Problem error={error} />;
  if (board.data === undefined || devices.data === undefined || sessions.data === undefined) return <Loading />;
  const options = [
    { value: FLEET, name: "The fleet", label: "The fleet — the first session anywhere" },
    ...devices.data.devices.map((device) => ({
      value: `host:${device.deviceId}`,
      name: device.hostLabel,
      label: `${device.hostLabel} — the first session on that host`,
    })),
    ...sessions.data.sessions.map((session) => ({
      value: `session:${session.sessionId}`,
      name: session.label,
      label: `${session.label} — that session`,
    })),
  ];
  const nameOf = (message: Schemas["BoardMessage"]): string =>
    message.scope === "fleet"
      ? "the fleet"
      : (options.find((option) => option.value === `${message.scope}:${message.target}`)?.name ?? message.target);
  const now = Date.now();
  const { entries, nextCursor } = board.data;
  return (
    <>
      <PageHeader
        title="Board"
        description="Messages that wait, for a week, until a session at their address picks them up"
      />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="grid gap-3">
          {entries.length === 0 ? (
            <Card>
              <EmptyState
                headline="Nothing is on the board."
                hint="Post a message and the next session at its address reads it at start."
              />
            </Card>
          ) : (
            entries.map((entry) => (
              <Card key={entry.message.messageId} className="grid gap-3 p-5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone={SCOPE_TONE[entry.message.scope]}>to {nameOf(entry.message)}</Badge>
                  {entry.state === "waiting" ? (
                    <Badge tone="warn">waiting</Badge>
                  ) : (
                    <Badge tone="good">
                      taken by{" "}
                      <Link
                        to="/sessions/$sessionId"
                        params={{ sessionId: entry.takenBy.sessionId }}
                        className="underline-offset-2 hover:underline"
                      >
                        {entry.takenBy.host}
                      </Link>{" "}
                      {age(entry.takenBy.pickedUpAt, now)} ago
                    </Badge>
                  )}
                  <span className="ml-auto text-xs text-faint">
                    {entry.message.fromName === "" ? entry.message.fromHost : entry.message.fromName} ·{" "}
                    {age(entry.message.createdAt, now)} ago
                  </span>
                </div>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  <EmojiText text={entry.message.body} />
                </p>
              </Card>
            ))
          )}
          {nextCursor !== "" && (
            <Link
              to="/board"
              search={{ cursor: nextCursor }}
              className="justify-self-start text-sm text-link hover:underline"
            >
              Older messages
            </Link>
          )}
        </div>
        <Panel
          title="Post to the board"
          description="It reads as from the dashboard and your email"
          className="lg:sticky lg:top-9"
        >
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
            <NativeSelect
              value={to}
              onChange={(event) => setTo(event.target.value)}
              aria-label="Address"
              className="max-w-full"
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
            <Composer
              label="Message"
              placeholder="What should the next session read?"
              limit={MAX_MESSAGE_BYTES}
              busy={post.isPending}
              memory="recall-board-last"
              send={(body) => post.mutateAsync(body)}
            />
          </div>
        </Panel>
      </div>
    </>
  );
};
