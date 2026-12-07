import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { type CSSProperties, useState } from "react";
import type { Schemas } from "../api";
import { AssignPicker } from "../components/assign-picker";
import { ItemQuestion } from "../components/item-questions";
import { Loading, PageHeader, Problem } from "../components/parts";
import { useTriageCommands, useTriageRows } from "../components/triage";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "../components/ui/sheet";
import { age, moment, partyName, plural } from "../format";
import { cn } from "../lib";
import { PM_COUNT_LIMIT } from "../limits";
import { decisionQueue, itemQuery } from "../work-queries";
import { referenceBadge } from "./work-card";

type Entry = Schemas["QueueEntry"];

const itemOf = (entry: Entry) => (entry.kind === "Question" ? entry.about : entry.item);
const entryKey = (entry: Entry) => (entry.kind === "Question" ? `question-${entry.questionId}` : entry.item.itemId);
const entryLabel = { Question: "Question", AssignOwner: "Needs an owner", AssignForeman: "Needs a director" };
const kindColor = { Epic: "--pm-kind-epic", Story: "--pm-kind-story", Task: "--pm-kind-task" };

const QuestionPreview = ({ entry, waiting }: { entry: Schemas["QuestionEntry"]; waiting: boolean }) => {
  const { itemId } = entry.about;
  const item = useQuery(itemQuery(itemId, entry.questionId));
  if (item.isPending) return <Loading />;
  if (!item.data) return <Problem error={item.error} />;
  const {
    questions: [question],
    sessions,
  } = item.data;
  return (
    <>
      {item.isError && <Problem error={item.error} />}
      {question && (question.answer || (waiting && question.target.kind === "You")) && (
        <ItemQuestion
          itemId={itemId}
          question={question}
          sessionName={(id) => sessions.find(({ sessionId }) => sessionId === id)?.label ?? id}
        />
      )}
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
                      to="/items/$id"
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
    </>
  );
};

const EntryPreview = ({ entry, waiting }: { entry: Entry; waiting: boolean }) => {
  const [assigning, setAssigning] = useState(false);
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
          <Link to="/items/$id" params={{ id: item.itemId }} className="hover:underline">
            {item.title}
          </Link>
        </h2>
      </header>
      {entry.kind === "Question" ? (
        <QuestionPreview entry={entry} waiting={waiting} />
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

const History = ({ history }: { history: Schemas["Decision"][] }) => (
  <details className="rounded-pm-sm border border-border bg-card lg:col-start-1 lg:mt-3">
    <summary className="min-h-11 cursor-pointer px-3 py-3 font-pm-label sm:min-h-9 sm:py-2">
      History, last 7 days <span className="text-muted-foreground">· {history.length}</span>
    </summary>
    {history.length === 0 ? (
      <p className="px-3 pb-3 text-muted-foreground">No decisions in the last 7 days.</p>
    ) : (
      <ul className="divide-y divide-border border-t border-border">
        {history.map(({ answerId, text, decidedBy, decidedAt }) => (
          <li key={answerId} className="grid gap-1 px-3 py-2">
            <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>
            <p className="text-xs text-muted-foreground wrap-anywhere">
              {partyName(decidedBy)} · <time dateTime={new Date(decidedAt).toISOString()}>{moment(decidedAt)}</time>
            </p>
          </li>
        ))}
      </ul>
    )}
  </details>
);

const Queue = ({ entries, history }: Schemas["DecisionQueue"]) => {
  const [picked, setPicked] = useState<Entry | null | undefined>();
  if (picked === undefined && entries[0]) setPicked(entries[0]);
  // Keep the preview mounted if an event removes its row while a write is in flight.
  const selected = picked && (entries.find((entry) => entryKey(entry) === entryKey(picked)) ?? picked);
  const selectedKey = selected && entryKey(selected);
  const waiting = entries.some((entry) => entryKey(entry) === selectedKey);
  const open = (id: string) => setPicked(entries.find((entry) => entryKey(entry) === id));
  const triage = useTriageRows(entries.map(entryKey), selectedKey ?? undefined, open, []);
  const focused = triage.focused;
  useTriageCommands([
    ...(focused === undefined ? [] : [{ label: "Open entry preview", keys: ["Enter", "o"], run: () => open(focused) }]),
    {
      label: "Close preview",
      keys: ["Escape"],
      run: () => setPicked(null),
    },
  ]);
  const preview = selected && <EntryPreview key={`preview-${selectedKey}`} entry={selected} waiting={waiting} />;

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
      <PageHeader title="Decisions" description={waiting && `${waiting} waiting, oldest first`} />
      {queue.isError && <Problem error={queue.error} />}
      {queue.isPending && <Loading />}
      {queue.data && <Queue {...queue.data} />}
    </>
  );
};
