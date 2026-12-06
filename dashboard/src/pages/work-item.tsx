import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon, XIcon } from "lucide-react";
import { type ReactNode, type Ref, useLayoutEffect, useRef } from "react";
import { api, type Schemas, settled } from "../api";
import { Eyebrow, Loading, PageHeader, Problem } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { age, moment, plural } from "../format";
import { rollupText, stallReasons, type WorkColumn, WorkKind, WorkTag } from "./work-card";

const states = {
  Open: { label: "Open", color: "--pm-state-open" },
  Blocked: { label: "Blocked", color: "--pm-state-blocked" },
  DoneMet: { label: "Met", color: "--pm-state-met" },
  DoneDropped: { label: "Dropped", color: "--pm-state-dropped" },
};
const statements = { Task: "Definition of done", Story: "Outcome", Epic: "End condition" };
const referenceTypes = ["Implements", "Blocks", "Reviews", "Mentions"] as const;
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const linkClass = "text-link wrap-anywhere hover:underline underline-offset-2 max-sm:py-2";

const ItemLink = ({ id, children }: { id: string; children: ReactNode }) => (
  <Link to="/work/items/$id" params={{ id }} search resetScroll={false} className={linkClass}>
    {children}
  </Link>
);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="grid gap-2 border-t pt-4">
    <h2 className="font-pm-heading leading-pm-title tracking-pm-title">{title}</h2>
    {children}
  </section>
);

const SessionLink = ({ id, children }: { id: string; children: ReactNode }) => (
  <Link to="/sessions/$sessionId" params={{ sessionId: id }} className={linkClass}>
    {children}
  </Link>
);

const referenceState = (state: Schemas["TargetState"]): string => {
  switch (state.kind) {
    case "Unknown":
      return state.lastKnown ? `Unknown · last known ${referenceState(state.lastKnown)}` : "Unknown";
    case "Item":
      return states[state.state.state].label;
    case "Artifact":
      return `Version ${state.version} · ${plural(state.openComments, "open comment", "open comments")}`;
    case "File":
      return "File";
    case "Issue":
      return state.state === "NotPlanned" ? "Not planned" : state.state;
    case "PullRequest":
      return state.review === "None"
        ? state.state
        : `${state.state} · ${state.review === "ChangesRequested" ? "Changes requested" : "Approved"}`;
  }
};

const References = ({
  links,
  titleOf,
}: {
  links: Schemas["ReferenceView"][];
  titleOf: (id: string) => string | undefined;
}) => (
  <Section title="References">
    {referenceTypes.map((type) => {
      const group = links.filter(({ reference }) => reference.type === type);
      if (group.length === 0) return null;
      return (
        <div key={type} className="grid gap-1">
          <Eyebrow>{type}</Eyebrow>
          <ul className="grid gap-2">
            {group.map(({ reference, state }) => {
              const { target } = reference;
              const href = new URL(target.uri);
              const label =
                target.target === "Issue" || target.target === "PullRequest"
                  ? `${target.repository} #${target.number}`
                  : target.target === "Artifact"
                    ? target.name
                    : href.hostname + href.pathname;
              return (
                <li key={reference.referenceId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  {target.target === "Item" ? (
                    <ItemLink id={target.itemId}>{titleOf(target.itemId) ?? "Work item"}</ItemLink>
                  ) : (
                    <a href={target.uri} className={linkClass}>
                      {label}
                    </a>
                  )}
                  <Badge>{referenceState(state)}</Badge>
                  {"readAt" in state && state.readAt > 0 && (
                    <time className="text-xs text-muted-foreground" dateTime={new Date(state.readAt).toISOString()}>
                      Read {moment(state.readAt)} UTC
                    </time>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      );
    })}
  </Section>
);

const timelineText = (entry: Exclude<Schemas["TimelineEntry"], Schemas["NoteEntry"]>) => {
  switch (entry.entry) {
    case "Transition":
      return `${states[entry.from.state].label} → ${states[entry.to.state].label}${"reason" in entry.to ? ` · ${entry.to.reason}` : ""}`;
    case "Edit":
      return `Changed ${entry.field}`;
    case "Assignment":
      return entry.to.kind === "Owner" ? "Changed owner" : "Changed foreman";
    case "Bind":
      return entry.became === "Bound" ? "Bound session" : `Bound session as ${entry.became.toLowerCase()}`;
    case "Reference":
      return `${entry.change} reference · ${entry.reference.type}`;
  }
};

const Timeline = ({ itemId, sessionName }: { itemId: string; sessionName: (id: string) => string }) => {
  const timeline = useInfiniteQuery({
    queryKey: ["pm", "item", itemId, "timeline"],
    initialPageParam: "",
    getNextPageParam: (page: Schemas["TimelinePage"]) => page.nextCursor || undefined,
    queryFn: ({ pageParam, signal }): Promise<Schemas["TimelinePage"]> =>
      settled(
        api.GET("/dashboard/api/v2/work/items/{itemId}/timeline", {
          params: { path: { itemId }, query: { cursor: pageParam || undefined } },
          signal,
        }),
      ),
  });
  const entries = timeline.data?.pages.flatMap((page) => page.entries) ?? [];
  return (
    <Section title="Timeline">
      {timeline.isPending && (
        <p role="status" className="text-muted-foreground">
          Loading timeline…
        </p>
      )}
      {timeline.error && <Problem error={timeline.error} retry={() => void timeline.refetch()} />}
      {timeline.isSuccess && entries.length === 0 && <p className="text-muted-foreground">No notes yet.</p>}
      {entries.length > 0 && (
        <ol className="divide-y">
          {entries.map((entry) => {
            const note = entry.entry === "Note" ? entry.note : undefined;
            const at = entry.entry === "Note" ? entry.note.createdAt : entry.at;
            const seq = entry.entry === "Note" ? entry.note.seq : entry.seq;
            const actor = entry.entry === "Note" ? entry.note.author : entry.entry === "Bind" ? undefined : entry.actor;
            return (
              <li key={seq} className="grid gap-1.5 py-3 first:pt-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {entry.entry === "Bind" ? (
                    <SessionLink id={entry.sessionId}>{sessionName(entry.sessionId)}</SessionLink>
                  ) : actor?.kind === "Session" ? (
                    <SessionLink id={actor.sessionId}>{sessionName(actor.sessionId)}</SessionLink>
                  ) : (
                    <span className="font-pm-label">
                      {actor?.kind === "ChatAgent" ? actor.clientName : "You"}
                      {note?.asDriver && " (Driver)"}
                    </span>
                  )}
                  <Badge>{note?.kind ?? entry.entry}</Badge>
                  <time className="text-xs text-muted-foreground" dateTime={new Date(at).toISOString()}>
                    {moment(at)} UTC
                  </time>
                </div>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {entry.entry === "Note" ? entry.note.text : timelineText(entry)}
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {timeline.hasNextPage && (
        <Button
          size="sm"
          variant="outline"
          className="w-fit max-sm:h-11"
          disabled={timeline.isFetching}
          onClick={() => void timeline.fetchNextPage()}
        >
          {timeline.isFetchingNextPage ? "Loading…" : "Older entries"}
        </Button>
      )}
    </Section>
  );
};

const Children = ({
  item,
  rollup,
  columns,
}: {
  item: Schemas["StoryItem"] | Schemas["EpicItem"];
  rollup: Schemas["Rollup"];
  columns: WorkColumn[] | undefined;
}) => {
  const children = useInfiniteQuery({
    queryKey: ["pm", "item-children", item.itemId],
    initialPageParam: "",
    getNextPageParam: (page: Schemas["ItemPage"]) => page.nextCursor || undefined,
    queryFn: ({ pageParam, signal }): Promise<Schemas["ItemPage"]> =>
      settled(
        api.GET("/dashboard/api/v2/work/items", {
          params: { query: { parent: item.itemId, cursor: pageParam || undefined } },
          signal,
        }),
      ),
  });
  const cards = children.data?.pages.flatMap((page) => page.items) ?? [];
  if (children.isSuccess && cards.length === 0) return null;
  return (
    <Section title={item.kind === "Epic" ? "Stories" : "Tasks"}>
      <p className="text-sm text-muted-foreground">{rollupText(rollup)}</p>
      {children.isPending && (
        <p role="status" className="text-muted-foreground">
          Loading children…
        </p>
      )}
      {children.error && <Problem error={children.error} retry={() => void children.refetch()} />}
      {cards.length > 0 && (
        <ul className="divide-y">
          {cards.map(({ item: child, column, rollup, stall }) => (
            <li key={child.itemId}>
              <Link
                to="/work/items/$id"
                params={{ id: child.itemId }}
                search
                resetScroll={false}
                className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 py-2 hover:underline underline-offset-2"
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{child.title}</span>
                {stall.reason !== "None" && <WorkTag color="--pm-state-stalled">Stalled</WorkTag>}
                {child.state.state === "Blocked" && <WorkTag color="--pm-state-blocked">Blocked</WorkTag>}
                <span className="text-sm text-muted-foreground">
                  {child.kind === "Task"
                    ? columns?.find(({ columnId }) => columnId === column)?.name
                    : rollupText(rollup)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {children.hasNextPage && (
        <Button
          size="sm"
          variant="outline"
          className="w-fit max-sm:h-11"
          disabled={children.isFetching}
          onClick={() => void children.fetchNextPage()}
        >
          {children.isFetchingNextPage ? "Loading…" : "More children"}
        </Button>
      )}
    </Section>
  );
};

const ItemContent = ({
  detail,
  columns,
  projectId,
  titleOf,
}: {
  detail: Schemas["ItemDetail"];
  columns: WorkColumn[] | undefined;
  projectId: string;
  titleOf: (id: string) => string | undefined;
}) => {
  const { item, sessions, memberships, ancestors, links, waitingOn, openQuestions, rollup, stall } = detail;
  const statement =
    item.kind === "Task" ? item.definitionOfDone : item.kind === "Story" ? item.outcome : item.endCondition;
  const sessionId =
    item.kind === "Story"
      ? item.direction.kind === "None"
        ? undefined
        : item.direction.sessionId
      : item.owner.kind === "Owned" && item.owner.owner.kind === "Session"
        ? item.owner.owner.sessionId
        : undefined;
  const sessionName = (id: string) => sessions.find(({ sessionId }) => sessionId === id)?.label ?? "Session";
  const you = item.kind !== "Story" && item.owner.kind === "Owned" && item.owner.owner.kind === "You";
  const ownerLabel = item.kind === "Story" ? "Foreman" : "Owner";
  const column = columns?.find(({ columnId }) => columnId === detail.column);
  const project = memberships.find(({ projectId: id }) => id === projectId);
  const referenceTitle = (id: string) =>
    ancestors.find(({ itemId }) => itemId === id)?.title ??
    waitingOn.find(({ itemId }) => itemId === id)?.title ??
    titleOf(id);

  return (
    <>
      {(project || ancestors.length > 0) && (
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-baseline gap-2 text-sm text-muted-foreground">
          {project && (
            <>
              <Link to="/work" search replace resetScroll={false} className={linkClass}>
                {project.name}
              </Link>
              {memberships.length > 1 && (
                <details>
                  <summary className="cursor-pointer">+{plural(memberships.length - 1, "project", "projects")}</summary>
                  <ul className="grid gap-1 pt-1">
                    {memberships
                      .filter(({ projectId }) => projectId !== project.projectId)
                      .map((other) => (
                        <li key={other.projectId}>{other.name}</li>
                      ))}
                  </ul>
                </details>
              )}
            </>
          )}
          {ancestors.toReversed().map((ancestor, index) => (
            <span key={ancestor.itemId} className="flex min-w-0 items-baseline gap-2">
              {(index > 0 || project) && <span aria-hidden="true">/</span>}
              <ItemLink id={ancestor.itemId}>{ancestor.title}</ItemLink>
            </span>
          ))}
        </nav>
      )}
      <div className="grid gap-2">
        <p className="whitespace-pre-wrap wrap-anywhere">
          <span className="font-pm-label">{statements[item.kind]}.</span> {statement}
        </p>
        {"reason" in item.state && (
          <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
            {states[item.state.state].label} · {item.state.reason}
          </p>
        )}
        {stall.reason !== "None" && (
          <p className="text-sm text-muted-foreground">
            {stallReasons[stall.reason]} · {age(Date.parse(stall.since), Date.now())}
          </p>
        )}
        {waitingOn.length > 0 && (
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="text-muted-foreground">Waiting on</span>
            {waitingOn.map((target) => (
              <ItemLink key={target.itemId} id={target.itemId}>
                {target.title}
              </ItemLink>
            ))}
          </div>
        )}
        {detail.references.implements && (
          <p className="text-sm text-muted-foreground">
            {detail.references.implements.implemented} of {detail.references.implements.total} references implemented
          </p>
        )}
      </div>
      <dl className="grid gap-3 border-t pt-4 text-sm">
        {column && (
          <div className="flex flex-wrap items-baseline gap-x-4">
            <dt className="text-muted-foreground">Status</dt>
            <dd>{column.name}</dd>
          </div>
        )}
        <div className="flex flex-wrap items-baseline gap-x-4">
          <dt className="text-muted-foreground">{ownerLabel}</dt>
          <dd>
            {sessionId ? (
              <SessionLink id={sessionId}>{sessionName(sessionId)}</SessionLink>
            ) : you ? (
              "You"
            ) : (
              "Unassigned"
            )}
            {item.kind === "Story" && item.direction.kind === "Inactive" && " · Inactive"}
          </dd>
        </div>
        {item.kind === "Epic" && (
          <div className="flex flex-wrap items-baseline gap-x-4">
            <dt className="text-muted-foreground">Review date</dt>
            <dd>
              <time dateTime={item.reviewAt}>{date.format(new Date(item.reviewAt))}</time>
            </dd>
          </div>
        )}
      </dl>
      {sessions.length > 0 && (
        <Section title="Bound sessions">
          <ul className="grid gap-2">
            {sessions.map((session) => (
              <li key={session.sessionId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <SessionLink id={session.sessionId}>{session.label}</SessionLink>
                {session.host && <span className="text-sm text-muted-foreground wrap-anywhere">{session.host}</span>}
                <Badge tone={session.live ? "good" : "faint"}>{session.live ? "Live" : "Inactive"}</Badge>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {memberships.length > 0 && (
        <Section title="Projects">
          <ul className="flex flex-wrap gap-2">
            {memberships.map((membership) => (
              <li key={membership.projectId} className="rounded-pm-sm border px-3 py-1 text-sm">
                {membership.name}
                {membership.state === "Archived" && " · Archived"}
                {membership.kind === "Inherited" && (
                  <>
                    {" "}
                    · via{" "}
                    <ItemLink id={membership.ancestorItemId}>
                      {referenceTitle(membership.ancestorItemId) ?? "Ancestor"}
                    </ItemLink>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {links.length > 0 && <References links={links} titleOf={referenceTitle} />}
      {openQuestions > 0 && (
        <Section title="Questions">
          <p>{plural(openQuestions, "open question", "open questions")}</p>
        </Section>
      )}
      <div className="work-item-phone-start grid content-start gap-5">
        {item.kind !== "Task" && <Children item={item} rollup={rollup} columns={columns} />}
        <Timeline itemId={item.itemId} sessionName={sessionName} />
      </div>
    </>
  );
};

export const WorkItemPanel = ({
  itemId,
  projectId,
  columns,
  titleOf,
  headingRef,
  close,
}: {
  itemId: string;
  projectId: string;
  columns: WorkColumn[] | undefined;
  titleOf: (id: string) => string | undefined;
  headingRef: Ref<HTMLHeadingElement>;
  close: () => void;
}) => {
  const body = useRef<HTMLDivElement>(null);
  const touchStart = useRef<{ x: number; y: number }>(null);
  const item = useQuery({
    queryKey: ["pm", "item", itemId],
    queryFn: ({ signal }) =>
      settled(api.GET("/dashboard/api/v2/work/items/{itemId}", { params: { path: { itemId } }, signal })),
  });
  const detail = item.data;
  const loadedItemId = detail?.item.itemId;
  useLayoutEffect(() => {
    const scroll = body.current;
    if (!scroll) return;
    scroll.scrollTop = 0;
    if (loadedItemId !== itemId || !window.matchMedia("(width < 640px)").matches) return;
    const start = scroll.querySelector<HTMLElement>(".work-item-phone-start");
    if (start) scroll.scrollTop = start.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  }, [itemId, loadedItemId]);
  const state = detail && states[detail.item.state.state];

  return (
    <section
      id="work-item-panel"
      aria-labelledby="work-item-title"
      className="work-item-panel"
      onTouchStart={(event) => {
        const point = event.touches[0];
        touchStart.current =
          point &&
          ((event.target instanceof Element && event.target.closest("header")) || body.current?.scrollTop === 0)
            ? { x: point.clientX, y: point.clientY }
            : null;
      }}
      onTouchEnd={(event) => {
        const start = touchStart.current;
        touchStart.current = null;
        const point = event.changedTouches[0];
        if (
          start &&
          point &&
          point.clientY - start.y > 64 &&
          Math.abs(point.clientX - start.x) < 48 &&
          window.matchMedia("(width < 640px)").matches
        )
          close();
      }}
    >
      <header className="work-item-header shrink-0 border-b px-5 pt-3 sm:px-7">
        <div className="mb-1 flex items-start justify-between gap-2">
          <div className="flex flex-wrap gap-1.5 pt-2">
            {detail && state && (
              <>
                <WorkKind kind={detail.item.kind} />
                <WorkTag color={state.color}>{state.label}</WorkTag>
                {detail.stall.reason !== "None" && <WorkTag color="--pm-state-stalled">Stalled</WorkTag>}
                {detail.references.implements?.readyToClose && <WorkTag color="--pm-state-met">Ready to close</WorkTag>}
                {detail.needsAssignment && (
                  <WorkTag color="--pm-state-stalled">
                    {detail.item.kind === "Story" ? "Needs a foreman" : "Needs an owner"}
                  </WorkTag>
                )}
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="max-sm:size-11" aria-label="Item menu">
                  <EllipsisIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(window.location.href)}>
                  Copy link
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="icon-sm"
              className="max-sm:size-11"
              onClick={close}
              aria-label="Close item panel"
            >
              <XIcon />
            </Button>
          </div>
        </div>
        <PageHeader
          title={detail?.item.title ?? titleOf(itemId) ?? (item.error ? "Item unavailable" : "Loading item…")}
          headingRef={headingRef}
          headingId="work-item-title"
          className="mb-4"
        />
      </header>
      <div
        ref={body}
        className="work-item-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-7 sm:py-5"
      >
        <div className="grid gap-5 pb-2">
          {item.isPending && <Loading />}
          {item.error && <Problem error={item.error} retry={() => void item.refetch()} />}
          {detail && <ItemContent detail={detail} columns={columns} projectId={projectId} titleOf={titleOf} />}
        </div>
      </div>
    </section>
  );
};
