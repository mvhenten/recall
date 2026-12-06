import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useMatch, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { type ComponentProps, type CSSProperties, type FocusEventHandler, useEffect, useRef, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { one, type Search } from "../app";
import { EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import {
  firstLine,
  isOpen,
  isParticipant,
  ThreadActions,
  ThreadConversation,
  type ThreadIntent,
  ThreadOptions,
} from "../components/thread";
import { ThreadBatch } from "../components/thread-batch";
import { useTriageCommands, useTriageRows } from "../components/triage";
import { Badge, Dot } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { age } from "../format";
import { type InboxFilters, inboxList, inboxThread } from "../inbox-queries";
import { cn } from "../lib";

const boxes = [
  { value: "to-me", label: "To me" },
  { value: "from-me", label: "From me" },
  { value: "answered", label: "Answered" },
  { value: "archived", label: "Archived" },
] as const;

type Message = Schemas["InboxMessage"];

const Thread = ({
  id,
  active,
  rowOptions,
  intent,
}: {
  id: number;
  active: boolean;
  rowOptions: boolean;
  intent?: ThreadIntent;
}) => {
  const thread = useQuery(inboxThread(id));
  const participant = thread.data !== undefined && isParticipant(thread.data.message);
  const { mutate: markRead, error: receiptError } = useMutation({
    mutationFn: () => settled(api.POST("/dashboard/api/v2/inbox/{id}/read", { params: { path: { id } } })),
  });
  useEffect(() => {
    if (participant) markRead();
  }, [participant, markRead]);

  if (thread.isPending) return <Loading />;
  if (!thread.data) return <Problem error={thread.error} />;
  const { message } = thread.data;
  return (
    <article aria-labelledby="thread-subject" className="grid gap-3">
      {receiptError && <Problem error={receiptError} />}
      {thread.isError && <Problem error={thread.error} />}
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={message.withdrawnAt ? "faint" : message.answerId ? "good" : "accent"}>
            {message.withdrawnAt ? "Withdrawn" : message.answerId ? "Answered" : "Open"}
          </Badge>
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
      {participant ? (
        <ThreadActions message={message} active={active} rowOptions={rowOptions} intent={intent} />
      ) : (
        <p className="text-muted-foreground">Only the sender and target can post here.</p>
      )}
    </article>
  );
};

const InboxToolbar = ({ search, box }: { search: Search; box: InboxFilters["box"] }) => {
  const navigate = useNavigate({ from: "/inbox" });
  const q = one(search.q);
  const about = one(search.about);
  const unread = one(search.unread) === "true";
  const searchField = useRef<HTMLInputElement>(null);
  const itemField = useRef<HTMLInputElement>(null);
  const boxSearch = (box: string) => ({ ...search, box, cursor: undefined });
  const toggleUnread = () =>
    void navigate({ to: "/inbox", search: { ...search, cursor: undefined, unread: unread ? undefined : "true" } });
  useTriageCommands([
    ...boxes.map(({ value, label }) => ({
      label: `Filter: ${label}`,
      run: () => void navigate({ to: "/inbox", search: boxSearch(value) }),
    })),
    { label: unread ? "Filter: clear unread" : "Filter: unread", run: toggleUnread },
    { label: "Filter: about an item", run: () => itemField.current?.focus() },
    { label: "Search questions", keys: ["/"], run: () => searchField.current?.focus() },
  ]);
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
            <Link to="/inbox" search={boxSearch(value)} aria-current={value === box ? "page" : undefined}>
              {label}
            </Link>
          </Button>
        ))}
      </nav>
      <form
        key={JSON.stringify([q, about])}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 sm:flex"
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
          ref={searchField}
          name="q"
          type="search"
          aria-label="Search questions"
          placeholder="Search questions"
          defaultValue={q}
          className="h-11 min-w-0 flex-1 rounded-pm-sm text-pm-dense sm:h-8"
        />
        <Input
          ref={itemField}
          name="about"
          type="search"
          aria-label="About an item (item ID)"
          placeholder="About item ID"
          defaultValue={about}
          className="col-start-1 row-start-2 h-11 min-w-0 rounded-pm-sm text-pm-dense sm:h-8 sm:w-36"
        />
        <Button type="submit" variant="outline" size="sm" className="col-start-2 row-start-1 h-11 sm:h-8">
          Search
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={unread}
          className={cn("h-11 sm:h-8", unread && "tint [--c:var(--pm-state-open)]")}
          onClick={toggleUnread}
        >
          Unread
        </Button>
      </form>
    </div>
  );
};

const canAnswer = (message: Message) => isOpen(message) && message.readerRole === "Target";

const ThreadRow = ({
  thread,
  selected,
  focused,
  row,
  focus,
  onFocus,
  checked,
  toggle,
  search,
}: {
  thread: Message;
  selected: boolean;
  focused: boolean;
  row: ComponentProps<"a">;
  focus: () => void;
  onFocus: FocusEventHandler<HTMLElement>;
  checked: boolean;
  toggle: () => void;
  search: Search;
}) => (
  <article
    aria-labelledby={`question-${thread.id}-line`}
    onFocus={onFocus}
    className={cn(
      "min-w-0 border-b border-border px-2 lg:col-start-1",
      (selected || focused) && "tint [--c:var(--pm-state-open)]",
    )}
  >
    <div className="flex items-center gap-1">
      <label className="grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-9">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Select: ${firstLine(thread)}`}
          checked={checked}
          onChange={toggle}
        />
      </label>
      <Link
        {...row}
        onClick={focus}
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
            {thread.sender} · {thread.subject}
          </span>
        </span>
        <span className="text-right text-xs text-muted-foreground">
          <time className="block" dateTime={new Date(thread.createdAt).toISOString()}>
            {age(thread.createdAt, Date.now())}
          </time>
          {thread.unread && <span>{thread.answerId ? "New reply" : "Unread"}</span>}
        </span>
      </Link>
    </div>
    {canAnswer(thread) && <ThreadOptions message={thread} active={focused} onPick={focus} />}
  </article>
);

const noThreads: Message[] = [];

const InboxList = ({ filters, search, selected }: { filters: InboxFilters; search: Search; selected?: string }) => {
  const list = useQuery(inboxList(filters));
  const navigate = useNavigate();
  const [intent, setIntent] = useState<{ id: number; action: ThreadIntent }>();
  const rows = list.data?.threads ?? noThreads;
  const questionId = Number(selected);
  const triage = useTriageRows(
    rows.map(({ id }) => id),
    selected === undefined ? undefined : questionId,
  );
  const focused = rows.find(({ id }) => id === triage.focused);
  const opened = rows.find(({ id }) => id === questionId);
  const valid = selected !== undefined && /^\d+$/.test(selected) && Number.isSafeInteger(questionId) && questionId > 0;
  const picked = rows.filter(({ id }) => triage.checked.includes(id));
  const chosen = picked.length ? picked : focused ? [focused] : [];
  const ids = chosen.map(({ id }) => id);
  const canDelete = chosen.every((message) => !isOpen(message));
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

  const open = (id: number, key?: string) => {
    setIntent(key ? { id, action: { key, done: () => setIntent(undefined) } } : undefined);
    void navigate({ to: "/inbox/$id", params: { id: String(id) }, search });
  };
  const close = () => {
    setIntent(undefined);
    void navigate({ to: "/inbox", search });
  };
  useTriageCommands([
    ...(focused ? [{ label: "Open thread preview", keys: ["Enter", "o"], run: () => open(focused.id) }] : []),
    ...(focused && focused.id !== questionId && isParticipant(focused) && !focused.withdrawnAt
      ? [
          { label: "Reply", keys: ["r"], run: () => open(focused.id, "r") },
          ...(isOpen(focused) && focused.readerRole === "Sender"
            ? [{ label: "Withdraw", keys: ["w"], run: () => open(focused.id, "w") }]
            : []),
        ]
      : []),
    {
      label: "Close preview and clear selection",
      keys: ["Escape"],
      run: () => {
        triage.clear();
        if (selected) close();
      },
    },
  ]);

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
          <Link to="/inbox" search={search} onClick={() => setIntent(undefined)}>
            <ArrowLeftIcon /> Back to inbox
          </Link>
        </Button>
      )}
      {valid ? (
        <Thread
          id={questionId}
          active={triage.focused === questionId}
          rowOptions={opened !== undefined && canAnswer(opened)}
          intent={intent?.id === questionId ? intent.action : undefined}
        />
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
        <ThreadBatch ids={ids} archiveLabel={archiveLabel} canDelete={canDelete} onDone={triage.remove} />
      </div>
      <div className="max-h-[65dvh] overflow-auto">
        <div
          className="grid items-start lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)] lg:grid-rows-(--inbox-rows)"
          style={{ "--inbox-rows": `repeat(${Math.max(1, rows.length)}, auto) auto 1fr` } as CSSProperties}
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
            ...rows.flatMap((thread) => [
              <ThreadRow
                key={thread.id}
                thread={thread}
                selected={String(thread.id) === selected}
                search={search}
                focused={thread.id === triage.focused}
                row={triage.row(thread.id)}
                focus={() => triage.setPicked(thread.id)}
                onFocus={triage.onRowFocus(thread.id)}
                checked={triage.checked.includes(thread.id)}
                toggle={() => {
                  triage.setPicked(thread.id);
                  triage.select(thread.id);
                }}
              />,
              String(thread.id) === selected && preview,
            ]),
            !opened && preview,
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
