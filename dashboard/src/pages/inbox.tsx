import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatch, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiFailure, api, settled } from "../api";
import { one } from "../app";
import { EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { isOpen, ThreadActions, ThreadConversation } from "../components/thread";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { decisionQueue } from "../decision-queries";
import { age } from "../format";
import { type InboxBox, inboxList, inboxThread } from "../inbox-queries";
import { cn } from "../lib";

const boxes = [
  { value: "to-me", label: "To me" },
  { value: "from-me", label: "From me" },
  { value: "answered", label: "Answered" },
] as const;

const Thread = ({ id }: { id: number }) => {
  const started = useRef(false);
  const [receipt, setReceipt] = useState<{ participant: boolean } | { error: unknown }>();
  useEffect(() => {
    // The receipt belongs to this opening, so live refetches only read the thread.
    if (started.current) return;
    started.current = true;
    void settled(api.POST("/dashboard/api/v2/inbox/{id}/read", { params: { path: { id } } })).then(
      () => setReceipt({ participant: true }),
      (error: unknown) =>
        setReceipt(error instanceof ApiFailure && error.status === 403 ? { participant: false } : { error }),
    );
  }, [id]);

  const thread = useQuery({
    ...inboxThread(id),
    enabled: receipt !== undefined && "participant" in receipt,
  });
  const queue = useQuery({ ...decisionQueue, refetchOnMount: false });
  if (receipt === undefined) return <Loading />;
  if ("error" in receipt) return <Problem error={receipt.error} />;
  if (thread.isPending) return <Loading />;
  if (thread.isError && !thread.data) return <Problem error={thread.error} />;
  const { message } = thread.data;
  const { participant } = receipt;
  const target = message.target?.kind;
  const driver = target === "DriverSeat" && queue.data?.seat.holder.kind === "You";
  const sender =
    target === "DriverSeat" ? message.readerRole === "Sender" : participant && target !== undefined && target !== "You";

  return (
    <article aria-labelledby="thread-subject" className="grid gap-4">
      {thread.isError && <Problem error={thread.error} />}
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={message.withdrawnAt ? "faint" : message.answerId ? "good" : "accent"}>
            {message.withdrawnAt ? "Withdrawn" : message.answerId ? "Answered" : "Open"}
          </Badge>
          {message.target?.kind === "DriverSeat" && <Badge tone="accent">Driver seat</Badge>}
        </div>
        <h2 id="thread-subject" className="text-xl font-pm-heading leading-pm-title tracking-pm-title wrap-anywhere">
          {message.subject}
        </h2>
      </header>
      <ThreadConversation {...thread.data} />
      {message.about && (
        <Link
          to="/work/items/$id"
          params={{ id: message.about }}
          className="w-fit rounded-pm-sm border border-border px-3 py-2 text-link wrap-anywhere hover:underline"
        >
          About this work item
        </Link>
      )}
      {participant || driver ? (
        <div className="border-t border-border pt-4">
          <ThreadActions message={message} sender={sender} participant={participant} driver={driver} />
        </div>
      ) : (
        <p className="text-muted-foreground">Only the sender and target can post here.</p>
      )}
    </article>
  );
};

const ThreadList = ({ box, cursor, selected }: { box: InboxBox; cursor?: string; selected?: string }) => {
  const list = useQuery(inboxList(box, cursor));
  return (
    <>
      <nav
        aria-label="Inbox boxes"
        className="sticky top-0 z-10 flex flex-wrap gap-1 border-b border-border bg-card p-1.5"
      >
        {boxes.map(({ value, label }) => (
          <Button
            key={value}
            variant="ghost"
            size="sm"
            asChild
            className={cn(
              "h-11 px-2.5 text-pm-dense sm:h-8",
              value === box && "tint font-pm-label [--c:var(--pm-state-open)]",
            )}
          >
            <Link to="/inbox" search={{ box: value }} aria-current={value === box ? "page" : undefined}>
              {label}
            </Link>
          </Button>
        ))}
      </nav>
      {list.isPending ? (
        <div className="p-3">
          <Loading />
        </div>
      ) : list.isError ? (
        <Problem error={list.error} />
      ) : list.data.threads.length === 0 ? (
        <p className="px-3 py-5 text-muted-foreground">No questions in this box.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.data.threads.map((thread) => {
            const newReply = box === "to-me" && !isOpen(thread);
            const seat = thread.target?.kind === "DriverSeat";
            const id = String(thread.id);
            return (
              <li key={thread.id}>
                <Link
                  to="/inbox/$id"
                  params={{ id }}
                  search={{ box, cursor }}
                  aria-current={selected === id ? "true" : undefined}
                  className={cn(
                    "grid h-11 w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 px-2.5 text-left hover:bg-muted sm:h-9",
                    selected === id && "tint [--c:var(--pm-state-open)]",
                  )}
                >
                  <span className="w-2">{newReply && <Dot tone="accent" />}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-pm-label">{thread.body.trim() || thread.subject}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {thread.sender} · {thread.subject}
                    </span>
                  </span>
                  <span className="text-right text-xs text-muted-foreground">
                    <span className="block">{age(thread.createdAt, Date.now())}</span>
                    {newReply || seat ? (
                      <span>{[newReply && "New reply", seat && "Driver seat"].filter(Boolean).join(" · ")}</span>
                    ) : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {(cursor || list.data?.nextCursor) && (
        <nav aria-label="Inbox pages" className="flex flex-wrap gap-2 border-t border-border p-2">
          {cursor && (
            <Button variant="ghost" size="sm" asChild>
              <Link to="/inbox" search={{ box }}>
                First page
              </Link>
            </Button>
          )}
          {list.data?.nextCursor && (
            <Button variant="ghost" size="sm" asChild>
              <Link to="/inbox" search={{ box, cursor: list.data.nextCursor }}>
                Next page
              </Link>
            </Button>
          )}
        </nav>
      )}
    </>
  );
};

export const InboxPage = () => {
  const search = useSearch({ from: "/inbox" });
  const selected = useMatch({ from: "/inbox/$id", shouldThrow: false, select: (match) => match.params.id });
  const box = boxes.find(({ value }) => value === one(search.box))?.value ?? "to-me";
  const cursor = one(search.cursor) || undefined;
  return (
    <>
      <div className={cn(selected && "hidden sm:block")}>
        <PageHeader title="Inbox" />
      </div>
      <div className="grid items-start gap-4 text-pm-dense leading-pm-dense tracking-pm-dense sm:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
        <section
          aria-label="Questions"
          className={cn(
            "overflow-auto rounded-pm-sm border border-border bg-card sm:max-h-[70dvh]",
            selected && "hidden sm:block",
          )}
        >
          <ThreadList box={box} cursor={cursor} selected={selected} />
        </section>
        <section
          aria-label="Thread preview"
          className={cn(
            "min-w-0 rounded-pm-sm border border-border bg-card p-4 sm:p-5",
            !selected && "hidden sm:block",
          )}
        >
          {selected ? (
            <>
              <Button variant="ghost" className="mb-3 h-11 sm:h-8" size="sm" asChild>
                <Link to="/inbox" search={{ box, cursor }}>
                  <ArrowLeftIcon /> Back to inbox
                </Link>
              </Button>
              <Outlet />
            </>
          ) : (
            <EmptyState headline="Select a question" hint="Its conversation will appear here." />
          )}
        </section>
      </div>
    </>
  );
};

export const InboxThreadPage = () => {
  const { id } = useParams({ from: "/inbox/$id" });
  const questionId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(questionId) || questionId < 1) {
    return <p role="alert">This address has an invalid question ID.</p>;
  }
  return <Thread key={questionId} id={questionId} />;
};
