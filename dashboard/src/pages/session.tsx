import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import { gapsInSpans } from "../../../src/transcript-plan";
import { api, type Schemas, settled } from "../api";
import { one } from "../app";
import { Composer } from "../components/composer";
import { EmptyState, Facts, Loading, Note, PageHeader, Panel, Problem } from "../components/parts";
import { Focus, SessionState } from "../components/session-card";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { EmojiText } from "../emoji";
import { age, cost, labelled, moment, plural, repoAtBranch, sessionDuration, sizeText, tokens } from "../format";
import { cn } from "../lib";
import { MAX_MESSAGE_BYTES } from "../limits";
import { useTranscript } from "../transcript";

const MAIN = "main";

const Transcript = ({ sessionId, file, running }: { sessionId: string; file: string; running: boolean }) => {
  const box = useRef<HTMLElement>(null);
  const state = useTranscript(sessionId, file, running, box);
  const { loadEarlier, seenFoot } = state;
  const listing = state.listing;
  const gaps = listing === null ? { records: 0, places: 0 } : gapsInSpans(listing);
  return (
    <div className="grid gap-3">
      {listing !== null && listing.from > 0 && (
        <Note>
          This file holds {state.records} records and the newest {listing.readable} are listed, so the reader stops
          short of the start of the session.
        </Note>
      )}
      {gaps.records > 0 && (
        <Note tone="warn">
          The archive never got {plural(gaps.records, "record", "records")} of this file, in{" "}
          {plural(gaps.places, "place", "places")}. Whatever each gap holds is not shown.
        </Note>
      )}
      <section
        ref={box}
        // A scroller is reached by keyboard only when it takes focus.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the transcript scrolls on its own
        tabIndex={0}
        aria-label="Transcript"
        className="max-h-[72vh] overflow-y-auto rounded-lg bg-card p-5 shadow-soft sm:p-7"
        onScroll={(event) => {
          if (event.currentTarget.scrollTop < 240 && !state.through) void loadEarlier();
          seenFoot();
        }}
      >
        {!state.through && (
          <p className="mb-4 text-center">
            <Button variant="ghost" size="sm" onClick={() => void loadEarlier()}>
              Load earlier
            </Button>
          </p>
        )}
        <ol className="grid gap-6">
          {state.turns.map(({ key, turn }) => (
            <li
              key={key}
              className={cn("grid gap-1.5", turn.speaker === "user" && "tint rounded-lg px-4 py-3 [--c:var(--accent)]")}
            >
              <p className="text-xs text-faint">
                {turn.speaker === "user" ? "you" : "claude"}
                {turn.at === 0 ? "" : ` · ${moment(turn.at)}`}
              </p>
              <div className="leading-relaxed whitespace-pre-wrap wrap-anywhere">
                <EmojiText text={turn.text} />
              </div>
            </li>
          ))}
        </ol>
      </section>
      {state.failure !== "" ? (
        <Note tone="bad">
          {state.failure}{" "}
          <Button variant="link" size="sm" onClick={state.retry}>
            Try again
          </Button>
        </Note>
      ) : (
        <p className="text-xs text-faint">{state.note}</p>
      )}
      {state.followFailed ? (
        <Note tone="bad">
          {state.tail}{" "}
          <Button variant="link" size="sm" onClick={state.retryFollow}>
            Try again
          </Button>
        </Note>
      ) : (
        state.tail !== "" && <p className="text-xs text-muted-foreground">{state.tail}</p>
      )}
    </div>
  );
};

const Send = ({ session }: { session: Schemas["PastSession"] }) => {
  const send = useMutation({
    mutationFn: (body: string) =>
      settled(
        api.POST("/dashboard/api/v2/messages", {
          body: { kind: "news", address: { scope: "session", target: session.sessionId }, fromSessionId: "", body },
        }),
      ),
    onSuccess: () => toast(`Sent to ${session.label}. Its host hands it over as the next turn, if it is listening.`),
    onError: (error) => toast.error(`${error.message}. Nothing was sent.`),
  });
  if (!session.running) {
    return (
      <Note>
        No host is running this session any more, so there is nowhere to deliver a message. A session takes messages
        until a day after its last prompt, while its host still holds it.
      </Note>
    );
  }
  return (
    <Composer
      label="Message to this session"
      placeholder="What should this session read next?"
      limit={MAX_MESSAGE_BYTES}
      busy={send.isPending}
      memory={`recall-send-${session.sessionId}`}
      send={(body) => send.mutateAsync(body)}
    />
  );
};

// One session, live or long over: its transcript as the page's main column, followed while a host
// holds it, and beside it what it is, what it cost and a box to send it a message.
export const SessionPage = () => {
  const { sessionId = "" } = useParams({ strict: false });
  const file = one(useSearch({ strict: false }).file) || MAIN;
  const read = useQuery({
    queryKey: ["session", sessionId],
    queryFn: () =>
      settled(api.GET("/dashboard/api/v2/sessions/{session}", { params: { path: { session: sessionId } } })),
  });
  const id = read.data?.session.sessionId ?? "";
  const spend = useQuery({
    queryKey: ["session-spend", id],
    enabled: id !== "",
    queryFn: () =>
      settled(api.GET("/dashboard/api/v2/sessions/{sessionId}/usage", { params: { path: { sessionId: id } } })),
  });
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/dashboard/api/v2/labels")) });
  const error = read.error ?? spend.error;
  if (error) return <Problem error={error} />;
  if (read.data === undefined) return <Loading />;
  const now = Date.now();
  const { session, files, peeks } = read.data;
  const used = spend.data;
  const started = Date.parse(session.startedAt);
  const names = files.map((one) => one.file);
  const facts = [
    { name: "Host", value: session.hostLabel },
    ...(session.agentName === "" ? [] : [{ name: "Named", value: session.agentName }]),
    { name: "Scope", value: repoAtBranch(session.repo, session.branch) },
    { name: "Directory", value: <span className="font-mono text-xs">{session.cwd}</span> },
    { name: "Started", value: `${moment(started)}, ${age(started, now)} ago` },
    session.openMs === null
      ? { name: "Estimated time in turns", value: `~${sessionDuration(session.estimatedTurnMs ?? 0)}` }
      : { name: "Open time", value: sessionDuration(session.openMs) },
    { name: "Prompts", value: String(session.prompts) },
    { name: "Session id", value: <span className="font-mono text-xs">{session.sessionId}</span> },
  ];
  return (
    <>
      <Link to="/" className="mb-4 inline-flex items-center gap-1.5 text-sm text-faint hover:text-foreground">
        <ArrowLeftIcon className="size-4" />
        Sessions
      </Link>
      <PageHeader
        title={session.label}
        description={<Focus focus={session.focus} />}
        actions={<SessionState running={session.running} lastActivityAt={session.lastActivityAt} now={now} />}
      />
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <Tabs defaultValue="transcript">
          <TabsList>
            <TabsTrigger value="transcript">Transcript</TabsTrigger>
            <TabsTrigger value="peeks">
              Peeks <span className="text-faint">{peeks.length}</span>
            </TabsTrigger>
          </TabsList>
          <TabsContent value="transcript" className="grid gap-4">
            {names.length > 1 && (
              <nav aria-label="Transcript files" className="flex flex-wrap gap-1.5">
                {names.map((one) => (
                  <Link
                    key={one}
                    to="."
                    search={{ file: one === MAIN ? "" : one }}
                    className={cn(
                      "inline-flex h-8 items-center rounded-full px-3.5 text-[13px] text-muted-foreground hover:bg-muted",
                      one === file && "tint [--c:var(--accent)]",
                    )}
                  >
                    {one}{" "}
                    <span className="ml-1.5 text-faint">
                      {sizeText(files.find((held) => held.file === one)?.bytes ?? 0)}
                    </span>
                  </Link>
                ))}
              </nav>
            )}
            {names.length === 0 ? (
              <Card>
                <EmptyState
                  headline="No transcript is archived for this session."
                  hint="A host archives a session's transcript as it runs, and the records land here within a minute of the prose."
                />
              </Card>
            ) : !names.includes(file) ? (
              <Card>
                <EmptyState
                  headline={`This session has no ${file} on record.`}
                  hint="Pick one of the files it did archive."
                />
              </Card>
            ) : (
              <Transcript
                key={`${session.sessionId}/${file}`}
                sessionId={session.sessionId}
                file={file}
                running={session.running}
              />
            )}
          </TabsContent>
          <TabsContent value="peeks">
            <Card className="p-2">
              {peeks.length === 0 ? (
                <EmptyState
                  headline="Nobody has peeked at this session."
                  hint="A peek is asked from a host, and its digest lands here."
                />
              ) : (
                <ol>
                  {peeks.map((peek) => (
                    <li key={peek.peekId} className="grid gap-1 border-b px-4 py-4 last:border-0">
                      <p className="flex items-center gap-2 text-xs text-faint">
                        <Badge tone={peek.state === "Pending" ? "warn" : "good"}>{peek.state.toLowerCase()}</Badge>
                        {age(Date.parse(peek.requestedAt), now)} ago
                      </p>
                      {peek.digest !== "" && (
                        <p className="leading-relaxed">
                          <EmojiText text={peek.digest} />
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </TabsContent>
        </Tabs>
        <aside className="grid gap-5 xl:sticky xl:top-9">
          <Panel title="Send a message" description="The host hands it over as the session's next turn">
            <Send session={session} />
          </Panel>
          <Panel title="About">
            <Facts items={facts} />
          </Panel>
          <Panel title="Spend">
            {used === undefined ? (
              <p className="text-sm text-faint">Reading…</p>
            ) : used.models.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No usage is on record for this session. A raw reading is kept for two weeks, and longer only where it
                was read back out of the transcript.
              </p>
            ) : (
              <>
                <p className="text-2xl font-light">{cost(used.cost, used.costIsFloor)}</p>
                <Facts
                  items={[
                    { name: "Tokens", value: tokens(used.totalTokens) },
                    ...used.models.map((model) => ({ name: model.model, value: cost(model.cost) })),
                    ...(used.accounts.length === 0
                      ? []
                      : [
                          {
                            name: used.accounts.length === 1 ? "Account" : "Accounts",
                            value: used.accounts.map((account) => labelled(labels.data?.accounts, account)).join(", "),
                          },
                        ]),
                  ]}
                />
              </>
            )}
          </Panel>
        </aside>
      </div>
    </>
  );
};
