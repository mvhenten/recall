import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptyState, Loading, PageHeader, Problem } from "../components/parts";
import { busyAt, SessionCard } from "../components/session-card";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { age, LIVE_WITHIN_MS, plural, repoAtBranch } from "../format";
import { sessionList } from "../session-queries";

// The live sessions of every host, newest activity first, and a line per host above them. A host
// links to its history.
export const SessionsPage = () => {
  const listed = useQuery(sessionList);
  if (listed.error) return <Problem error={listed.error} />;
  if (listed.data === undefined) return <Loading />;
  const now = Date.now();
  const sessions = listed.data.sessions.filter((session) => now - Date.parse(session.seenAt) < LIVE_WITHIN_MS);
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
        <div className="grid grid-cols-1 gap-8">
          <div className="flex flex-wrap items-center gap-2">
            {[...hosts].map(([host, tally]) => (
              <Link
                key={host}
                to="/history"
                search={{ host }}
                className="inline-flex h-9 min-w-0 max-w-full items-center gap-2 rounded-full bg-card px-4 text-sm shadow-xs hover:shadow-soft"
              >
                <span className="truncate">{tally.label}</span>
                <span className="text-faint">{tally.live} live</span>
                {tally.busy > 0 && <Badge tone="live">{tally.busy} busy</Badge>}
              </Link>
            ))}
            {oldest !== undefined && (
              <span className="ml-auto min-w-0 wrap-anywhere text-sm text-faint">
                Oldest idle: {oldest.label}, idle {age(Date.parse(oldest.lastActivityAt), now)} on{" "}
                {repoAtBranch(oldest.repo, oldest.branch)}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {sessions.map((session) => (
              <SessionCard key={session.sessionId} session={session} now={now} />
            ))}
          </div>
        </div>
      )}
    </>
  );
};
