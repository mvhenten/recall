import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { Loading, Note, PageHeader, Problem } from "../components/parts";
import { firstLine, isClosedThread, isParticipant, ThreadActions, ThreadConversation } from "../components/thread";
import { ThreadBatch } from "../components/thread-batch";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { age, moment, plural } from "../format";
import { decisionQueue, inboxThread, sessionList } from "../inbox-queries";
import { cn } from "../lib";
import { PM_COUNT_LIMIT } from "../limits";

type Entry = Schemas["QueueEntry"];
type Assignment = Exclude<Entry, { kind: "Question" }>;

const itemOf = (entry: Entry) => (entry.kind === "Question" ? entry.about : entry.item);
const entryKey = (entry: Entry) => (entry.kind === "Question" ? `question-${entry.questionId}` : entry.item.itemId);
const entryLabel = { Question: "Question", AssignOwner: "Needs an owner", AssignForeman: "Needs a director" };
const kindColor = { Epic: "--pm-kind-epic", Story: "--pm-kind-story", Task: "--pm-kind-task" };

const partyName = (party: Schemas["Party"]) => {
  switch (party.kind) {
    case "You":
      return "You";
    case "Session":
      return party.sessionId;
    case "ChatAgent":
      return party.clientName;
  }
};

const referenceState = (state: Schemas["TargetState"]): string => {
  switch (state.kind) {
    case "Unknown":
      return state.lastKnown ? `Unknown · last seen ${referenceState(state.lastKnown)}` : "Unknown";
    case "Artifact":
      return `Version ${state.version} · ${plural(state.openComments, "open comment", "open comments")}`;
    case "PullRequest":
      return state.review === "None"
        ? state.state
        : `${state.state} · ${state.review === "ChangesRequested" ? "Changes requested" : "Approved"}`;
    case "File":
      return "";
    case "Issue":
      return state.state === "NotPlanned" ? "Not planned" : state.state;
    case "Item":
      return { Open: "Open", Blocked: "Blocked", DoneMet: "Met", DoneDropped: "Dropped" }[state.state.state];
  }
};

const QuestionPreview = ({ entry }: { entry: Schemas["QuestionEntry"] }) => {
  const thread = useQuery(inboxThread(entry.questionId));
  if (thread.isPending) return <Loading />;
  if (!thread.data) return <Problem error={thread.error} />;
  return (
    <>
      {thread.isError && <Problem error={thread.error} />}
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="font-pm-label wrap-anywhere">{thread.data.message.subject}</h3>
        <Button size="sm" variant="link" className="h-11 sm:h-8" asChild>
          <Link to="/inbox/$id" params={{ id: String(entry.questionId) }}>
            Open thread
          </Link>
        </Button>
      </div>
      <ThreadConversation {...thread.data} />
      {entry.links.length > 0 && (
        <section aria-label="References" className="grid gap-1.5">
          <h3 className="font-pm-label">References</h3>
          <ul className="divide-y divide-border">
            {entry.links.map(({ reference, state }) => (
              <li key={reference.referenceId} className="flex flex-wrap items-baseline gap-x-2 py-1.5">
                <span className="text-muted-foreground">{reference.type}</span>
                {reference.target.target === "Item" ? (
                  <Link
                    to="/work/items/$id"
                    params={{ id: reference.target.itemId }}
                    className="text-link hover:underline"
                  >
                    Work item
                  </Link>
                ) : (
                  <a href={reference.target.uri} className="text-link wrap-anywhere hover:underline">
                    {reference.target.uri}
                  </a>
                )}
                <span>{referenceState(state)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
};

const AssignPicker = ({ entry, close }: { entry: Assignment; close: () => void }) => {
  const sessions = useQuery(sessionList);
  const signedOut = useSignedOut();
  const [picked, setPicked] = useState("");
  const foreman = entry.kind === "AssignForeman";
  const write = useMutation({
    mutationFn: (assignment: Schemas["ItemAssignment"]) =>
      settled(
        api.PUT("/dashboard/api/v2/work/items/{itemId}/assignment", {
          params: { path: { itemId: entry.item.itemId } },
          body: { assignment },
        }),
      ),
    onSuccess: close,
  });
  if (sessions.isPending) return <Loading />;
  if (sessions.isError && !sessions.data) return <Problem error={sessions.error} />;
  const live = sessions.data.sessions;
  const sessionId = live.find(({ sessionId }) => `session:${sessionId}` === picked)?.sessionId;
  const assignment: Schemas["ItemAssignment"] | undefined = sessionId
    ? foreman
      ? { kind: "Foreman", sessionId }
      : { kind: "Owner", owner: { kind: "Session", sessionId } }
    : !foreman && picked === "you"
      ? { kind: "Owner", owner: { kind: "You" } }
      : undefined;
  const disabled = signedOut || write.isPending;
  return (
    <form
      className="grid gap-3 text-pm-dense leading-pm-dense tracking-pm-dense"
      onSubmit={(event) => {
        event.preventDefault();
        if (assignment && !disabled) write.mutate(assignment);
      }}
    >
      {sessions.isError && <Problem error={sessions.error} />}
      {write.isError && (
        <Note tone="bad">
          <span role="alert" className="wrap-anywhere">
            {write.error.message}
          </span>
        </Note>
      )}
      {foreman && live.length === 0 ? (
        <p className="text-muted-foreground">No live sessions can be assigned as foreman.</p>
      ) : (
        <>
          <div className="grid min-w-0 gap-1.5">
            <label htmlFor="decision-assignee">{foreman ? "Foreman" : "Owner"}</label>
            <NativeSelect
              id="decision-assignee"
              className="h-11 max-w-full sm:h-9"
              value={picked}
              disabled={disabled}
              onChange={(event) => setPicked(event.target.value)}
            >
              <option value="" disabled>
                Choose {foreman ? "a session" : "an owner"}
              </option>
              {!foreman && <option value="you">You</option>}
              {live.map((session) => (
                <option key={session.sessionId} value={`session:${session.sessionId}`}>
                  {session.label || session.sessionId} · {session.hostLabel}
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button type="submit" size="sm" className="h-11 justify-self-start sm:h-8" disabled={disabled || !assignment}>
            Assign
          </Button>
        </>
      )}
    </form>
  );
};

const EntryPreview = ({
  entry,
  holder,
  waiting,
}: {
  entry: Entry;
  holder: Schemas["SeatHolder"];
  waiting: boolean;
}) => {
  const [assigning, setAssigning] = useState(false);
  const driver = holder.kind === "You";
  const item = itemOf(entry);
  return (
    <section
      id="decision-preview"
      aria-label="Queue entry"
      className="grid min-w-0 self-start gap-3 rounded-pm-sm border border-border bg-card p-4 lg:col-start-2 lg:row-[1/-1] sm:p-5"
    >
      <header className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="w-fit" style={{ "--c": `var(${kindColor[item.kind]})` } as CSSProperties}>
            {item.kind}
          </Badge>
          <span className="text-muted-foreground">{waiting ? entryLabel[entry.kind] : "Left the queue"}</span>
        </div>
        <h2 className="text-xl font-pm-heading leading-pm-title tracking-pm-title wrap-anywhere">
          <Link to="/work/items/$id" params={{ id: item.itemId }} className="hover:underline">
            {item.title}
          </Link>
        </h2>
        {entry.kind === "Question" && (
          <p className="text-muted-foreground wrap-anywhere">Asked by {partyName(entry.asker)}</p>
        )}
      </header>
      {entry.kind === "Question" ? (
        <QuestionPreview entry={entry} />
      ) : (
        <Sheet open={assigning} onOpenChange={setAssigning}>
          {driver && waiting && (
            <SheetTrigger asChild>
              <Button size="sm" className="h-11 justify-self-start sm:h-8">
                Assign
              </Button>
            </SheetTrigger>
          )}
          <SheetContent
            title={entry.kind === "AssignForeman" ? "Assign a foreman" : "Assign an owner"}
            description={item.title}
          >
            <AssignPicker entry={entry} close={() => setAssigning(false)} />
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
};

const History = ({ history }: { history: Schemas["Decision"][] }) => {
  const [picked, setPicked] = useState<number>();
  const [checked, setChecked] = useState<number[]>([]);
  const ids = checked.length ? checked : picked === undefined ? [] : [picked];
  const queries = useQueries({ queries: ids.map(inboxThread) });
  const threads = queries.flatMap((query) => (query.isSuccess ? [query.data] : []));
  const canArchive = threads.length === ids.length && threads.every(({ message }) => isParticipant(message));
  const archiveLabel = !canArchive
    ? undefined
    : threads.every(({ message }) => message.archived)
      ? "Unarchive"
      : threads.every(({ message }) => !message.archived)
        ? "Archive"
        : undefined;
  const canDelete = threads.length === ids.length && threads.every(isClosedThread);
  const thread = useQuery({ ...inboxThread(picked ?? 0), enabled: picked !== undefined });

  return (
    <details className="rounded-pm-sm border border-border bg-card lg:col-start-1 lg:mt-3">
      <summary className="min-h-11 cursor-pointer px-3 py-3 font-pm-label sm:min-h-9 sm:py-2">
        History, last 7 days <span className="text-muted-foreground">· {history.length}</span>
      </summary>
      {history.length === 0 ? (
        <p className="px-3 pb-3 text-muted-foreground">No decisions in the last 7 days.</p>
      ) : (
        <>
          <div className="px-2 has-[button]:border-t has-[button]:border-border">
            <ThreadBatch
              ids={ids}
              archiveLabel={archiveLabel}
              canDelete={canDelete}
              onDone={(changed) => setChecked((previous) => previous.filter((id) => !changed.includes(id)))}
            />
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {history.map((decision) => (
              <li key={decision.answerId} className="px-2">
                <div className="flex items-center gap-1">
                  <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-9">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`Select decision: ${decision.text}`}
                      checked={checked.includes(decision.questionId)}
                      onChange={() =>
                        setChecked((previous) =>
                          previous.includes(decision.questionId)
                            ? previous.filter((id) => id !== decision.questionId)
                            : [...previous, decision.questionId],
                        )
                      }
                    />
                  </label>
                  <button
                    type="button"
                    aria-expanded={picked === decision.questionId}
                    className="grid min-h-11 min-w-0 flex-1 cursor-pointer content-center rounded-pm-sm px-1 text-left hover:bg-muted sm:min-h-9"
                    onClick={() => setPicked(picked === decision.questionId ? undefined : decision.questionId)}
                  >
                    <span className="truncate">{decision.text}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {partyName(decision.decidedBy)} ·{" "}
                      <time dateTime={new Date(decision.decidedAt).toISOString()}>{moment(decision.decidedAt)}</time>
                    </span>
                  </button>
                </div>
                {picked === decision.questionId && (
                  <div className="grid gap-2 p-2">
                    <p className="whitespace-pre-wrap wrap-anywhere">{decision.text}</p>
                    {thread.isPending ? (
                      <Loading />
                    ) : thread.isError ? (
                      <Problem error={thread.error} />
                    ) : (
                      <ThreadConversation {...thread.data} />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
};

const Queue = ({ entries, seat, history }: Schemas["DecisionQueue"]) => {
  const [picked, setPicked] = useState<Entry | null | undefined>();
  if (picked === undefined && entries[0]) setPicked(entries[0]);
  // Keep the preview and its composer mounted when a live event removes the selected entry.
  const selected = picked && (entries.find((entry) => entryKey(entry) === entryKey(picked)) ?? picked);
  const selectedKey = selected && entryKey(selected);
  const waiting = entries.some((entry) => entryKey(entry) === selectedKey);
  const rows = selected && !waiting ? [...entries, selected] : entries;
  const questions = rows.flatMap((entry) => (entry.kind === "Question" ? [entry.questionId] : []));
  const threads = useQueries({ queries: questions.map(inboxThread) });
  const messages = new Map(questions.map((id, index) => [id, threads[index]?.data?.message]));
  const preview = selected && (
    <EntryPreview key={`preview-${selectedKey}`} entry={selected} holder={seat.holder} waiting={waiting} />
  );

  return (
    <div
      className="grid gap-y-2 text-pm-dense leading-pm-dense tracking-pm-dense lg:grid-cols-[minmax(320px,min(36%,420px))_minmax(0,1fr)] lg:grid-rows-(--queue-rows) lg:gap-x-4 lg:gap-y-0"
      style={{ "--queue-rows": `repeat(${Math.max(1, rows.length)}, auto) auto 1fr` } as CSSProperties}
    >
      {entries.length === 0 && (
        <p className="rounded-pm-sm border border-border bg-card p-4 text-muted-foreground lg:col-start-1">
          Nothing is waiting on the Driver.
        </p>
      )}
      {rows.flatMap((entry) => {
        const key = entryKey(entry);
        const item = itemOf(entry);
        const expanded = key === selectedKey;
        const message = entry.kind === "Question" ? messages.get(entry.questionId) : undefined;
        return [
          <div key={key} className="min-w-0 rounded-pm-sm border border-border bg-card lg:col-start-1 lg:rounded-none">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={expanded ? "decision-preview" : undefined}
              onClick={() => setPicked(expanded ? null : entry)}
              className={cn(
                "grid min-h-11 w-full min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 px-3 text-left hover:bg-muted sm:h-9 sm:min-h-9",
                expanded && "tint [--c:var(--pm-state-open)]",
              )}
            >
              <span className="min-w-0">
                <span className="block truncate font-pm-label">{message ? firstLine(message) : item.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {entry.kind === "Question"
                    ? `${partyName(entry.asker)} · ${item.title}`
                    : `${entryLabel[entry.kind]} · ${item.kind}`}
                </span>
              </span>
              <time className="text-xs text-muted-foreground" dateTime={new Date(entry.enteredAt).toISOString()}>
                {age(entry.enteredAt, Date.now())}
              </time>
              <ChevronRightIcon
                aria-hidden="true"
                className={cn("size-3.5 text-muted-foreground", expanded && "rotate-90 lg:rotate-0")}
              />
            </button>
            {message && (
              <div className="px-3 has-[button]:pb-1.5" onFocusCapture={() => setPicked(entry)}>
                <ThreadActions message={message} inline />
              </div>
            )}
          </div>,
          expanded && preview,
        ];
      })}
      <History history={history} />
    </div>
  );
};

export const DecisionsPage = () => {
  const queue = useQuery(decisionQueue);
  const count = queue.data?.entries.length;
  const waiting =
    count === PM_COUNT_LIMIT
      ? `${count}+ entries`
      : count === undefined
        ? undefined
        : plural(count, "entry", "entries");
  return (
    <>
      <PageHeader title="Decisions" description={waiting && `${waiting} waiting on the Driver, oldest first`} />
      {queue.isError && <Problem error={queue.error} />}
      {queue.isPending && <Loading />}
      {queue.data?.seat.holder.kind === "ChatAgent" && (
        <div className="mb-3">
          <Note>
            <span className="wrap-anywhere">
              Read only · {queue.data.seat.holder.clientName} holds the Driver seat.
            </span>
          </Note>
        </div>
      )}
      {queue.data && <Queue {...queue.data} />}
    </>
  );
};
