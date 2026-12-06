import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useMatch, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { one, type Search } from "../app";
import { EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import {
  firstLine,
  isClosedThread,
  isOpen,
  isParticipant,
  ThreadActions,
  ThreadConversation,
} from "../components/thread";
import { ThreadBatch } from "../components/thread-batch";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { age } from "../format";
import { type InboxFilters, inboxList, inboxThread } from "../inbox-queries";
import { cn } from "../lib";
import { PM_COUNT_LIMIT } from "../limits";

const boxes = [
  { value: "to-me", label: "To me" },
  { value: "from-me", label: "From me" },
  { value: "answered", label: "Answered" },
  { value: "archived", label: "Archived" },
] as const;

type Message = Schemas["InboxMessage"];

const Thread = ({ id, row }: { id: number; row?: Message }) => {
  const [openingRole] = useState(row ? (row.readerRole ?? null) : undefined);
  const started = useRef(false);
  const [receipt, setReceipt] = useState<{ error?: unknown }>();
  const thread = useQuery({ ...inboxThread(id), enabled: openingRole == null || receipt !== undefined });
  // A list row supplies the role before the read. A direct link learns it from the thread.
  const role = openingRole === undefined ? thread.data?.message.readerRole : openingRole;
  useEffect(() => {
    if (started.current || (role !== "Sender" && role !== "Target")) return;
    started.current = true;
    void settled(api.POST("/dashboard/api/v2/inbox/{id}/read", { params: { path: { id } } })).then(
      () => setReceipt({}),
      (error: unknown) => setReceipt({ error }),
    );
  }, [id, role]);

  if (thread.isPending) return <Loading />;
  if (!thread.data) return <Problem error={thread.error} />;
  const { message } = thread.data;
  return (
    <article aria-labelledby="thread-subject" className="grid gap-3">
      {receipt?.error !== undefined && <Problem error={receipt.error} />}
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
          className="w-fit text-link wrap-anywhere hover:underline"
        >
          Work item · {message.about}
        </Link>
      )}
      {!row &&
        (isParticipant(message) ? (
          <ThreadActions message={message} />
        ) : (
          <p className="text-muted-foreground">Only the sender and target can post here.</p>
        ))}
    </article>
  );
};

const InboxToolbar = ({ search, box }: { search: Search; box: InboxFilters["box"] }) => {
  const navigate = useNavigate({ from: "/inbox" });
  const q = one(search.q);
  const about = one(search.about);
  const unread = one(search.unread) === "true";
  const seat = one(search.targetKind) === "DriverSeat";
  return (
    <div className="grid gap-1 border-b border-border p-2">
      <nav aria-label="Inbox boxes" className="flex flex-wrap gap-1">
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
            <Link
              to="/inbox"
              search={{ ...search, box: value, cursor: undefined }}
              aria-current={value === box ? "page" : undefined}
            >
              {label}
            </Link>
          </Button>
        ))}
      </nav>
      <form
        key={JSON.stringify([q, about])}
        className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1 sm:flex"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void navigate({
            to: "/inbox",
            search: {
              ...search,
              cursor: undefined,
              q: String(fields.get("q")).trim(),
              about: String(fields.get("about")).trim(),
            },
          });
        }}
      >
        <Input
          name="q"
          type="search"
          aria-label="Search questions"
          placeholder="Search questions"
          defaultValue={q}
          className="col-span-2 h-11 min-w-0 flex-1 rounded-pm-sm text-pm-dense sm:h-8"
        />
        <Input
          name="about"
          type="search"
          aria-label="About an item (item ID)"
          placeholder="About item ID"
          defaultValue={about}
          className="col-start-1 row-start-2 h-11 min-w-0 rounded-pm-sm text-pm-dense sm:h-8 sm:w-36"
        />
        <Button type="submit" variant="outline" size="sm" className="col-start-3 row-start-1 h-11 sm:h-8">
          Search
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={unread}
          className={cn("h-11 sm:h-8", unread && "tint [--c:var(--pm-state-open)]")}
          onClick={() =>
            void navigate({
              to: "/inbox",
              search: { ...search, cursor: undefined, unread: unread ? undefined : "true" },
            })
          }
        >
          Unread
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={seat}
          className={cn("h-11 sm:h-8", seat && "tint [--c:var(--pm-state-open)]")}
          onClick={() =>
            void navigate({
              to: "/inbox",
              search: { ...search, cursor: undefined, targetKind: seat ? undefined : "DriverSeat" },
            })
          }
        >
          Driver seat
        </Button>
      </form>
    </div>
  );
};

const ThreadRow = ({
  thread,
  selected,
  checked,
  leftBox,
  toggle,
  search,
}: {
  thread: Message;
  selected: boolean;
  checked: boolean;
  leftBox: boolean;
  toggle: () => void;
  search: Search;
}) => (
  <div
    role="group"
    aria-labelledby={`question-${thread.id}-line`}
    className={cn("min-w-0 border-b border-border px-2 lg:col-start-1", selected && "tint [--c:var(--pm-state-open)]")}
  >
    <div className="flex items-center gap-1">
      <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-9">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Select: ${firstLine(thread)}`}
          checked={checked}
          disabled={leftBox}
          onChange={toggle}
        />
      </label>
      <Link
        to="/inbox/$id"
        params={{ id: String(thread.id) }}
        search={search}
        aria-current={selected ? "true" : undefined}
        aria-controls={selected ? "inbox-thread-preview" : undefined}
        className="grid h-11 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded-pm-sm px-1 text-left hover:bg-muted sm:h-9"
      >
        <span className="w-2">{thread.unread && <Dot tone="accent" />}</span>
        <span className="min-w-0">
          <span id={`question-${thread.id}-line`} className="block truncate font-pm-label">
            {firstLine(thread)}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {leftBox ? "Left this box" : `${thread.sender} · ${thread.subject}`}
          </span>
        </span>
        <span className="text-right text-xs text-muted-foreground">
          <time className="block" dateTime={new Date(thread.createdAt).toISOString()}>
            {age(thread.createdAt, Date.now())}
          </time>
          {thread.unread && <span>{thread.answerId ? "New reply" : "Unread"}</span>}
          {thread.target?.kind === "DriverSeat" && <span>{thread.unread ? " · " : ""}Driver seat</span>}
        </span>
      </Link>
    </div>
    {(selected || (isOpen(thread) && thread.readerRole === "Target")) && (
      <div className="pl-9 has-[button]:pb-1.5">
        <ThreadActions message={thread} inline />
      </div>
    )}
  </div>
);

const noThreads: Message[] = [];

const InboxList = ({ filters, search, selected }: { filters: InboxFilters; search: Search; selected?: string }) => {
  const list = useQuery(inboxList(filters));
  const [checked, setChecked] = useState<number[]>([]);
  const rows = list.data?.threads ?? noThreads;
  const focused = rows.find(({ id }) => String(id) === selected);
  const [lastOpened, setLastOpened] = useState<Message>();
  if (focused && focused.id !== lastOpened?.id) setLastOpened(focused);
  if (!selected && lastOpened) setLastOpened(undefined);
  const questionId = Number(selected);
  const valid = selected !== undefined && /^\d+$/.test(selected) && Number.isSafeInteger(questionId) && questionId > 0;
  const opened = useQuery({ ...inboxThread(valid ? questionId : 0), enabled: false });
  // Keep the focused row's composer mounted if a live update moves the thread out of this box.
  const retained =
    !focused && lastOpened?.id === questionId && !opened.isError ? (opened.data?.message ?? lastOpened) : undefined;
  const display = retained ? [...rows, retained] : rows;
  const picked = rows.filter(({ id }) => checked.includes(id));
  const chosen = picked.length ? picked : focused ? [focused] : [];
  const ids = chosen.map(({ id }) => id);
  const closedCandidates = chosen.length > 0 && chosen.every((message) => !isOpen(message));
  const closedThreads = useQueries({
    queries: closedCandidates ? ids.map((id) => ({ ...inboxThread(id), enabled: id !== focused?.id })) : [],
  });
  const canDelete =
    closedCandidates && closedThreads.every((thread) => thread.isSuccess && isClosedThread(thread.data));
  const canArchive =
    chosen.length > 0 &&
    chosen.every(
      (message) => isParticipant(message) && (message.archived || message.readerRole !== "Target" || !isOpen(message)),
    );
  const archiveLabel = !canArchive
    ? undefined
    : filters.box === "archived"
      ? "Unarchive"
      : filters.box === "to-me"
        ? "Dismiss"
        : "Archive";

  const preview = (
    <section
      key={`preview-${selected ?? "none"}`}
      id="inbox-thread-preview"
      aria-label="Thread preview"
      className={cn(
        "min-w-0 self-start p-4 lg:sticky lg:top-0 lg:col-start-2 lg:row-[1/-1] lg:max-h-[65dvh] lg:overflow-y-auto lg:border-l lg:border-border",
        !selected && "hidden lg:block",
      )}
    >
      {selected && (
        <Button variant="ghost" size="sm" asChild className="mb-2 h-11 sm:h-8">
          <Link to="/inbox" search={search}>
            <ArrowLeftIcon /> Back to inbox
          </Link>
        </Button>
      )}
      {valid ? (
        <Thread id={questionId} row={focused ?? retained} />
      ) : selected ? (
        <p role="alert">This address has an invalid question ID.</p>
      ) : (
        <EmptyState headline="Select a question" hint="Its conversation will appear here." />
      )}
    </section>
  );
  return (
    <section aria-label="Questions" className="overflow-hidden rounded-pm-sm border border-border bg-card">
      <InboxToolbar search={search} box={filters.box} />
      <div className="px-2 has-[button]:border-b has-[button]:border-border has-[button]:py-1">
        <ThreadBatch
          ids={ids}
          archiveLabel={archiveLabel}
          canDelete={canDelete}
          onDone={(changed) => setChecked((previous) => previous.filter((id) => !changed.includes(id)))}
        />
      </div>
      <div className="max-h-[65dvh] overflow-auto">
        <div
          className="grid items-start lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)] lg:grid-rows-(--inbox-rows)"
          style={{ "--inbox-rows": `repeat(${Math.max(1, display.length)}, auto) auto 1fr` } as CSSProperties}
        >
          {list.isPending && (
            <div className="p-3 lg:col-start-1">
              <Loading />
            </div>
          )}
          {list.isError && (
            <div className="lg:col-start-1">
              <Problem error={list.error} />
            </div>
          )}
          {list.isSuccess && rows.length === 0 && (
            <p className="px-3 py-5 text-muted-foreground lg:col-start-1">No questions in this box.</p>
          )}
          {[
            ...display.flatMap((thread) => [
              <ThreadRow
                key={thread.id}
                thread={thread}
                selected={String(thread.id) === selected}
                search={search}
                leftBox={thread === retained}
                checked={checked.includes(thread.id)}
                toggle={() =>
                  setChecked((previous) =>
                    previous.includes(thread.id)
                      ? previous.filter((id) => id !== thread.id)
                      : previous.length < PM_COUNT_LIMIT
                        ? [...previous, thread.id]
                        : previous,
                  )
                }
              />,
              String(thread.id) === selected && preview,
            ]),
            !focused && !retained && preview,
          ]}
          {(filters.cursor || list.data?.nextCursor) && (
            <nav aria-label="Inbox pages" className="flex flex-wrap gap-2 p-2 lg:col-start-1">
              {filters.cursor && (
                <Button variant="ghost" size="sm" asChild>
                  <Link to="/inbox" search={{ ...search, cursor: undefined }}>
                    First page
                  </Link>
                </Button>
              )}
              {list.data?.nextCursor && (
                <Button variant="ghost" size="sm" asChild>
                  <Link to="/inbox" search={{ ...search, cursor: list.data.nextCursor }}>
                    Next page
                  </Link>
                </Button>
              )}
            </nav>
          )}
        </div>
      </div>
    </section>
  );
};

export const InboxPage = () => {
  const search = useSearch({ from: "/inbox" });
  const selected = useMatch({ from: "/inbox/$id", shouldThrow: false, select: (match) => match.params.id });
  const filters: InboxFilters = {
    box: boxes.find(({ value }) => value === one(search.box))?.value ?? "to-me",
    q: one(search.q).trim() || undefined,
    about: one(search.about).trim() || undefined,
    unread: one(search.unread) === "true" || undefined,
    targetKind: one(search.targetKind) === "DriverSeat" ? "DriverSeat" : undefined,
    cursor: one(search.cursor) || undefined,
  };
  return (
    <>
      <PageHeader title="Inbox" />
      <div className="text-pm-dense leading-pm-dense tracking-pm-dense">
        <InboxList key={JSON.stringify(filters)} filters={filters} search={search} selected={selected} />
      </div>
    </>
  );
};
