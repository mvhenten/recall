import { Link } from "@tanstack/react-router";
import type { Schemas } from "../api";
import { EmojiText } from "../emoji";
import { age, focusLine, IDLE_AFTER_MS, plural, repoAtBranch } from "../format";
import { Badge } from "./ui/badge";

export const Focus = ({ focus, className }: { focus: Schemas["SessionFocus"]; className?: string }) => {
  const line = focusLine(focus);
  return (
    <p className={className}>
      {line.first !== "" && (
        <span className="text-faint">
          <EmojiText text={line.first} /> →{" "}
        </span>
      )}
      <EmojiText text={line.latest} />
    </p>
  );
};

export const busyAt = (lastActivityAt: string, now: number): boolean =>
  now - Date.parse(lastActivityAt) < IDLE_AFTER_MS;

// A session's state as a pastel pill: busy is live green, idle is quiet, ended is the faintest.
export const SessionState = ({
  running,
  lastActivityAt,
  now,
}: {
  running: boolean;
  lastActivityAt: string;
  now: number;
}) => {
  const last = Date.parse(lastActivityAt);
  if (!running) return <Badge tone="faint">ended {age(last, now)} ago</Badge>;
  return busyAt(lastActivityAt, now) ? <Badge tone="live">busy</Badge> : <Badge tone="s1">idle {age(last, now)}</Badge>;
};

export const SessionCard = ({ session, now }: { session: Schemas["Session"]; now: number }) => (
  <Link
    to="/sessions/$sessionId"
    params={{ sessionId: session.sessionId }}
    className="group grid grid-cols-1 content-start gap-3 rounded-lg bg-card p-5 shadow-soft transition hover:-translate-y-px hover:shadow-lift"
  >
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate">{session.label}</p>
        <p className="truncate text-xs text-faint">{session.hostLabel}</p>
      </div>
      <SessionState running lastActivityAt={session.lastActivityAt} now={now} />
    </div>
    <Focus focus={session.focus} className="line-clamp-3 wrap-anywhere text-sm text-muted-foreground" />
    <p className="flex flex-wrap gap-x-3 text-xs text-faint">
      <span className="truncate">{repoAtBranch(session.repo, session.branch)}</span>
      <span>started {age(Date.parse(session.startedAt), now)} ago</span>
      <span>{plural(session.prompts, "prompt", "prompts")}</span>
    </p>
  </Link>
);
