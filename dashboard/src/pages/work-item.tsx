import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, type Ref, type RefObject, useRef, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { ItemQuestions } from "../components/item-questions";
import { Eyebrow, Loading, Note, Problem } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { moment } from "../format";
import { cn } from "../lib";
import { itemQuery, itemRoute, useBoardProject } from "../work-queries";
import { questionLink, stuckReasons } from "./stuck-reasons";
import { cardsQuery } from "./work";
import {
  canMoveTo,
  referenceBadge,
  rollupText,
  StuckTags,
  states,
  type WorkColumn,
  WorkKind,
  WorkTag,
} from "./work-card";
import { AskItemButton, AssignItemButton } from "./work-item-actions";
import { InlineEdit, type ItemEditing, ItemNote, ItemTransitions, patchItem } from "./work-item-edits";
import { AddToProjectButton, MembershipChip, type ProjectsRead, removeProjectItem } from "./work-membership";
import { ReferencePicker, referenceTypes } from "./work-reference-picker";

const statements = { Task: "Definition of done", Story: "Outcome", Epic: "End condition" };
const linkClass = "text-link wrap-anywhere hover:underline underline-offset-2 max-sm:py-2";

const ItemLink = ({ id, children }: { id: string; children: ReactNode }) => {
  const projectId = useBoardProject();
  return (
    <Link {...itemRoute(projectId, id)} search resetScroll={false} className={linkClass}>
      {children}
    </Link>
  );
};

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="grid gap-2 border-t pt-4">
    <h2 className="font-pm-heading leading-pm-title tracking-pm-title">{title}</h2>
    {children}
  </section>
);

const StuckSection = ({
  detail,
  assign,
  unblock,
}: {
  detail: Schemas["ItemDetail"];
  assign: RefObject<HTMLButtonElement | null>;
  unblock: RefObject<HTMLButtonElement | null>;
}) => {
  const projectId = useBoardProject();
  const { why, onYou } = stuckReasons(detail, Date.now());
  if (why.length === 0 && onYou.length === 0) return null;
  const { item, waitingOn, blockedBy } = detail;
  const more = blockedBy.count - waitingOn.length;
  const role = item.kind === "Story" ? "Foreman" : "Owner";
  return (
    <section
      aria-labelledby={why.length > 0 ? "why-title" : undefined}
      aria-label={why.length === 0 ? "On you" : undefined}
      className="grid gap-4 rounded-pm-sm border border-border bg-card p-4 shadow-soft sm:p-5"
    >
      {why.length > 0 && (
        <div className="grid gap-3">
          <h2 id="why-title" className="font-pm-heading leading-pm-title tracking-pm-title">
            Why it's stuck
          </h2>
          <ul className="grid gap-3.5">
            {why.map((reason) => (
              <li
                key={reason.kind}
                className="work-why gap-y-1"
                style={{ "--work-color": `var(${reason.color})` } as CSSProperties}
              >
                <span className="wrap-anywhere font-pm-label">{reason.why}</span>
                <span className="text-sm text-muted-foreground">{reason.clears}</span>
                {reason.questionId !== undefined && (
                  <Link
                    {...questionLink(projectId, item.itemId, reason.questionId)}
                    className={cn(linkClass, "w-fit text-sm")}
                  >
                    Open the question
                  </Link>
                )}
                {reason.kind === "dependency" && (
                  <ul aria-label="Blocking items" className="mt-1 grid gap-1 text-sm">
                    {waitingOn.map((blocker) => (
                      <li key={blocker.itemId} className="flex flex-wrap items-baseline gap-x-2">
                        <ItemLink id={blocker.itemId}>{blocker.title}</ItemLink>
                        <span className="text-xs text-muted-foreground">{blocker.kind}</span>
                      </li>
                    ))}
                    {more > 0 && <li className="text-muted-foreground">and {more} more</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {onYou.length > 0 && (
        <div className={cn("grid gap-2", why.length > 0 && "border-t pt-3")}>
          <Eyebrow>On you</Eyebrow>
          <ul className="grid gap-1.5 text-sm">
            {onYou.map((step) => (
              <li key={step.kind}>
                {step.kind === "answer" ? (
                  <Link {...questionLink(projectId, item.itemId, step.question.questionId)} className={linkClass}>
                    Answer: {step.question.text}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={cn(linkClass, "cursor-pointer text-left")}
                    onClick={() => {
                      const button = (step.kind === "assign" ? assign : unblock).current;
                      button?.scrollIntoView({ block: "center" });
                      button?.focus({ preventScroll: true });
                    }}
                  >
                    {step.text} {step.kind === "assign" ? `(Assign, in the ${role} row)` : "(Unblock, at the top)"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

const SessionLink = ({ id, children }: { id: string; children: ReactNode }) => (
  <Link to="/sessions/$sessionId" params={{ sessionId: id }} className={linkClass}>
    {children}
  </Link>
);

const References = ({
  itemId,
  links,
  titleOf,
}: {
  itemId: string;
  links: Schemas["ReferenceView"][];
  titleOf: (id: string) => string | undefined;
}) => {
  const remove = useMutation({
    mutationFn: (referenceId: string) =>
      settled(
        api.DELETE("/api/v2/work/items/{itemId}/references/{referenceId}", {
          params: { path: { itemId, referenceId } },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
  return (
    <Section title="References">
      {referenceTypes.map((type) => {
        const group = links.filter(({ reference }) => reference.type === type);
        if (group.length === 0) return null;
        return (
          <div key={type} className="grid gap-1">
            <Eyebrow>{type}</Eyebrow>
            <ul className="grid gap-2">
              {group.map((view) => {
                const { reference } = view;
                const { target } = reference;
                const href = new URL(target.uri);
                const label =
                  target.target === "Item"
                    ? (titleOf(target.itemId) ?? "Work item")
                    : target.target === "Artifact"
                      ? target.name
                      : href.hostname + href.pathname;
                const badge = referenceBadge(view);
                return (
                  <li key={reference.referenceId} className="grid gap-1">
                    <div className="flex items-start gap-2">
                      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1 sm:py-1">
                        {target.target === "Item" ? (
                          <ItemLink id={target.itemId}>{label}</ItemLink>
                        ) : (
                          <a href={target.uri} className={linkClass}>
                            {label}
                          </a>
                        )}
                        {badge && <Badge>{badge}</Badge>}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="max-sm:h-11"
                        aria-label={`Remove ${label}`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(reference.referenceId)}
                      >
                        {remove.isPending && remove.variables === reference.referenceId ? "Removing…" : "Remove"}
                      </Button>
                    </div>
                    {remove.error && remove.variables === reference.referenceId && (
                      <div role="alert">
                        <Note tone="bad">{remove.error.message}</Note>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <ReferencePicker itemId={itemId} />
    </Section>
  );
};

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

const Timeline = ({
  itemId,
  sessionName,
  composer,
}: {
  itemId: string;
  sessionName: (id: string) => string;
  composer: ReactNode;
}) => {
  const timeline = useInfiniteQuery({
    queryKey: ["pm", "item", itemId, "timeline"],
    initialPageParam: "",
    getNextPageParam: (page: Schemas["TimelinePage"]) => page.nextCursor || undefined,
    queryFn: ({ pageParam, signal }): Promise<Schemas["TimelinePage"]> =>
      settled(
        api.GET("/api/v2/work/items/{itemId}/timeline", {
          params: { path: { itemId }, query: { cursor: pageParam || undefined } },
          signal,
        }),
      ),
  });
  const entries = timeline.data?.pages.flatMap((page) => page.entries) ?? [];
  return (
    <Section title="Timeline">
      {composer}
      {timeline.isPending && (
        <p role="status" className="text-muted-foreground">
          Loading timeline…
        </p>
      )}
      {timeline.error && <Problem error={timeline.error} />}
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
                    <span className="font-pm-label">{actor?.kind === "ChatAgent" ? actor.clientName : "You"}</span>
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
  const projectId = useBoardProject();
  const children = useQuery(cardsQuery(item.kind === "Epic" ? "Story" : "Task", { parent: item.itemId }));
  const cards = children.data ?? [];
  if (children.isSuccess && cards.length === 0) return null;
  return (
    <Section title={item.kind === "Epic" ? "Stories" : "Tasks"}>
      <p className="text-sm text-muted-foreground">{rollupText(rollup)}</p>
      {children.isPending && (
        <p role="status" className="text-muted-foreground">
          Loading children…
        </p>
      )}
      {children.error && <Problem error={children.error} />}
      {cards.length > 0 && (
        <ul className="divide-y">
          {cards.map((card) => {
            const { item: child, column, rollup } = card;
            return (
              <li key={child.itemId}>
                <Link
                  {...itemRoute(projectId, child.itemId)}
                  search
                  resetScroll={false}
                  className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 py-2 hover:underline underline-offset-2"
                >
                  <span className="min-w-0 flex-1 wrap-anywhere">{child.title}</span>
                  <StuckTags card={card} />
                  <span className="text-sm text-muted-foreground">
                    {child.kind === "Task"
                      ? columns?.find(({ columnId }) => columnId === column)?.name
                      : rollupText(rollup)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
};

const ItemContent = ({
  detail,
  columns,
  projectId,
  projects,
  titleOf,
  editing,
  editable,
  unblock,
}: {
  editing: ItemEditing;
  editable: boolean;
  detail: Schemas["ItemDetail"];
  columns: WorkColumn[] | undefined;
  projectId: string | undefined;
  projects: ProjectsRead;
  titleOf: (id: string) => string | undefined;
  unblock: RefObject<HTMLButtonElement | null>;
}) => {
  const assign = useRef<HTMLButtonElement>(null);
  const remove = useMutation({
    mutationFn: removeProjectItem,
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
  const { item, sessions, memberships, ancestors, links, waitingOn, openQuestions, questions, rollup } = detail;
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
  const sessionName = (id: string) => sessions.find(({ sessionId }) => sessionId === id)?.label ?? id;
  const you = item.kind !== "Story" && item.owner.kind === "Owned" && item.owner.owner.kind === "You";
  const ownerLabel = item.kind === "Story" ? "Foreman" : "Owner";
  const column = columns?.find(({ columnId }) => columnId === detail.column);
  const targets = columns?.filter((target) => canMoveTo(detail, target)) ?? [];
  const { itemId, itemVersion } = item;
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
            <Link to="/projects/$projectId" params={{ projectId: project.projectId }} search className={linkClass}>
              {project.name}
            </Link>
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
        <div className="grid gap-1">
          <span className="font-pm-label">{statements[item.kind]}</span>
          <InlineEdit
            editing={editing}
            field="statement"
            label={statements[item.kind]}
            value={statement}
            display={<span className="whitespace-pre-wrap">{statement}</span>}
            editable={editable}
            type="textarea"
            maxLength={4000}
            save={(value) =>
              patchItem(
                itemId,
                item.kind === "Task"
                  ? { kind: item.kind, itemVersion, definitionOfDone: value }
                  : item.kind === "Story"
                    ? { kind: item.kind, itemVersion, outcome: value }
                    : { kind: item.kind, itemVersion, endCondition: value },
              )
            }
          />
        </div>
        {item.state.state === "DoneDropped" && (
          <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
            {states[item.state.state].label} · {item.state.reason}
          </p>
        )}
        {detail.references.implements && (
          <p className="text-sm text-muted-foreground">
            {detail.references.implements.implemented} of {detail.references.implements.total} references implemented
          </p>
        )}
      </div>
      <StuckSection detail={detail} assign={assign} unblock={unblock} />
      <dl className="grid gap-3 border-t pt-4 text-sm">
        {column && (
          <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-2">
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <InlineEdit
                editing={editing}
                field="status"
                label="Status"
                value={detail.column}
                display={column.name}
                editable={targets.length > 0}
                options={[column, ...targets].map(({ columnId, name }) => ({ value: columnId, label: name }))}
                save={(columnId) =>
                  settled(
                    api.PUT("/api/v2/work/items/{itemId}/column", {
                      params: { path: { itemId } },
                      body: { columnId, itemVersion },
                    }),
                  )
                }
              />
            </dd>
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
            <AssignItemButton item={item} buttonRef={assign} />
          </dd>
        </div>
      </dl>
      <ItemQuestions itemId={itemId} questions={questions} openCount={openQuestions} sessionName={sessionName} />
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
      <Section title="Projects">
        {memberships.length > 0 && (
          <ul className="grid gap-2">
            {memberships.map((membership) => (
              <li key={membership.projectId} className="grid gap-1">
                <div className="flex items-center gap-1 text-sm">
                  <MembershipChip membership={membership} titleOf={referenceTitle} />
                  {membership.kind === "Direct" && membership.state !== "Archived" && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 max-sm:size-11"
                      aria-label={`Remove from ${membership.name}`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate({ itemId: item.itemId, projectId: membership.projectId })}
                    >
                      <XIcon />
                    </Button>
                  )}
                </div>
                {remove.variables?.projectId === membership.projectId && remove.error && (
                  <div role="alert">
                    <Note tone="bad">{remove.error.message}</Note>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <AddToProjectButton card={detail} projects={projects} titleOf={referenceTitle} />
      </Section>
      <References itemId={item.itemId} links={links} titleOf={referenceTitle} />
      {item.kind !== "Task" && <Children item={item} rollup={rollup} columns={columns} />}
      <Timeline itemId={itemId} sessionName={sessionName} composer={<ItemNote item={item} ownsItem={you} />} />
    </>
  );
};

export const WorkItemPanel = ({
  itemId,
  projectId,
  projects,
  columns,
  titleOf,
  headingRef,
  close,
}: {
  itemId: string;
  projectId: string | undefined;
  projects: ProjectsRead;
  columns: WorkColumn[] | undefined;
  titleOf: (id: string) => string | undefined;
  headingRef: Ref<HTMLHeadingElement>;
  close: () => void;
}) => {
  const hash = useLocation({ select: ({ hash }) => hash });
  const selected = Number(/^question-([1-9]\d*)$/.exec(hash)?.[1]);
  const questionId = Number.isSafeInteger(selected) ? selected : undefined;
  const item = useQuery(itemQuery(itemId));
  const linked = useQuery({ ...itemQuery(itemId, questionId), enabled: questionId !== undefined });
  const linkedQuestion = linked.data?.questions.find((question) => question.questionId === questionId);
  let detail = item.data;
  if (detail && linkedQuestion && !detail.questions.some((question) => question.questionId === questionId)) {
    detail = { ...detail, questions: [...detail.questions, linkedQuestion] };
  }
  const [field, setField] = useState<ItemEditing["field"]>(null);
  const unblock = useRef<HTMLButtonElement>(null);
  const editing = { field, setField };
  const itemState = detail?.item.state.state;
  const state = itemState && states[itemState];
  const editable = itemState === "Open" || itemState === "Blocked";
  const title = detail?.item.title ?? titleOf(itemId) ?? (item.error ? "Item unavailable" : "Loading item…");

  return (
    <section
      id="work-item-panel"
      aria-labelledby="work-item-title"
      className="work-item-panel max-sm:bottom-[calc(3.5rem+env(safe-area-inset-bottom))]! max-sm:max-h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]"
    >
      <header className="shrink-0 border-b px-5 pt-3 sm:px-7">
        <div className="mb-1 flex items-start justify-between gap-2">
          <div className="flex flex-wrap gap-1.5 pt-2">
            {detail && state && (
              <>
                <WorkKind kind={detail.item.kind} />
                {itemState !== "Blocked" && <WorkTag color={state.color}>{state.label}</WorkTag>}
                <StuckTags card={detail} />
                {detail.references.implements?.readyToClose && <WorkTag color="--pm-state-met">Ready to close</WorkTag>}
              </>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 max-sm:size-11"
            onClick={close}
            aria-label="Close item panel"
          >
            <XIcon />
          </Button>
        </div>
        <div className="grid gap-2 pb-3">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
            <div className="min-w-0 flex-1">
              <InlineEdit
                headingRef={headingRef}
                editing={editing}
                field="title"
                label="Title"
                value={title}
                display={title}
                editable={editable}
                maxLength={200}
                save={
                  detail &&
                  ((title) =>
                    patchItem(itemId, { kind: detail.item.kind, itemVersion: detail.item.itemVersion, title }))
                }
              />
            </div>
            {detail && <AskItemButton item={detail.item} />}
          </div>
          {detail && <ItemTransitions item={detail.item} editing={editing} unblockRef={unblock} />}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-7 sm:py-5">
        <div className="grid gap-5 pb-2">
          {item.isPending && <Loading />}
          {item.error && <Problem error={item.error} />}
          {detail && (
            <ItemContent
              detail={detail}
              columns={columns}
              projectId={projectId}
              projects={projects}
              titleOf={titleOf}
              editing={editing}
              editable={editable}
              unblock={unblock}
            />
          )}
        </div>
      </div>
    </section>
  );
};
