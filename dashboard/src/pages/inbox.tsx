import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatch, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiFailure, api, type Schemas, settled, useSignedOut } from "../api";
import { one } from "../app";
import { Composer } from "../components/composer";
import { EmptyState, Loading, Note, PageHeader, Problem } from "../components/parts";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { age, moment } from "../format";
import { type InboxBox, inboxList } from "../inbox-queries";
import { cn } from "../lib";
import { MAX_INBOX_MESSAGE_BYTES } from "../limits";

const boxes = [
  { value: "to-me", label: "To me" },
  { value: "from-me", label: "From me" },
  { value: "answered", label: "Answered" },
] as const;

type Message = Schemas["InboxMessage"];
type Action = "answer" | "reply" | "withdraw";

const targetName = (target: Message["target"]): string => {
  switch (target?.kind) {
    case "You":
      return "You";
    case "DriverSeat":
      return "Driver seat";
    case "ChatAgent":
      return target.clientName;
    case "Session":
      return target.sessionId;
    case "ItemOwner":
      return "Item owner";
    default:
      return "Unknown target";
  }
};

const isOpen = (message: Message) => !message.answerId && !message.withdrawnAt;

const ThreadActions = ({
  message,
  sender,
  participant,
}: {
  message: Message;
  sender: boolean;
  participant: boolean;
}) => {
  const signedOut = useSignedOut();
  const id = message.id;
  const target = message.target?.kind === "You";
  const open = isOpen(message);
  const canAnswer = open && target;
  const write = useMutation({
    mutationFn: async ({ action, body }: { action: Action; body: string }) => {
      if (action === "withdraw") {
        await settled(api.POST("/dashboard/api/v2/inbox/{id}/withdraw", { params: { path: { id } } }));
      } else {
        await settled(
          api.POST("/dashboard/api/v2/inbox", {
            body: { sender: "You", subject: message.subject, body, reply_to: id, as: action },
          }),
        );
      }
    },
  });
  return (
    <div className="grid gap-3 border-t border-border pt-4">
      {write.isError && (
        <Note tone="bad">
          <span role="alert">{write.error.message}</span>
        </Note>
      )}
      {message.withdrawnAt ? (
        <p className="text-muted-foreground">Withdrawn. This thread is closed.</p>
      ) : participant ? (
        <>
          {sender && open && !target && (
            <p className="text-muted-foreground">Waiting on {targetName(message.target)}.</p>
          )}
          <Composer
            label="Message"
            placeholder="Write a message"
            memory={`recall-thread-${id}`}
            limit={MAX_INBOX_MESSAGE_BYTES}
            busy={write.isPending}
            send={(body) => write.mutateAsync({ action: canAnswer ? "answer" : "reply", body })}
            actions={(ready, submit) => (
              <>
                <Button className="h-11 sm:h-8" size="sm" type="submit" disabled={!ready}>
                  {canAnswer ? "Answer" : "Reply"}
                </Button>
                {canAnswer && (
                  <Button
                    className="h-11 sm:h-8"
                    size="sm"
                    variant="outline"
                    type="button"
                    disabled={!ready}
                    onClick={() => submit((body) => write.mutateAsync({ action: "reply", body }))}
                  >
                    Reply
                  </Button>
                )}
                {sender && open && (
                  <Button
                    className="h-11 sm:h-8"
                    size="sm"
                    variant="destructive"
                    type="button"
                    disabled={write.isPending || signedOut}
                    onClick={() => write.mutate({ action: "withdraw", body: "" })}
                  >
                    Withdraw
                  </Button>
                )}
              </>
            )}
          />
        </>
      ) : (
        <p className="text-muted-foreground">Only the sender and target can post here.</p>
      )}
    </div>
  );
};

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
    queryKey: ["pm", "thread", id],
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/inbox/{id}", { params: { path: { id } }, signal })),
    enabled: receipt !== undefined && "participant" in receipt,
  });
  if (receipt === undefined) return <Loading />;
  if ("error" in receipt) return <Problem error={receipt.error} />;
  if (thread.isPending) return <Loading />;
  if (thread.isError && !thread.data) return <Problem error={thread.error} />;
  const { message, replies } = thread.data;
  const answer = replies.find((reply) => reply.id === message.answerId);
  const messages = [message, ...(answer ? [answer] : []), ...replies.filter((reply) => reply.id !== message.answerId)];
  const { participant } = receipt;
  const target = message.target?.kind;
  const sender = participant && target !== undefined && target !== "You" && target !== "DriverSeat";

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
      <ol className="divide-y divide-border border-y border-border">
        {messages.map((entry) => (
          <li key={entry.id} className="grid gap-1.5 py-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-pm-label wrap-anywhere">{entry.sender}</span>
              <span className="text-muted-foreground wrap-anywhere">
                {entry === message ? `to ${targetName(message.target)}` : entry === answer ? "Answer" : "Reply"}
              </span>
              <time className="ml-auto text-muted-foreground" dateTime={new Date(entry.createdAt).toISOString()}>
                {moment(entry.createdAt)}
              </time>
            </div>
            <p className="whitespace-pre-wrap wrap-anywhere">{entry.body}</p>
            {entry.link && (
              <a className="text-link wrap-anywhere hover:underline" href={entry.link}>
                {entry.link}
              </a>
            )}
          </li>
        ))}
      </ol>
      {message.about && (
        <Link
          to="/work/items/$id"
          params={{ id: message.about }}
          className="w-fit rounded-pm-sm border border-border px-3 py-2 text-link wrap-anywhere hover:underline"
        >
          About this work item
        </Link>
      )}
      <ThreadActions message={message} sender={sender} participant={participant} />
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
