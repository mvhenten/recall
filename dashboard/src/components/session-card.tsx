import type { Schemas } from "../api";
import { EmojiText } from "../emoji";
import { age, focusLine, IDLE_AFTER_MS } from "../format";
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
