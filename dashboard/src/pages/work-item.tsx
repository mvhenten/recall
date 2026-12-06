import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { type ReactNode, type Ref, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { Eyebrow, Loading, Note, Problem } from "../components/parts";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { age, moment, plural } from "../format";
import { cardsQuery } from "./work";
import {
  canMoveTo,
  referenceBadge,
  rollupText,
  stallReasons,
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
        api.DELETE("/dashboard/api/v2/work/items/{itemId}/references/{referenceId}", {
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
        api.GET("/dashboard/api/v2/work/items/{itemId}/timeline", {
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
}: {
  editing: ItemEditing;
  editable: boolean;
  detail: Schemas["ItemDetail"];
  columns: WorkColumn[] | undefined;
  projectId: string;
  projects: ProjectsRead;
  titleOf: (id: string) => string | undefined;
}) => {
  const remove = useMutation({
    mutationFn: removeProjectItem,
    onSuccess: (_data, _variables, _result, { client }) => client.invalidateQueries({ queryKey: ["pm", "work-board"] }),
  });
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
          {project && <span>{project.name}</span>}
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
                    api.PUT("/dashboard/api/v2/work/items/{itemId}/column", {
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
            <AssignItemButton item={item} />
          </dd>
        </div>
        {item.kind === "Epic" && (
          <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-2">
            <dt className="text-muted-foreground">Review date</dt>
            <dd>
              <InlineEdit
                editing={editing}
                field="review"
                label="Review date"
                value={new Date(item.reviewAt).toISOString().slice(0, 10)}
                display={<time dateTime={item.reviewAt}>{date.format(new Date(item.reviewAt))}</time>}
                editable={editable}
                type="date"
                save={(value) => patchItem(itemId, { kind: "Epic", itemVersion, reviewAt: `${value}T00:00:00.000Z` })}
              />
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
      <Section title="Projects">
        {memberships.length > 0 && (
          <ul className="grid gap-2">
            {memberships.map((membership) => (
              <li key={membership.projectId} className="grid gap-1">
                <div className="flex items-center gap-1 text-sm">
                  <MembershipChip membership={membership} titleOf={referenceTitle} />
                  {membership.kind === "Direct" && membership.state === "Open" && (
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
      {openQuestions > 0 && (
        <Section title="Questions">
          <p>{plural(openQuestions, "open question", "open questions")}</p>
        </Section>
      )}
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
  projectId: string;
  projects: ProjectsRead;
  columns: WorkColumn[] | undefined;
  titleOf: (id: string) => string | undefined;
  headingRef: Ref<HTMLHeadingElement>;
  close: () => void;
}) => {
  const item = useQuery({
    queryKey: ["pm", "item", itemId],
    queryFn: ({ signal }) =>
      settled(api.GET("/dashboard/api/v2/work/items/{itemId}", { params: { path: { itemId } }, signal })),
  });
  const detail = item.data;
  const [field, setField] = useState<ItemEditing["field"]>(null);
  const editing = { field, setField };
  const itemState = detail?.item.state.state;
  const state = itemState && states[itemState];
  const editable = itemState === "Open" || itemState === "Blocked";
  const title = detail?.item.title ?? titleOf(itemId) ?? (item.error ? "Item unavailable" : "Loading item…");

  return (
    <section id="work-item-panel" aria-labelledby="work-item-title" className="work-item-panel">
      <header className="shrink-0 border-b px-5 pt-3 sm:px-7">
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
          {detail && <ItemTransitions item={detail.item} editing={editing} />}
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
            />
          )}
        </div>
      </div>
    </section>
  );
};
