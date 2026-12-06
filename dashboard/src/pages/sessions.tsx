import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, settled } from "../api";
import { EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { busyAt, SessionCard } from "../components/session-card";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { age, plural, repoAtBranch } from "../format";

// The live sessions of every host, newest activity first, and a line per host above them. A host
// links to its history.
export const SessionsPage = () => {
  const listed = useQuery({ queryKey: ["sessions"], queryFn: () => settled(api.GET("/dashboard/api/v2/sessions")) });
  if (listed.error) return <Problem error={listed.error} />;
  if (listed.data === undefined) return <Loading />;
  const now = Date.now();
  const { sessions } = listed.data;
  const busy = sessions.filter((session) => busyAt(session.lastActivityAt, now)).length;
  const hosts = new Map<string, { label: string; live: number; busy: number }>();
  for (const session of sessions) {
    const tally = hosts.get(session.host) ?? { label: session.hostLabel, live: 0, busy: 0 };
    hosts.set(session.host, {
      ...tally,
      live: tally.live + 1,
      busy: tally.busy + (busyAt(session.lastActivityAt, now) ? 1 : 0),
    });
  }
  const oldest = sessions.filter((session) => !busyAt(session.lastActivityAt, now)).at(-1);
  return (
    <>
      <PageHeader
        title="Sessions"
        description={`${plural(sessions.length, "session", "sessions")} live, ${busy} busy`}
      />
      {sessions.length === 0 ? (
        <Card>
          <EmptyState
            headline="No session is running on any of your hosts."
            hint="A session appears here within a minute of its first prompt."
          />
        </Card>
      ) : (
        <div className="grid gap-8">
          <div className="flex flex-wrap items-center gap-2">
            {[...hosts].map(([host, tally]) => (
              <Link
                key={host}
                to="/history"
                search={{ host }}
                className="inline-flex h-9 items-center gap-2 rounded-full bg-card px-4 text-sm shadow-xs hover:shadow-soft"
              >
                {tally.label}
                <span className="text-faint">{tally.live} live</span>
                {tally.busy > 0 && <Badge tone="live">{tally.busy} busy</Badge>}
              </Link>
            ))}
            {oldest !== undefined && (
              <span className="ml-auto text-sm text-faint">
                Oldest idle: {oldest.label}, idle {age(Date.parse(oldest.lastActivityAt), now)} on{" "}
                {repoAtBranch(oldest.repo, oldest.branch)}
              </span>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {sessions.map((session) => (
              <SessionCard key={session.sessionId} session={session} now={now} />
            ))}
          </div>
        </div>
      )}
    </>
  );
};
