import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { Blank, Loading, Problem } from "@/components/app/parts";
import { SaveField } from "@/components/app/save-field";
import { PageHeader } from "@/components/shell/page-header";
import { api, type Schemas, settled } from "@/lib/api.ts";

type Kind = keyof Schemas["LabelBook"];

const KINDS: Array<{ kind: Kind; label: string; description: string; empty: string; hint: string }> = [
  {
    kind: "hosts",
    label: "Hosts",
    description: "The name shows wherever a page or the CLI prints the host.",
    empty: "No host is on record yet.",
    hint: "A host appears here once it syncs a session.",
  },
  {
    kind: "accounts",
    label: "Accounts",
    description: "The name shows wherever a page prints the account that paid.",
    empty: "No account is on record yet.",
    hint: "An account appears here once usage is recorded under it.",
  },
];

// The reads that carry host or account names: the book itself, and sessions and history.
const labelled = new Set<unknown>(["labels", "sessions", "session", "history", "search"]);

// Friendly names for the raw hosts and accounts. Filtering and grouping stay on the raw value, so a
// link built on a host keeps working whatever it is called; an emptied field puts the raw value back.
// Each name saves on its own, as one entry: the write keeps the entries the book leaves out.
export function Settings() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const kind = KINDS.find((one) => pathname.endsWith(`/${one.kind}`)) ?? KINDS[0];
  const client = useQueryClient();
  const labels = useQuery({
    queryKey: ["labels"],
    queryFn: ({ signal }) => settled(api.GET("/api/v2/labels", { signal })),
  });
  if (kind === undefined) return null;
  const saveEntry = async (value: string, label: string): Promise<void> => {
    await settled(
      api.PUT("/api/v2/labels", {
        body: {
          hosts: kind.kind === "hosts" ? [{ value, label }] : [],
          accounts: kind.kind === "accounts" ? [{ value, label }] : [],
        },
      }),
    );
    await client.invalidateQueries({ predicate: ({ queryKey: [key] }) => labelled.has(key) });
  };
  const entries = labels.data?.[kind.kind] ?? [];
  return (
    <div className="grid gap-6">
      <PageHeader title="Settings" />
      <div className="grid gap-8 md:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Settings" className="flex gap-1 md:grid md:content-start">
          {KINDS.map((one) => (
            <Link
              key={one.kind}
              to={one.kind === "hosts" ? "/settings/hosts" : "/settings/accounts"}
              className={cn(
                "rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-card/70",
                one.kind === kind.kind && "bg-card text-foreground shadow-xs",
              )}
            >
              {one.label}
            </Link>
          ))}
        </nav>
        <section className="grid max-w-3xl content-start gap-4">
          <div>
            <h2 className="text-lg font-title">{kind.label}</h2>
            <p className="text-sm text-muted-foreground">{kind.description}</p>
          </div>
          {labels.error && <Problem error={labels.error} what="The names" retry={() => void labels.refetch()} />}
          {labels.isPending && <Loading />}
          {labels.data && entries.length === 0 && <Blank title={kind.empty} hint={kind.hint} />}
          {entries.map((entry) => (
            <SaveField
              key={`${kind.kind}:${entry.value}:${entry.label}`}
              label={<span className="font-mono text-xs">{entry.value}</span>}
              value={entry.label}
              placeholder={entry.value}
              save={(text) => saveEntry(entry.value, text.trim())}
            />
          ))}
        </section>
      </div>
    </div>
  );
}
