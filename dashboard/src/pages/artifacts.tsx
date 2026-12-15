import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { ExternalLinkIcon, LinkIcon, MailIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { type Column, DataTable } from "@/components/app/data-table";
import { ListSearch, SortPicker } from "@/components/app/list-controls";
import { Blank, FirstPage, Loading, NextPage, Note, Problem, Tag } from "@/components/app/parts";
import { TypedConfirm } from "@/components/app/typed-confirm";
import { PageHeader } from "@/components/shell/page-header";
import { RightPanel } from "@/components/shell/right-panel";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-value";
import { Input } from "@/components/ui/input";
import { ApiFailure, api, type Schemas, settled, useSignedOut } from "@/lib/api.ts";
import { revokeAllWord, revokeWord } from "@/lib/confirm.ts";
import { age, day, plural, sizeText } from "@/lib/format.ts";
import { one } from "@/lib/search-params.ts";
import { useMe } from "@/queries.ts";
import { ARTIFACT_SORTS, sortKey } from "../../../src/listing";

type ArtifactType = Schemas["ArtifactType"];
type Share = Schemas["ArtifactShare"];

const TYPES: ArtifactType[] = ["site", "document", "audio", "podcast"];

const TYPE_COLOR: Record<ArtifactType, string> = {
  site: "--artifact-site",
  document: "--artifact-document",
  audio: "--artifact-audio",
  podcast: "--artifact-podcast",
};

const emptyOf = (q: string, type: string): { title: string; hint: string } => {
  if (q !== "") return { title: "No artifact matches this search.", hint: "Clear the search to read every artifact." };
  if (type !== "") return { title: `No ${type} is published.`, hint: "Clear the filter to read every artifact." };
  return { title: "No artifact is published yet.", hint: "Publish one with recall publish." };
};

type Minted = { shareId: string; address: string; recipient: string | null; expiresAt: number };

// A share's address exists on the one answer that mints it: storage keeps a link's hash and nothing
// else. The panel shows it until the reader leaves, and says so.
function MintedAddress({ minted }: { minted: Minted }) {
  return (
    <div className="tint grid gap-3 rounded-lg p-4 [--c:var(--fabric-good)]">
      <p className="text-xs tracking-label uppercase">Copy it now</p>
      <p className="text-sm">
        {minted.recipient === null ? "Anyone with this link" : `${minted.recipient}, once signed in,`} can open it until{" "}
        {day(minted.expiresAt)}. This panel cannot show the link again.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded-md bg-card px-3 py-2 font-mono text-xs break-all text-foreground select-all">
          {minted.address}
        </code>
        <CopyButton value={minted.address} label="share link" withLabel />
      </div>
    </div>
  );
}

const who = (share: Share): string => (share.mode === "link" ? "Anyone with the link" : share.address);

type Asking =
  | { kind: "relink" }
  | { kind: "all" }
  | { kind: "revoke"; share: Share }
  | { kind: "uninvite"; address: string }
  | null;

// A link is created only where none is live, so a panel drawn before another tab minted one never
// retires it unasked; replacing one is a second, explicit step.
function Manage({ name, held, sharing }: { name: string; held: Schemas["ArtifactShares"]; sharing: boolean }) {
  const client = useQueryClient();
  const lapsed = useSignedOut();
  const [minted, setMinted] = useState<Minted | null>(null);
  const [email, setEmail] = useState("");
  const [asking, setAsking] = useState<Asking>(null);
  const refresh = (): Promise<void> => {
    setAsking(null);
    return client.invalidateQueries({ queryKey: ["shares", name] });
  };
  const share = useMutation({
    mutationFn: (body: Schemas["ArtifactShareCreate"]) =>
      settled(api.POST("/api/v2/artifacts/{name}/shares", { params: { path: { name } }, body })),
    onSuccess: (made) => {
      if ("share" in made) {
        setMinted({
          shareId: made.share.shareId,
          address: made.address,
          recipient: made.share.mode === "email" ? made.share.address : null,
          expiresAt: made.share.expiresAt,
        });
      }
      setEmail("");
      return refresh();
    },
    onError: (error, body) => {
      if (error instanceof ApiFailure && error.status === 409 && body.mode === "link") {
        setAsking({ kind: "relink" });
        return client.invalidateQueries({ queryKey: ["shares", name] });
      }
    },
  });
  const extend = useMutation({
    mutationFn: (target: Share) =>
      settled(
        api.PATCH("/api/v2/artifacts/{name}/shares/{shareId}", { params: { path: { name, shareId: target.shareId } } }),
      ),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (target: Share) =>
      settled(
        api.DELETE("/api/v2/artifacts/{name}/shares/{shareId}", {
          params: { path: { name, shareId: target.shareId } },
        }),
      ),
    onSuccess: (_, target) => {
      setMinted((now) => (now?.shareId === target.shareId ? null : now));
      return refresh();
    },
  });
  const revokeAll = useMutation({
    mutationFn: () =>
      settled(api.DELETE("/api/v2/artifacts/{name}/shares", { params: { path: { name }, query: { all: true } } })),
    onSuccess: () => {
      setMinted(null);
      return refresh();
    },
  });
  const uninvite = useMutation({
    mutationFn: (address: string) =>
      settled(
        api.DELETE("/api/v2/artifacts/{name}/shares", { params: { path: { name }, query: { invite: address } } }),
      ),
    onSuccess: refresh,
  });
  const failure = [share, extend, revoke, revokeAll, uninvite].find(
    (mutation) => mutation.error && !(mutation === share && asking?.kind === "relink"),
  )?.error;
  const link = held.shares.find((candidate) => candidate.mode === "link");
  const now = Date.now();
  const submitEmail = (event: FormEvent): void => {
    event.preventDefault();
    share.mutate({ mode: "email", address: email });
  };
  return (
    <div className="grid gap-5">
      {failure && <Problem error={failure} what="That change" />}
      {minted !== null && <MintedAddress minted={minted} />}
      {sharing && (
        <section className="grid gap-2" aria-label="Share by link">
          <h3 className="text-sm font-label">Share by link</h3>
          <p className="text-sm text-muted-foreground">Anyone holding the address opens it, with no sign-in.</p>
          {link === undefined ? (
            <Button
              className="justify-self-start"
              onClick={() => share.mutate({ mode: "link", replace: false })}
              disabled={lapsed || share.isPending}
            >
              <LinkIcon /> Create a link
            </Button>
          ) : asking?.kind === "relink" ? (
            <div className="grid gap-2">
              <Note tone="warn">A new link retires the one in use: whoever holds the old address loses it.</Note>
              <div className="flex gap-2">
                <Button
                  onClick={() => share.mutate({ mode: "link", replace: true })}
                  disabled={lapsed || share.isPending}
                >
                  Replace the link
                </Button>
                <Button variant="ghost" onClick={() => setAsking(null)}>
                  Keep it
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" className="justify-self-start" onClick={() => setAsking({ kind: "relink" })}>
              Make a new link
            </Button>
          )}
        </section>
      )}
      {sharing && (
        <form onSubmit={submitEmail} className="grid gap-2" aria-label="Share with an email">
          <h3 className="text-sm font-label">Share with an email</h3>
          <p className="text-sm text-muted-foreground">Only that address opens it, after a one-time PIN.</p>
          <div className="flex flex-wrap gap-2">
            <Input
              type="email"
              required
              className="min-w-0 flex-1"
              value={email}
              placeholder="name@example.com"
              aria-label="Email address"
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button type="submit" disabled={lapsed || share.isPending}>
              Share
            </Button>
          </div>
        </form>
      )}
      {!sharing && (
        <Note>
          This recall shares no artifacts: its deployment binds no share audience, so no link or email share can be
          made. Invites still work through the API, the CLI and the tools.
        </Note>
      )}
      <section className="grid gap-2" aria-label="Shares">
        <h3 className="text-sm font-label">Shares</h3>
        {held.shares.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {name} is not shared. A share opens it to someone outside this recall, for thirty days.
          </p>
        ) : (
          <ol>
            {held.shares.map((target) => (
              <li key={target.shareId} className="grid gap-2 border-b py-3 last:border-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {target.mode === "link" ? (
                    <LinkIcon className="size-4 text-muted-foreground" />
                  ) : (
                    <MailIcon className="size-4 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">{who(target)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => extend.mutate(target)}
                    disabled={lapsed || extend.isPending}
                  >
                    Extend
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setAsking({ kind: "revoke", share: target })}
                    disabled={lapsed}
                  >
                    Revoke
                  </Button>
                </div>
                <p className="text-xs text-faint">
                  until {day(target.expiresAt)} ·{" "}
                  {target.uses === 0
                    ? "never opened"
                    : `opened ${plural(target.uses, "time", "times")}, last ${age(target.lastUsedAt, now)} ago`}
                </p>
                {asking?.kind === "revoke" && asking.share.shareId === target.shareId && (
                  <TypedConfirm
                    word={revokeWord(target)}
                    action="Revoke the share"
                    disabled={lapsed || revoke.isPending}
                    onConfirm={() => revoke.mutate(target)}
                    onCancel={() => setAsking(null)}
                  />
                )}
              </li>
            ))}
          </ol>
        )}
        {held.shares.length > 0 &&
          (asking?.kind === "all" ? (
            <TypedConfirm
              word={revokeAllWord(held.shares.length)}
              action="Revoke every share"
              disabled={lapsed || revokeAll.isPending}
              onConfirm={() => revokeAll.mutate()}
              onCancel={() => setAsking(null)}
            />
          ) : (
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAsking({ kind: "all" })}>
              Revoke every share
            </Button>
          ))}
      </section>
      {held.invites.length > 0 && (
        <section className="grid gap-2" aria-label="Invited accounts">
          <h3 className="text-sm font-label">Invited accounts</h3>
          <p className="text-sm text-muted-foreground">They read and comment through the API, the CLI and the tools.</p>
          <ol>
            {held.invites.map((invite) => (
              <li key={invite.artifactInviteId} className="grid gap-2 border-b py-2.5 text-sm last:border-0">
                <div className="flex items-center gap-3">
                  <span className="flex-1 truncate">{invite.address}</span>
                  <span className="text-xs text-faint">until {day(invite.expiresAt)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setAsking({ kind: "uninvite", address: invite.address })}
                    disabled={lapsed}
                  >
                    Remove
                  </Button>
                </div>
                {asking?.kind === "uninvite" && asking.address === invite.address && (
                  <TypedConfirm
                    word={invite.address}
                    action="Remove the invite"
                    disabled={lapsed || uninvite.isPending}
                    onConfirm={() => uninvite.mutate(invite.address)}
                    onCancel={() => setAsking(null)}
                  />
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function ArtifactPanel({ name, onClose }: { name: string; onClose: () => void }) {
  const me = useMe();
  const artifact = useQuery({
    queryKey: ["artifact", name],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/artifacts/{name}", { params: { path: { name } }, signal })),
  });
  const listed = useQuery({
    queryKey: ["shares", name],
    queryFn: ({ signal }) =>
      settled(api.GET("/api/v2/artifacts/{name}/shares", { params: { path: { name } }, signal })),
  });
  const refused = listed.error instanceof ApiFailure ? listed.error : null;
  const view = artifact.data?.artifact;
  return (
    <RightPanel
      title={name}
      description={view !== undefined && view.title !== "" && view.title !== name ? view.title : "Shares and invites"}
      onClose={onClose}
    >
      {view !== undefined && (
        <div className="flex flex-wrap items-center gap-2">
          <Tag color={TYPE_COLOR[view.type]}>{view.type}</Tag>
          <Button
            variant="outline"
            size="sm"
            render={<a href={view.url} target="_blank" rel="noreferrer" />}
            nativeButton={false}
          >
            Open <ExternalLinkIcon />
          </Button>
        </div>
      )}
      {refused?.status === 403 ? (
        <Blank title="Only an artifact's owner shares it." hint={`${name} is published by another account.`} />
      ) : refused?.status === 404 ? (
        <Blank title="Nothing to share here." hint={refused.message} />
      ) : listed.error ? (
        <Problem error={listed.error} what="The shares" retry={() => void listed.refetch()} />
      ) : listed.data === undefined ? (
        <Loading />
      ) : (
        <Manage key={name} name={name} held={listed.data} sharing={me?.sharing === true} />
      )}
    </RightPanel>
  );
}

// What this account published. A row opens the artifact in the right-hand panel, with its shares and
// invites. Opening the artifact itself is a second Access sign-in on the artifact hostname, so it
// opens in a tab of its own.
export function ArtifactsPage() {
  const search = useSearch({ from: "/artifacts" });
  const navigate = useNavigate({ from: "/artifacts" });
  const [q, type, sort, cursor, open] = [
    one(search.q),
    one(search.type),
    one(search.sort),
    one(search.cursor),
    one(search.artifact),
  ];
  const me = useMe();
  const listed = useQuery({
    queryKey: ["artifacts", q, type, sort, cursor],
    enabled: me?.artifacts === true,
    queryFn: ({ signal }) =>
      settled(
        api.GET("/api/v2/artifacts", {
          params: {
            query: {
              q,
              cursor,
              type: TYPES.find((candidate) => candidate === type),
              sort: sortKey(ARTIFACT_SORTS, sort),
            },
          },
          signal,
        }),
      ),
  });
  const sharing = me?.sharing === true;
  const now = Date.now();
  const columns: Column<Schemas["ArtifactView"]>[] = [
    {
      id: "artifact",
      header: "Artifact",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="max-w-96">
          <span>{row.original.name}</span>
          {row.original.title !== "" && row.original.title !== row.original.name && (
            <p className="truncate text-xs text-faint">{row.original.title}</p>
          )}
        </div>
      ),
    },
    {
      id: "type",
      header: "Type",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-2">
          <Tag color={TYPE_COLOR[row.original.type]}>{row.original.type}</Tag>
          <span className="text-xs text-faint">{plural(row.original.fileCount, "file", "files")}</span>
        </span>
      ),
    },
    {
      id: "size",
      header: "Size",
      enableSorting: false,
      cell: ({ row }) => <span className="tabular-nums">{sizeText(row.original.bytes)}</span>,
    },
    {
      id: "published",
      header: "Published",
      enableSorting: false,
      cell: ({ row }) => (
        <span title={new Date(row.original.updatedAt).toISOString()}>
          {age(row.original.updatedAt, now)} ago{" "}
          <span className="block text-xs text-faint">{row.original.lastWriter}</span>
        </span>
      ),
    },
    {
      id: "access",
      header: "Who reads · writes",
      enableSorting: false,
      cell: ({ row }) => `${row.original.read} · ${row.original.write}`,
    },
    ...(sharing
      ? [
          {
            id: "shares",
            header: "Shares",
            enableSorting: false,
            cell: ({ row }) =>
              row.original.shareCount === 0 ? "None" : plural(row.original.shareCount, "share", "shares"),
          } satisfies Column<Schemas["ArtifactView"]>,
        ]
      : []),
  ];
  if (listed.error) return <Problem error={listed.error} what="The artifacts" retry={() => void listed.refetch()} />;
  if (me?.artifacts === false) {
    return (
      <div className="grid gap-5">
        <PageHeader title="Artifacts" />
        <Blank
          title="This recall publishes no artifacts."
          hint="Its deployment names no artifact hostname, so there is nothing to browse here."
        />
      </div>
    );
  }
  const empty = emptyOf(q, type);
  return (
    <div className="grid gap-5">
      <PageHeader title="Artifacts">
        {listed.data !== undefined && (
          <span className="text-sm text-muted-foreground">
            {plural(listed.data.total, "artifact", "artifacts")} published from this account
          </span>
        )}
      </PageHeader>
      <div className="flex flex-col gap-6 sm:flex-row">
        <aside aria-label="Filters" className="grid shrink-0 content-start gap-2 sm:w-44">
          <h2 className="text-xs tracking-label text-faint uppercase">Type</h2>
          {[
            { value: "", label: "All", count: listed.data?.total },
            ...(listed.data?.byType ?? []).map((entry) => ({
              value: entry.type,
              label: entry.type,
              count: entry.count,
            })),
          ].map((choice) => (
            <Link
              key={choice.value}
              to="/artifacts"
              search={{ q: q || undefined, sort: sort || undefined, type: choice.value || undefined }}
              aria-current={choice.value === type ? "true" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-card/70",
                choice.value === type && "bg-card text-foreground shadow-xs",
              )}
            >
              {choice.label}
              {choice.count !== undefined && <span className="ml-auto text-faint">({choice.count})</span>}
            </Link>
          ))}
        </aside>
        <section className="grid min-w-0 flex-1 content-start gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <ListSearch
              key={q}
              search={search}
              placeholder="Search names, titles and descriptions"
              className="w-full max-w-sm"
            />
            {q === "" && <SortPicker search={search} sorts={ARTIFACT_SORTS} />}
          </div>
          {listed.data === undefined ? (
            <Loading />
          ) : (
            <DataTable
              columns={columns}
              data={listed.data.artifacts}
              rowKey={(row) => row.name}
              selected={open}
              onRowClick={(row) => void navigate({ search: (old) => ({ ...old, artifact: row.name }) })}
              empty={<Blank title={empty.title} hint={empty.hint} />}
            />
          )}
          {listed.data !== undefined && (
            <div className="flex flex-wrap gap-2">
              <FirstPage cursor={cursor} />
              <NextPage cursor={listed.data.nextCursor} cut={listed.data.cut} noun="artifacts" />
            </div>
          )}
        </section>
      </div>
      {open !== "" && (
        <ArtifactPanel
          key={open}
          name={open}
          onClose={() => void navigate({ search: (old) => ({ ...old, artifact: undefined }) })}
        />
      )}
    </div>
  );
}
