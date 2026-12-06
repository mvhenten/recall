import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeftIcon, CopyIcon, LinkIcon, MailIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { ApiFailure, api, type Schemas, settled, useSignedOut } from "../api";
import { EmptyState, Eyebrow, Loading, Note, PageHeader, Panel, Problem } from "../components/parts";
import { useMe } from "../components/shell";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { age, day, plural } from "../format";
import { TYPE_TONE } from "./artifacts";

type Share = Schemas["ArtifactShare"];

type Minted = { shareId: string; address: string; recipient: string | null; expiresAt: number };

// A share's address exists on the one answer that mints it: storage keeps a link's hash and
// nothing else. The page shows it until the reader leaves, and says so.
const MintedAddress = ({ minted }: { minted: Minted }) => (
  <Card className="tint grid gap-3 p-6 [--c:var(--good)]">
    <Eyebrow className="text-inherit opacity-80">Copy it now</Eyebrow>
    <p>
      {minted.recipient === null ? "Anyone with this link" : `${minted.recipient}, once signed in,`} can open it until{" "}
      {day(minted.expiresAt)}. This page cannot show the link again.
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 rounded-md bg-card px-3 py-2 font-mono text-xs break-all text-foreground select-all">
        {minted.address}
      </code>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void navigator.clipboard.writeText(minted.address).then(() => toast("Copied."))}
      >
        <CopyIcon />
        Copy
      </Button>
    </div>
  </Card>
);

const who = (share: Share): string => (share.mode === "link" ? "Anyone with the link" : share.address);

// A link is created only where none is live, so a page drawn before another tab minted one never
// retires it unasked; replacing one is a second, explicit step.
const Manage = ({ name, held, sharing }: { name: string; held: Schemas["ArtifactShares"]; sharing: boolean }) => {
  const client = useQueryClient();
  const lapsed = useSignedOut();
  const [minted, setMinted] = useState<Minted | null>(null);
  const [email, setEmail] = useState("");
  const [asking, setAsking] = useState<"relink" | "all" | null>(null);
  const refresh = (text: string) => {
    setAsking(null);
    if (text !== "") toast(text);
    return client.invalidateQueries({ queryKey: ["shares", name] });
  };
  const refused = (error: Error) => toast.error(`${error.message}. Nothing was changed.`);
  const share = useMutation({
    mutationFn: (body: Schemas["ArtifactShareCreate"]) =>
      settled(api.POST("/dashboard/api/v2/artifacts/{name}/shares", { params: { path: { name } }, body })),
    onSuccess: (made) => {
      if ("share" in made) {
        setAsking(null);
        setMinted({
          shareId: made.share.shareId,
          address: made.address,
          recipient: made.share.mode === "email" ? made.share.address : null,
          expiresAt: made.share.expiresAt,
        });
      }
      setEmail("");
      return refresh(
        "renewed" in made && made.renewed ? "That address already held a share, so its expiry moved instead." : "",
      );
    },
    onError: (error, body) => {
      // Another tab minted the link this page did not draw: the owner says whether to replace it.
      if (error instanceof ApiFailure && error.status === 409 && body.mode === "link") {
        setAsking("relink");
        return client.invalidateQueries({ queryKey: ["shares", name] });
      }
      refused(error);
    },
  });
  const extend = useMutation({
    mutationFn: (one: Share) =>
      settled(
        api.PATCH("/dashboard/api/v2/artifacts/{name}/shares/{shareId}", {
          params: { path: { name, shareId: one.shareId } },
        }),
      ),
    onSuccess: (made) => refresh(`${who(made.share)} can open it until ${day(made.share.expiresAt)}.`),
    onError: refused,
  });
  const revoke = useMutation({
    mutationFn: (one: Share) =>
      settled(
        api.DELETE("/dashboard/api/v2/artifacts/{name}/shares/{shareId}", {
          params: { path: { name, shareId: one.shareId } },
        }),
      ),
    onSuccess: (_, one) => {
      // The address shown once goes with the share it opened.
      setMinted((now) => (now?.shareId === one.shareId ? null : now));
      return refresh(one.mode === "link" ? "The link share is revoked." : `The share with ${one.address} is revoked.`);
    },
    onError: refused,
  });
  const revokeAll = useMutation({
    mutationFn: () =>
      settled(
        api.DELETE("/dashboard/api/v2/artifacts/{name}/shares", { params: { path: { name }, query: { all: true } } }),
      ),
    onSuccess: () => {
      setMinted(null);
      return refresh(`Every share on ${name} is revoked.`);
    },
    onError: refused,
  });
  const uninvite = useMutation({
    mutationFn: (address: string) =>
      settled(
        api.DELETE("/dashboard/api/v2/artifacts/{name}/shares", {
          params: { path: { name }, query: { invite: address } },
        }),
      ),
    onSuccess: (_, address) => refresh(`${address} is no longer invited.`),
    onError: refused,
  });
  const link = held.shares.find((one) => one.mode === "link");
  const now = Date.now();
  const submitEmail = (event: FormEvent) => {
    event.preventDefault();
    share.mutate({ mode: "email", address: email });
  };
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
      <div className="grid gap-4">
        {minted !== null && <MintedAddress minted={minted} />}
        {held.shares.length === 0 ? (
          <Card>
            <EmptyState
              headline={`${name} is not shared.`}
              hint="A share opens it to someone outside this recall, for thirty days."
            />
          </Card>
        ) : (
          <Card className="p-2">
            <ol>
              {held.shares.map((one) => (
                <li
                  key={one.shareId}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-4 last:border-0"
                >
                  <span
                    className="tint inline-flex size-9 items-center justify-center rounded-full"
                    style={{ "--c": one.mode === "link" ? "var(--s1)" : "var(--t-reference)" } as React.CSSProperties}
                  >
                    {one.mode === "link" ? <LinkIcon className="size-4" /> : <MailIcon className="size-4" />}
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate">{who(one)}</span>
                    <span className="text-xs text-faint">
                      until {day(one.expiresAt)} ·{" "}
                      {one.uses === 0
                        ? "never opened"
                        : `opened ${plural(one.uses, "time", "times")}, last ${age(one.lastUsedAt, now)} ago`}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => extend.mutate(one)}
                    disabled={lapsed || extend.isPending}
                  >
                    Extend
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => revoke.mutate(one)}
                    disabled={lapsed || revoke.isPending}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ol>
          </Card>
        )}
        {held.shares.length > 0 &&
          (asking === "all" ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">
                Revoke {plural(held.shares.length, "share", "shares")}?
              </span>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => revokeAll.mutate()}
                disabled={lapsed || revokeAll.isPending}
              >
                Revoke them
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setAsking(null)}>
                Keep them
              </Button>
            </div>
          ) : (
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAsking("all")}>
              Revoke every share
            </Button>
          ))}
        {held.invites.length > 0 && (
          <Panel title="Invited accounts" description="They read and comment through the API, the CLI and the tools">
            <ol className="grid">
              {held.invites.map((invite) => (
                <li
                  key={invite.artifactInviteId}
                  className="flex items-center gap-3 border-b py-2.5 text-sm last:border-0"
                >
                  <span className="flex-1 truncate">{invite.address}</span>
                  <span className="text-xs text-faint">until {day(invite.expiresAt)}</span>
                  <Button variant="ghost" size="sm" onClick={() => uninvite.mutate(invite.address)} disabled={lapsed}>
                    Remove
                  </Button>
                </li>
              ))}
            </ol>
          </Panel>
        )}
      </div>
      {sharing ? (
        <aside className="grid gap-5 lg:sticky lg:top-9">
          <Panel title="Share by link" description="Anyone holding the address opens it, with no sign-in">
            {link === undefined ? (
              <Button
                className="justify-self-start"
                onClick={() => share.mutate({ mode: "link", replace: false })}
                disabled={lapsed || share.isPending}
              >
                <LinkIcon />
                Create a link
              </Button>
            ) : asking === "relink" ? (
              <div className="grid gap-3">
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
              <Button variant="outline" className="justify-self-start" onClick={() => setAsking("relink")}>
                Make a new link
              </Button>
            )}
          </Panel>
          <Panel title="Share with an email" description="Only that address opens it, after a one-time PIN">
            <form onSubmit={submitEmail} className="flex flex-wrap gap-2">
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
            </form>
          </Panel>
        </aside>
      ) : (
        <Note>
          This recall shares no artifacts: its deployment binds no share audience, so no link or email share can be
          made. Invites still work through the API, the CLI and the tools.
        </Note>
      )}
    </div>
  );
};

export const SharesPage = () => {
  const { name = "" } = useParams({ strict: false });
  const me = useMe();
  const artifact = useQuery({
    queryKey: ["artifact", name],
    queryFn: () => settled(api.GET("/dashboard/api/v2/artifacts/{name}", { params: { path: { name } } })),
  });
  const listed = useQuery({
    queryKey: ["shares", name],
    queryFn: () => settled(api.GET("/dashboard/api/v2/artifacts/{name}/shares", { params: { path: { name } } })),
  });
  const refused = listed.error instanceof ApiFailure ? listed.error : null;
  const view = artifact.data?.artifact;
  return (
    <>
      <Link to="/artifacts" className="mb-4 inline-flex items-center gap-1.5 text-sm text-faint hover:text-foreground">
        <ArrowLeftIcon className="size-4" />
        Artifacts
      </Link>
      <PageHeader
        title={name}
        description={view === undefined ? "Shares" : view.title !== "" && view.title !== name ? view.title : "Shares"}
        actions={
          view === undefined ? undefined : (
            <>
              <Badge tone={TYPE_TONE[view.type]}>{view.type}</Badge>
              <Button variant="outline" asChild>
                <a href={view.url} target="_blank" rel="noreferrer">
                  Open
                </a>
              </Button>
            </>
          )
        }
      />
      {refused?.status === 403 ? (
        <Card>
          <EmptyState
            headline="Only an artifact's owner shares it."
            hint={`${name} is published by another account.`}
          />
        </Card>
      ) : refused?.status === 404 ? (
        <Card>
          <EmptyState headline="Nothing to share here." hint={refused.message} />
        </Card>
      ) : listed.error ? (
        <Problem error={listed.error} />
      ) : listed.data === undefined ? (
        <Loading />
      ) : (
        <Manage key={name} name={name} held={listed.data} sharing={me?.sharing === true} />
      )}
    </>
  );
};
