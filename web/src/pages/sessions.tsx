import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { IDLE_AFTER_MS } from "../../../src/model";
import { api, type Schemas, settled } from "../api";
import { EmptyState, Loading, PageHeader, Panel, Problem } from "../components/parts";
import { SessionRow } from "../components/session-row";
import { age, plural, repoAtBranch } from "../format";

const busyAt = (session: Schemas["Session"], now: number): boolean =>
  now - Date.parse(session.lastActivityAt) < IDLE_AFTER_MS;

// The live sessions of every host as a ledger, newest activity first, which already floats every
// busy session above the idle ones; beside it, one line per host and the oldest idle session.
export const SessionsPage = () => {
  const listed = useQuery({ queryKey: ["sessions"], queryFn: () => settled(api.GET("/v2/sessions")) });
  if (listed.error) return <Problem error={listed.error} />;
  if (listed.data === undefined) return <Loading />;
  const now = Date.now();
  const { sessions } = listed.data;
  const busy = sessions.filter((session) => busyAt(session, now)).length;
  const hosts = new Map<string, { label: string; live: number; busy: number }>();
  for (const session of sessions) {
    const tally = hosts.get(session.host) ?? { label: session.hostLabel, live: 0, busy: 0 };
    hosts.set(session.host, { ...tally, live: tally.live + 1, busy: tally.busy + (busyAt(session, now) ? 1 : 0) });
  }
  const oldest = sessions.filter((session) => !busyAt(session, now)).at(-1);
  return (
    <>
      <PageHeader title="Sessions" meta={`${sessions.length} live · ${busy} busy`} />
      {sessions.length === 0 ? (
        <EmptyState
          headline="No session is running on any of your hosts."
          hint="A session appears here within a minute of its first prompt."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
          <ol className="rounded-lg border bg-card">
            {sessions.map((session) => {
              const isBusy = busyAt(session, now);
              return (
                <SessionRow
                  key={session.sessionId}
                  session={session}
                  busy={isBusy}
                  state={isBusy ? "busy" : `idle ${age(Date.parse(session.lastActivityAt), now)}`}
                  span={age(Date.parse(session.startedAt), now)}
                />
              );
            })}
          </ol>
          <div className="grid content-start gap-4">
            <Panel title="Hosts">
              {[...hosts].map(([host, tally]) => (
                <p key={host} className="text-sm">
                  <Link to="/history" search={{ host }} className="font-medium text-primary hover:underline">
                    {tally.label}
                  </Link>{" "}
                  · {plural(tally.live, "session", "sessions")} · {tally.busy} busy
                </p>
              ))}
            </Panel>
            {oldest !== undefined && (
              <Panel title="Oldest idle">
                <p className="text-sm">
                  <strong>{oldest.label}</strong> · idle {age(Date.parse(oldest.lastActivityAt), now)} on{" "}
                  {repoAtBranch(oldest.repo, oldest.branch)}
                </p>
                <p className="text-sm text-muted-foreground">
                  Started {age(Date.parse(oldest.startedAt), now)} ago · {plural(oldest.prompts, "prompt", "prompts")}.
                </p>
              </Panel>
            )}
          </div>
        </div>
      )}
    </>
  );
};
