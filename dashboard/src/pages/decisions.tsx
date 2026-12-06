import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { Loading, Note, PageHeader, Problem } from "../components/parts";
import { decisionCommands, ThreadActions, ThreadConversation, type ThreadIntent } from "../components/thread";
import { ThreadBatch } from "../components/thread-batch";
import { useTriageCommands, useTriageRows } from "../components/triage";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { NativeSelect } from "../components/ui/input";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { age, moment, plural } from "../format";
import { decisionQueue, inboxThread } from "../inbox-queries";
import { cn } from "../lib";
import { PM_COUNT_LIMIT } from "../limits";
import { sessionList } from "../session-queries";
import { referenceBadge } from "./work-card";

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

const QuestionPreview = ({
  entry,
  active,
  intent,
  request,
}: {
  entry: Schemas["QuestionEntry"];
  active: boolean;
  intent?: ThreadIntent;
  request: (key: string) => void;
}) => {
  const thread = useQuery(inboxThread(entry.questionId));
  useTriageCommands(active && thread.isPending ? decisionCommands(request) : []);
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
            {entry.links.map((view) => {
              const { reference } = view;
              const badge = referenceBadge(view);
              return (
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
                  {badge && <Badge>{badge}</Badge>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <ThreadActions message={thread.data.message} active={active} decision intent={intent} />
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
  waiting,
  active,
  intent,
  request,
}: {
  entry: Entry;
  waiting: boolean;
  active: boolean;
  intent?: ThreadIntent;
  request: (key: string) => void;
}) => {
  const [assigning, setAssigning] = useState(false);
  useTriageCommands(
    active && waiting && entry.kind !== "Question" ? [{ label: "Assign", run: () => setAssigning(true) }] : [],
  );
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
        <QuestionPreview entry={entry} active={active} intent={intent} request={request} />
      ) : (
        <Sheet open={assigning} onOpenChange={setAssigning}>
          {waiting && (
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

const historyKey = (entry: Schemas["Decision"]) => `history-${entry.questionId}`;

const History = ({
  history,
  triage,
  expanded,
  setExpanded,
  picked,
  intent,
  open,
}: {
  history: Schemas["Decision"][];
  triage: ReturnType<typeof useTriageRows<string>>;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
  picked?: number;
  intent?: ThreadIntent;
  open: (id?: number, key?: string) => void;
}) => {
  const chosen = triage.checked.length ? triage.checked : triage.focused ? [triage.focused] : [];
  const selected = history.filter((decision) => chosen.includes(historyKey(decision)));
  const ids = expanded && selected.length === chosen.length ? selected.map(({ questionId }) => questionId) : [];
  const thread = useQuery({ ...inboxThread(picked ?? 0), enabled: picked !== undefined });
  const archiveLabel = ids.length === 1 && ids[0] === picked && thread.data?.message.archived ? "Unarchive" : "Archive";
  const focused = expanded ? history.find((decision) => historyKey(decision) === triage.focused) : undefined;
  useTriageCommands([
    ...(history.length
      ? [{ label: expanded ? "Hide decision history" : "Show decision history", run: () => setExpanded(!expanded) }]
      : []),
    ...(focused ? [{ label: "Open history preview", keys: ["Enter", "o"], run: () => open(focused.questionId) }] : []),
    ...(focused && (focused.questionId !== picked || thread.isPending)
      ? [{ label: "Reply", keys: ["r"], run: () => open(focused.questionId, "r") }]
      : []),
  ]);

  return (
    <details
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="rounded-pm-sm border border-border bg-card lg:col-start-1 lg:mt-3"
    >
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
              canDelete
              onDone={(changed) => triage.remove(changed.map((id) => `history-${id}`))}
              bothArchiveCommands
            />
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {history.map((decision) => (
              <li key={decision.answerId} className="px-2" onFocus={triage.onRowFocus(historyKey(decision))}>
                <div className="flex items-center gap-1">
                  <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-9">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`Select decision: ${decision.text}`}
                      checked={triage.checked.includes(historyKey(decision))}
                      onChange={() => {
                        triage.setPicked(historyKey(decision));
                        triage.select(historyKey(decision));
                      }}
                    />
                  </label>
                  <button
                    {...triage.row(historyKey(decision))}
                    type="button"
                    aria-expanded={picked === decision.questionId}
                    className={cn(
                      "grid min-h-11 min-w-0 flex-1 cursor-pointer content-center rounded-pm-sm px-1 text-left hover:bg-muted sm:min-h-9",
                      triage.focused === historyKey(decision) && "tint [--c:var(--pm-state-open)]",
                    )}
                    onClick={() => {
                      triage.setPicked(historyKey(decision));
                      open(picked === decision.questionId ? undefined : decision.questionId);
                    }}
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
                      <>
                        <ThreadConversation {...thread.data} />
                        <ThreadActions
                          message={thread.data.message}
                          active={triage.focused === historyKey(decision)}
                          intent={intent}
                        />
                      </>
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

const Queue = ({ entries, history }: Schemas["DecisionQueue"]) => {
  const [picked, setPicked] = useState<Entry | null | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyPicked, setHistoryPicked] = useState<number>();
  const [intent, setIntent] = useState<ThreadIntent & { row: string }>();
  if (picked === undefined && entries[0]) setPicked(entries[0]);
  // Keep the preview mounted if an event removes its row while a write is in flight.
  const selected = picked && (entries.find((entry) => entryKey(entry) === entryKey(picked)) ?? picked);
  const selectedKey = selected && entryKey(selected);
  const waiting = entries.some((entry) => entryKey(entry) === selectedKey);
  const triage = useTriageRows(
    [...entries.map(entryKey), ...(historyOpen ? history.map(historyKey) : [])],
    selectedKey || undefined,
  );
  const focused = entries.find((entry) => entryKey(entry) === triage.focused);
  const request = (row: string | undefined, key?: string) => {
    setIntent(row && key ? { row, key, done: () => setIntent(undefined) } : undefined);
  };
  const open = (entry: Entry | null, key?: string) => {
    setPicked(entry);
    request(entry ? entryKey(entry) : undefined, key);
  };
  const openHistory = (id?: number, key?: string) => {
    setHistoryPicked(id);
    request(id === undefined ? undefined : `history-${id}`, key);
  };
  const close = () => {
    open(null);
    setHistoryPicked(undefined);
    triage.clear();
  };
  useTriageCommands([
    ...(focused ? [{ label: "Open entry preview", keys: ["Enter", "o"], run: () => open(focused) }] : []),
    ...(focused?.kind === "Question" && entryKey(focused) !== selectedKey
      ? decisionCommands((key) => open(focused, key))
      : []),
    { label: "Close preview and clear selection", keys: ["Escape"], run: close },
  ]);
  const preview = selected && (
    <EntryPreview
      key={`preview-${selectedKey}`}
      entry={selected}
      waiting={waiting}
      active={selectedKey === triage.focused}
      intent={intent?.row === selectedKey ? intent : undefined}
      request={(key) => open(selected, key)}
    />
  );

  return (
    <div
      className="grid gap-y-2 text-pm-dense leading-pm-dense tracking-pm-dense lg:grid-cols-[minmax(320px,min(36%,420px))_minmax(0,1fr)] lg:grid-rows-(--queue-rows) lg:gap-x-4 lg:gap-y-0"
      style={{ "--queue-rows": `repeat(${Math.max(1, entries.length)}, auto) auto 1fr` } as CSSProperties}
    >
      {entries.length === 0 && (
        <p className="rounded-pm-sm border border-border bg-card p-4 text-muted-foreground lg:col-start-1">
          Nothing is waiting.
        </p>
      )}
      {[
        ...entries.flatMap((entry, index) => {
          const key = entryKey(entry);
          const item = itemOf(entry);
          const expanded = key === selectedKey;
          return [
            <article
              key={key}
              onFocus={triage.onRowFocus(key)}
              className={cn(
                "flex min-w-0 items-center rounded-pm-sm border border-border bg-card px-2 lg:col-start-1 lg:rounded-none lg:border-t-0",
                index === 0 && "lg:rounded-t-pm-sm lg:border-t",
                index === entries.length - 1 && "lg:rounded-b-pm-sm",
                (expanded || key === triage.focused) && "tint [--c:var(--pm-state-open)]",
              )}
            >
              <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-9">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  aria-label={`Select: ${item.title}`}
                  checked={triage.checked.includes(key)}
                  onChange={() => {
                    triage.setPicked(key);
                    triage.select(key);
                  }}
                />
              </label>
              <button
                {...triage.row(key)}
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? "decision-preview" : undefined}
                onClick={() => {
                  triage.setPicked(key);
                  open(expanded ? null : entry);
                }}
                className="grid min-h-11 min-w-0 flex-1 cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 rounded-pm-sm px-1 text-left hover:bg-muted sm:h-9 sm:min-h-9"
              >
                <span className="min-w-0">
                  <span className="block truncate font-pm-label">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {entryLabel[entry.kind]}
                    {entry.kind === "Question" ? ` · ${partyName(entry.asker)}` : ` · ${item.kind}`}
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
            </article>,
            expanded && preview,
          ];
        }),
        !waiting && preview,
      ]}
      <History
        history={history}
        triage={triage}
        expanded={historyOpen}
        setExpanded={setHistoryOpen}
        picked={historyPicked}
        intent={intent?.row === `history-${historyPicked}` ? intent : undefined}
        open={openHistory}
      />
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
      <PageHeader title="Decisions" description={waiting && `${waiting} waiting, oldest first`} />
      {queue.isError && <Problem error={queue.error} />}
      {queue.isPending && <Loading />}
      {queue.data && <Queue {...queue.data} />}
    </>
  );
};
