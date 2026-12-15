import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { ItemQuestion } from "@/components/app/item-questions";
import { singleKey } from "@/components/app/keys.ts";
import { Blank, Loading, Problem, Tag } from "@/components/app/parts";
import { ShortcutsPanel } from "@/components/app/shortcuts";
import { KindTag, referenceBadge } from "@/components/app/work-parts";
import { PageHeader } from "@/components/shell/page-header";
import type { Schemas } from "@/lib/api.ts";
import { age, moment, partyName, plural } from "@/lib/format.ts";
import { PM_COUNT_LIMIT } from "@/lib/limits.ts";
import { decisionQueue, itemQuery } from "@/queries.ts";

type Entry = Schemas["QuestionEntry"];

const entryKey = (entry: Entry) => `question-${entry.questionId}`;

const KEYS = [
  { keys: ["J", "Down"], does: "Next entry" },
  { keys: ["K", "Up"], does: "Previous entry" },
  { keys: ["1", "2", "3"], does: "Answer with that option" },
  { keys: ["R"], does: "Reply in your own words" },
];

function EntryPreview({ entry, waiting }: { entry: Entry; waiting: boolean }) {
  const { itemId } = entry.about;
  const item = useQuery(itemQuery(itemId, entry.questionId));
  return (
    <section aria-label="Queue entry" className="grid min-w-0 content-start gap-4 rounded-2xl bg-card p-5 shadow-soft">
      <header className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <KindTag kind={entry.about.kind} />
          <span className="text-sm text-muted-foreground">{waiting ? "Question" : "Left the queue"}</span>
        </div>
        <h2 className="text-xl font-title wrap-anywhere">
          <Link to="/items/$id" params={{ id: itemId }} className="hover:underline">
            {entry.about.title}
          </Link>
        </h2>
      </header>
      {item.isPending && <Loading rows={2} />}
      {item.error && <Problem error={item.error} what="The question" retry={() => void item.refetch()} />}
      {item.data?.questions[0] && (item.data.questions[0].answer || waiting) && (
        <ItemQuestion
          key={entryKey(entry)}
          itemId={itemId}
          question={item.data.questions[0]}
          keys={waiting}
          sessionName={(id) => item.data?.sessions.find(({ sessionId }) => sessionId === id)?.label ?? id}
        />
      )}
      {entry.links.length > 0 && (
        <section aria-label="References" className="grid gap-1.5">
          <h3 className="text-sm font-label">References</h3>
          <ul className="divide-y">
            {entry.links.map((view) => {
              const { reference } = view;
              const badge = referenceBadge(view);
              return (
                <li key={reference.referenceId} className="flex flex-wrap items-baseline gap-x-2 py-1.5 text-sm">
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
                  {badge && <Tag color="--fabric-faint">{badge}</Tag>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}

function History({ history }: { history: Schemas["Decision"][] }) {
  return (
    <section aria-label="History" className="grid content-start gap-2 rounded-2xl bg-card/70 p-4">
      <h2 className="text-sm font-label">
        History, last 7 days <span className="text-muted-foreground">· {history.length}</span>
      </h2>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">No decisions in the last 7 days.</p>
      ) : (
        <ul className="divide-y">
          {history.map(({ answerId, text, decidedBy, decidedAt }) => (
            <li key={answerId} className="grid gap-1 py-2">
              <p className="text-sm whitespace-pre-wrap wrap-anywhere">{text}</p>
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {partyName(decidedBy)} · <time dateTime={new Date(decidedAt).toISOString()}>{moment(decidedAt)}</time>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Queue({ entries, history }: Schemas["DecisionQueue"]) {
  const [picked, setPicked] = useState<Entry | null | undefined>();
  const [help, setHelp] = useState(false);
  if (picked === undefined && entries[0]) setPicked(entries[0]);
  const selected = picked && (entries.find((entry) => entryKey(entry) === entryKey(picked)) ?? picked);
  const selectedKey = selected && entryKey(selected);
  const waiting = entries.some((entry) => entryKey(entry) === selectedKey);
  const at = entries.findIndex((entry) => entryKey(entry) === selectedKey);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const pressed = singleKey(event);
      if (pressed === "?") setHelp((open) => !open);
      else if (pressed === "j" || pressed === "ArrowDown") setPicked(entries[Math.min(entries.length - 1, at + 1)]);
      else if (pressed === "k" || pressed === "ArrowUp") setPicked(entries[Math.max(0, at - 1)]);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [entries, at]);

  return (
    <div className="grid gap-6 text-[13px] lg:grid-cols-[minmax(280px,380px)_minmax(0,1fr)] lg:items-start">
      <div className="grid content-start gap-4">
        {entries.length === 0 ? (
          <Blank title="Nothing is waiting." hint="A question for you lands here the moment a session asks it." />
        ) : (
          <ul className="grid gap-1" aria-label="Waiting">
            {entries.map((entry) => {
              const key = entryKey(entry);
              const open = key === selectedKey;
              return (
                <li key={key}>
                  <button
                    type="button"
                    aria-current={open || undefined}
                    onClick={() => setPicked(entry)}
                    className={cn(
                      "grid min-h-11 w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 rounded-md px-3 py-1.5 text-left hover:bg-card/70",
                      open && "bg-card shadow-xs",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-label">{entry.about.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        Question · {partyName(entry.asker)}
                      </span>
                    </span>
                    <time className="text-xs text-muted-foreground" dateTime={new Date(entry.enteredAt).toISOString()}>
                      {age(entry.enteredAt, Date.now())}
                    </time>
                    <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <History history={history} />
      </div>
      {selected && <EntryPreview key={`preview-${selectedKey}`} entry={selected} waiting={waiting} />}
      {help && <ShortcutsPanel shortcuts={KEYS} onClose={() => setHelp(false)} />}
    </div>
  );
}

export function DecisionsPage() {
  const queue = useQuery(decisionQueue);
  const count = queue.data?.entries.length;
  const waiting =
    count === PM_COUNT_LIMIT
      ? `${count}+ entries`
      : count === undefined
        ? undefined
        : plural(count, "entry", "entries");
  return (
    <div className="grid gap-5">
      <PageHeader title="Decisions">
        {waiting && <span className="text-sm text-muted-foreground">{waiting} waiting, oldest first</span>}
      </PageHeader>
      {queue.isError && <Problem error={queue.error} what="The decisions" retry={() => void queue.refetch()} />}
      {queue.isPending && <Loading />}
      {queue.data && <Queue {...queue.data} />}
    </div>
  );
}
