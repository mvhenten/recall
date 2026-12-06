import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { api, type Schemas, settled, useSignedOut } from "../api";
import { EmptyState, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

type Book = Schemas["LabelBook"];
type Kind = keyof Book;

const Fields = ({
  kind,
  book,
  edit,
}: {
  kind: Kind;
  book: Book;
  edit: (kind: Kind, value: string, label: string) => void;
}) => (
  <div className="grid gap-1">
    {book[kind].map((entry) => (
      <div
        key={entry.value}
        className="grid items-center gap-2 border-b py-3 last:border-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-6"
      >
        <span className="font-mono text-xs text-muted-foreground wrap-anywhere">{entry.value}</span>
        <Input
          value={entry.label}
          placeholder={entry.value}
          aria-label={`Name for ${entry.value}`}
          onChange={(event) => edit(kind, entry.value, event.target.value)}
        />
      </div>
    ))}
  </div>
);

// The reads that carry host or account names: the book itself, and devices, sessions and history.
const labelled = new Set<unknown>(["labels", "devices", "sessions", "session", "history"]);

const LabelsForm = ({ saved }: { saved: Book }) => {
  const client = useQueryClient();
  const [book, setBook] = useState<Book>(saved);
  const lapsed = useSignedOut();
  const save = useMutation({
    mutationFn: () => settled(api.PUT("/dashboard/api/v2/labels", { body: book })),
    onSuccess: () => {
      toast("The names are saved.");
      return client.invalidateQueries({ predicate: ({ queryKey: [key] }) => labelled.has(key) });
    },
    onError: (error) => toast.error(`${error.message}. Nothing was saved.`),
  });
  const edit = (kind: Kind, value: string, label: string) =>
    setBook({ ...book, [kind]: book[kind].map((entry) => (entry.value === value ? { ...entry, label } : entry)) });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="grid max-w-4xl gap-6">
      <Panel title="Hosts" description="The name shows wherever a page or the CLI prints the host">
        {book.hosts.length === 0 ? (
          <EmptyState headline="No host is on record yet." hint="A host appears here once it syncs a session." />
        ) : (
          <Fields kind="hosts" book={book} edit={edit} />
        )}
      </Panel>
      <Panel title="Accounts" description="The name shows wherever a page prints the account that paid">
        {book.accounts.length === 0 ? (
          <EmptyState
            headline="No account is on record yet."
            hint="An account appears here once usage is recorded under it."
          />
        ) : (
          <Fields kind="accounts" book={book} edit={edit} />
        )}
      </Panel>
      <Button type="submit" className="justify-self-start" disabled={lapsed || save.isPending}>
        Save names
      </Button>
    </form>
  );
};

// Friendly names for the raw hosts and accounts. Filtering and grouping stay on the raw value, so
// a link built on a host keeps working whatever it is called; an emptied field puts the raw value
// back.
export const LabelsPage = () => {
  const labels = useQuery({ queryKey: ["labels"], queryFn: () => settled(api.GET("/dashboard/api/v2/labels")) });
  if (labels.error) return <Problem error={labels.error} />;
  if (labels.data === undefined) return <Loading />;
  return (
    <>
      <PageHeader title="Labels" description="Names for your hosts and accounts" />
      <LabelsForm saved={labels.data} />
    </>
  );
};
