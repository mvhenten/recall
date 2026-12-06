import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { one } from "../app";
import { EmptyState, Loading, Note, PageHeader, Problem } from "../components/parts";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { fieldClass } from "../components/ui/input";
import { age, moment } from "../format";
import { type InboxBox, inboxList, inboxLists } from "../inbox-queries";
import { cn } from "../lib";

const boxes = [
  { value: "to-me", label: "To me" },
  { value: "from-me", label: "From me" },
  { value: "answered", label: "Answered" },
] as const;

type Message = Schemas["InboxMessage"];
type Action = "answer" | "reply" | "withdraw";

declare module "@tanstack/react-router" {
  interface HistoryState {
    inboxOpened?: { id: number; sender: boolean };
  }
}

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

const threadKey = (id: number) => ["pm", "thread", id] as const;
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
  const client = useQueryClient();
  const [body, setBody] = useState("");
  const id = message.id;
  const target = message.target?.kind === "You";
  const open = isOpen(message);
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
    onSuccess: (_, sent) => {
      if (sent.action !== "withdraw") setBody((draft) => (draft === sent.body ? "" : draft));
      return Promise.all([
        client.invalidateQueries({ queryKey: threadKey(id) }),
        client.invalidateQueries({ queryKey: inboxLists }),
      ]);
    },
  });
  const denied = new TextEncoder().encode(body).length > 4096;
  const locked = write.isPending || signedOut;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const action =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "answer" ? "answer" : "reply";
    if (locked || denied || body.trim() === "" || (action === "answer" && !(open && target))) return;
    write.mutate({ action, body });
  };
  return (
    <div className="grid gap-3 border-t border-border pt-4">
      {write.isError && (
        <Note tone="bad">
          <span role="alert">{write.error.message}</span>
        </Note>
      )}
      {message.withdrawnAt ? (
        <p className="text-muted-foreground">Withdrawn. This thread is closed.</p>
      ) : participant || target ? (
        <>
          {sender && open && !target && (
            <p className="text-muted-foreground">Waiting on {targetName(message.target)}.</p>
          )}
          <form onSubmit={submit} className="grid gap-3">
            <label className="grid min-w-0 gap-1.5">
              <span className="font-pm-label">Message</span>
              <textarea
                className={cn(fieldClass, "min-h-24 w-full resize-y py-2")}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={3}
              />
            </label>
            {denied && <p className="text-destructive">A message holds up to 4,096 bytes.</p>}
            <div className="flex flex-wrap gap-2">
              {open && target && (
                <Button
                  className="h-11 sm:h-8"
                  size="sm"
                  type="submit"
                  value="answer"
                  disabled={locked || denied || !body.trim()}
                >
                  Answer
                </Button>
              )}
              <Button
                className="h-11 sm:h-8"
                size="sm"
                variant="outline"
                type="submit"
                value="reply"
                disabled={locked || denied || !body.trim()}
              >
                Reply
              </Button>
              {sender && open && (
                <Button
                  className="h-11 sm:h-8"
                  size="sm"
                  variant="destructive"
                  type="button"
                  disabled={locked}
                  onClick={() => write.mutate({ action: "withdraw", body: "" })}
                >
                  Withdraw
                </Button>
              )}
            </div>
          </form>
        </>
      ) : (
        <p className="text-muted-foreground">Only the sender and target can post here.</p>
      )}
    </div>
  );
};

const Thread = ({ id, opened }: { id: number; opened: { id: number; sender: boolean } | undefined }) => {
  const thread = useQuery({
    queryKey: threadKey(id),
    queryFn: ({ signal }) => settled(api.GET("/dashboard/api/v2/inbox/{id}", { params: { path: { id } }, signal })),
  });
  if (thread.isPending) return <Loading />;
  if (thread.isError && !thread.data) return <Problem error={thread.error} />;
  const { message, replies } = thread.data;
  const answer = replies.find((reply) => reply.id === message.answerId);
  const messages = [message, ...(answer ? [answer] : []), ...replies.filter((reply) => reply.id !== message.answerId)];
  const participant = opened?.id === id;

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
      <ThreadActions message={message} sender={participant && opened.sender} participant={participant} />
    </article>
  );
};

const ThreadList = ({ box, cursor, selected }: { box: InboxBox; cursor?: string; selected: number }) => {
  const list = useQuery(inboxList(box, cursor));
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/inbox" });
  const markRead = useMutation({
    mutationFn: (id: number) => settled(api.POST("/dashboard/api/v2/inbox/{id}/read", { params: { path: { id } } })),
  });
  const open = (thread: Message) => {
    markRead.mutate(thread.id, {
      onSuccess: async () => {
        // List membership proves participation. For non-seat questions with a
        // different target, that makes the dashboard reader the sender.
        await navigate({
          search: { box, cursor, thread: String(thread.id) },
          state: {
            inboxOpened: {
              id: thread.id,
              sender:
                box === "from-me" ||
                (thread.target !== undefined && thread.target.kind !== "You" && thread.target.kind !== "DriverSeat"),
            },
          },
        });
        await client.invalidateQueries({ queryKey: inboxLists });
      },
    });
  };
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
      {markRead.isError && <Problem error={markRead.error} />}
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
            return (
              <li key={thread.id}>
                <button
                  type="button"
                  aria-current={selected === thread.id ? "true" : undefined}
                  disabled={markRead.isPending || selected === thread.id}
                  onClick={() => open(thread)}
                  className={cn(
                    "grid h-11 w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 px-2.5 text-left hover:bg-muted sm:h-9",
                    selected === thread.id && "tint [--c:var(--pm-state-open)]",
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
                </button>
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
  const opened = useLocation({ select: (location) => location.state.inboxOpened });
  const box = boxes.find(({ value }) => value === one(search.box))?.value ?? "to-me";
  const cursor = one(search.cursor) || undefined;
  const id = Number(one(search.thread));
  const selected = Number.isSafeInteger(id) && id > 0;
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
          <ThreadList key={`${box}:${cursor ?? ""}`} box={box} cursor={cursor} selected={id} />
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
              <Thread key={id} id={id} opened={opened} />
            </>
          ) : (
            <EmptyState headline="Select a question" hint="Its conversation will appear here." />
          )}
        </section>
      </div>
    </>
  );
};
