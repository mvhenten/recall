import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { IDLE_AFTER_MS, MAIN_FILE, MAX_BODY_BYTES, PEEK_HISTORY, sizeText } from "../../../src/model";
import { gapsInSpans } from "../../../src/transcript-plan";
import { api, type Schemas, settled } from "../api";
import { Callout, Chips, EmptyState, Facts, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Focus } from "../components/session-row";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import { age, labelled, moment, money, plural, repoAtBranch, tokens } from "../format";
import { cn } from "../lib";
import { useTranscript } from "../transcript";

const stateOf = (session: Schemas["PastSession"], now: number): string => {
  const last = Date.parse(session.lastActivityAt);
  if (!session.running) return `ended · last activity ${age(last, now)} ago`;
  return now - last < IDLE_AFTER_MS ? "busy" : `idle ${age(last, now)}`;
};

// The bus reaches a session for as long as its host holds it, which is a day after its last
// prompt, and the copy says what delivery depends on rather than promising a turn.
const SEND_WINDOW = "the bus reaches a session its host still holds";

const Send = ({ session }: { session: Schemas["PastSession"] }) => {
  const [body, setBody] = useState("");
  const send = useMutation({
    mutationFn: () =>
      settled(
        api.POST("/v2/messages", {
          body: { kind: "news", address: { scope: "session", target: session.sessionId }, fromSessionId: "", body },
        }),
      ),
    onSuccess: () => setBody(""),
  });
  const tooLong = new TextEncoder().encode(body).byteLength > MAX_BODY_BYTES;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send.mutate();
  };
  return (
    <Panel title="Send a message" period={SEND_WINDOW}>
      {send.isSuccess && (
        <Callout tone="good">
          Sent to <strong>{session.label}</strong>. Its host hands it to the session as the next turn, unless its host
          was not listening, in which case nothing was kept and nobody read it.
        </Callout>
      )}
      {send.error && <Callout tone="bad">{send.error.message}. Nothing was sent.</Callout>}
      {!session.running ? (
        <Callout>
          No host is running this session any more, so the bus has nowhere to deliver. A message reaches a session until
          a day after its last prompt, while its host still holds it.
        </Callout>
      ) : (
        <form onSubmit={submit} className="grid gap-2">
          <Textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            rows={4}
            required
            placeholder="What should this session read next?"
            aria-label="Message to this session"
          />
          {tooLong && (
            <Callout tone="bad">A message holds at most {MAX_BODY_BYTES} bytes, and this one is longer.</Callout>
          )}
          <Button
            type="submit"
            className="justify-self-start"
            disabled={send.isPending || body.trim() === "" || tooLong}
          >
            Send
          </Button>
        </form>
      )}
    </Panel>
  );
};

const Transcript = ({ sessionId, file, files }: { sessionId: string; file: string; files: string[] }) => {
  const box = useRef<HTMLElement>(null);
  const { state, loadEarlier, seenFoot } = useTranscript(sessionId, file, box);
  const listing = state.listing;
  const gaps = listing === null ? { records: 0, places: 0 } : gapsInSpans(listing);
  const held = listing?.spans.at(-1);
  const records = held === undefined ? 0 : held.from + held.held;
  return (
    <Panel title="Transcript" period={listing === null ? file : `${file} · ${sizeText(listing.bytes)}`}>
      {files.length > 1 && (
        <Chips
          label="Transcript files"
          all=""
          active={file}
          chips={files.map((one) => ({ value: one, label: one }))}
          to={(value) => ({ file: value === MAIN_FILE ? "" : value })}
        />
      )}
      {listing !== null && listing.from > 0 && (
        <Callout>
          This file holds {records} records. The last {listing.readable} of them are listed here; the records before
          that are not, so the box stops short of the start of the session.
        </Callout>
      )}
      {gaps.records > 0 && (
        <Callout>
          The archive never got {plural(gaps.records, "record", "records")} of this file, in{" "}
          {plural(gaps.places, "place", "places")}. Whatever each gap holds is not shown.
        </Callout>
      )}
      <section
        ref={box}
        // A scroller is reached by keyboard only when it takes focus.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the transcript scrolls on its own
        tabIndex={0}
        aria-label="Transcript"
        className="max-h-[70vh] overflow-y-auto rounded-md border bg-background p-3"
        onScroll={(event) => {
          if (event.currentTarget.scrollTop < 240 && !state.through) void loadEarlier();
          seenFoot();
        }}
      >
        {!state.through && (
          <p className="mb-2 text-center">
            <Button variant="outline" size="sm" onClick={() => void loadEarlier()}>
              Load earlier
            </Button>
          </p>
        )}
        <ol className="grid gap-3">
          {state.turns.map((turn, index) => (
            // A turn has no id of its own; its place in the file is what it is.
            // biome-ignore lint/suspicious/noArrayIndexKey: turns only ever arrive at either end, in order
            <li key={index} className={cn("grid gap-1", turn.speaker === "user" && "rounded-md bg-muted p-2")}>
              <p className="text-xs text-muted-foreground">
                {turn.speaker === "user" ? "you" : "claude"}
                {turn.at === 0 ? "" : ` · ${moment(turn.at)}`}
              </p>
              <pre className="font-sans text-sm whitespace-pre-wrap wrap-anywhere">{turn.text}</pre>
            </li>
          ))}
        </ol>
      </section>
      {state.failure !== "" ? (
        <Callout tone="bad">
          {state.failure}{" "}
          <Button variant="link" size="sm" onClick={() => void loadEarlier()}>
            Try again
          </Button>
        </Callout>
      ) : (
        <p className="text-xs text-muted-foreground">{state.note}</p>
      )}
      {state.tail !== "" && <p className="text-xs text-muted-foreground">{state.tail}</p>}
    </Panel>
  );
};

export const SessionPage = () => {
  const { sessionId } = useParams({ strict: false });
  const { file = MAIN_FILE } = useSearch({ strict: false });
  const target = sessionId ?? "";
  const read = useQuery({
    queryKey: ["session", target],
    queryFn: () => settled(api.GET("/v2/sessions/{session}", { params: { path: { session: target } } })),
  });
  const spend = useQuery({
    queryKey: ["session-usage", target],
    queryFn: () =>
      settled(api.GET("/v2/usage/sessions", { params: { query: { session: target, from: "2020-01-01" } } })),
  });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/v2/labels")) });
  const error = read.error ?? spend.error ?? labels.error;
  if (error) return <Problem error={error} />;
  if (read.data === undefined || spend.data === undefined) return <Loading />;
  const now = Date.now();
  const { session, files, peeks } = read.data;
  const used = spend.data.sessions.find((one) => one.sessionId === session.sessionId);
  const started = Date.parse(session.startedAt);
  const facts = [
    { name: "State", value: stateOf(session, now), warn: !session.running },
    ...(session.agentName === "" ? [] : [{ name: "Named", value: session.agentName }]),
    { name: "Host", value: session.hostLabel },
    { name: "Scope", value: repoAtBranch(session.repo, session.branch) },
    { name: "Directory", value: session.cwd },
    { name: "Started", value: `${moment(started)} · ${age(started, now)} ago` },
    { name: "Prompts", value: String(session.prompts) },
    { name: "Session id", value: session.sessionId },
    ...(used === undefined || used.accounts.length === 0
      ? []
      : [
          {
            name: used.accounts.length === 1 ? "Account" : "Accounts",
            value: used.accounts.map((account) => labelled(labels.data?.accounts, account)).join(", "),
          },
        ]),
    ...(used === undefined || used.models.length === 0
      ? []
      : [
          { name: "Tokens", value: tokens(used.totalTokens) },
          {
            name: "Cost",
            value: used.cost === null ? "unpriced" : `${used.costIsFloor ? "≈ " : ""}${money(used.cost)}`,
          },
        ]),
  ];
  const fileNames = files.map((one) => one.file);
  return (
    <>
      <PageHeader title={session.label} meta={`${session.hostLabel} · ${stateOf(session, now)}`} />
      <div className="grid gap-4">
        <p>
          <Focus focus={session.focus} />
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title={session.label} period={repoAtBranch(session.repo, session.branch)}>
            <Facts items={facts} />
            {(used === undefined || used.models.length === 0) && (
              <Callout>
                No usage is on record for this session. A raw reading is kept for two weeks after the server took it,
                and longer only where it was read back out of the transcript.
              </Callout>
            )}
          </Panel>
          <Send session={session} />
        </div>
        {peeks.length > 0 && (
          <Panel title="Peeks" period={`${plural(peeks.length, "peek", "peeks")} · last ${PEEK_HISTORY} kept`}>
            <Facts
              items={peeks.map((peek) => ({
                name: peek.state === "Pending" ? "Pending" : peek.digest,
                value: `${age(Date.parse(peek.requestedAt), now)} ago`,
              }))}
            />
          </Panel>
        )}
        {fileNames.length === 0 ? (
          <Panel title="Transcript" period="nothing archived">
            <EmptyState
              headline="No transcript is archived for this session."
              hint="A host archives a session's transcript as it runs, and the records land here within a minute of the prose."
            />
          </Panel>
        ) : !fileNames.includes(file) ? (
          <Panel title="Transcript" period={plural(fileNames.length, "file", "files")}>
            <Chips
              label="Transcript files"
              all=""
              active={file}
              chips={fileNames.map((one) => ({ value: one, label: one }))}
              to={(value) => ({ file: value })}
            />
            <EmptyState
              headline={`This session has no ${file} on record.`}
              hint="Pick one of the files it did archive."
            />
          </Panel>
        ) : (
          <Transcript key={file} sessionId={session.sessionId} file={file} files={fileNames} />
        )}
        <Link to="/" className="text-sm text-primary hover:underline">
          Back to the sessions
        </Link>
      </div>
    </>
  );
};
