import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, type Schemas, settled } from "../api";
import { Callout, EmptyState, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

type Draft = Record<string, string>;

const keyOf = (kind: "host" | "account", value: string): string => `${kind}:${value}`;

const draftOf = (set: Schemas["LabelSet"]): Draft =>
  Object.fromEntries([
    ...set.hosts.map((entry) => [keyOf("host", entry.value), entry.label]),
    ...set.accounts.map((entry) => [keyOf("account", entry.value), entry.label]),
  ]);

const Fields = ({
  kind,
  entries,
  draft,
  edit,
}: {
  kind: "host" | "account";
  entries: Schemas["LabelEntry"][];
  draft: Draft;
  edit: (key: string, label: string) => void;
}) => (
  <div className="grid gap-2">
    {entries.map((entry) => (
      <div key={entry.value} className="grid items-center gap-1 text-sm md:grid-cols-[1fr_1fr] md:gap-4">
        <span className="font-mono text-xs wrap-anywhere">{entry.value}</span>
        <Input
          value={draft[keyOf(kind, entry.value)] ?? ""}
          placeholder={entry.value}
          aria-label={`Name for ${entry.value}`}
          onChange={(event) => edit(keyOf(kind, entry.value), event.target.value)}
        />
      </div>
    ))}
  </div>
);

const LabelsForm = ({ set }: { set: Schemas["LabelSet"] }) => {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftOf(set));
  const save = useMutation({
    mutationFn: () =>
      settled(
        api.PUT("/v2/labels", {
          body: {
            labels: [
              ...set.hosts.map((entry) => ({
                kind: "host" as const,
                value: entry.value,
                label: draft[keyOf("host", entry.value)] ?? "",
              })),
              ...set.accounts.map((entry) => ({
                kind: "account" as const,
                value: entry.value,
                label: draft[keyOf("account", entry.value)] ?? "",
              })),
            ],
          },
        }),
      ),
    onSuccess: () => client.invalidateQueries(),
  });
  const edit = (key: string, label: string) => setDraft({ ...draft, [key]: label });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      {save.isSuccess && <Callout tone="good">The names are saved.</Callout>}
      {save.error && <Callout tone="bad">{save.error.message}. Nothing was saved.</Callout>}
      <Panel title="Hosts" period="a name shows wherever the host is printed">
        {set.hosts.length === 0 ? (
          <EmptyState headline="No host is on record yet." hint="A host appears here once it syncs a session." />
        ) : (
          <Fields kind="host" entries={set.hosts} draft={draft} edit={edit} />
        )}
      </Panel>
      <Panel title="Accounts" period="a name shows wherever the account is printed">
        {set.accounts.length === 0 ? (
          <EmptyState headline="No account is on record yet." hint="An account appears here once it pays for usage." />
        ) : (
          <Fields kind="account" entries={set.accounts} draft={draft} edit={edit} />
        )}
      </Panel>
      <Button type="submit" className="justify-self-start" disabled={save.isPending}>
        Save names
      </Button>
    </form>
  );
};

// Every host and every account on record, each with a field holding the friendly name it carries.
// Filtering and grouping stay on the raw value; clearing a field puts the raw value back.
export const LabelsPage = () => {
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/v2/labels")) });
  if (labels.error) return <Problem error={labels.error} />;
  if (labels.data === undefined) return <Loading />;
  return (
    <>
      <PageHeader title="Labels" meta="friendly names for hosts and accounts" />
      <LabelsForm set={labels.data} />
    </>
  );
};
