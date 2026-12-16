import { type QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Choice } from "@/components/app/choice";
import { Composer } from "@/components/app/composer";
import { ItemQuestions } from "@/components/app/item-questions";
import { PanelSection } from "@/components/app/panel-section";
import { Facts, Loading, Problem, Tag } from "@/components/app/parts";
import { SaveField } from "@/components/app/save-field";
import {
  canMoveTo,
  ItemLink,
  KindTag,
  referenceBadge,
  rollupText,
  STATES,
  StuckTags,
  stateLabel,
  type WorkColumn,
} from "@/components/app/work-parts";
import { RightPanel } from "@/components/shell/right-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type Schemas, settled, useSignedOut } from "@/lib/api.ts";
import { moment } from "@/lib/format.ts";
import { MAX_QUESTION_TEXT_BYTES } from "@/lib/limits.ts";
import { questionLinkHash, stuckReasons } from "@/lib/stuck-reasons.ts";
import { cardsQuery, itemQuery, projectsQuery, sessionList } from "@/queries.ts";

const STATEMENTS = { Task: "Definition of done", Story: "Outcome", Epic: "End condition" } as const;
const REFERENCE_TYPES = ["Implements", "Blocks", "Reviews", "Mentions"] as const;
const URL_KINDS = ["Issue", "PullRequest", "Doc", "File"] as const;
const linkClass = "text-link wrap-anywhere hover:underline underline-offset-2";

const changed = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: ["pm"] });

const patchItem = (itemId: string, patch: Schemas["ItemPatch"]) =>
  settled(api.PATCH("/api/v2/work/items/{itemId}", { params: { path: { itemId } }, body: patch }));

const Failure = ({ error }: { error: Error | null }) => (error ? <Problem error={error} what="That change" /> : null);

function SessionLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link to="/sessions/$sessionId" params={{ sessionId: id }} className={linkClass}>
      {children}
    </Link>
  );
}

function StuckSection({ detail, projectId }: { detail: Schemas["ItemDetail"]; projectId: string | undefined }) {
  const { why, onYou } = stuckReasons(detail, Date.now());
  if (why.length === 0 && onYou.length === 0) return null;
  const { item, waitingOn, blockedBy } = detail;
  const more = blockedBy.count - waitingOn.length;
  return (
    <section aria-label="Why it is stuck" className="grid gap-3 rounded-lg bg-muted/50 p-4">
      {why.length > 0 && (
        <>
          <h3 className="font-label">Why it is stuck</h3>
          <ul className="grid gap-3">
            {why.map((reason) => (
              <li
                key={reason.kind}
                className="grid gap-1 border-l-2 pl-3"
                style={{ borderColor: `var(${reason.color})` }}
              >
                <span className="font-label wrap-anywhere">{reason.why}</span>
                <span className="text-sm text-muted-foreground">{reason.clears}</span>
                {reason.questionId !== undefined && (
                  <ItemLink
                    projectId={projectId}
                    id={item.itemId}
                    hash={questionLinkHash(reason.questionId)}
                    className={cn(linkClass, "w-fit text-sm")}
                  >
                    Open the question
                  </ItemLink>
                )}
                {reason.kind === "dependency" && (
                  <ul aria-label="Blocking items" className="mt-1 grid gap-1 text-sm">
                    {waitingOn.map((blocker) => (
                      <li key={blocker.itemId} className="flex flex-wrap items-baseline gap-x-2">
                        <ItemLink projectId={projectId} id={blocker.itemId} className={linkClass}>
                          {blocker.title}
                        </ItemLink>
                        <span className="text-xs text-muted-foreground">{blocker.kind}</span>
                      </li>
                    ))}
                    {more > 0 && <li className="text-muted-foreground">and {more} more</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {onYou.length > 0 && (
        <div className="grid gap-1.5">
          <h3 className="text-xs tracking-label text-faint uppercase">On you</h3>
          <ul className="grid gap-1 text-sm">
            {onYou.map((step) => (
              <li key={step.kind}>
                {step.kind === "answer" ? (
                  <ItemLink
                    projectId={projectId}
                    id={item.itemId}
                    hash={questionLinkHash(step.question.questionId)}
                    className={linkClass}
                  >
                    Answer: {step.question.text}
                  </ItemLink>
                ) : (
                  <span>{step.text}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ReasonAction({
  action,
  to,
  send,
  busy,
}: {
  action: "Block" | "Drop";
  to: "Blocked" | "DoneDropped";
  send: (transition: Schemas["ItemTransition"]) => Promise<Schemas["Item"]>;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const write = useMutation({
    mutationFn: (reason: string) => send({ to, reason }),
    onSuccess: (_data, _variables, _result, { client }) => {
      setOpen(false);
      return changed(client);
    },
  });
  if (!open)
    return (
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(true)}>
        {action}
      </Button>
    );
  return (
    <form
      className="grid w-full gap-2 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
        if (!write.isPending && reason.trim()) write.mutate(reason);
      }}
    >
      <label className="grid gap-1.5 text-sm" htmlFor={`item-${to}-reason`}>
        Reason to {action.toLowerCase()} this item
        <Input id={`item-${to}-reason`} name="reason" required autoFocus maxLength={1000} readOnly={write.isPending} />
      </label>
      <Failure error={write.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={write.isPending}>
          {action}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Transitions({ item }: { item: Schemas["Item"] }) {
  const signedOut = useSignedOut();
  const send = (transition: Schemas["ItemTransition"]) =>
    settled(
      api.POST("/api/v2/work/items/{itemId}/transitions", {
        params: { path: { itemId: item.itemId } },
        body: transition,
      }),
    );
  const write = useMutation({
    mutationFn: send,
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  const state = item.state.state;
  const busy = signedOut || write.isPending;
  const live = state === "Open" || state === "Blocked";
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-1">
        {state === "Open" && <ReasonAction action="Block" to="Blocked" busy={busy} send={send} />}
        {live && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => write.mutate({ to: state === "Open" ? "DoneMet" : "Open" })}
          >
            {state === "Open" ? "Meet" : "Unblock"}
          </Button>
        )}
        {live && <ReasonAction action="Drop" to="DoneDropped" busy={busy} send={send} />}
      </div>
      <Failure error={write.error} />
    </div>
  );
}

const sessionOptions = (sessions: Schemas["SessionList"]["sessions"]) =>
  sessions.map((session) => ({
    value: `session:${session.sessionId}`,
    label: `${session.label || session.sessionId} · ${session.hostLabel}`,
  }));

function AskForm({ item, close }: { item: Schemas["Item"]; close: () => void }) {
  const signedOut = useSignedOut();
  const sessions = useQuery(sessionList);
  const [picked, setPicked] = useState("you");
  const write = useMutation({
    mutationFn: (body: Schemas["AskInput"]) =>
      settled(api.POST("/api/v2/work/items/{itemId}/questions", { params: { path: { itemId: item.itemId } }, body })),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  const sessionId = picked.startsWith("session:") ? picked.slice("session:".length) : undefined;
  const target: Schemas["AskInput"]["target"] | undefined = sessionId
    ? { kind: "Session", sessionId }
    : picked === "assignee"
      ? { kind: "ItemAssignee" }
      : picked === "you"
        ? { kind: "You" }
        : undefined;
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      {sessions.error && <Problem error={sessions.error} what="The sessions" retry={() => void sessions.refetch()} />}
      <Failure error={write.error} />
      <div className="grid gap-1.5 text-sm">
        <span>Ask</span>
        <Choice
          label="Ask"
          value={picked}
          disabled={write.isPending || signedOut}
          options={[
            { value: "you", label: "You" },
            { value: "assignee", label: "Item assignee" },
            ...sessionOptions(sessions.data?.sessions ?? []),
          ]}
          onChange={setPicked}
        />
      </div>
      <Composer
        label="Question"
        placeholder="Write your question…"
        limit={MAX_QUESTION_TEXT_BYTES}
        busy={write.isPending}
        disabled={!target}
        memory={`ask:${item.itemId}`}
        send={(text) => write.mutateAsync({ text, target }, { onSuccess: close })}
        submitLabel="Send question"
        actions={
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
        }
      />
    </div>
  );
}

function AssigneeEdit({ item }: { item: Schemas["Item"] }) {
  const sessions = useQuery(sessionList);
  const write = useMutation({
    mutationFn: (assignee: Schemas["Assignee"]) =>
      settled(
        api.PUT("/api/v2/work/items/{itemId}/assignment", {
          params: { path: { itemId: item.itemId } },
          body: { assignee },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  const current =
    item.assignee.kind === "Session" ? `session:${item.assignee.sessionId}` : item.assignee.kind === "You" ? "you" : "";
  const options = [{ value: "you", label: "You" }, ...sessionOptions(sessions.data?.sessions ?? [])];
  if (current.startsWith("session:") && !options.some((option) => option.value === current))
    options.push({ value: current, label: current.slice("session:".length) });
  return (
    <div className="grid gap-2">
      {sessions.error && <Problem error={sessions.error} what="The sessions" retry={() => void sessions.refetch()} />}
      <Failure error={write.error} />
      <Choice
        label="Assignee"
        placeholder="Choose an assignee"
        value={current}
        disabled={write.isPending}
        options={options}
        onChange={(value) =>
          write.mutate(
            value === "you" ? { kind: "You" } : { kind: "Session", sessionId: value.slice("session:".length) },
          )
        }
      />
    </div>
  );
}

function ReferenceForm({ itemId, close }: { itemId: string; close: () => void }) {
  const [type, setType] = useState<Schemas["ReferenceType"]>("Implements");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Schemas["ReferenceTargetMatch"]>();
  const [kind, setKind] = useState<Schemas["UrlPick"]["kind"]>("Issue");
  const [url, setUrl] = useState("");
  const q = search.trim();
  const matches = useQuery({
    queryKey: ["pm", "reference-targets", type, q],
    enabled: q !== "",
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/work/reference-targets", { params: { query: { q, type } }, signal })),
  });
  const add = useMutation({
    mutationFn: (target: Schemas["ReferencePick"]) =>
      settled(
        api.POST("/api/v2/work/items/{itemId}/references", { params: { path: { itemId } }, body: { type, target } }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  return (
    <form
      className="grid gap-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const target =
          picked?.kind === "Item"
            ? { kind: picked.kind, itemId: picked.itemId }
            : (picked ?? { kind, url: url.trim() });
        add.mutate(target, { onSuccess: close });
      }}
    >
      <Choice
        label="Type"
        value={type}
        options={REFERENCE_TYPES.map((value) => ({ value, label: value }))}
        onChange={(value) => {
          setType(value as Schemas["ReferenceType"]);
          setPicked(undefined);
        }}
      />
      <label className="grid gap-1 text-sm" htmlFor="reference-search">
        Search items and artifacts
        <Input
          id="reference-search"
          type="search"
          value={search}
          maxLength={2000}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            setPicked(undefined);
          }}
        />
      </label>
      {q !== "" && (
        <div className="max-h-40 overflow-y-auto">
          {matches.isPending && <p className="text-sm text-muted-foreground">Searching…</p>}
          {matches.error && <Problem error={matches.error} what="The search" />}
          {matches.data?.targets.length === 0 && <p className="text-sm text-muted-foreground">No matches.</p>}
          {matches.data && matches.data.targets.length > 0 && (
            <ul className="divide-y rounded-md border">
              {matches.data.targets.map((match) => {
                const isItem = match.kind === "Item";
                const id = isItem ? match.itemId : match.name;
                const selected =
                  picked?.kind === "Item" ? isItem && picked.itemId === id : !isItem && picked?.name === id;
                return (
                  <li key={`${match.kind}:${id}`}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      className="flex min-h-9 w-full items-center justify-between gap-2 px-3 py-1 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
                      onClick={() => {
                        setPicked(match);
                        setUrl("");
                      }}
                    >
                      <span className="wrap-anywhere">{isItem ? match.title : match.name}</span>
                      <Tag color="--fabric-faint">{match.kind}</Tag>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2">
        <Choice
          label="Link kind"
          value={kind}
          options={URL_KINDS.map((value) => ({ value, label: value === "PullRequest" ? "Pull request" : value }))}
          onChange={(value) => setKind(value as Schemas["UrlPick"]["kind"])}
        />
        <Input
          type="url"
          inputMode="url"
          placeholder="https://"
          aria-label="URL"
          value={url}
          onChange={(event) => {
            setUrl(event.currentTarget.value);
            setPicked(undefined);
          }}
        />
      </div>
      <Failure error={add.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={add.isPending || (!picked && !url.trim())}>
          Add reference
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function References({
  itemId,
  links,
  titleOf,
  projectId,
}: {
  itemId: string;
  links: Schemas["ReferenceView"][];
  titleOf: (id: string) => string | undefined;
  projectId: string | undefined;
}) {
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (referenceId: string) =>
      settled(
        api.DELETE("/api/v2/work/items/{itemId}/references/{referenceId}", {
          params: { path: { itemId, referenceId } },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  const labelOf = ({ reference: { target } }: Schemas["ReferenceView"]): string => {
    if (target.target === "Item") return titleOf(target.itemId) ?? "Work item";
    if (target.target === "Artifact") return target.name;
    const href = new URL(target.uri);
    return href.hostname + href.pathname;
  };
  const list = (editing: boolean): ReactNode =>
    links.length === 0 ? (
      <p className="text-sm text-muted-foreground">No references yet.</p>
    ) : (
      <div className="grid gap-3">
        {REFERENCE_TYPES.map((type) => {
          const group = links.filter(({ reference }) => reference.type === type);
          if (group.length === 0) return null;
          return (
            <div key={type} className="grid gap-1">
              <h4 className="text-xs tracking-label text-faint uppercase">{type}</h4>
              <ul className="grid gap-1.5">
                {group.map((view) => {
                  const { reference } = view;
                  const label = labelOf(view);
                  const badge = referenceBadge(view);
                  return (
                    <li key={reference.referenceId} className="flex items-start gap-2 text-sm">
                      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
                        {reference.target.target === "Item" ? (
                          <ItemLink projectId={projectId} id={reference.target.itemId} className={linkClass}>
                            {label}
                          </ItemLink>
                        ) : (
                          <a href={reference.target.uri} className={linkClass}>
                            {label}
                          </a>
                        )}
                        {badge && <Tag color="--fabric-faint">{badge}</Tag>}
                      </div>
                      {editing && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Remove ${label}`}
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(reference.referenceId)}
                        >
                          Remove
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    );
  return (
    <PanelSection
      title="References"
      description="What this item implements, blocks, reviews or mentions."
      view={list(false)}
      edit={
        <div className="grid gap-3">
          <Failure error={remove.error} />
          {list(true)}
          {adding ? (
            <ReferenceForm itemId={itemId} close={() => setAdding(false)} />
          ) : (
            <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => setAdding(true)}>
              <PlusIcon /> Add reference
            </Button>
          )}
        </div>
      }
    />
  );
}

function Memberships({
  detail,
  titleOf,
}: {
  detail: Schemas["ItemDetail"];
  titleOf: (id: string) => string | undefined;
}) {
  const [search, setSearch] = useState("");
  const open = useQuery(projectsQuery("Open"));
  const inactive = useQuery(projectsQuery("Inactive"));
  const { item, memberships } = detail;
  const add = useMutation({
    mutationFn: (projectId: string) =>
      settled(
        api.POST("/api/v2/work/projects/{projectId}/items", {
          params: { path: { projectId } },
          body: { itemIds: [item.itemId] },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  const remove = useMutation({
    mutationFn: (projectId: string) =>
      settled(
        api.DELETE("/api/v2/work/projects/{projectId}/items/{itemId}", {
          params: { path: { projectId, itemId: item.itemId } },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  const matches = [...(open.data?.projects ?? []), ...(inactive.data?.projects ?? [])].filter(({ project }) =>
    project.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const chip = (membership: Schemas["ProjectMembership"], editing: boolean): ReactNode => (
    <li key={membership.projectId} className="flex items-center gap-1 text-sm">
      <Link to="/projects/$projectId" params={{ projectId: membership.projectId }} className={linkClass}>
        {membership.name}
      </Link>
      {membership.kind === "Inherited" && (
        <span className="text-muted-foreground">via {titleOf(membership.ancestorItemId) ?? "an ancestor"}</span>
      )}
      {membership.state !== "Open" && <span className="text-muted-foreground">· {stateLabel(membership.state)}</span>}
      {editing && membership.kind === "Direct" && membership.state !== "Archived" && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove from ${membership.name}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate(membership.projectId)}
        >
          <XIcon />
        </Button>
      )}
    </li>
  );
  return (
    <PanelSection
      title="Projects"
      description="The working sets this item belongs to."
      view={
        memberships.length === 0 ? (
          <p className="text-sm text-muted-foreground">In no project.</p>
        ) : (
          <ul className="grid gap-1.5">{memberships.map((membership) => chip(membership, false))}</ul>
        )
      }
      edit={
        <div className="grid gap-3">
          <Failure error={add.error ?? remove.error} />
          {memberships.length > 0 && (
            <ul className="grid gap-1.5">{memberships.map((membership) => chip(membership, true))}</ul>
          )}
          <Input
            type="search"
            aria-label="Search projects"
            placeholder="Search projects to add it to"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          {(open.error ?? inactive.error) && <Problem error={open.error ?? inactive.error} what="The projects" />}
          <ul className="grid gap-1">
            {matches.map(({ project }) => {
              const held = memberships.some((member) => member.projectId === project.projectId);
              return (
                <li key={project.projectId} className="flex items-center justify-between gap-3 text-sm">
                  <span className="wrap-anywhere">{project.name}</span>
                  {held ? (
                    <span className="text-muted-foreground">In</span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Add to ${project.name}`}
                      disabled={add.isPending}
                      onClick={() => add.mutate(project.projectId)}
                    >
                      Add
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      }
    />
  );
}

const timelineText = (entry: Exclude<Schemas["TimelineEntry"], Schemas["NoteEntry"]>): string => {
  switch (entry.entry) {
    case "Transition":
      return `${STATES[entry.from.state].label} → ${STATES[entry.to.state].label}${"reason" in entry.to ? ` · ${entry.to.reason}` : ""}`;
    case "Edit":
      return `Changed ${entry.field}`;
    case "Assignment":
      return "Changed assignee";
    case "Bind":
      return entry.became === "Bound" ? "Bound session" : "Bound session as assignee";
    case "Reference":
      return `${entry.change} reference · ${entry.reference.type}`;
  }
};

function NoteComposer({ item }: { item: Schemas["Item"] }) {
  const [kind, setKind] = useState<Schemas["NoteKind"]>();
  const selected = kind ?? (item.assignee.kind === "You" ? "Choice" : "Supervisor");
  const write = useMutation({
    mutationFn: (text: string) =>
      settled(
        api.POST("/api/v2/work/items/{itemId}/notes", {
          params: { path: { itemId: item.itemId } },
          body: { kind: selected, text },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  return (
    <div className="grid gap-2">
      <Failure error={write.error} />
      <Composer
        memory={`item-note:${item.itemId}`}
        label="Note"
        placeholder="Write a note…"
        limit={20_000}
        busy={write.isPending}
        send={write.mutateAsync}
        submitLabel="Add note"
        actions={
          <Choice
            label="Note kind"
            value={selected}
            disabled={write.isPending}
            options={(["Supervisor", "Choice", "Decision"] as const).map((value) => ({ value, label: value }))}
            onChange={(value) => setKind(value as Schemas["NoteKind"])}
          />
        }
      />
    </div>
  );
}

function Timeline({ item, sessionName }: { item: Schemas["Item"]; sessionName: (id: string) => string }) {
  const timeline = useInfiniteQuery({
    queryKey: ["pm", "item", item.itemId, "timeline"],
    initialPageParam: "",
    getNextPageParam: (page: Schemas["TimelinePage"]) => page.nextCursor || undefined,
    queryFn: ({ pageParam, signal }): Promise<Schemas["TimelinePage"]> =>
      settled(
        api.GET("/api/v2/work/items/{itemId}/timeline", {
          params: { path: { itemId: item.itemId }, query: { cursor: pageParam || undefined } },
          signal,
        }),
      ),
  });
  const entries = timeline.data?.pages.flatMap((page) => page.entries) ?? [];
  return (
    <section aria-label="Timeline" className="grid min-w-0 gap-3 pt-4">
      <div>
        <h3 className="font-label">Timeline</h3>
        <p className="text-xs text-faint">Notes and every change, newest first.</p>
      </div>
      <NoteComposer item={item} />
      {timeline.isPending && <Loading rows={2} />}
      {timeline.error && <Problem error={timeline.error} what="The timeline" retry={() => void timeline.refetch()} />}
      {timeline.isSuccess && entries.length === 0 && <p className="text-sm text-muted-foreground">No notes yet.</p>}
      {entries.length > 0 && (
        <ol className="divide-y">
          {entries.map((entry) => {
            const note = entry.entry === "Note" ? entry.note : undefined;
            const at = entry.entry === "Note" ? entry.note.createdAt : entry.at;
            const seq = entry.entry === "Note" ? entry.note.seq : entry.seq;
            const actor = entry.entry === "Note" ? entry.note.author : entry.entry === "Bind" ? undefined : entry.actor;
            return (
              <li key={seq} className="grid gap-1.5 py-3 first:pt-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  {entry.entry === "Bind" ? (
                    <SessionLink id={entry.sessionId}>{sessionName(entry.sessionId)}</SessionLink>
                  ) : actor?.kind === "Session" ? (
                    <SessionLink id={actor.sessionId}>{sessionName(actor.sessionId)}</SessionLink>
                  ) : (
                    <span className="font-label">{actor?.kind === "ChatAgent" ? actor.clientName : "You"}</span>
                  )}
                  <Tag color="--fabric-faint">{note?.kind ?? entry.entry}</Tag>
                  <time className="text-xs text-muted-foreground" dateTime={new Date(at).toISOString()}>
                    {moment(at)} UTC
                  </time>
                </div>
                <p className="text-sm whitespace-pre-wrap wrap-anywhere">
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
          className="w-fit"
          disabled={timeline.isFetching}
          onClick={() => void timeline.fetchNextPage()}
        >
          {timeline.isFetchingNextPage ? "Loading…" : "Older entries"}
        </Button>
      )}
    </section>
  );
}

function Children({
  item,
  rollup,
  columns,
  projectId,
}: {
  item: Schemas["StoryItem"] | Schemas["EpicItem"];
  rollup: Schemas["Rollup"];
  columns: WorkColumn[] | undefined;
  projectId: string | undefined;
}) {
  const children = useQuery(cardsQuery(item.kind === "Epic" ? "Story" : "Task", { parent: item.itemId }));
  const cards = children.data ?? [];
  if (children.isSuccess && cards.length === 0) return null;
  return (
    <PanelSection
      title={item.kind === "Epic" ? "Stories" : "Tasks"}
      description={rollupText(rollup)}
      view={
        <>
          {children.isPending && <Loading rows={2} />}
          {children.error && (
            <Problem error={children.error} what="The children" retry={() => void children.refetch()} />
          )}
          {cards.length > 0 && (
            <ul className="divide-y">
              {cards.map((card) => (
                <li key={card.item.itemId}>
                  <ItemLink
                    projectId={projectId}
                    id={card.item.itemId}
                    className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm hover:underline"
                  >
                    <span className="min-w-0 flex-1 wrap-anywhere">{card.item.title}</span>
                    <StuckTags card={card} />
                    <span className="text-muted-foreground">
                      {card.item.kind === "Task"
                        ? columns?.find(({ columnId }) => columnId === card.column)?.name
                        : rollupText(card.rollup)}
                    </span>
                  </ItemLink>
                </li>
              ))}
            </ul>
          )}
        </>
      }
    />
  );
}

function ItemBody({
  detail,
  columns,
  projectId,
  titleOf,
}: {
  detail: Schemas["ItemDetail"];
  columns: WorkColumn[] | undefined;
  projectId: string | undefined;
  titleOf: (id: string) => string | undefined;
}) {
  const { item, sessions, ancestors, links, waitingOn, openQuestions, questions, rollup } = detail;
  const statement =
    item.kind === "Task" ? item.definitionOfDone : item.kind === "Story" ? item.outcome : item.endCondition;
  const sessionId = item.assignee.kind === "Session" ? item.assignee.sessionId : undefined;
  const sessionName = (id: string) => sessions.find((session) => session.sessionId === id)?.label ?? id;
  const column = columns?.find(({ columnId }) => columnId === detail.column);
  const targets = columns?.filter((target) => canMoveTo(detail, target)) ?? [];
  const editable = item.state.state === "Open" || item.state.state === "Blocked";
  const referenceTitle = (id: string) =>
    ancestors.find(({ itemId }) => itemId === id)?.title ??
    waitingOn.find(({ itemId }) => itemId === id)?.title ??
    titleOf(id);
  const { itemId, itemVersion } = item;
  const client = useQueryClient();
  const moveTo = useMutation({
    mutationFn: (columnId: string) =>
      settled(
        api.PUT("/api/v2/work/items/{itemId}/column", {
          params: { path: { itemId } },
          body: { columnId, itemVersion },
        }),
      ),
    onSuccess: (_data, _variables, _result, { client }) => changed(client),
  });
  return (
    <>
      {ancestors.length > 0 && (
        <nav aria-label="Parents" className="flex flex-wrap items-baseline gap-2 text-sm text-muted-foreground">
          {ancestors.toReversed().map((ancestor, index) => (
            <span key={ancestor.itemId} className="flex min-w-0 items-baseline gap-2">
              {index > 0 && <span aria-hidden="true">/</span>}
              <ItemLink projectId={projectId} id={ancestor.itemId} className={linkClass}>
                {ancestor.title}
              </ItemLink>
            </span>
          ))}
        </nav>
      )}
      <StuckSection detail={detail} projectId={projectId} />
      <PanelSection
        title="Statement"
        description={`${STATEMENTS[item.kind]}, and the title.`}
        view={
          <div className="grid gap-2">
            <p className="text-sm font-label wrap-anywhere">{item.title}</p>
            <p className="text-sm whitespace-pre-wrap wrap-anywhere">{statement}</p>
            {item.state.state === "DoneDropped" && (
              <p className="text-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                {STATES[item.state.state].label} · {item.state.reason}
              </p>
            )}
            {detail.references.implements && (
              <p className="text-sm text-muted-foreground">
                {detail.references.implements.implemented} of {detail.references.implements.total} references
                implemented
              </p>
            )}
          </div>
        }
        edit={
          editable ? (
            <div className="grid gap-3">
              <SaveField
                label="Title"
                value={item.title}
                required
                save={(title) => patchItem(itemId, { kind: item.kind, itemVersion, title }).then(() => changed(client))}
              />
              <SaveField
                label={STATEMENTS[item.kind]}
                value={statement}
                multiline
                required
                save={(value) =>
                  patchItem(
                    itemId,
                    item.kind === "Task"
                      ? { kind: item.kind, itemVersion, definitionOfDone: value }
                      : item.kind === "Story"
                        ? { kind: item.kind, itemVersion, outcome: value }
                        : { kind: item.kind, itemVersion, endCondition: value },
                  ).then(() => changed(client))
                }
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              A met or dropped item is final, so its text no longer changes.
            </p>
          )
        }
      />
      <PanelSection
        title="Questions"
        description="Questions asked on this item. Answer one by choosing an option."
        view={
          <ItemQuestions itemId={itemId} questions={questions} openCount={openQuestions} sessionName={sessionName} />
        }
      />
      <PanelSection
        title="Status"
        description="Where the item sits on the board, and who works on it."
        view={
          <div className="grid gap-3">
            <Facts
              items={[
                ...(column ? [{ name: "Column", value: column.name }] : []),
                {
                  name: "Assignee",
                  value: sessionId ? (
                    <SessionLink id={sessionId}>{sessionName(sessionId)}</SessionLink>
                  ) : item.assignee.kind === "You" ? (
                    "You"
                  ) : (
                    "Unassigned"
                  ),
                },
              ]}
            />
            {sessions.length > 0 && (
              <ul aria-label="Bound sessions" className="grid gap-1.5 text-sm">
                {sessions.map((session) => (
                  <li key={session.sessionId} className="flex flex-wrap items-baseline gap-x-2">
                    <SessionLink id={session.sessionId}>{session.label}</SessionLink>
                    {session.host && <span className="text-muted-foreground">{session.host}</span>}
                    <Tag color={session.live ? "--fabric-good" : "--fabric-faint"}>
                      {session.live ? "Live" : "Inactive"}
                    </Tag>
                  </li>
                ))}
              </ul>
            )}
          </div>
        }
        edit={
          <div className="grid gap-3">
            <Failure error={moveTo.error} />
            {column && (
              <div className="grid gap-1.5 text-sm">
                <span>Column</span>
                <Choice
                  label="Column"
                  value={detail.column}
                  disabled={targets.length === 0 || moveTo.isPending}
                  options={[column, ...targets].map(({ columnId, name }) => ({ value: columnId, label: name }))}
                  onChange={(columnId) => columnId !== detail.column && moveTo.mutate(columnId)}
                />
              </div>
            )}
            <div className="grid gap-1.5 text-sm">
              <span>Assignee</span>
              <AssigneeEdit item={item} />
            </div>
          </div>
        }
      />
      <Memberships detail={detail} titleOf={referenceTitle} />
      <References itemId={itemId} links={links} titleOf={referenceTitle} projectId={projectId} />
      {item.kind !== "Task" && <Children item={item} rollup={rollup} columns={columns} projectId={projectId} />}
      <Timeline item={item} sessionName={sessionName} />
    </>
  );
}

// The item in the right-hand panel: transitions and the why-stuck block, then read-only sections, each
// with its own Edit. No scrim dims the board behind it, and a click on another card shows that card.
export function ItemPanel({
  itemId,
  projectId,
  columns,
  titleOf,
  close,
}: {
  itemId: string;
  projectId: string | undefined;
  columns: WorkColumn[] | undefined;
  titleOf: (id: string) => string | undefined;
  close: () => void;
}) {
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
  const [asking, setAsking] = useState(false);
  const state = detail && STATES[detail.item.state.state];
  const title = detail?.item.title ?? titleOf(itemId) ?? (item.error ? "Item unavailable" : "Loading item…");
  return (
    <RightPanel title={title} onClose={close}>
      {detail && state && (
        <div className="flex flex-wrap items-center gap-1.5">
          <KindTag kind={detail.item.kind} />
          {detail.item.state.state !== "Blocked" && <Tag color={state.color}>{state.label}</Tag>}
          <StuckTags card={detail} />
          {detail.references.implements?.readyToClose && <Tag color="--state-met">Ready to close</Tag>}
        </div>
      )}
      {detail && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-start gap-2">
            <Transitions item={detail.item} />
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAsking(!asking)}>
              Ask
            </Button>
          </div>
          {asking && <AskForm item={detail.item} close={() => setAsking(false)} />}
        </div>
      )}
      {item.isPending && <Loading />}
      {item.error && <Problem error={item.error} what="The item" retry={() => void item.refetch()} />}
      {detail && (
        <ItemBody key={detail.item.itemId} detail={detail} columns={columns} projectId={projectId} titleOf={titleOf} />
      )}
    </RightPanel>
  );
}
