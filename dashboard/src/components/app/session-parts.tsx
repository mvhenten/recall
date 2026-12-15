import { Tag } from "@/components/app/parts";
import type { Schemas } from "@/lib/api.ts";
import { emojify } from "@/lib/emoji.ts";
import { age, focusLine, IDLE_AFTER_MS } from "@/lib/format.ts";

export const busyAt = (lastActivityAt: string, now: number): boolean =>
  now - Date.parse(lastActivityAt) < IDLE_AFTER_MS;

export const Focus = ({ focus, className }: { focus: Schemas["SessionFocus"]; className?: string }) => {
  const line = focusLine(focus);
  return (
    <p className={className}>
      {line.first !== "" && <span className="text-faint">{emojify(line.first)} → </span>}
      {emojify(line.latest)}
    </p>
  );
};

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
  if (!running) return <Tag color="--fabric-faint">ended {age(last, now)} ago</Tag>;
  return busyAt(lastActivityAt, now) ? (
    <Tag color="--fabric-live">busy</Tag>
  ) : (
    <Tag color="--fabric-chart-1">idle {age(last, now)}</Tag>
  );
};
