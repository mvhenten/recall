import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { ApiFailure, api, type Schemas, settled } from "../api";
import { Callout, EmptyState, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { age, plural } from "../format";

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

type Minted = { address: string; recipient: string | null; expiresAt: number };

// A share's address exists on the one response that mints it, and only for as long as this page
// holds it: storage keeps a link's hash and nothing else.
const MintedAddress = ({ minted }: { minted: Minted }) => (
  <Callout tone="good">
    {minted.recipient === null ? "Anyone with this link" : `${minted.recipient}, once signed in,`} can open it until{" "}
    {day(minted.expiresAt)}. Copy it now: this page cannot show the link again.
    <br />
    <code className="font-mono text-xs break-all select-all">{minted.address}</code>
  </Callout>
);

const recipientOf = (share: Schemas["ArtifactShare"]): string =>
  share.mode === "link" ? "Anyone with the link" : (share.address ?? "");

const Manage = ({ name, shares }: { name: string; shares: Schemas["ArtifactShare"][] }) => {
  const client = useQueryClient();
  const [minted, setMinted] = useState<Minted | null>(null);
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [asking, setAsking] = useState<"relink" | "all" | null>(null);
  const done = (text: string) => {
    setNotice(text);
    setAsking(null);
    return client.invalidateQueries({ queryKey: ["shares", name] });
  };
  const share = useMutation({
    mutationFn: (body: Schemas["ArtifactShareCreate"]) =>
      settled(api.POST("/v2/artifacts/{name}/shares", { params: { path: { name } }, body })),
    onSuccess: (made) => {
      if (made.share !== undefined && made.address !== undefined) {
        setMinted({ address: made.address, recipient: made.share.address ?? null, expiresAt: made.share.expiresAt });
      }
      setEmail("");
      return done(made.renewed === true ? "That address already held a share, so its expiry moved instead." : "");
    },
  });
  const extend = useMutation({
    mutationFn: () => settled(api.PATCH("/v2/artifacts/{name}/shares/link", { params: { path: { name } } })),
    onSuccess: (made) => done(`The link share now stops working on ${day(made.share.expiresAt)}.`),
  });
  const revoke = useMutation({
    mutationFn: (going: Schemas["ArtifactShare"]) =>
      settled(
        api.DELETE("/v2/artifacts/{name}/shares/{shareId}", { params: { path: { name, shareId: going.shareId } } }),
      ),
    onSuccess: (_, going) =>
      done(going.mode === "link" ? "The link share is revoked." : `The share with ${going.address} is revoked.`),
  });
  const revokeAll = useMutation({
    mutationFn: () =>
      settled(api.DELETE("/v2/artifacts/{name}/shares", { params: { path: { name }, query: { all: true } } })),
    onSuccess: () => done(`Every share on ${name} is revoked.`),
  });
  const failure = share.error ?? extend.error ?? revoke.error ?? revokeAll.error;
  const link = shares.find((one) => one.mode === "link");
  const addresses = shares.filter((one) => one.mode === "email");
  const now = Date.now();
  const submitEmail = (event: FormEvent) => {
    event.preventDefault();
    share.mutate({ mode: "email", address: email });
  };
  return (
    <div className="grid gap-4">
      {minted !== null && <MintedAddress minted={minted} />}
      {notice !== "" && <Callout tone="good">{notice}</Callout>}
      {failure && <Callout tone="bad">{failure.message}. Nothing was changed.</Callout>}
      <Panel title="Share by link" period="anyone holding the address opens it">
        {link === undefined ? (
          <Button
            className="justify-self-start"
            onClick={() => share.mutate({ mode: "link" })}
            disabled={share.isPending}
          >
            Create a link
          </Button>
        ) : asking === "relink" ? (
          <div className="grid gap-2">
            <Callout>
              A new link retires the one in use: whoever holds the old address loses it. Make a new one anyway?
            </Callout>
            <div className="flex gap-2">
              <Button onClick={() => share.mutate({ mode: "link" })} disabled={share.isPending}>
                Replace the link
              </Button>
              <Button variant="outline" onClick={() => setAsking(null)}>
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => extend.mutate()} disabled={extend.isPending}>
              Extend the link
            </Button>
            <Button variant="outline" onClick={() => setAsking("relink")}>
              Make a new link
            </Button>
          </div>
        )}
      </Panel>
      <Panel title="Share with an email" period={plural(addresses.length, "address holds one", "addresses hold one")}>
        <form onSubmit={submitEmail} className="flex flex-wrap gap-2">
          <Input
            type="email"
            required
            className="max-w-80"
            value={email}
            placeholder="name@example.com"
            aria-label="Email address"
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button type="submit" disabled={share.isPending}>
            Share
          </Button>
        </form>
      </Panel>
      {shares.length === 0 ? (
        <EmptyState headline={`${name} is not shared.`} hint="A share opens it to someone outside this recall." />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Who</TableHead>
                <TableHead>Until</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shares.map((one) => (
                <TableRow key={one.shareId}>
                  <TableCell>{recipientOf(one)}</TableCell>
                  <TableCell>{day(one.expiresAt)}</TableCell>
                  <TableCell>
                    {one.uses === 0
                      ? "never"
                      : `${plural(one.uses, "time", "times")}, last ${age(one.lastUsedAt, now)} ago`}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" onClick={() => revoke.mutate(one)} disabled={revoke.isPending}>
                      Revoke
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {asking === "all" ? (
            <div className="flex gap-2">
              <Button variant="destructive" onClick={() => revokeAll.mutate()} disabled={revokeAll.isPending}>
                Revoke {plural(shares.length, "share", "shares")}
              </Button>
              <Button variant="outline" onClick={() => setAsking(null)}>
                Keep them
              </Button>
            </div>
          ) : (
            <Button variant="outline" className="justify-self-start" onClick={() => setAsking("all")}>
              Revoke every share
            </Button>
          )}
        </>
      )}
    </div>
  );
};

export const SharesPage = () => {
  const { name = "" } = useParams({ strict: false });
  const listed = useQuery({
    queryKey: ["shares", name],
    queryFn: () => settled(api.GET("/v2/artifacts/{name}/shares", { params: { path: { name } } })),
  });
  const refused = listed.error instanceof ApiFailure ? listed.error : null;
  return (
    <>
      <PageHeader title={name} meta="shares" />
      <div className="grid gap-4">
        {refused?.status === 403 ? (
          <EmptyState
            headline="Only an artifact's owner shares it."
            hint={`${name} is published by another account.`}
          />
        ) : refused?.status === 404 ? (
          <EmptyState headline="Nothing to share here." hint={refused.message} />
        ) : listed.error ? (
          <Problem error={listed.error} />
        ) : listed.data === undefined ? (
          <Loading />
        ) : (
          <Manage name={name} shares={listed.data.shares} />
        )}
        <Link to="/artifacts" className="text-sm text-primary hover:underline">
          Back to the artifacts
        </Link>
      </div>
    </>
  );
};
