import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";
import type { Schemas } from "../api";
import { AssignPicker } from "../components/assign-picker";
import { Loading, Note, PageHeader, Problem } from "../components/parts";
import { ThreadActions, ThreadConversation } from "../components/thread";
import { ThreadBatch } from "../components/thread-batch";
import { useTriageCommands, useTriageRows } from "../components/triage";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { age, moment, plural } from "../format";
import { decisionQueue, inboxThread } from "../inbox-queries";
import { cn } from "../lib";
import { PM_COUNT_LIMIT } from "../limits";
import { referenceBadge } from "./work-card";

type Entry = Schemas["QueueEntry"];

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

const QuestionPreview = ({ entry, active }: { entry: Schemas["QuestionEntry"]; active: boolean }) => {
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
      <ThreadActions message={thread.data.message} active={active} />
    </>
  );
};

const EntryPreview = ({
  entry,
  holder,
  waiting,
  active,
}: {
  entry: Entry;
  holder: Schemas["SeatHolder"];
  waiting: boolean;
  active: boolean;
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
        <QuestionPreview entry={entry} active={active} />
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
            className="text-pm-dense leading-pm-dense tracking-pm-dense"
          >
            <AssignPicker
              itemId={item.itemId}
              foreman={entry.kind === "AssignForeman"}
              close={() => setAssigning(false)}
            />
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
};

type QueueRow = string | number;

const History = ({
  history,
  triage,
  expanded,
  setExpanded,
  picked,
  open,
}: {
  history: Schemas["Decision"][];
  triage: ReturnType<typeof useTriageRows<QueueRow>>;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
  picked?: number;
  open: (id?: number) => void;
}) => {
  const focused = typeof triage.focused === "number" ? triage.focused : undefined;
  const checked = triage.checked.filter((id) => typeof id === "number");
  const ids = expanded ? (checked.length ? checked : picked !== undefined && picked === focused ? [picked] : []) : [];
  const thread = useQuery({ ...inboxThread(picked ?? 0), enabled: picked !== undefined });
  const archiveLabel = ids.length === 1 && ids[0] === picked && thread.data?.message.archived ? "Unarchive" : "Archive";
  useTriageCommands(
    history.length
      ? [{ label: expanded ? "Hide decision history" : "Show decision history", run: () => setExpanded(!expanded) }]
      : [],
  );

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
            <ThreadBatch ids={ids} archiveLabel={archiveLabel} canDelete onDone={triage.remove} />
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {history.map((decision) => (
              <li key={decision.answerId} className="px-2" onFocus={triage.onRowFocus(decision.questionId)}>
                <div className="flex items-center gap-1">
                  <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-9">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`Select decision: ${decision.text}`}
                      checked={triage.checked.includes(decision.questionId)}
                      onChange={() => {
                        triage.setPicked(decision.questionId);
                        triage.select(decision.questionId);
                      }}
                    />
                  </label>
                  <button
                    {...triage.row(decision.questionId)}
                    type="button"
                    aria-expanded={picked === decision.questionId}
                    className={cn(
                      "grid min-h-11 min-w-0 flex-1 cursor-pointer content-center rounded-pm-sm px-1 text-left hover:bg-muted sm:min-h-9",
                      triage.focused === decision.questionId && "tint [--c:var(--pm-state-open)]",
                    )}
                    onClick={() => {
                      triage.setPicked(decision.questionId);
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
                        <ThreadActions message={thread.data.message} active={triage.focused === decision.questionId} />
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

const Queue = ({ entries, seat, history }: Schemas["DecisionQueue"]) => {
  const [picked, setPicked] = useState<Entry | null | undefined>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyPicked, setHistoryPicked] = useState<number>();
  if (picked === undefined && entries[0]) setPicked(entries[0]);
  // Keep the preview mounted if an event removes its row while a write is in flight.
  const selected = picked && (entries.find((entry) => entryKey(entry) === entryKey(picked)) ?? picked);
  const selectedKey = selected && entryKey(selected);
  const waiting = entries.some((entry) => entryKey(entry) === selectedKey);
  const historyIds = historyOpen ? history.map(({ questionId }) => questionId) : [];
  const open = (id: QueueRow) => {
    if (typeof id === "number") setHistoryPicked(id);
    else setPicked(entries.find((entry) => entryKey(entry) === id));
  };
  const triage = useTriageRows<QueueRow>(
    [...entries.map(entryKey), ...historyIds],
    selectedKey ?? undefined,
    open,
    historyIds,
  );
  const focused = triage.focused;
  useTriageCommands([
    ...(focused === undefined ? [] : [{ label: "Open entry preview", keys: ["Enter", "o"], run: () => open(focused) }]),
    {
      label: "Close preview and clear selection",
      keys: ["Escape"],
      run: () => {
        setPicked(null);
        setHistoryPicked(undefined);
        triage.clear();
      },
    },
  ]);
  const preview = selected && (
    <EntryPreview
      key={`preview-${selectedKey}`}
      entry={selected}
      holder={seat.holder}
      waiting={waiting}
      active={selectedKey === focused}
    />
  );

  return (
    <div
      className="grid gap-y-2 text-pm-dense leading-pm-dense tracking-pm-dense lg:grid-cols-[minmax(320px,min(36%,420px))_minmax(0,1fr)] lg:grid-rows-(--queue-rows) lg:gap-x-4 lg:gap-y-0"
      style={{ "--queue-rows": `repeat(${Math.max(1, entries.length)}, auto) auto 1fr` } as CSSProperties}
    >
      {entries.length === 0 && (
        <p className="rounded-pm-sm border border-border bg-card p-4 text-muted-foreground lg:col-start-1">
          Nothing is waiting on the Driver.
        </p>
      )}
      {[
        ...entries.flatMap((entry, index) => {
          const key = entryKey(entry);
          const item = itemOf(entry);
          const expanded = key === selectedKey;
          return [
            <button
              key={key}
              {...triage.row(key)}
              onFocus={triage.onRowFocus(key)}
              type="button"
              aria-expanded={expanded}
              aria-controls={expanded ? "decision-preview" : undefined}
              onClick={() => {
                triage.setPicked(key);
                setPicked(expanded ? null : entry);
              }}
              className={cn(
                "grid min-h-11 w-full min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 rounded-pm-sm border border-border bg-card px-3 text-left hover:bg-muted sm:h-9 sm:min-h-9 lg:col-start-1 lg:rounded-none lg:border-t-0 focus-visible:z-10",
                index === 0 && "lg:rounded-t-pm-sm lg:border-t",
                index === entries.length - 1 && "lg:rounded-b-pm-sm",
                (expanded || key === focused) && "tint [--c:var(--pm-state-open)]",
              )}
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
            </button>,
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
        open={setHistoryPicked}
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
