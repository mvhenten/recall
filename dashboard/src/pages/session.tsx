import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { useRef } from "react";
import { Composer } from "@/components/app/composer";
import { Blank, Facts, Loading, Panel, Problem, Tag } from "@/components/app/parts";
import { Focus, SessionState } from "@/components/app/session-parts";
import { PageHeader } from "@/components/shell/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, type Schemas, settled } from "@/lib/api.ts";
import { emojify } from "@/lib/emoji.ts";
import { age, cost, labelled, moment, plural, repoAtBranch, sessionDuration, sizeText, tokens } from "@/lib/format.ts";
import { MAX_MESSAGE_BYTES } from "@/lib/limits.ts";
import { one } from "@/lib/search-params.ts";
import { useTranscript } from "@/transcript.ts";
import { gapsInSpans } from "../../../src/transcript-plan";

const MAIN = "main";

function Transcript({ sessionId, file, running }: { sessionId: string; file: string; running: boolean }) {
  const box = useRef<HTMLElement>(null);
  const state = useTranscript(sessionId, file, running, box);
  const { loadEarlier, seenFoot } = state;
  const listing = state.listing;
  const gaps = listing === null ? { records: 0, places: 0 } : gapsInSpans(listing);
  return (
    <div className="grid gap-3">
      {listing !== null && listing.from > 0 && (
        <p className="text-sm text-muted-foreground">
          This file holds {state.records} records and the newest {listing.readable} are listed, so the reader stops
          short of the start of the session.
        </p>
      )}
      {gaps.records > 0 && (
        <p className="tint rounded-md px-3 py-2 text-sm [--c:var(--fabric-warn)]">
          The archive never got {plural(gaps.records, "record", "records")} of this file, in{" "}
          {plural(gaps.places, "place", "places")}. Whatever each gap holds is not shown.
        </p>
      )}
      <MessageScrollerProvider>
        <MessageScroller className="h-[68svh] rounded-2xl bg-card shadow-soft">
          <MessageScrollerViewport
            ref={box as React.Ref<HTMLDivElement>}
            aria-label="Transcript"
            tabIndex={0}
            className="px-5 py-5"
            onScroll={(event) => {
              if (event.currentTarget.scrollTop < 240 && !state.through) void loadEarlier();
              seenFoot();
            }}
          >
            <MessageScrollerContent>
              {!state.through && (
                <div>
                  <Button variant="ghost" size="sm" onClick={() => void loadEarlier()}>
                    Load earlier
                  </Button>
                </div>
              )}
              {state.turns.map(({ key, turn }) => (
                <MessageScrollerItem key={key} messageId={String(key)}>
                  <Message align={turn.speaker === "user" ? "end" : "start"}>
                    <MessageContent>
                      <MessageHeader>
                        {turn.speaker === "user" ? "You" : "Claude"}
                        {turn.at === 0 ? "" : ` · ${moment(turn.at)}`}
                      </MessageHeader>
                      <Bubble variant={turn.speaker === "user" ? "tinted" : "ghost"} className="max-w-full">
                        <BubbleContent className="whitespace-pre-wrap wrap-anywhere">
                          {emojify(turn.text)}
                        </BubbleContent>
                      </Bubble>
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
      {state.failure !== "" ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {state.failure}
            <Button variant="secondary" size="sm" onClick={state.retry}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <p className="text-xs text-faint">{state.note}</p>
      )}
      {state.followFailed ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {state.tail}
            <Button variant="secondary" size="sm" onClick={state.retryFollow}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        state.tail !== "" && <p className="text-xs text-muted-foreground">{state.tail}</p>
      )}
    </div>
  );
}

function Send({ session }: { session: Schemas["PastSession"] }) {
  const send = useMutation({
    mutationFn: (body: string) =>
      settled(
        api.POST("/api/v2/messages", {
          body: { kind: "news", address: { scope: "session", target: session.sessionId }, fromSessionId: "", body },
        }),
      ),
  });
  if (!session.running) {
    return (
      <p className="text-sm text-muted-foreground">
        No host is running this session any more, so there is nowhere to deliver a message. A session takes messages
        until a day after its last prompt, while its host still holds it.
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <Composer
        label="Message to this session"
        placeholder="What should this session read next?"
        limit={MAX_MESSAGE_BYTES}
        busy={send.isPending}
        memory={`send-${session.sessionId}`}
        send={(body) => send.mutateAsync(body)}
      />
      {send.error && (
        <Alert variant="destructive">
          <AlertDescription>{send.error.message}. Nothing was sent. Your text is still in the box.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

// One session, live or long over: its transcript as the page's main column, followed while a host
// holds it, and beside it what it is, what it cost and a box to send it a message.
export function SessionPage() {
  const { sessionId = "" } = useParams({ strict: false });
  const file = one(useSearch({ strict: false }).file) || MAIN;
  const read = useQuery({
    queryKey: ["session", sessionId],
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/sessions/{session}", { params: { path: { session: sessionId } }, signal })),
  });
  const id = read.data?.session.sessionId ?? "";
  const spend = useQuery({
    queryKey: ["session-spend", id],
    enabled: id !== "",
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/sessions/{sessionId}/usage", { params: { path: { sessionId: id } }, signal })),
  });
  const labels = useQuery({
    queryKey: ["labels"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/labels", { signal })),
  });
  const error = read.error ?? spend.error;
  if (error)
    return <Problem error={error} what="The session" retry={() => void (read.error ? read : spend).refetch()} />;
  if (read.data === undefined) return <Loading />;
  const now = Date.now();
  const { session, files, peeks } = read.data;
  const used = spend.data;
  const started = Date.parse(session.startedAt);
  const names = files.map((held) => held.file);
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
    <div className="grid gap-5">
      <PageHeader title={session.label} trail={[{ label: "Sessions", to: "/sessions" }]}>
        <SessionState running={session.running} lastActivityAt={session.lastActivityAt} now={now} />
      </PageHeader>
      <Focus focus={session.focus} className="-mt-3 text-sm text-muted-foreground" />
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <Tabs defaultValue="transcript">
          <TabsList>
            <TabsTrigger value="transcript">Transcript</TabsTrigger>
            <TabsTrigger value="peeks">
              Peeks <span className="text-faint">{peeks.length}</span>
            </TabsTrigger>
          </TabsList>
          <TabsContent value="transcript" className="mt-4 grid gap-4">
            {names.length > 1 && (
              <nav aria-label="Transcript files" className="flex flex-wrap gap-1.5">
                {names.map((name) => (
                  <Link
                    key={name}
                    to="."
                    search={{ file: name === MAIN ? "" : name }}
                    className={cn(
                      "inline-flex h-8 items-center rounded-md px-3 text-[13px] text-muted-foreground hover:bg-muted",
                      name === file && "tint [--c:var(--fabric-accent)]",
                    )}
                  >
                    {name}{" "}
                    <span className="ml-1.5 text-faint">
                      {sizeText(files.find((held) => held.file === name)?.bytes ?? 0)}
                    </span>
                  </Link>
                ))}
              </nav>
            )}
            {names.length === 0 ? (
              <Blank
                title="No transcript is archived for this session."
                hint="A host archives a session's transcript as it runs, and the records land here within a minute of the prose."
              />
            ) : !names.includes(file) ? (
              <Blank title={`This session has no ${file} on record.`} hint="Pick one of the files it did archive." />
            ) : (
              <Transcript
                key={`${session.sessionId}/${file}`}
                sessionId={session.sessionId}
                file={file}
                running={session.running}
              />
            )}
          </TabsContent>
          <TabsContent value="peeks" className="mt-4">
            {peeks.length === 0 ? (
              <Blank
                title="Nobody has peeked at this session."
                hint="A peek is asked from a host, and its digest lands here."
              />
            ) : (
              <ol className="rounded-2xl bg-card shadow-soft">
                {peeks.map((peek) => (
                  <li key={peek.peekId} className="grid gap-1 border-b px-4 py-4 last:border-0">
                    <p className="flex items-center gap-2 text-xs text-faint">
                      <Tag color={peek.state === "Pending" ? "--fabric-warn" : "--fabric-good"}>
                        {peek.state.toLowerCase()}
                      </Tag>
                      {age(Date.parse(peek.requestedAt), now)} ago
                    </p>
                    {peek.digest !== "" && <p className="leading-relaxed">{emojify(peek.digest)}</p>}
                  </li>
                ))}
              </ol>
            )}
          </TabsContent>
        </Tabs>
        <aside className="grid gap-5">
          <Panel title="Send a message" description="The host hands it over as the session's next turn.">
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
                <p className="text-2xl font-title">{cost(used.cost, used.costIsFloor)}</p>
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
    </div>
  );
}
