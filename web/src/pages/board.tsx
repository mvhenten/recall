import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { MAX_BODY_BYTES } from "../../../src/model";
import { api, type Schemas, settled } from "../api";
import { Callout, EmptyState, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { NativeSelect } from "../components/ui/native-select";
import { Textarea } from "../components/ui/textarea";
import { age } from "../format";

const FLEET = "fleet";

const addressOf = (to: string): Schemas["BoardAddress"] => {
  if (to === FLEET) return { scope: "fleet" };
  const colon = to.indexOf(":");
  return { scope: to.slice(0, colon) === "host" ? "host" : "session", target: to.slice(colon + 1) };
};

const whereTo = (message: Schemas["BoardMessage"], names: Map<string, string>): string => {
  if (message.scope === "fleet") return "the fleet";
  return names.get(`${message.scope}:${message.target}`) ?? `${message.scope} ${message.target}`;
};

// The addresses the form offers are the ones the account holds: the fleet, every host signed in
// and every live session, so the page hands over an address and never a string to resolve.
const Poster = ({ options }: { options: Array<{ value: string; label: string }> }) => {
  const client = useQueryClient();
  const [to, setTo] = useState(FLEET);
  const [body, setBody] = useState("");
  const post = useMutation({
    mutationFn: () => settled(api.POST("/v2/board", { body: { address: addressOf(to), body } })),
    onSuccess: () => {
      setBody("");
      return client.invalidateQueries({ queryKey: ["board"] });
    },
  });
  const tooLong = new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    post.mutate();
  };
  return (
    <Panel title="Post to the board" period="a session at the address picks it up when it starts">
      {post.isSuccess && <Callout tone="good">Posted. The first session at that address to start reads it.</Callout>}
      {post.error && <Callout tone="bad">{post.error.message}. Nothing was posted.</Callout>}
      <form onSubmit={submit} className="grid gap-2">
        <NativeSelect value={to} onChange={(event) => setTo(event.target.value)} aria-label="Address">
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={4}
          required
          placeholder="What should the next session read?"
          aria-label="Message"
        />
        {tooLong && (
          <Callout tone="bad">A message holds at most {MAX_BODY_BYTES} bytes, and this one is longer.</Callout>
        )}
        <Button type="submit" disabled={post.isPending || body.trim() === "" || tooLong} className="justify-self-start">
          Post
        </Button>
      </form>
    </Panel>
  );
};

export const BoardPage = () => {
  const { cursor = "" } = useSearch({ strict: false });
  const board = useQuery({
    queryKey: ["board", cursor],
    queryFn: () => settled(api.GET("/v2/board", { params: { query: { cursor } } })),
  });
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => settled(api.GET("/v2/devices")) });
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => settled(api.GET("/v2/sessions")) });
  const error = board.error ?? devices.error ?? sessions.error;
  if (error) return <Problem error={error} />;
  if (board.data === undefined || devices.data === undefined || sessions.data === undefined) return <Loading />;
  const options = [
    { value: FLEET, label: "The fleet — the first session anywhere that reads it" },
    ...devices.data.devices.map((device) => ({
      value: `host:${device.deviceId}`,
      label: `${device.hostLabel} — the first session on that host`,
    })),
    ...sessions.data.sessions.map((session) => ({
      value: `session:${session.sessionId}`,
      label: `${session.label} — that session`,
    })),
  ];
  const names = new Map(options.map((option) => [option.value, option.label.split(" — ")[0] ?? option.label]));
  const now = Date.now();
  const { entries, nextCursor } = board.data;
  return (
    <>
      <PageHeader title="Board" meta="a week deep" />
      <div className="grid gap-4">
        <Poster options={options} />
        {entries.length === 0 ? (
          <EmptyState
            headline="Nothing is on the board."
            hint="A message waits here for a week, or until a session at its address picks it up."
          />
        ) : (
          <ol className="rounded-lg border bg-card">
            {entries.map(({ message, state, takenBy }) => (
              <li key={message.messageId} className="grid gap-1 border-b px-3 py-2.5 last:border-0">
                <p className="text-sm whitespace-pre-wrap wrap-anywhere">{message.body}</p>
                <p className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span>to {whereTo(message, names)}</span>
                  <span>
                    from {message.fromName === "" ? message.fromHost : `${message.fromName} on ${message.fromHost}`}
                  </span>
                  <span>{age(message.createdAt, now)} ago</span>
                  <span className={state === "waiting" ? "text-warning" : "text-success"}>
                    {state === "waiting" || takenBy === undefined ? (
                      "waiting"
                    ) : (
                      <>
                        taken by{" "}
                        <Link
                          to="/sessions/$sessionId"
                          params={{ sessionId: takenBy.sessionId }}
                          className="text-primary hover:underline"
                        >
                          {takenBy.host}
                        </Link>{" "}
                        {age(takenBy.pickedUpAt, now)} ago
                      </>
                    )}
                  </span>
                </p>
              </li>
            ))}
          </ol>
        )}
        {nextCursor !== "" && (
          <Link to="/board" search={{ cursor: nextCursor }} className="text-sm text-primary hover:underline">
            Older messages
          </Link>
        )}
      </div>
    </>
  );
};
